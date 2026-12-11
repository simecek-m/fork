//! On-disk cache of computed history rows (commits + graph lanes).
//!
//! One file per repository (named by a hash of its root path), holding the rows
//! loaded so far. The file is only used when its key matches: a hash of every
//! ref tip, HEAD, the page size and the format version, so any moved branch or
//! tag invalidates it. The total size of the cache folder is capped; the least
//! recently used files are removed first.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::model::{GraphRow, Head, RepoRefs};

/// Bump when the stored layout or the graph algorithm changes.
pub const FORMAT_VERSION: u32 = 1;
/// At most this many rows are stored per repository.
pub const MAX_ROWS: usize = 20_000;
/// Total size limit of the cache folder.
pub const MAX_TOTAL_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub version: u32,
    pub key: u64,
    pub root: String,
    pub rows: Vec<GraphRow>,
    /// Colors of all lane instances used by `rows`.
    pub lane_colors: Vec<(u32, u16)>,
    /// `rows` is the whole history.
    pub done: bool,
}

/// FNV-1a, stable across builds (unlike `DefaultHasher`).
struct Fnv(u64);
impl Fnv {
    fn new() -> Self {
        Fnv(0xcbf2_9ce4_8422_2325)
    }
    fn add(&mut self, bytes: &[u8]) -> &mut Self {
        for b in bytes {
            self.0 ^= *b as u64;
            self.0 = self.0.wrapping_mul(0x0000_0100_0000_01b3);
        }
        // Separator, so ("ab", "c") and ("a", "bc") differ.
        self.0 ^= 0xff;
        self.0 = self.0.wrapping_mul(0x0000_0100_0000_01b3);
        self
    }
}

/// Cache key: every ref tip, HEAD, the page size and the format version.
pub fn key(refs: &RepoRefs, page_size: usize) -> u64 {
    let mut h = Fnv::new();
    h.add(&FORMAT_VERSION.to_le_bytes()).add(&(page_size as u64).to_le_bytes());
    match &refs.head {
        Head::Branch { name, target } => h.add(b"branch").add(name.as_bytes()).add(target.as_deref().unwrap_or("").as_bytes()),
        Head::Detached { target } => h.add(b"detached").add(target.as_bytes()),
    };
    for b in &refs.branches {
        h.add(b"b").add(b.name.as_bytes()).add(b.tip.as_bytes()).add(&b.color.to_le_bytes()).add(&[b.is_head as u8]);
    }
    for t in &refs.tags {
        h.add(b"t").add(t.name.as_bytes()).add(t.target.as_bytes());
    }
    h.0
}

fn file_for(dir: &Path, root: &str) -> PathBuf {
    let normalized = if cfg!(windows) { root.to_lowercase() } else { root.to_string() };
    let mut h = Fnv::new();
    h.add(normalized.as_bytes());
    dir.join(format!("{:016x}.json", h.0))
}

/// Cached rows for `root`, if the stored key matches `key`.
pub fn load(dir: &Path, root: &str, key: u64) -> Option<Entry> {
    let path = file_for(dir, root);
    let data = fs::read(&path).ok()?;
    let entry: Entry = serde_json::from_slice(&data).ok()?;
    if entry.version != FORMAT_VERSION || entry.key != key || entry.root != root {
        return None;
    }
    // Mark as recently used for the size limit.
    if let Ok(f) = fs::File::options().write(true).open(&path) {
        let _ = f.set_modified(SystemTime::now());
    }
    Some(entry)
}

/// Stores the rows (at most [`MAX_ROWS`]) and trims the folder to [`MAX_TOTAL_BYTES`].
pub fn store(dir: &Path, entry: &Entry) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let path = file_for(dir, &entry.root);
    let tmp = path.with_extension("json.tmp");
    let data = if entry.rows.len() > MAX_ROWS {
        let mut e = entry.clone();
        e.rows.truncate(MAX_ROWS);
        e.done = false;
        serde_json::to_vec(&e)
    } else {
        serde_json::to_vec(entry)
    }
    .map_err(std::io::Error::other)?;
    fs::write(&tmp, data)?;
    fs::rename(&tmp, &path)?;
    prune(dir, MAX_TOTAL_BYTES, &path);
    Ok(())
}

/// Removes the least recently used files until the folder fits in `max` bytes.
/// `keep` (the file just written) is never removed.
pub fn prune(dir: &Path, max: u64, keep: &Path) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut files: Vec<(SystemTime, u64, PathBuf)> = rd
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            m.is_file().then(|| (m.modified().unwrap_or(SystemTime::UNIX_EPOCH), m.len(), e.path()))
        })
        .collect();
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    files.sort_by_key(|f| f.0);
    for (_, len, path) in files {
        if total <= max {
            break;
        }
        if path == keep {
            continue;
        }
        if fs::remove_file(&path).is_ok() {
            total -= len;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Branch, BranchKind, Tag};

    fn refs() -> RepoRefs {
        RepoRefs {
            root: "/r".into(),
            name: "r".into(),
            head: Head::Branch { name: "main".into(), target: Some("a".repeat(40)) },
            branches: vec![Branch { name: "main".into(), tip: "a".repeat(40), kind: BranchKind::Main, is_head: true, color: 0 }],
            tags: vec![Tag { name: "v1".into(), target: "b".repeat(40) }],
        }
    }

    fn entry(key: u64, rows: usize) -> Entry {
        let row = |i: usize| GraphRow {
            index: i,
            id: format!("{i:040}"),
            short: format!("{i:07}"),
            subject: "s".into(),
            author: "a".into(),
            time: 0,
            parents: vec![],
            column: 0,
            lane: 0,
            segments: vec![],
            width: 1,
            refs: vec![],
        };
        Entry { version: FORMAT_VERSION, key, root: "/r".into(), rows: (0..rows).map(row).collect(), lane_colors: vec![(0, 0)], done: true }
    }

    #[test]
    fn key_changes_with_any_ref_and_page_size() {
        let base = key(&refs(), 2000);
        assert_eq!(base, key(&refs(), 2000));
        assert_ne!(base, key(&refs(), 1000));
        let mut moved = refs();
        moved.branches[0].tip = "c".repeat(40);
        assert_ne!(base, key(&moved, 2000));
        let mut tagged = refs();
        tagged.tags.push(Tag { name: "v2".into(), target: "a".repeat(40) });
        assert_ne!(base, key(&tagged, 2000));
        let mut detached = refs();
        detached.head = Head::Detached { target: "a".repeat(40) };
        assert_ne!(base, key(&detached, 2000));
    }

    #[test]
    fn store_and_load_round_trip_and_invalidate() {
        let dir = tempfile::tempdir().unwrap();
        store(dir.path(), &entry(42, 3)).unwrap();
        let e = load(dir.path(), "/r", 42).unwrap();
        assert_eq!(e.rows.len(), 3);
        assert_eq!(e.rows[2].id, format!("{:040}", 2));
        assert!(load(dir.path(), "/r", 43).is_none(), "different key");
        assert!(load(dir.path(), "/other", 42).is_none(), "different repository");
    }

    #[test]
    fn long_history_is_capped() {
        let dir = tempfile::tempdir().unwrap();
        store(dir.path(), &entry(1, MAX_ROWS + 5)).unwrap();
        let e = load(dir.path(), "/r", 1).unwrap();
        assert_eq!(e.rows.len(), MAX_ROWS);
        assert!(!e.done);
    }

    #[test]
    fn prune_removes_least_recently_used() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("old.json");
        let new = dir.path().join("new.json");
        fs::write(&old, vec![0u8; 600]).unwrap();
        fs::write(&new, vec![0u8; 600]).unwrap();
        let past = SystemTime::now() - std::time::Duration::from_secs(3600);
        fs::File::options().write(true).open(&old).unwrap().set_modified(past).unwrap();
        prune(dir.path(), 1000, &new);
        assert!(!old.exists());
        assert!(new.exists());
    }
}
