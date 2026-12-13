//! User settings and the list of recent repositories.
//!
//! Stored in `config.json` in the app's user config folder:
//! Windows `%APPDATA%\cz.fork.app`, macOS `~/Library/Application Support/cz.fork.app`.

use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

pub const MAX_RECENT: usize = 10;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    /// "dark" | "light" | "system"
    pub theme: String,
    /// "small" | "medium" | "large"
    pub text_size: String,
    /// "compact" (32 px) | "regular" (40 px)
    pub density: String,
    /// "cs" | "en"
    pub language: String,
    /// "system" | "cs" | "iso" | "us"
    pub date_format: String,
    /// History page size (number of commits).
    pub page_size: usize,
    /// "last" | "welcome"
    pub on_startup: String,
    pub recent: Vec<RecentRepo>,
    /// Command palette: IDs of the most recently used commands (newest first, max 3).
    pub recent_commands: Vec<String>,
    /// Saved values per repository (key = root path).
    pub repos: HashMap<String, RepoPrefs>,
    /// Main window panel widths in px (the same for every repository); None = default.
    pub sidebar_width: Option<f64>,
    pub detail_width: Option<f64>,
    /// The detail panel is hidden and the history takes its place.
    pub detail_collapsed: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            theme: "dark".into(),
            text_size: "medium".into(),
            density: "regular".into(),
            language: "cs".into(),
            date_format: "system".into(),
            page_size: 2000,
            on_startup: "last".into(),
            recent: Vec::new(),
            recent_commands: Vec::new(),
            repos: HashMap::new(),
            sidebar_width: None,
            detail_width: None,
            detail_collapsed: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecentRepo {
    pub path: String,
    pub name: String,
    /// Branch when the repository was last closed.
    pub branch: Option<String>,
    /// Last opened, ms since the epoch.
    pub opened: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RepoPrefs {
    /// Sidebar width saved by older versions; only read as the starting value of
    /// `Config::sidebar_width`.
    pub side_width: Option<f64>,
    /// Widths of the Author, ID and Date columns of the history graph.
    pub author_width: Option<f64>,
    pub id_width: Option<f64>,
    pub date_width: Option<f64>,
    /// Sidebar sections the user folded away.
    pub branches_collapsed: bool,
    pub tags_collapsed: bool,
}

pub fn config_path() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(std::env::temp_dir);
    base.join("cz.fork.app").join("config.json")
}

pub fn load() -> Config {
    let path = config_path();
    match std::fs::read_to_string(&path) {
        Ok(s) => serde_json::from_str(&s).unwrap_or_default(),
        Err(_) => Config::default(),
    }
}

pub fn save(cfg: &Config) {
    let path = config_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string_pretty(cfg) {
        // Write via a temporary file so a crash can't corrupt the config.
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

impl Config {
    pub fn touch_recent(&mut self, path: &str, name: &str, branch: Option<String>, now: i64) {
        let prev_branch = self.recent.iter().find(|r| same_path(&r.path, path)).and_then(|r| r.branch.clone());
        self.recent.retain(|r| !same_path(&r.path, path));
        self.recent.insert(0, RecentRepo { path: path.into(), name: name.into(), branch: branch.or(prev_branch), opened: now });
        self.recent.truncate(MAX_RECENT);
    }

    pub fn set_recent_branch(&mut self, path: &str, branch: Option<String>) {
        if let Some(r) = self.recent.iter_mut().find(|r| same_path(&r.path, path)) {
            r.branch = branch;
        }
    }
}

pub fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}
