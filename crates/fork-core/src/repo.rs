//! Opening a repository and reading refs. Everything is read-only – no function here
//! modifies the repository (no checkout, fetch or index writes).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use git2::{BranchType, ErrorClass, ErrorCode, Oid, Repository, RepositoryOpenFlags, Sort, StatusOptions};

use crate::error::OpenError;
use crate::graph::{color_of, Label};
use crate::model::*;

/// Finds the repository root for a folder (subfolders too – it searches upwards)
/// and opens it. Recognizes `.git` both as a folder and as a file (submodules, worktrees).
pub fn open(path: &Path) -> Result<Repository, OpenError> {
    let display = path.display().to_string();
    let meta = std::fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => OpenError::Missing(display.clone()),
        std::io::ErrorKind::PermissionDenied => OpenError::PermissionDenied(display.clone()),
        _ => OpenError::Other(display.clone(), e.to_string()),
    })?;
    if !meta.is_dir() {
        return Err(OpenError::NotARepository(display));
    }
    if let Err(e) = std::fs::read_dir(path) {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            return Err(OpenError::PermissionDenied(display));
        }
    }
    let repo = Repository::open_ext(path, RepositoryOpenFlags::empty(), std::iter::empty::<&Path>())
        .map_err(|e| classify(&display, e))?;
    if repo.is_bare() {
        return Err(OpenError::Bare(display));
    }
    // Make sure HEAD / refs can be read (a corrupt repository shows up here).
    if let Err(e) = repo.references() {
        return Err(OpenError::Corrupt(display, e.message().to_string()));
    }
    Ok(repo)
}

fn classify(display: &str, e: git2::Error) -> OpenError {
    match (e.code(), e.class()) {
        (ErrorCode::NotFound, _) => OpenError::NotARepository(display.to_string()),
        (_, ErrorClass::Os) if e.message().to_lowercase().contains("permission") => {
            OpenError::PermissionDenied(display.to_string())
        }
        (_, ErrorClass::Repository) | (_, ErrorClass::Odb) | (_, ErrorClass::Object) | (_, ErrorClass::Reference) => {
            OpenError::Corrupt(display.to_string(), e.message().to_string())
        }
        _ => OpenError::Other(display.to_string(), e.message().to_string()),
    }
}

/// Root of the working tree.
pub fn root_of(repo: &Repository) -> PathBuf {
    let p = repo.workdir().unwrap_or_else(|| repo.path());
    let s = p.to_string_lossy();
    let trimmed = s.trim_end_matches(['/', '\\']);
    PathBuf::from(if trimmed.is_empty() { s.as_ref() } else { trimmed })
}

pub fn short(id: &Oid) -> String {
    let s = id.to_string();
    s[..7.min(s.len())].to_string()
}

/// Reads branches, tags and HEAD. Fast – the sidebar is usable right away.
pub fn read_refs(repo: &Repository) -> Result<RepoRefs, git2::Error> {
    let root = root_of(repo);
    let name = root
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| root.display().to_string());

    let head = match repo.head() {
        Ok(h) if h.is_branch() => Head::Branch {
            name: h.shorthand().unwrap_or("HEAD").to_string(),
            target: h.target().map(|o| o.to_string()),
        },
        Ok(h) => Head::Detached { target: h.target().map(|o| o.to_string()).unwrap_or_default() },
        Err(e) if e.code() == ErrorCode::UnbornBranch => {
            // Empty repository – HEAD points to a branch without commits.
            let r = repo.find_reference("HEAD")?;
            let target = r.symbolic_target().unwrap_or("refs/heads/main");
            Head::Branch { name: target.trim_start_matches("refs/heads/").to_string(), target: None }
        }
        Err(e) => return Err(e),
    };
    let head_branch = match &head {
        Head::Branch { name, .. } => Some(name.clone()),
        _ => None,
    };

    let mut branches = Vec::new();
    for b in repo.branches(Some(BranchType::Local))? {
        let (b, _) = b?;
        let Some(name) = b.name()?.map(str::to_string) else { continue };
        let Some(tip) = b.get().peel_to_commit().ok().map(|c| c.id()) else { continue };
        let kind = BranchKind::of(&name);
        branches.push(Branch { is_head: head_branch.as_deref() == Some(&name), name, tip: tip.to_string(), kind, color: 0 });
    }
    sort_branches(&mut branches);
    let mut other = 0usize;
    for b in branches.iter_mut() {
        b.color = color_of(b.kind, other);
        if b.kind == BranchKind::Other {
            other += 1;
        }
    }

    let mut tags = Vec::new();
    repo.tag_foreach(|oid, raw_name| {
        let name = String::from_utf8_lossy(raw_name).trim_start_matches("refs/tags/").to_string();
        let target = repo
            .find_object(oid, None)
            .and_then(|o| o.peel_to_commit())
            .map(|c| c.id().to_string());
        if let Ok(target) = target {
            tags.push(Tag { name, target });
        }
        true
    })?;
    // Newest tags first (by commit time), then by name.
    let mut times: HashMap<String, i64> = HashMap::new();
    for t in &tags {
        if let Ok(c) = Oid::from_str(&t.target).and_then(|o| repo.find_commit(o)) {
            times.insert(t.target.clone(), c.time().seconds());
        }
    }
    tags.sort_by(|a, b| {
        let ta = times.get(&a.target).copied().unwrap_or(0);
        let tb = times.get(&b.target).copied().unwrap_or(0);
        tb.cmp(&ta).then_with(|| b.name.cmp(&a.name))
    });

    Ok(RepoRefs { root: root.display().to_string(), name, head, branches, tags })
}

/// Sidebar branch order: main/master, dev, feature, fix, others; alphabetical within a kind.
pub fn sort_branches(branches: &mut [Branch]) {
    branches.sort_by(|a, b| a.kind.priority().cmp(&b.kind.priority()).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
}

/// Labels used to color the graph, keyed by branch tip.
pub fn tip_labels(refs: &RepoRefs) -> HashMap<Oid, Label> {
    let mut out: HashMap<Oid, Label> = HashMap::new();
    for (rank, b) in refs.branches.iter().enumerate() {
        if let Ok(oid) = Oid::from_str(&b.tip) {
            let l = Label { rank: rank as u32, color: b.color };
            out.entry(oid).and_modify(|e| if l.rank < e.rank { *e = l }).or_insert(l);
        }
    }
    out
}

/// Ref labels (branches, tags, detached HEAD) keyed by commit.
pub fn ref_labels(refs: &RepoRefs) -> HashMap<String, Vec<RefLabel>> {
    let mut out: HashMap<String, Vec<RefLabel>> = HashMap::new();
    for b in &refs.branches {
        out.entry(b.tip.clone()).or_default().push(RefLabel { kind: "branch".into(), name: b.name.clone(), is_head: b.is_head, color: b.color });
    }
    if let Head::Detached { target } = &refs.head {
        out.entry(target.clone()).or_default().insert(0, RefLabel { kind: "head".into(), name: "HEAD".into(), is_head: true, color: 0 });
    }
    for t in &refs.tags {
        out.entry(t.target.clone()).or_default().push(RefLabel { kind: "tag".into(), name: t.name.clone(), is_head: false, color: 0 });
    }
    out
}

/// Number of uncommitted changes (git status). Informational only – nothing is written.
pub fn dirty_count(repo: &Repository) -> Result<usize, git2::Error> {
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(false)
        .include_ignored(false)
        .exclude_submodules(true)
        .update_index(false);
    Ok(repo.statuses(Some(&mut opts))?.len())
}

/// Changed paths in the working copy, the same set `dirty_count` counts
/// (untracked folders as one entry). At most `limit` files are listed.
pub fn working_status(repo: &Repository, limit: usize) -> Result<WorkingStatus, git2::Error> {
    use git2::Status;
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(false)
        .include_ignored(false)
        .exclude_submodules(true)
        .renames_head_to_index(true)
        .update_index(false);
    let statuses = repo.statuses(Some(&mut opts))?;
    let mut files: Vec<WorkingFile> = statuses
        .iter()
        .map(|e| {
            let s = e.status();
            let kind = if s.is_conflicted() {
                "U"
            } else if s.contains(Status::WT_NEW) {
                "?"
            } else if s.intersects(Status::INDEX_NEW) {
                "A"
            } else if s.intersects(Status::INDEX_DELETED | Status::WT_DELETED) {
                "D"
            } else if s.intersects(Status::INDEX_RENAMED | Status::WT_RENAMED) {
                "R"
            } else if s.intersects(Status::INDEX_TYPECHANGE | Status::WT_TYPECHANGE) {
                "T"
            } else {
                "M"
            };
            let staged = s.intersects(Status::INDEX_NEW | Status::INDEX_MODIFIED | Status::INDEX_DELETED | Status::INDEX_RENAMED | Status::INDEX_TYPECHANGE);
            let rename = e.head_to_index().filter(|_| kind == "R");
            let old_path = rename.as_ref().and_then(|d| d.old_file().path()).map(|p| p.to_string_lossy().replace('\\', "/"));
            let path = rename
                .and_then(|d| d.new_file().path())
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .or_else(|| e.path().map(str::to_string))
                .unwrap_or_default();
            WorkingFile { path, old_path, kind: kind.to_string(), staged }
        })
        .collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let total = files.len();
    files.truncate(limit);
    Ok(WorkingStatus { files, total })
}

/// The commit where a branch left its base: the newest commit both reach.
pub fn fork_point(repo: &Repository, tip: &str, base: &str) -> Result<Option<String>, git2::Error> {
    match repo.merge_base(Oid::from_str(tip)?, Oid::from_str(base)?) {
        Ok(oid) => Ok(Some(oid.to_string())),
        Err(e) if e.code() == ErrorCode::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// A branch's relation to the branch it was created from. Base candidates: main/master,
/// then dev/develop – the one with the fewest commits ahead wins (the closest fork point).
pub fn relations(repo: &Repository, refs: &RepoRefs) -> Vec<BranchRelation> {
    let bases: Vec<&Branch> = refs.branches.iter().filter(|b| matches!(b.kind, BranchKind::Main | BranchKind::Dev)).collect();
    let mut out = Vec::new();
    for b in &refs.branches {
        let Ok(tip) = Oid::from_str(&b.tip) else { continue };
        let mut best: Option<(usize, usize, &str)> = None;
        for base in &bases {
            if base.name == b.name {
                continue;
            }
            // main is not measured against dev
            if b.kind == BranchKind::Main && base.kind != BranchKind::Main {
                continue;
            }
            let Ok(btip) = Oid::from_str(&base.tip) else { continue };
            if let Ok((ahead, behind)) = repo.graph_ahead_behind(tip, btip) {
                let better = match best {
                    None => true,
                    Some((a, _, _)) => ahead < a,
                };
                if better {
                    best = Some((ahead, behind, &base.name));
                }
            }
        }
        out.push(match best {
            Some((ahead, behind, base)) => BranchRelation { name: b.name.clone(), base: Some(base.to_string()), ahead, behind },
            None => BranchRelation { name: b.name.clone(), base: None, ahead: 0, behind: 0 },
        });
    }
    out
}

/// Number of commits reachable from a commit.
pub fn count_reachable(repo: &Repository, tip: Oid, cancel: &dyn Fn() -> bool) -> Result<usize, git2::Error> {
    let mut walk = repo.revwalk()?;
    walk.push(tip)?;
    let mut n = 0;
    for oid in walk {
        oid?;
        n += 1;
        if n % 4096 == 0 && cancel() {
            break;
        }
    }
    Ok(n)
}

/// Number of commits in all branches (+ tags and HEAD), i.e. the whole history graph.
pub fn count_all(repo: &Repository, refs: &RepoRefs, cancel: &dyn Fn() -> bool) -> Result<usize, git2::Error> {
    let mut walk = repo.revwalk()?;
    push_all(&mut walk, refs)?;
    let mut n = 0;
    for oid in walk {
        oid?;
        n += 1;
        if n % 4096 == 0 && cancel() {
            break;
        }
    }
    Ok(n)
}

pub(crate) fn push_all(walk: &mut git2::Revwalk, refs: &RepoRefs) -> Result<(), git2::Error> {
    let mut seen = HashSet::new();
    let mut push = |s: &str, walk: &mut git2::Revwalk| -> Result<(), git2::Error> {
        if seen.insert(s.to_string()) {
            if let Ok(o) = Oid::from_str(s) {
                walk.push(o)?;
            }
        }
        Ok(())
    };
    for b in &refs.branches {
        push(&b.tip, walk)?;
    }
    for t in &refs.tags {
        push(&t.target, walk)?;
    }
    if let Head::Detached { target } = &refs.head {
        push(target, walk)?;
    }
    Ok(())
}

/// Commits reachable from a branch (for the right panel), paged.
pub fn branch_commits(repo: &Repository, tip: &str, skip: usize, limit: usize) -> Result<Vec<ListCommit>, git2::Error> {
    let mut walk = repo.revwalk()?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
    walk.push(Oid::from_str(tip)?)?;
    let mut out = Vec::with_capacity(limit);
    for oid in walk.skip(skip).take(limit) {
        let oid = oid?;
        let c = repo.find_commit(oid)?;
        out.push(list_commit(oid, &c));
    }
    Ok(out)
}

pub(crate) fn list_commit(oid: Oid, c: &git2::Commit) -> ListCommit {
    ListCommit {
        id: oid.to_string(),
        short: short(&oid),
        subject: c.summary().unwrap_or("").to_string(),
        author: c.author().name().unwrap_or("").to_string(),
        time: c.time().seconds(),
    }
}

/// Most commits listed as unique to a branch; a longer run is cut off.
pub const MAX_UNIQUE: usize = 10_000;

/// Commits of a branch split by its base branch: `unique` (only on this branch,
/// filled when `skip` is 0) and a page of `shared` commits (reachable from the
/// base too), both newest first. Without a base every commit counts as shared.
pub fn branch_log(repo: &Repository, tip: &str, base: Option<&str>, skip: usize, limit: usize) -> Result<BranchLog, git2::Error> {
    let tip = Oid::from_str(tip)?;
    let mut unique_ids = HashSet::new();
    let mut unique = Vec::new();
    if let Some(base) = base {
        let mut walk = repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
        walk.push(tip)?;
        walk.hide(Oid::from_str(base)?)?;
        for oid in walk.take(MAX_UNIQUE) {
            let oid = oid?;
            unique_ids.insert(oid);
            if skip == 0 {
                unique.push(list_commit(oid, &repo.find_commit(oid)?));
            }
        }
    }
    let mut walk = repo.revwalk()?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
    walk.push(tip)?;
    let mut shared = Vec::with_capacity(limit);
    let mut rest = walk.filter(|o| o.as_ref().map_or(true, |o| !unique_ids.contains(o))).skip(skip);
    for oid in rest.by_ref().take(limit) {
        let oid = oid?;
        shared.push(list_commit(oid, &repo.find_commit(oid)?));
    }
    let done = rest.next().is_none();
    Ok(BranchLog { unique, shared, done })
}
