//! Commit detail: full message, author, parents, branches and tags, changed files with +/−.

use git2::{Delta, DiffFindOptions, DiffOptions, Oid, Patch, Repository};

use crate::model::{ChangedFile, CommitDetail, Person, RepoRefs};
use crate::repo::short;

/// At most this many files are listed in the detail (for huge commits).
pub const MAX_FILES: usize = 1000;

fn person(sig: &git2::Signature) -> Person {
    Person {
        name: sig.name().unwrap_or("").to_string(),
        email: sig.email().unwrap_or("").to_string(),
        time: sig.when().seconds(),
        offset: sig.when().offset_minutes(),
    }
}

pub fn commit_detail(repo: &Repository, refs: &RepoRefs, id: &str) -> Result<CommitDetail, git2::Error> {
    let oid = Oid::from_str(id)?;
    let c = repo.find_commit(oid)?;
    let message = String::from_utf8_lossy(c.message_bytes()).to_string();
    let mut lines = message.splitn(2, '\n');
    let subject = lines.next().unwrap_or("").trim_end().to_string();
    let body = lines.next().unwrap_or("").trim().to_string();

    let contains = |tip: &str| -> bool {
        match Oid::from_str(tip) {
            Ok(t) => t == oid || repo.graph_descendant_of(t, oid).unwrap_or(false),
            Err(_) => false,
        }
    };
    let branches = refs.branches.iter().filter(|b| contains(&b.tip)).map(|b| b.name.clone()).collect();
    let tags = refs.tags.iter().filter(|t| contains(&t.target)).map(|t| t.name.clone()).collect();

    // Changes against the first parent (against an empty tree for the root commit).
    let tree = c.tree()?;
    let parent_tree = match c.parent(0) {
        Ok(p) => Some(p.tree()?),
        Err(_) => None,
    };
    let mut opts = DiffOptions::new();
    opts.ignore_submodules(true);
    let mut diff = repo.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut opts))?;
    let mut find = DiffFindOptions::new();
    find.renames(true).copies(false);
    let _ = diff.find_similar(Some(&mut find));

    let file_count = diff.deltas().len();
    let mut files = Vec::new();
    let mut additions = 0;
    let mut deletions = 0;
    for (i, delta) in diff.deltas().enumerate() {
        let kind = match delta.status() {
            Delta::Added => "A",
            Delta::Deleted => "D",
            Delta::Renamed => "R",
            Delta::Copied => "C",
            Delta::Typechange => "T",
            _ => "M",
        };
        let new_path = delta.new_file().path().map(|p| p.to_string_lossy().replace('\\', "/"));
        let old_path = delta.old_file().path().map(|p| p.to_string_lossy().replace('\\', "/"));
        let path = new_path.clone().or(old_path.clone()).unwrap_or_default();
        let (mut a, mut d, mut binary) = (0, 0, delta.flags().is_binary());
        if let Ok(Some(patch)) = Patch::from_diff(&diff, i) {
            if let Ok((_, add, del)) = patch.line_stats() {
                a = add;
                d = del;
            }
            binary = binary || patch.delta().flags().is_binary();
        }
        additions += a;
        deletions += d;
        if files.len() < MAX_FILES {
            files.push(ChangedFile {
                kind,
                old_path: if kind == "R" { old_path } else { None },
                path,
                additions: a,
                deletions: d,
                binary,
            });
        }
    }

    let author = person(&c.author());
    let committer = person(&c.committer());
    let parents = c.parent_ids().map(|p| p.to_string()).collect();
    Ok(CommitDetail {
        id: oid.to_string(),
        short: short(&oid),
        subject,
        body,
        author,
        committer,
        parents,
        branches,
        tags,
        files,
        file_count,
        additions,
        deletions,
    })
}
