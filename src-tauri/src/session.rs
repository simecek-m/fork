//! The open repository and background loading.
//!
//! One window = one repository. Every open (or reload) gets a new generation
//! number; the UI drops events from older generations and their threads stop
//! on their own. The UI never waits for Git – everything runs on background threads.

use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::Arc;

use fork_core::git2::{Oid, Repository};
use fork_core::history::History;
use fork_core::model::{HistoryPage, RepoRefs};
use fork_core::{cache, repo};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub enum Cmd {
    More(usize),
}

pub struct Session {
    pub generation: u64,
    pub root: String,
    pub refs: RepoRefs,
    tx: Sender<Cmd>,
    cancel: Arc<AtomicBool>,
    first_page: usize,
    info_start: Option<Sender<()>>,
    /// Stops watching `.git` when the session is dropped (repository closed or reopened).
    _watcher: Option<crate::watch::Watcher>,
}

impl Session {
    /// The UI is ready to receive events: start loading history and the extra info.
    pub fn start(&mut self) {
        if let Some(tx) = self.info_start.take() {
            let _ = tx.send(());
            self.request_more(self.first_page);
        }
    }
    pub fn request_more(&self, n: usize) {
        let _ = self.tx.send(Cmd::More(n));
    }
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PageEvent {
    generation: u64,
    page: HistoryPage,
    cancelled: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    generation: u64,
    loaded: usize,
}

/// Refs or HEAD changed on disk; the UI reloads and keeps its scroll position and selection.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChangedEvent {
    generation: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ErrorEvent {
    generation: u64,
    message: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum InfoEvent {
    Dirty { generation: u64, count: usize },
    Total { generation: u64, count: usize },
    Relations { generation: u64, relations: Vec<fork_core::model::BranchRelation> },
    Count { generation: u64, name: String, count: usize },
}

/// Folder of the on-disk graph cache.
fn cache_dir() -> std::path::PathBuf {
    dirs::cache_dir().unwrap_or_else(std::env::temp_dir).join("cz.fork.app").join("graph")
}

/// Starts the history thread and the info thread (status, ahead/behind, counts).
pub fn start(app: &AppHandle, current: Arc<AtomicU64>, root: String, refs: RepoRefs, first_page: usize) -> Session {
    let generation = current.fetch_add(1, Ordering::SeqCst) + 1;
    let (tx, rx) = channel::<Cmd>();
    let cancel = Arc::new(AtomicBool::new(false));

    // Paged history.
    {
        let app = app.clone();
        let root = root.clone();
        let refs = refs.clone();
        let cancel = cancel.clone();
        let current = current.clone();
        std::thread::Builder::new()
            .name("fork-history".into())
            .spawn(move || {
                let alive = || current.load(Ordering::SeqCst) == generation;
                let repo = match Repository::open(Path::new(&root)) {
                    Ok(r) => r,
                    Err(e) => {
                        let _ = app.emit_to("main", "history-error", ErrorEvent { generation, message: e.message().to_string() });
                        return;
                    }
                };
                let mut history = match History::new(&repo, &refs) {
                    Ok(h) => h,
                    Err(e) => {
                        let _ = app.emit_to("main", "history-error", ErrorEvent { generation, message: e.message().to_string() });
                        return;
                    }
                };
                // On-disk cache: when every ref tip matches, the rows loaded last time are
                // served at once; computing continues behind them on the next request.
                let key = cache::key(&refs, first_page);
                let mut stored = cache::Entry { version: cache::FORMAT_VERSION, key, root: root.clone(), rows: Vec::new(), lane_colors: Vec::new(), done: false };
                let mut skip_to = 0;
                let mut pending: Option<usize> = None;
                match rx.recv() {
                    Ok(Cmd::More(n)) => match cache::load(&cache_dir(), &root, key) {
                        Some(hit) => {
                            if !alive() {
                                return;
                            }
                            skip_to = hit.rows.len();
                            let page = HistoryPage { rows: hit.rows.clone(), lane_colors: hit.lane_colors.clone(), done: hit.done, loaded: hit.rows.len() };
                            let _ = app.emit_to("main", "history-page", PageEvent { generation, page, cancelled: false });
                            if hit.done {
                                return;
                            }
                            stored = hit;
                        }
                        None => pending = Some(n),
                    },
                    Err(_) => return,
                }
                loop {
                    let n = match pending.take() {
                        Some(n) => n,
                        None => match rx.recv() {
                            Ok(Cmd::More(n)) => n,
                            Err(_) => return, // the session has ended
                        },
                    };
                    if !alive() {
                        return;
                    }
                    if history.is_done() {
                        continue;
                    }
                    cancel.store(false, Ordering::SeqCst);
                    if history.loaded() < skip_to {
                        let stop = || !alive() || cancel.load(Ordering::SeqCst);
                        if history.skip(skip_to, &stop).is_err() || !alive() {
                            return;
                        }
                    }
                    let base = history.loaded();
                    let app2 = app.clone();
                    let mut progress = move |n: usize| {
                        let _ = app2.emit_to("main", "history-progress", ProgressEvent { generation, loaded: base + n });
                    };
                    let stop = || !alive() || cancel.load(Ordering::SeqCst);
                    match history.next_page(n, &mut progress, &stop) {
                        Ok(page) => {
                            if !alive() {
                                return;
                            }
                            let cancelled = cancel.swap(false, Ordering::SeqCst);
                            // Keep the cache in step with what the UI has (only contiguous pages).
                            let starts_at = page.rows.first().map_or(usize::MAX, |r| r.index);
                            if !cancelled && starts_at == stored.rows.len() && stored.rows.len() < cache::MAX_ROWS {
                                stored.rows.extend(page.rows.iter().cloned());
                                stored.lane_colors.extend(page.lane_colors.iter().copied());
                                stored.done = page.done;
                                let _ = cache::store(&cache_dir(), &stored);
                            }
                            let _ = app.emit_to("main", "history-page", PageEvent { generation, page, cancelled });
                        }
                        Err(e) => {
                            let _ = app.emit_to("main", "history-error", ErrorEvent { generation, message: e.message().to_string() });
                            return;
                        }
                    }
                }
            })
            .expect("failed to spawn the history thread");
    }

    // Extra info: uncommitted changes, total count, branch relations, commit counts.
    let (info_tx, info_rx) = channel::<()>();
    {
        let app = app.clone();
        let root = root.clone();
        let refs = refs.clone();
        let current = current.clone();
        std::thread::Builder::new()
            .name("fork-info".into())
            .spawn(move || {
                let alive = || current.load(Ordering::SeqCst) == generation;
                if info_rx.recv().is_err() {
                    return;
                }
                let Ok(repo) = Repository::open(Path::new(&root)) else { return };
                let emit = |e: InfoEvent| {
                    if alive() {
                        let _ = app.emit_to("main", "repo-info", e);
                    }
                };
                let cancelled = || !alive();
                if let Ok(count) = repo::dirty_count(&repo) {
                    emit(InfoEvent::Dirty { generation, count });
                }
                if !alive() {
                    return;
                }
                emit(InfoEvent::Relations { generation, relations: repo::relations(&repo, &refs) });
                if let Ok(count) = repo::count_all(&repo, &refs, &cancelled) {
                    emit(InfoEvent::Total { generation, count });
                }
                for b in &refs.branches {
                    if !alive() {
                        return;
                    }
                    if let Ok(tip) = Oid::from_str(&b.tip) {
                        if let Ok(count) = repo::count_reachable(&repo, tip, &cancelled) {
                            emit(InfoEvent::Count { generation, name: b.name.clone(), count });
                        }
                    }
                }
            })
            .expect("failed to spawn the info thread");
    }

    // Watch .git: index changes update the uncommitted count, ref changes ask the UI to reload.
    let watcher = Repository::open(Path::new(&root)).ok().and_then(|r| {
        let app = app.clone();
        let root = root.clone();
        let current = current.clone();
        crate::watch::start(r.path().to_path_buf(), r.commondir().to_path_buf(), move |change| {
            if current.load(Ordering::SeqCst) != generation {
                return;
            }
            if change.refs {
                let _ = app.emit_to("main", "repo-changed-on-disk", ChangedEvent { generation });
            } else if let Ok(repo) = Repository::open(Path::new(&root)) {
                if let Ok(count) = repo::dirty_count(&repo) {
                    let _ = app.emit_to("main", "repo-info", InfoEvent::Dirty { generation, count });
                }
            }
        })
    });

    Session { generation, root, refs, tx, cancel, first_page, info_start: Some(info_tx), _watcher: watcher }
}
