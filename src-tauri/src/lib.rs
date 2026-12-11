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
use fork_core::model::{BranchLog, CommitDetail, Head, ListCommit, RepoRefs};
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
    *state.session.lock().unwrap() = Some(new_session);
    // Branch windows refresh on this event, or close themselves when another repository opened.
    let _ = app.emit("repo-changed", refs.root.clone());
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
    state.generation.fetch_add(1, Ordering::SeqCst); // stops the background threads
    if let Some(s) = closed {
        let branch = Repository::open(&s.root).ok().and_then(|r| r.head().ok().and_then(|h| h.shorthand().map(str::to_string)));
        with_config(&app, &state, |cfg| cfg.set_recent_branch(&s.root, branch));
    }
    // Branch windows close themselves on this event (destroying them from a command can deadlock on Windows).
    let _ = app.emit("repo-changed", "");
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
async fn branch_commits(state: State<'_, AppState>, tip: String, skip: usize, limit: usize) -> Result<Vec<ListCommit>, String> {
    let (root, _) = current_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let r = Repository::open(&root).map_err(|e| e.message().to_string())?;
        repo::branch_commits(&r, &tip, skip, limit).map_err(|e| e.message().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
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

/// Unified diff of one file in a commit (expanded inline in the detail).
#[tauri::command]
async fn file_diff(state: State<'_, AppState>, id: String, path: String, old_path: Option<String>) -> Result<fork_core::diff::FileDiff, String> {
    let (root, _) = current_root(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let r = Repository::open(&root).map_err(|e| e.message().to_string())?;
        fork_core::diff::file_diff(&r, &id, &path, old_path.as_deref()).map_err(|e| e.message().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------- branch windows

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BranchView {
    name: String,
    color: u16,
    is_head: bool,
    /// The branch it is measured against ("from dev"); None for main or without a common base.
    base: Option<String>,
    ahead: usize,
    behind: usize,
    /// All commits reachable from the branch.
    total: usize,
    root: String,
    log: BranchLog,
}

/// Commits of one branch for its window. `skip` pages through the shared commits;
/// the header values and the unique commits come with the first page.
#[tauri::command]
async fn branch_view(state: State<'_, AppState>, name: String, skip: usize, limit: usize) -> Result<BranchView, String> {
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
        let log = repo::branch_log(&r, &b.tip, base_tip.as_deref(), skip, limit).map_err(|e| e.message().to_string())?;
        let total = match (skip, fork_core::git2::Oid::from_str(&b.tip)) {
            (0, Ok(tip)) => repo::count_reachable(&r, tip, &|| false).unwrap_or(0),
            _ => 0,
        };
        Ok(BranchView {
            name: b.name,
            color: b.color,
            is_head: b.is_head,
            base,
            ahead: rel.as_ref().map_or(0, |x| x.ahead),
            behind: rel.as_ref().map_or(0, |x| x.behind),
            total,
            root,
            log,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Window label for a branch: one window per branch name.
fn branch_label(name: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in name.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("branch-{h:016x}")
}

/// "Open commits in new window": a non-modal 760×640 window per branch; an open one is focused.
#[tauri::command]
async fn open_branch_window(app: AppHandle, name: String) -> Result<(), String> {
    let label = branch_label(&name);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    // The branch name goes in as a script value: a URL fragment does not survive WebviewUrl::App.
    let init = format!("window.__FORK_BRANCH__ = {};", serde_json::to_string(&name).map_err(|e| e.to_string())?);
    let b = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("branch.html".into()))
        .initialization_script(&init)
        .title("Fork")
        .inner_size(760.0, 640.0)
        .min_inner_size(520.0, 320.0)
        .visible(false);
    #[cfg(target_os = "macos")]
    let b = b.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    let w = b.build().map_err(|e| e.to_string())?;
    // Cascade a little from the main window so several branch windows don't stack exactly.
    if let Some(main) = app.get_webview_window("main") {
        if let Ok(pos) = main.outer_position() {
            let n = app.webview_windows().keys().filter(|l| l.starts_with("branch-")).count() as i32;
            let scale = main.scale_factor().unwrap_or(1.0);
            let step = (28.0 * scale) as i32;
            let _ = w.set_position(tauri::PhysicalPosition::new(pos.x + (120.0 * scale) as i32 + n * step, pos.y + (80.0 * scale) as i32 + n * step));
        }
    }
    Ok(())
}

/// A commit picked in a branch window opens in the main window.
#[tauri::command]
fn show_commit(app: AppHandle, id: String) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = w.emit_to("main", "show-commit", id);
    }
}

/// Only from the main thread (the main window's close handler).
fn close_branch_windows(app: &AppHandle) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("branch-") {
            let _ = w.destroy();
        }
    }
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

#[tauri::command]
fn version_info(app: AppHandle) -> VersionInfo {
    let git = std::process::Command::new("git")
        .arg("--version")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    VersionInfo {
        version: app.package_info().version.to_string(),
        os: os_description(),
        arch: std::env::consts::ARCH.to_string(),
        libgit2: fork_core::libgit2_version(),
        git,
    }
}

fn os_description() -> String {
    #[cfg(target_os = "macos")]
    {
        if let Ok(o) = std::process::Command::new("sw_vers").arg("-productVersion").output() {
            return format!("macOS {}", String::from_utf8_lossy(&o.stdout).trim());
        }
        "macOS".into()
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(o) = std::process::Command::new("cmd").args(["/C", "ver"]).creation_flags(CREATE_NO_WINDOW).output() {
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if !s.is_empty() {
                return s;
            }
        }
        "Windows".into()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        std::env::consts::OS.to_string()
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

fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    let b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Fork")
        .inner_size(1440.0, 900.0)
        .min_inner_size(960.0, 600.0)
        .visible(false);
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
        .manage(AppState { config: Mutex::new(cfg), session: Mutex::new(None), generation: Arc::new(AtomicU64::new(0)), search: Arc::new(AtomicU64::new(0)) })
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
            branch_commits,
            commit_detail,
            file_diff,
            search_commits,
            branch_view,
            open_branch_window,
            show_commit,
            version_info,
            open_settings,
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
                    close_branch_windows(app);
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
    #[test]
    fn branch_window_labels_are_valid_and_stable() {
        let a = super::branch_label("feature/login.v2");
        assert_eq!(a, super::branch_label("feature/login.v2"));
        assert_ne!(a, super::branch_label("feature/login"));
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    }
}
