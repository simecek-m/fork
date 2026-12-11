//! Integration tests against a real repository built from the design's sample
//! (main, dev, feature/login, fix/null-token, tagy v1.2.0, v1.2.1, v1.3.0).

use std::path::Path;
use std::process::Command;

use fork_core::history::History;
use fork_core::model::Head;
use fork_core::{detail, repo, OpenError};

fn git(dir: &Path, args: &[&str], date: &str) {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_AUTHOR_NAME", "Jana Nováková")
        .env("GIT_AUTHOR_EMAIL", "jana@example.com")
        .env("GIT_COMMITTER_NAME", "Jana Nováková")
        .env("GIT_COMMITTER_EMAIL", "jana@example.com")
        .env("GIT_AUTHOR_DATE", date)
        .env("GIT_COMMITTER_DATE", date)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("HOME", dir)
        .output()
        .expect("git");
    assert!(out.status.success(), "git {:?}: {}", args, String::from_utf8_lossy(&out.stderr));
}

fn commit(dir: &Path, file: &str, msg: &str, date: &str) {
    let p = dir.join(file);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    let prev = std::fs::read_to_string(&p).unwrap_or_default();
    std::fs::write(&p, format!("{prev}{msg}\n")).unwrap();
    git(dir, &["add", "-A"], date);
    git(dir, &["commit", "-q", "-m", msg], date);
}

pub fn sample(dir: &Path) {
    git(dir, &["init", "-q", "-b", "main"], "2026-11-20T08:30:00");
    commit(dir, "README.md", "Initial commit", "2026-11-20T08:30:00");
    commit(dir, "package.json", "Release 1.2.0", "2026-11-28T17:45:00");
    git(dir, &["tag", "v1.2.0"], "2026-11-28T17:45:00");
    git(dir, &["checkout", "-q", "-b", "dev"], "2026-11-28T17:45:00");
    commit(dir, "src/calendar/DateTile.tsx", "Pick black or white text on the date tile", "2026-12-01T14:03:00");
    git(dir, &["checkout", "-q", "main"], "2026-12-02T12:20:00");
    commit(dir, "src/billing/vat.ts", "Hotfix: correct VAT rounding on invoices", "2026-12-02T12:20:00");
    git(dir, &["tag", "-a", "v1.2.1", "-m", "1.2.1"], "2026-12-02T12:20:00");
    git(dir, &["checkout", "-q", "dev"], "2026-12-03T09:36:00");
    commit(dir, "src/theme/base.css", "Style scrollbars to match the UI", "2026-12-03T09:36:00");
    git(dir, &["checkout", "-q", "main"], "2026-12-04T18:12:00");
    git(dir, &["merge", "-q", "--no-ff", "dev", "-m", "Release 1.3.0"], "2026-12-04T18:12:00");
    git(dir, &["tag", "v1.3.0"], "2026-12-04T18:12:00");
    git(dir, &["checkout", "-q", "dev"], "2026-12-05T15:50:00");
    commit(dir, "src/vehicles/DetailIcon.tsx", "Show the vehicle detail icon in dark mode", "2026-12-05T15:50:00");
    git(dir, &["checkout", "-q", "-b", "feature/login"], "2026-12-08T10:09:00");
    commit(dir, "src/login/LoginScreen.tsx", "Scaffold the login screen and route", "2026-12-08T10:09:00");
    git(dir, &["checkout", "-q", "dev"], "2026-12-08T13:27:00");
    commit(dir, "src/services/ServiceList.tsx", "Virtualise the service list and simplify its cards", "2026-12-08T13:27:00");
    git(dir, &["checkout", "-q", "-b", "fix/null-token"], "2026-12-09T15:02:00");
    commit(dir, "tests/auth/refresh.test.ts", "Reproduce null token crash in a unit test", "2026-12-09T15:02:00");
    git(dir, &["checkout", "-q", "dev"], "2026-12-09T17:44:00");
    commit(dir, "src/services/filter.ts", "Sort services as part of the filter", "2026-12-09T17:44:00");
    git(dir, &["checkout", "-q", "feature/login"], "2026-12-10T11:18:00");
    commit(dir, "src/login/validate.ts", "Validate e-mail and password before submitting", "2026-12-10T11:18:00");
    git(dir, &["checkout", "-q", "fix/null-token"], "2026-12-10T14:31:00");
    commit(dir, "src/auth/refresh.ts", "Guard against null token when refreshing the session", "2026-12-10T14:31:00");
    git(dir, &["checkout", "-q", "dev"], "2026-12-10T16:05:00");
    git(dir, &["merge", "-q", "--no-ff", "fix/null-token", "-m", "Merge branch 'fix/null-token' into dev"], "2026-12-10T16:05:00");
    git(dir, &["checkout", "-q", "feature/login"], "2026-12-11T09:42:00");
    commit(dir, "src/login/RememberMe.tsx", "Add remember-me checkbox to the login form\n\nStores a long-lived refresh token only when the box is ticked.", "2026-12-11T09:42:00");
    git(dir, &["checkout", "-q", "dev"], "2026-12-11T09:43:00");
    // two uncommitted changes
    std::fs::write(dir.join("README.md"), "changed\n").unwrap();
    std::fs::write(dir.join("notes.txt"), "new\n").unwrap();
}

#[test]
fn reads_sample_repository() {
    let tmp = tempfile::tempdir().unwrap();
    sample(tmp.path());

    // opening from a subfolder finds the root
    let r = repo::open(&tmp.path().join("src")).expect("open");
    let refs = repo::read_refs(&r).unwrap();
    let names: Vec<_> = refs.branches.iter().map(|b| b.name.as_str()).collect();
    assert_eq!(names, ["main", "dev", "feature/login", "fix/null-token"]);
    assert_eq!(refs.branches.iter().map(|b| b.color).collect::<Vec<_>>(), [0, 1, 2, 3]);
    assert!(matches!(&refs.head, Head::Branch { name, .. } if name == "dev"));
    assert!(refs.branches.iter().find(|b| b.name == "dev").unwrap().is_head);
    let tags: Vec<_> = refs.tags.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(tags, ["v1.3.0", "v1.2.1", "v1.2.0"]);

    assert_eq!(repo::dirty_count(&r).unwrap(), 2);

    let rel = repo::relations(&r, &refs);
    let get = |n: &str| rel.iter().find(|x| x.name == n).unwrap().clone();
    let dev = get("dev");
    assert_eq!(dev.base.as_deref(), Some("main"));
    assert_eq!((dev.ahead, dev.behind), (6, 2)); // as in the design: "from main · +6 / −2"
    let feat = get("feature/login");
    assert_eq!(feat.base.as_deref(), Some("dev"));
    assert_eq!((feat.ahead, feat.behind), (3, 5));
    let fix = get("fix/null-token");
    assert_eq!(fix.base.as_deref(), Some("dev"));
    assert_eq!(fix.ahead, 0, "fix is merged into dev");

    let never = || false;
    assert_eq!(repo::count_all(&r, &refs, &never).unwrap(), 15);

    // paged history: 10 + the rest
    let mut h = History::new(&r, &refs).unwrap();
    let mut noop = |_| {};
    let p1 = h.next_page(10, &mut noop, &never).unwrap();
    assert_eq!(p1.rows.len(), 10);
    assert!(!p1.done);
    let p2 = h.next_page(10, &mut noop, &never).unwrap();
    assert_eq!(p2.rows.len(), 5);
    assert!(p2.done);
    let rows: Vec<_> = p1.rows.iter().chain(p2.rows.iter()).collect();
    assert_eq!(rows[0].subject, "Add remember-me checkbox to the login form");
    assert_eq!(rows.last().unwrap().subject, "Initial commit");
    // every child comes before its parent
    let pos: std::collections::HashMap<_, _> = rows.iter().enumerate().map(|(i, r)| (r.id.clone(), i)).collect();
    for (i, r) in rows.iter().enumerate() {
        for p in &r.parents {
            assert!(pos[p] > i);
        }
    }
    // HEAD label and tag on commits
    let head_row = rows.iter().find(|r| r.refs.iter().any(|l| l.is_head)).unwrap();
    assert_eq!(head_row.subject, "Merge branch 'fix/null-token' into dev");
    assert!(rows.iter().any(|r| r.refs.iter().any(|l| l.kind == "tag" && l.name == "v1.2.1")));
    // main sits on a lane with the main color (0)
    let colors: std::collections::HashMap<u32, u16> = p1.lane_colors.iter().chain(p2.lane_colors.iter()).copied().collect();
    let init = rows.iter().find(|r| r.subject == "Initial commit").unwrap();
    assert_eq!(colors[&init.lane], 0);
    let fixrow = rows.iter().find(|r| r.subject.starts_with("Guard against")).unwrap();
    assert_eq!(colors[&fixrow.lane], 3);

    // commits of the selected branch
    let main_tip = &refs.branches[0].tip;
    let list = repo::branch_commits(&r, main_tip, 0, 100).unwrap();
    assert_eq!(list.len(), 6);
    assert_eq!(repo::branch_commits(&r, main_tip, 4, 100).unwrap().len(), 2);

    // detail commitu
    let id = &rows[0].id;
    let d = detail::commit_detail(&r, &refs, id).unwrap();
    assert_eq!(d.subject, "Add remember-me checkbox to the login form");
    assert_eq!(d.body, "Stores a long-lived refresh token only when the box is ticked.");
    assert_eq!(d.branches, vec!["feature/login".to_string()]);
    assert_eq!(d.files.len(), 1);
    assert_eq!(d.files[0].kind, "A");
    let merge = rows.iter().find(|r| r.subject == "Release 1.3.0").unwrap();
    let dm = detail::commit_detail(&r, &refs, &merge.id).unwrap();
    assert_eq!(dm.parents.len(), 2);
    assert!(dm.tags.contains(&"v1.3.0".to_string()));
    let root = detail::commit_detail(&r, &refs, &init.id).unwrap();
    assert!(root.parents.is_empty());
    assert_eq!(root.tags.len(), 3);
}

#[test]
fn open_errors() {
    let tmp = tempfile::tempdir().unwrap();
    assert!(matches!(repo::open(tmp.path()), Err(OpenError::NotARepository(_))));
    assert!(matches!(repo::open(&tmp.path().join("nope")), Err(OpenError::Missing(_))));
    let bare = tmp.path().join("bare.git");
    std::fs::create_dir(&bare).unwrap();
    git(&bare, &["init", "-q", "--bare"], "2026-12-01T00:00:00");
    assert!(matches!(repo::open(&bare), Err(OpenError::Bare(_))));
}

#[test]
fn empty_repository() {
    let tmp = tempfile::tempdir().unwrap();
    git(tmp.path(), &["init", "-q", "-b", "main"], "2026-12-01T00:00:00");
    let r = repo::open(tmp.path()).unwrap();
    let refs = repo::read_refs(&r).unwrap();
    assert!(refs.branches.is_empty());
    let mut h = History::new(&r, &refs).unwrap();
    let p = h.next_page(10, &mut |_| {}, &|| false).unwrap();
    assert!(p.rows.is_empty() && p.done);
}

#[test]
fn finds_commits_by_message_and_id_prefix() {
    let tmp = tempfile::tempdir().unwrap();
    sample(tmp.path());
    let r = repo::open(tmp.path()).unwrap();
    let refs = repo::read_refs(&r).unwrap();
    let never = || false;

    // Message text, case-insensitive, newest first, limited.
    let found = fork_core::search::find_commits(&r, &refs, "VAT ROUND", 5, &never).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].subject, "Hotfix: correct VAT rounding on invoices");

    // ID prefix.
    let prefix = &found[0].id[..6];
    let by_id = fork_core::search::find_commits(&r, &refs, prefix, 5, &never).unwrap();
    assert!(by_id.iter().any(|c| c.id == found[0].id));

    // Limit and short queries.
    assert!(fork_core::search::find_commits(&r, &refs, "e", 5, &never).unwrap().is_empty());
    assert!(fork_core::search::find_commits(&r, &refs, "the", 2, &never).unwrap().len() <= 2);

    // Cancelled before the first commit.
    let cancelled = fork_core::search::find_commits(&r, &refs, "release", 5, &|| true).unwrap();
    assert!(cancelled.is_empty());
}

#[test]
fn working_status_lists_changes_and_fork_point_is_the_merge_base() {
    let tmp = tempfile::tempdir().unwrap();
    sample(tmp.path());
    let r = repo::open(tmp.path()).unwrap();
    // The sample leaves README.md changed and notes.txt untracked.
    assert_eq!(repo::working_status(&r, 100).unwrap().total, 2);
    std::fs::remove_file(tmp.path().join("package.json")).unwrap();
    std::fs::write(tmp.path().join("staged.txt"), "staged\n").unwrap();
    git(tmp.path(), &["add", "staged.txt"], "2026-12-10T10:00:00");
    let st = repo::working_status(&r, 100).unwrap();
    let got: Vec<_> = st.files.iter().map(|f| (f.path.as_str(), f.kind.as_str(), f.staged)).collect();
    assert_eq!(got, [("README.md", "M", false), ("notes.txt", "?", false), ("package.json", "D", false), ("staged.txt", "A", true)]);
    assert_eq!(st.total, repo::dirty_count(&r).unwrap());
    let cut = repo::working_status(&r, 2).unwrap();
    assert_eq!((cut.files.len(), cut.total), (2, 4));

    // feature/login left dev at "Show the vehicle detail icon in dark mode".
    let refs = repo::read_refs(&r).unwrap();
    let tip = |n: &str| refs.branches.iter().find(|b| b.name == n).unwrap().tip.clone();
    let fp = repo::fork_point(&r, &tip("feature/login"), &tip("dev")).unwrap().unwrap();
    let c = r.find_commit(fork_core::git2::Oid::from_str(&fp).unwrap()).unwrap();
    assert_eq!(c.summary(), Some("Show the vehicle detail icon in dark mode"));
    // A merged branch's fork point is its own tip.
    assert_eq!(repo::fork_point(&r, &tip("fix/null-token"), &tip("dev")).unwrap(), Some(tip("fix/null-token")));
}

#[test]
fn branch_log_splits_unique_and_shared_commits() {
    let tmp = tempfile::tempdir().unwrap();
    sample(tmp.path());
    let r = repo::open(tmp.path()).unwrap();
    let refs = repo::read_refs(&r).unwrap();
    let tip = |n: &str| refs.branches.iter().find(|b| b.name == n).unwrap().tip.clone();

    // feature/login: "from dev · +3 / −5 · 8 commits"
    let log = repo::branch_log(&r, &tip("feature/login"), Some(&tip("dev")), 0, 100).unwrap();
    let subjects: Vec<_> = log.unique.iter().map(|c| c.subject.as_str()).collect();
    assert_eq!(subjects, ["Add remember-me checkbox to the login form", "Validate e-mail and password before submitting", "Scaffold the login screen and route"]);
    assert_eq!(log.shared.len(), 5);
    assert_eq!(log.shared[0].subject, "Show the vehicle detail icon in dark mode");
    assert!(log.done);
    assert_eq!(log.unique[0].author, "Jana Nováková");

    // Paging the shared part does not repeat the unique commits.
    let p2 = repo::branch_log(&r, &tip("feature/login"), Some(&tip("dev")), 3, 100).unwrap();
    assert!(p2.unique.is_empty());
    assert_eq!(p2.shared.len(), 2);
    let p1 = repo::branch_log(&r, &tip("feature/login"), Some(&tip("dev")), 0, 3).unwrap();
    assert!(!p1.done);

    // A merged branch has nothing of its own; without a base everything is shared.
    assert!(repo::branch_log(&r, &tip("fix/null-token"), Some(&tip("dev")), 0, 100).unwrap().unique.is_empty());
    let main = repo::branch_log(&r, &tip("main"), None, 0, 100).unwrap();
    assert!(main.unique.is_empty());
    assert_eq!(main.shared.len(), 6);
}
