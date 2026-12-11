//! Opening a repository from the command line or from the OS.
//!
//! `fork <path>` opens that folder. A second launch does not start another
//! instance: the single-instance plugin hands its arguments to the running app,
//! which opens the folder in the existing window. On macOS, `open -a Fork <path>`
//! and "Open With" arrive as an `Opened` run event instead of arguments.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};

/// Path passed at startup, picked up by the UI once it is ready.
#[derive(Default)]
pub struct StartPath(pub Mutex<Option<String>>);

/// The first argument that is not a flag, made absolute against `cwd`.
pub fn path_from_args<I: IntoIterator<Item = String>>(args: I, cwd: &Path) -> Option<String> {
    let arg = args.into_iter().skip(1).find(|a| !a.is_empty() && !a.starts_with('-'))?;
    Some(absolute(Path::new(&arg), cwd).to_string_lossy().into_owned())
}

fn absolute(p: &Path, cwd: &Path) -> PathBuf {
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::path::absolute(cwd.join(p)).unwrap_or_else(|_| cwd.join(p))
    }
}

/// Opens `path` in the running window, or keeps it for the UI if it is not ready yet.
pub fn open_in_running(app: &AppHandle, path: String) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    let ready = app.state::<UiReady>().0.lock().map(|r| *r).unwrap_or(false);
    if ready {
        let _ = app.emit_to("main", "open-path", path);
    } else if let Ok(mut slot) = app.state::<StartPath>().0.lock() {
        *slot = Some(path);
    }
}

/// Set once the main window has asked for the start path; later paths go as events.
#[derive(Default)]
pub struct UiReady(pub Mutex<bool>);

/// Called by the UI at startup: returns the command-line path (once).
#[tauri::command]
pub fn take_start_path(start: tauri::State<StartPath>, ready: tauri::State<UiReady>) -> Option<String> {
    if let Ok(mut r) = ready.0.lock() {
        *r = true;
    }
    start.0.lock().ok().and_then(|mut s| s.take())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_first_non_flag_argument() {
        let cwd = std::env::temp_dir();
        let args = ["fork", "--flag", "repo"].map(String::from);
        let p = path_from_args(args, &cwd).unwrap();
        assert!(Path::new(&p).is_absolute());
        assert!(p.ends_with("repo"));
        assert_eq!(path_from_args(["fork"].map(String::from), &cwd), None);
    }

    #[test]
    fn keeps_absolute_paths() {
        let cwd = std::env::temp_dir();
        let abs = cwd.join("x").to_string_lossy().into_owned();
        assert_eq!(path_from_args(["fork".to_string(), abs.clone()], Path::new("/elsewhere")), Some(abs));
    }
}
