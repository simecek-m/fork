//! Fork – native layer (Tauri). Windows, menu and commands for the UI.
//!
//! The app is read-only: no command here modifies the repository.

mod config;
mod launch;
mod menu;
mod session;
mod watch;

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use config::{Config, RecentRepo, RepoPrefs};
use fork_core::git2::Repository;
use fork_core::model::{CommitDetail, Head, ListCommit, RepoRefs, WorkingStatus};
use fork_core::{repo, OpenError};
use serde::Serialize;
use session::Session;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub struct AppState {
    config: Mutex<Config>,
    session: Mutex<Option<Session>>,
    generation: Arc<AtomicU64>,
    /// Each palette search bumps this; an older search stops when it sees a newer one.
    search: Arc<AtomicU64>,
    /// The file each diff window shows (by window label); a window reads it when it opens.
    diff: Mutex<std::collections::HashMap<String, DiffTarget>>,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn with_config<R>(app: &AppHandle, state: &AppState, f: impl FnOnce(&mut Config) -> R) -> R {
    let mut cfg = state.config.lock().unwrap();
    let r = f(&mut cfg);
    config::save(&cfg);
    let _ = app.emit("config-changed", cfg.clone());
    menu::refresh(app, &cfg);
    r
}

// ---------------------------------------------------------------- settings

#[tauri::command]
fn get_config(state: State<AppState>) -> Config {
    state.config.lock().unwrap().clone()
}

/// Changes apply immediately, without a Save button.
#[tauri::command]
fn set_config(app: AppHandle, state: State<AppState>, patch: serde_json::Value) -> Result<Config, String> {
    with_config(&app, &state, |cfg| {
        let mut v = serde_json::to_value(&*cfg).map_err(|e| e.to_string())?;
        if let (Some(obj), Some(p)) = (v.as_object_mut(), patch.as_object()) {
            for (k, val) in p {
                if k == "recent" || k == "repos" {
                    continue; // these have their own commands
                }
                obj.insert(k.clone(), val.clone());
            }
        }
        *cfg = serde_json::from_value(v).map_err(|e| e.to_string())?;
        Ok(cfg.clone())
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RecentEntry {
    #[serde(flatten)]
    repo: RecentRepo,
    exists: bool,
}

/// Recent repositories. A missing folder is not removed automatically – the UI greys it out.
#[tauri::command]
fn list_recent(state: State<AppState>) -> Vec<RecentEntry> {
    let recent = state.config.lock().unwrap().recent.clone();
    recent
        .into_iter()
        .map(|r| {
            let exists = Path::new(&r.path).is_dir();
            RecentEntry { repo: r, exists }
        })
        .collect()
}

#[tauri::command]
fn remove_recent(app: AppHandle, state: State<AppState>, path: String) {
    with_config(&app, &state, |cfg| cfg.recent.retain(|r| !config::same_path(&r.path, &path)));
}

/// Clears the recent list and returns the old contents (for Undo). Nothing is deleted from repositories.
#[tauri::command]
fn clear_recent(app: AppHandle, state: State<AppState>) -> Vec<RecentRepo> {
    with_config(&app, &state, |cfg| std::mem::take(&mut cfg.recent))
}

#[tauri::command]
fn restore_recent(app: AppHandle, state: State<AppState>, recent: Vec<RecentRepo>) {
    with_config(&app, &state, |cfg| {
        let mut merged = cfg.recent.clone();
        for r in recent {
            if !merged.iter().any(|m| config::same_path(&m.path, &r.path)) {
                merged.push(r);
            }
        }
        merged.sort_by(|a, b| b.opened.cmp(&a.opened));
        merged.truncate(config::MAX_RECENT);
        cfg.recent = merged;
    });
}

#[tauri::command]
fn set_repo_prefs(state: State<AppState>, root: String, prefs: RepoPrefs) {
    let mut cfg = state.config.lock().unwrap();
    cfg.repos.insert(root, prefs);
    config::save(&cfg);
}

// ---------------------------------------------------------------- repository

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Opened {
    generation: u64,
    refs: RepoRefs,
    prefs: RepoPrefs,
}

/// Opens a repository (or reloads the open one). Refs are returned right away; history
/// and the other info arrive as events from background threads.
#[tauri::command]
async fn open_repo(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<Opened, OpenError> {
    let (root, refs) = tauri::async_runtime::spawn_blocking(move || -> Result<(String, RepoRefs), OpenError> {
        let r = repo::open(Path::new(&path))?;
        let refs = repo::read_refs(&r).map_err(|e| OpenError::Corrupt(path.clone(), e.message().to_string()))?;
        Ok((refs.root.clone(), refs))
    })
    .await
    .map_err(|e| OpenError::Other(String::new(), e.to_string()))??;

    let head_branch = match &refs.head {
        Head::Branch { name, .. } => Some(name.clone()),
        Head::Detached { .. } => None,
    };
    let (page_size, prefs) = with_config(&app, &state, |cfg| {
        cfg.touch_recent(&root, &refs.name, head_branch, now_ms());
        (cfg.page_size.max(100), cfg.repos.get(&root).cloned().unwrap_or_default())
    });

    let new_session = session::start(&app, state.generation.clone(), root, refs.clone(), page_size);
    let generation = new_session.generation;
    let previous = state.session.lock().unwrap().replace(new_session).map(|s| s.root.clone());
    // Diff windows belong to the repository: another one closes them, a reload keeps them.
    if previous.as_deref() != Some(root_of(&state).as_str()) {
        close_diff_window(&app);
    }
    Ok(Opened { generation, refs, prefs })
}

/// The UI has registered its event listeners – start loading.
#[tauri::command]
fn start_loading(state: State<AppState>, generation: u64) {
    if let Some(s) = state.session.lock().unwrap().as_mut() {
        if s.generation == generation {
            s.start();
        }
    }
}

/// Next history page when scrolling to the end.
#[tauri::command]
fn load_more(state: State<AppState>, generation: u64) {
    let page = state.config.lock().unwrap().page_size.max(100);
    if let Some(s) = state.session.lock().unwrap().as_ref() {
        if s.generation == generation {
            s.request_more(page);
        }
    }
}

/// Cancel the running load (Cancel button in the overlay).
#[tauri::command]
fn cancel_loading(state: State<AppState>) {
    if let Some(s) = state.session.lock().unwrap().as_ref() {
        s.cancel();
    }
}

/// Close the repository → welcome screen. Saves the branch for the recent list.
#[tauri::command]
fn close_repo(app: AppHandle, state: State<AppState>) {
    let closed = state.session.lock().unwrap().take();
    close_diff_window(&app);
    state.generation.fetch_add(1, Ordering::SeqCst); // stops the background threads
    if let Some(s) = closed {
        let branch = Repository::open(&s.root).ok().and_then(|r| r.head().ok().and_then(|h| h.shorthand().map(str::to_string)));
        with_config(&app, &state, |cfg| cfg.set_recent_branch(&s.root, branch));
    }
}

fn current_root(state: &AppState) -> Result<(String, RepoRefs), String> {
    state
        .session
        .lock()
        .unwrap()
        .as_ref()
        .map(|s| (s.root.clone(), s.refs.clone()))
        .ok_or_else(|| "No repository is open.".to_string())
}

#[tauri::command]
async fn commit_detail(state: State<'_, AppState>, id: String) -> Result<CommitDetail, String> {
    let (root, refs) = current_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let r = Repository::open(&root).map_err(|e| e.message().to_string())?;
        fork_core::detail::commit_detail(&r, &refs, &id).map_err(|e| e.message().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Command palette: commits by ID prefix or message text, in the background.
/// A newer search cancels the running one.
#[tauri::command]
async fn search_commits(state: State<'_, AppState>, query: String, limit: usize) -> Result<Vec<ListCommit>, String> {
    let (root, refs) = current_root(&state)?;
    let search = state.search.clone();
    let me = search.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        let r = Repository::open(&root).map_err(|e| e.message().to_string())?;
        let cancelled = || search.load(Ordering::SeqCst) != me;
        fork_core::search::find_commits(&r, &refs, &query, limit.min(50), &cancelled).map_err(|e| e.message().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Unified diff of one file in a commit (the diff window); `full` keeps the unchanged lines too.
#[tauri::command]
async fn file_diff(state: State<'_, AppState>, id: String, path: String, old_path: Option<String>, full: bool) -> Result<fork_core::diff::FileDiff, String> {
    let (root, _) = current_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let r = Repository::open(&root).map_err(|e| e.message().to_string())?;
        fork_core::diff::file_diff(&r, &id, &path, old_path.as_deref(), full).map_err(|e| e.message().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------- branch and working copy (detail panel)

/// A focused branch: its relation to the base branch, the commits only it has and the
/// commit where it left the base.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BranchInfo {
    name: String,
    /// The branch it is measured against ("from dev"); None for main or without a common base.
    base: Option<String>,
    ahead: usize,
    behind: usize,
    /// Where the branch left its base; None without a base.
    fork_point: Option<String>,
    /// Commits only this branch has, newest first (at most UNIQUE_LIST).
    unique: Vec<ListCommit>,
    /// All of them (up to repo::MAX_UNIQUE), for the focus in the graph.
    unique_ids: Vec<String>,
}

const UNIQUE_LIST: usize = 200;

#[tauri::command]
async fn branch_info(state: State<'_, AppState>, name: String) -> Result<BranchInfo, String> {
    let (root, refs) = current_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let b = refs.branches.iter().find(|b| b.name == name).ok_or_else(|| format!("Branch {name} no longer exists."))?.clone();
        let r = Repository::open(&root).map_err(|e| e.message().to_string())?;
        // Only this branch and the candidate bases: the relation of one branch.
        let mut one = refs.clone();
        one.branches.retain(|x| x.name == b.name || matches!(x.kind, fork_core::model::BranchKind::Main | fork_core::model::BranchKind::Dev));
        let rel = repo::relations(&r, &one).into_iter().find(|x| x.name == b.name);
        let base = rel.as_ref().and_then(|x| x.base.clone());
        let base_tip = base.as_ref().and_then(|n| refs.branches.iter().find(|x| &x.name == n)).map(|x| x.tip.clone());
        let log = repo::branch_log(&r, &b.tip, base_tip.as_deref(), 0, 0).map_err(|e| e.message().to_string())?;
        let fork_point = match &base_tip {
            Some(t) => repo::fork_point(&r, &b.tip, t).map_err(|e| e.message().to_string())?,
            None => None,
        };
        let unique_ids = log.unique.iter().map(|c| c.id.clone()).collect();
        let mut unique = log.unique;
        unique.truncate(UNIQUE_LIST);
        Ok(BranchInfo {
            name: b.name,
            base,
            ahead: rel.as_ref().map_or(0, |x| x.ahead),
            behind: rel.as_ref().map_or(0, |x| x.behind),
            fork_point,
            unique,
            unique_ids,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Changed files in the working copy (read-only list, like `git status`).
#[tauri::command]
async fn working_status(state: State<'_, AppState>) -> Result<WorkingStatus, String> {
    let (root, _) = current_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let r = Repository::open(&root).map_err(|e| e.message().to_string())?;
        repo::working_status(&r, 500).map_err(|e| e.message().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------- app

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VersionInfo {
    version: String,
    os: String,
    arch: String,
    libgit2: String,
    git: Option<String>,
}

/// Async, so the lookups below never block the UI thread.
#[tauri::command]
async fn version_info(app: AppHandle) -> VersionInfo {
    let git = run_quiet("git", &["--version"]);
    VersionInfo {
        version: app.package_info().version.to_string(),
        os: os_description(),
        arch: std::env::consts::ARCH.to_string(),
        libgit2: fork_core::libgit2_version(),
        git,
    }
}

/// How long a helper program may take before About gives up on it.
const HELPER_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);

/// Runs a console program without a console window and returns its trimmed output, or None when it is
/// missing, fails, prints nothing or takes longer than HELPER_TIMEOUT. On Windows a console program
/// started from a GUI app without CREATE_NO_WINDOW gets a new console (or a terminal window), which
/// took over 5 s here.
fn run_quiet(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = std::process::Command::new(program);
    cmd.args(args).stdin(std::process::Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(cmd.output());
    });
    let out = rx.recv_timeout(HELPER_TIMEOUT).ok()?.ok()?;
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (out.status.success() && !s.is_empty()).then_some(s)
}

fn os_description() -> String {
    #[cfg(target_os = "macos")]
    {
        run_quiet("sw_vers", &["-productVersion"]).map(|v| format!("macOS {v}")).unwrap_or_else(|| "macOS".into())
    }
    #[cfg(target_os = "windows")]
    {
        run_quiet("cmd", &["/C", "ver"]).unwrap_or_else(|| "Windows".into())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        std::env::consts::OS.to_string()
    }
}

fn root_of(state: &State<'_, AppState>) -> String {
    state.session.lock().unwrap().as_ref().map(|s| s.root.clone()).unwrap_or_default()
}

/// A file of a commit shown in the diff window.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiffTarget {
    commit: String,
    path: String,
    /// Lane colour of the commit in the graph, for the dot in the window's header.
    color: u32,
}

/// Opens the diff window of a commit on one of its files: one non-modal window per commit;
/// when it is already open it switches to the file and comes to the front.
/// Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
async fn open_diff(app: AppHandle, state: State<'_, AppState>, commit: String, path: String, color: u32) -> Result<(), String> {
    let label = format!("diff-{}", &commit[..commit.len().min(16)]);
    let target = DiffTarget { commit, path, color };
    state.diff.lock().unwrap().insert(label.clone(), target.clone());
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.emit("diff-show", target);
        let _ = w.unminimize();
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    let b = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("diff.html".into()))
        .title("Fork")
        .inner_size(900.0, 700.0)
        .min_inner_size(520.0, 360.0)
        .visible(false);
    #[cfg(not(target_os = "macos"))]
    let b = b.decorations(false).shadow(true);
    #[cfg(target_os = "macos")]
    let b = b
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(18.0, 26.0));
    let w = b.build().map_err(|e| e.to_string())?;
    if let Some(main) = app.get_webview_window("main") {
        if let (Ok(pos), Ok(size)) = (main.outer_position(), main.outer_size()) {
            let scale = main.scale_factor().unwrap_or(1.0);
            let x = pos.x as f64 + (size.width as f64 - 900.0 * scale) / 2.0;
            let y = pos.y as f64 + (size.height as f64 - 700.0 * scale) / 3.0;
            let _ = w.set_position(tauri::PhysicalPosition::new(x.max(0.0) as i32, y.max(0.0) as i32));
        }
    }
    Ok(())
}

/// What a diff window should show (read once when it loads; later files arrive as events).
#[tauri::command]
fn diff_target(window: tauri::WebviewWindow, state: State<AppState>) -> Option<DiffTarget> {
    state.diff.lock().unwrap().get(window.label()).cloned()
}

/// Closes every diff window: they belong to the repository that was open.
fn close_diff_window(app: &AppHandle) {
    app.state::<AppState>().diff.lock().unwrap().clear();
    for (label, w) in app.webview_windows() {
        if label.starts_with("diff-") {
            let _ = w.close();
        }
    }
}

/// Settings: a separate modeless 820×600 window, single instance.
/// Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
async fn open_settings(app: AppHandle, section: Option<String>) -> Result<(), String> {
    show_settings(&app, section.as_deref()).map_err(|e| e.to_string())
}

pub(crate) fn show_settings(app: &AppHandle, section: Option<&str>) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("settings") {
        if let Some(s) = section {
            let _ = w.emit("settings-section", s);
        }
        w.unminimize()?;
        w.show()?;
        return w.set_focus();
    }
    let url = match section {
        Some(s) => format!("settings.html#{s}"),
        None => "settings.html".into(),
    };
    let lang = app.state::<AppState>().config.lock().unwrap().language.clone();
    let title = if lang == "en" { "Settings" } else { "Nastavení" };
    let b = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App(url.into()))
        .title(title)
        .inner_size(820.0, 600.0)
        .min_inner_size(640.0, 360.0)
        .resizable(cfg!(not(target_os = "macos")))
        .maximizable(false)
        .minimizable(false)
        .visible(false);
    #[cfg(target_os = "macos")]
    let b = b.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    let w = b.build()?;
    if let Some(main) = app.get_webview_window("main") {
        if let (Ok(pos), Ok(size)) = (main.outer_position(), main.outer_size()) {
            let scale = main.scale_factor().unwrap_or(1.0);
            let x = pos.x as f64 + (size.width as f64 - 820.0 * scale) / 2.0;
            let y = pos.y as f64 + (size.height as f64 - 600.0 * scale) / 3.0;
            let _ = w.set_position(tauri::PhysicalPosition::new(x.max(0.0) as i32, y.max(0.0) as i32));
        }
    }
    Ok(())
}

/// The main window has no title bar: the top row of its panels is the title bar.
/// Windows: no native frame, the page draws minimize/maximize/close (resize, snap
/// and the shadow stay native). macOS: the traffic lights float over the sidebar.
fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Fork")
        .inner_size(1440.0, 900.0)
        .min_inner_size(960.0, 600.0)
        .visible(false);
    #[cfg(not(target_os = "macos"))]
    let b = b.decorations(false).shadow(true);
    #[cfg(target_os = "macos")]
    let b = b
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(20.0, 22.0));
    let w = b.build()?;
    let _ = w.center();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cfg = config::load();
    let cwd = std::env::current_dir().unwrap_or_default();
    let start_path = launch::path_from_args(std::env::args(), &cwd);
    let app = tauri::Builder::default()
        // Must be the first plugin: a second launch hands its arguments to this instance and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            match launch::path_from_args(argv, std::path::Path::new(&cwd)) {
                Some(path) => launch::open_in_running(app, path),
                None => {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.unminimize();
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AppState {
            config: Mutex::new(cfg),
            session: Mutex::new(None),
            generation: Arc::new(AtomicU64::new(0)),
            search: Arc::new(AtomicU64::new(0)),
            diff: Mutex::new(Default::default()),
        })
        .manage(launch::StartPath(Mutex::new(start_path)))
        .manage(launch::UiReady::default())
        .invoke_handler(tauri::generate_handler![
            get_config,
            set_config,
            list_recent,
            remove_recent,
            clear_recent,
            restore_recent,
            set_repo_prefs,
            open_repo,
            start_loading,
            load_more,
            cancel_loading,
            close_repo,
            commit_detail,
            file_diff,
            search_commits,
            branch_info,
            working_status,
            version_info,
            open_settings,
            open_diff,
            diff_target,
            launch::take_start_path,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            create_main_window(&handle)?;
            let cfg = handle.state::<AppState>().config.lock().unwrap().clone();
            menu::install(&handle, &cfg)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window quits the app, Settings included.
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if window.label() == "main" {
                    let app = window.app_handle();
                    let state = app.state::<AppState>();
                    let closed = state.session.lock().unwrap().take();
                    if let Some(s) = closed {
                        let branch = Repository::open(&s.root).ok().and_then(|r| r.head().ok().and_then(|h| h.shorthand().map(str::to_string)));
                        let mut cfg = state.config.lock().unwrap();
                        cfg.set_recent_branch(&s.root, branch);
                        config::save(&cfg);
                    }
                    if let Some(w) = app.get_webview_window("settings") {
                        let _ = w.destroy();
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Fork");
    app.run(|_app, _event| {
        // macOS: `open -a Fork <folder>` and "Open With" deliver the folder as a file URL.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = &_event {
            if let Some(path) = urls.iter().find_map(|u| u.to_file_path().ok()) {
                launch::open_in_running(_app, path.to_string_lossy().into_owned());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_quiet_returns_output_or_none() {
        let t = std::time::Instant::now();
        assert_eq!(run_quiet("fork-no-such-program", &["--version"]), None);
        #[cfg(target_os = "windows")]
        assert!(run_quiet("cmd", &["/C", "echo", "hi"]).as_deref() == Some("hi"));
        #[cfg(not(target_os = "windows"))]
        assert!(run_quiet("echo", &["hi"]).as_deref() == Some("hi"));
        assert!(t.elapsed() < HELPER_TIMEOUT);
    }
}
