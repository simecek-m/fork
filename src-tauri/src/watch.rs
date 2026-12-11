//! Watching `.git` for changes made by other tools (git CLI, IDE, …).
//!
//! Only refs, HEAD, packed-refs and the index are of interest. Events are
//! debounced (500 ms) so a rebase or fetch produces one notification. Fork
//! itself never writes to the repository, so it cannot trigger the watcher.

use std::path::{Path, PathBuf};
use std::time::Duration;

use notify_debouncer_mini::notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};

/// What changed in `.git`.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Change {
    /// Branches, tags or HEAD moved: history and refs must be reloaded.
    pub refs: bool,
    /// Only the index changed: the uncommitted-changes count may differ.
    pub index: bool,
}

impl Change {
    pub fn any(self) -> bool {
        self.refs || self.index
    }
}

/// Classifies one changed path relative to the git directory.
pub fn classify(git_dir: &Path, path: &Path) -> Change {
    let Ok(rel) = path.strip_prefix(git_dir) else { return Change::default() };
    let rel = rel.to_string_lossy().replace('\\', "/");
    let rel = rel.strip_suffix(".lock").unwrap_or(&rel);
    match rel {
        "HEAD" | "packed-refs" | "FETCH_HEAD" | "ORIG_HEAD" => Change { refs: rel == "HEAD" || rel == "packed-refs", index: false },
        "index" => Change { refs: false, index: true },
        r if r.starts_with("refs/heads/") || r.starts_with("refs/tags/") || r == "refs/heads" || r == "refs/tags" => {
            Change { refs: true, index: false }
        }
        _ => Change::default(),
    }
}

/// Watches `git_dir`; dropping the value stops the watcher.
pub struct Watcher {
    _debouncer: Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>,
}

/// `git_dir` holds HEAD and the index; `common_dir` holds refs and packed-refs
/// (they differ only in a linked worktree).
pub fn start(git_dir: PathBuf, common_dir: PathBuf, on_change: impl Fn(Change) + Send + 'static) -> Option<Watcher> {
    let dirs = [git_dir.clone(), common_dir.clone()];
    let mut debouncer = new_debouncer(Duration::from_millis(500), move |res: DebounceEventResult| {
        let Ok(events) = res else { return };
        let mut c = Change::default();
        for e in events {
            let k = dirs.iter().map(|d| classify(d, &e.path)).find(|k| k.any()).unwrap_or_default();
            c.refs |= k.refs;
            c.index |= k.index;
        }
        if c.any() {
            on_change(c);
        }
    })
    .ok()?;
    let w = debouncer.watcher();
    w.watch(&git_dir, RecursiveMode::NonRecursive).ok()?;
    if common_dir != git_dir {
        let _ = w.watch(&common_dir, RecursiveMode::NonRecursive);
    }
    for sub in ["refs/heads", "refs/tags"] {
        let p = common_dir.join(sub);
        if p.is_dir() {
            let _ = w.watch(&p, RecursiveMode::Recursive);
        }
    }
    Some(Watcher { _debouncer: debouncer })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_paths() {
        let g = Path::new("/r/.git");
        assert_eq!(classify(g, Path::new("/r/.git/HEAD")), Change { refs: true, index: false });
        assert_eq!(classify(g, Path::new("/r/.git/refs/heads/feature/x")), Change { refs: true, index: false });
        assert_eq!(classify(g, Path::new("/r/.git/refs/tags/v1.lock")), Change { refs: true, index: false });
        assert_eq!(classify(g, Path::new("/r/.git/packed-refs")), Change { refs: true, index: false });
        assert_eq!(classify(g, Path::new("/r/.git/index")), Change { refs: false, index: true });
        assert!(!classify(g, Path::new("/r/.git/objects/ab/cdef")).any());
        assert!(!classify(g, Path::new("/r/.git/FETCH_HEAD")).any());
        assert!(!classify(g, Path::new("/elsewhere/HEAD")).any());
    }
}
