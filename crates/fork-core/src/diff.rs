//! Unified diff of one file in a commit, against the first parent
//! (against an empty tree for the root commit). Read-only.

use git2::{DiffFindOptions, DiffOptions, Oid, Patch, Repository};
use serde::Serialize;

/// Diffs longer than this are cut off (the UI says so).
pub const MAX_LINES: usize = 5000;
/// The same limit for the whole-file view, which also carries every unchanged line.
pub const MAX_FULL_LINES: usize = 20_000;
/// Files bigger than this (either side) are not diffed: "diff too large".
pub const MAX_BYTES: u64 = 4 * 1024 * 1024;
/// Very long lines (minified files) are shortened to this many characters.
pub const MAX_LINE_CHARS: usize = 2000;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    /// '+' added, '-' removed, ' ' context, '\\' "no newline at end of file"
    pub kind: char,
    pub old_no: Option<u32>,
    pub new_no: Option<u32>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    /// "@@ -12,7 +12,9 @@ fn name()"
    pub header: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub binary: bool,
    /// One side is bigger than [`MAX_BYTES`]; no hunks are returned.
    pub too_large: bool,
    /// The diff had more than [`MAX_LINES`] lines and was cut off.
    pub truncated: bool,
    /// Total number of diff lines (before truncation).
    pub total_lines: usize,
    pub hunks: Vec<Hunk>,
}

/// Diff of `path` (and `old_path` for a rename) in commit `id`. With `full` the diff keeps
/// every unchanged line too, so it comes as one hunk spanning the whole file.
pub fn file_diff(repo: &Repository, id: &str, path: &str, old_path: Option<&str>, full: bool) -> Result<FileDiff, git2::Error> {
    let c = repo.find_commit(Oid::from_str(id)?)?;
    let tree = c.tree()?;
    let parent_tree = match c.parent(0) {
        Ok(p) => Some(p.tree()?),
        Err(_) => None,
    };
    let context = if full { whole_file_context(repo, &tree, parent_tree.as_ref(), path, old_path) } else { 3 };
    let max_lines = if full { MAX_FULL_LINES } else { MAX_LINES };
    let mut opts = DiffOptions::new();
    opts.ignore_submodules(true).context_lines(context).disable_pathspec_match(true).pathspec(path);
    if let Some(old) = old_path {
        opts.pathspec(old);
    }
    let mut diff = repo.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut opts))?;
    if old_path.is_some() {
        let mut find = DiffFindOptions::new();
        find.renames(true).copies(false);
        diff.find_similar(Some(&mut find))?;
    }

    let mut out = FileDiff { path: path.to_string(), binary: false, too_large: false, truncated: false, total_lines: 0, hunks: Vec::new() };
    let Some(idx) = diff.deltas().position(|d| d.new_file().path().or(d.old_file().path()).map(|p| p.to_string_lossy().replace('\\', "/")) == Some(path.to_string())) else {
        return Ok(out);
    };
    let delta = diff.get_delta(idx).expect("delta exists");
    let size = |f: git2::DiffFile| if f.id().is_zero() { 0 } else { repo.find_blob(f.id()).map(|b| b.size() as u64).unwrap_or(0) };
    if size(delta.old_file()) > MAX_BYTES || size(delta.new_file()) > MAX_BYTES {
        out.too_large = true;
        return Ok(out);
    }
    let Some(patch) = Patch::from_diff(&diff, idx)? else {
        out.binary = true;
        return Ok(out);
    };
    if patch.delta().flags().is_binary() {
        out.binary = true;
        return Ok(out);
    }
    let mut emitted = 0;
    for h in 0..patch.num_hunks() {
        let (hunk, n) = patch.hunk(h)?;
        out.total_lines += n;
        if emitted >= max_lines {
            out.truncated = true;
            continue;
        }
        let header = String::from_utf8_lossy(hunk.header()).trim_end().to_string();
        let mut lines = Vec::with_capacity(n.min(max_lines - emitted));
        for l in 0..n {
            if emitted >= max_lines {
                out.truncated = true;
                break;
            }
            let line = patch.line_in_hunk(h, l)?;
            // '=', '>' and '<' are libgit2's "no newline at end of file" markers.
            let kind = match line.origin() {
                '+' => '+',
                '-' => '-',
                ' ' => ' ',
                _ => '\\',
            };
            let mut text = String::from_utf8_lossy(line.content()).trim_end_matches(['\n', '\r']).to_string();
            if kind == '\\' {
                text = text.trim().trim_start_matches('\\').trim().to_string();
            }
            if text.chars().count() > MAX_LINE_CHARS {
                text = text.chars().take(MAX_LINE_CHARS).collect::<String>() + "…";
            }
            lines.push(DiffLine { kind, old_no: line.old_lineno(), new_no: line.new_lineno(), text });
            emitted += 1;
        }
        out.hunks.push(Hunk { header, lines });
    }
    Ok(out)
}

/// Context lines that reach from any change to both ends of the file: one more than the
/// longer side has lines. Sides over [`MAX_BYTES`] are not diffed, so the count stays small.
fn whole_file_context(repo: &Repository, tree: &git2::Tree, parent: Option<&git2::Tree>, path: &str, old_path: Option<&str>) -> u32 {
    let lines = |t: Option<&git2::Tree>, p: &str| -> usize {
        t.and_then(|t| t.get_path(std::path::Path::new(p)).ok())
            .and_then(|e| repo.find_blob(e.id()).ok())
            .filter(|b| b.size() as u64 <= MAX_BYTES)
            .map(|b| b.content().iter().filter(|&&c| c == b'\n').count() + 1)
            .unwrap_or(0)
    };
    let longest = lines(Some(tree), path).max(lines(parent, old_path.unwrap_or(path)));
    u32::try_from(longest + 1).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use git2::{Signature, Time};
    use std::path::Path;

    /// Commits the given files (path, content) on top of HEAD and returns the commit ID.
    fn commit(repo: &Repository, files: &[(&str, Option<&[u8]>)], msg: &str) -> String {
        let root = repo.workdir().unwrap().to_path_buf();
        let mut index = repo.index().unwrap();
        for (path, content) in files {
            match content {
                Some(c) => {
                    let p = root.join(path);
                    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
                    std::fs::write(&p, c).unwrap();
                    index.add_path(Path::new(path)).unwrap();
                }
                None => {
                    std::fs::remove_file(root.join(path)).unwrap();
                    index.remove_path(Path::new(path)).unwrap();
                }
            }
        }
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = Signature::new("Test", "t@example.com", &Time::new(1_700_000_000, 0)).unwrap();
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("HEAD"), &sig, &sig, msg, &tree, &parents).unwrap().to_string()
    }

    fn repo() -> (tempfile::TempDir, Repository) {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::init(dir.path()).unwrap();
        (dir, repo)
    }

    #[test]
    fn root_commit_is_all_additions() {
        let (_d, r) = repo();
        let id = commit(&r, &[("a.txt", Some(b"one\ntwo\n"))], "init");
        let d = file_diff(&r, &id, "a.txt", None, false).unwrap();
        assert!(!d.binary && !d.truncated);
        let lines: Vec<_> = d.hunks.iter().flat_map(|h| &h.lines).collect();
        assert_eq!(lines.len(), 2);
        assert!(lines.iter().all(|l| l.kind == '+' && l.old_no.is_none()));
        assert_eq!(lines[1].new_no, Some(2));
        assert_eq!(lines[1].text, "two");
    }

    #[test]
    fn modification_has_hunk_header_and_line_numbers() {
        let (_d, r) = repo();
        let body: String = (1..=20).map(|i| format!("line {i}\n")).collect();
        commit(&r, &[("a.txt", Some(body.as_bytes()))], "init");
        let changed = body.replace("line 10\n", "line ten\n");
        let id = commit(&r, &[("a.txt", Some(changed.as_bytes()))], "change");
        let d = file_diff(&r, &id, "a.txt", None, false).unwrap();
        assert_eq!(d.hunks.len(), 1);
        assert!(d.hunks[0].header.starts_with("@@ -7,7 +7,7 @@"));
        let del = d.hunks[0].lines.iter().find(|l| l.kind == '-').unwrap();
        let add = d.hunks[0].lines.iter().find(|l| l.kind == '+').unwrap();
        assert_eq!((del.old_no, del.text.as_str()), (Some(10), "line 10"));
        assert_eq!((add.new_no, add.text.as_str()), (Some(10), "line ten"));
    }

    #[test]
    fn deleted_file_and_missing_newline() {
        let (_d, r) = repo();
        commit(&r, &[("a.txt", Some(b"x\ny"))], "init");
        let id = commit(&r, &[("a.txt", None)], "delete");
        let d = file_diff(&r, &id, "a.txt", None, false).unwrap();
        let lines: Vec<_> = d.hunks.iter().flat_map(|h| &h.lines).collect();
        assert!(lines.iter().filter(|l| l.kind != '\\').all(|l| l.kind == '-'), "{lines:?}");
        assert!(lines.iter().any(|l| l.kind == '\\'));
    }

    #[test]
    fn binary_file_is_flagged() {
        let (_d, r) = repo();
        let id = commit(&r, &[("img.bin", Some(&[0u8, 159, 146, 150, 0, 1, 2][..]))], "bin");
        let d = file_diff(&r, &id, "img.bin", None, false).unwrap();
        assert!(d.binary);
        assert!(d.hunks.is_empty());
    }

    #[test]
    fn long_diff_is_truncated() {
        let (_d, r) = repo();
        let big: String = (0..MAX_LINES + 300).map(|i| format!("{i}\n")).collect();
        let id = commit(&r, &[("big.txt", Some(big.as_bytes()))], "big");
        let d = file_diff(&r, &id, "big.txt", None, false).unwrap();
        assert!(d.truncated);
        assert_eq!(d.total_lines, MAX_LINES + 300);
        assert_eq!(d.hunks.iter().map(|h| h.lines.len()).sum::<usize>(), MAX_LINES);
    }

    #[test]
    fn rename_is_diffed_against_old_path() {
        let (_d, r) = repo();
        let body: String = (1..=30).map(|i| format!("row {i}\n")).collect();
        commit(&r, &[("old.txt", Some(body.as_bytes()))], "init");
        let edited = body.replace("row 5\n", "row five\n");
        let id = commit(&r, &[("old.txt", None), ("new.txt", Some(edited.as_bytes()))], "rename");
        let d = file_diff(&r, &id, "new.txt", Some("old.txt"), false).unwrap();
        let lines: Vec<_> = d.hunks.iter().flat_map(|h| &h.lines).collect();
        assert_eq!(lines.iter().filter(|l| l.kind == '+').count(), 1);
        assert_eq!(lines.iter().filter(|l| l.kind == '-').count(), 1);
    }

    #[test]
    fn full_view_keeps_every_line_in_one_hunk() {
        let (_d, r) = repo();
        let body: String = (1..=40).map(|i| format!("line {i}\n")).collect();
        commit(&r, &[("a.txt", Some(body.as_bytes()))], "init");
        let changed = body.replace("line 3\n", "line three\n").replace("line 35\n", "");
        let id = commit(&r, &[("a.txt", Some(changed.as_bytes()))], "change");
        assert_eq!(file_diff(&r, &id, "a.txt", None, false).unwrap().hunks.len(), 2);
        let d = file_diff(&r, &id, "a.txt", None, true).unwrap();
        assert_eq!(d.hunks.len(), 1);
        let lines = &d.hunks[0].lines;
        assert_eq!(lines.iter().filter(|l| l.kind != '+').count(), 40);
        assert_eq!(lines.iter().filter(|l| l.kind != '-').count(), 39);
        assert_eq!((lines[0].old_no, lines[0].text.as_str()), (Some(1), "line 1"));
        assert_eq!(lines.last().unwrap().text, "line 40");
    }

    #[test]
    fn full_view_of_a_renamed_file() {
        let (_d, r) = repo();
        let body: String = (1..=30).map(|i| format!("row {i}\n")).collect();
        commit(&r, &[("old.txt", Some(body.as_bytes()))], "init");
        let edited = body.replace("row 5\n", "row five\n");
        let id = commit(&r, &[("old.txt", None), ("new.txt", Some(edited.as_bytes()))], "rename");
        let d = file_diff(&r, &id, "new.txt", Some("old.txt"), true).unwrap();
        assert_eq!(d.hunks.len(), 1);
        assert_eq!(d.hunks[0].lines.iter().filter(|l| l.kind == ' ').count(), 29);
    }

    #[test]
    fn unknown_path_gives_empty_diff() {
        let (_d, r) = repo();
        let id = commit(&r, &[("a.txt", Some(b"a\n"))], "init");
        let d = file_diff(&r, &id, "nope.txt", None, false).unwrap();
        assert!(d.hunks.is_empty() && !d.binary);
    }
}
