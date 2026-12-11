//! Data model for the UI (shared by Windows and macOS).
//!
//! All types serialize to camelCase JSON so the UI layer can read them
//! without further conversion.

use serde::{Deserialize, Serialize};

/// The branch kind determines the lane color in the graph.
/// main/master = blue, dev/develop = pink, feature = green, fix = orange,
/// others get colors cyclically.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum BranchKind {
    Main,
    Dev,
    Feature,
    Fix,
    Other,
}

impl BranchKind {
    pub fn of(name: &str) -> BranchKind {
        let lower = name.to_ascii_lowercase();
        match lower.as_str() {
            "main" | "master" | "trunk" => return BranchKind::Main,
            "dev" | "develop" | "development" => return BranchKind::Dev,
            _ => {}
        }
        let prefix = lower.split('/').next().unwrap_or("");
        match prefix {
            "feature" | "feat" | "features" => BranchKind::Feature,
            "fix" | "hotfix" | "bugfix" | "bug" => BranchKind::Fix,
            _ => BranchKind::Other,
        }
    }

    /// Importance order: lower number = lane that has priority (stays straight).
    pub fn priority(self) -> u8 {
        match self {
            BranchKind::Main => 0,
            BranchKind::Dev => 1,
            BranchKind::Feature => 2,
            BranchKind::Fix => 3,
            BranchKind::Other => 4,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    /// Full ID of the commit at the branch tip.
    pub tip: String,
    pub kind: BranchKind,
    pub is_head: bool,
    /// Lane color index (0 main, 1 dev, 2 feature, 3 fix, 4+ others cyclically).
    pub color: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub name: String,
    /// Full ID of the commit the tag points to (peeled for annotated tags).
    pub target: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Head {
    /// HEAD points to a branch.
    Branch { name: String, target: Option<String> },
    /// Detached HEAD: the HEAD label is shown only on the commit in the graph.
    Detached { target: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoRefs {
    /// Root of the working copy (the folder containing `.git`).
    pub root: String,
    /// Name of the repository folder.
    pub name: String,
    pub head: Head,
    pub branches: Vec<Branch>,
    pub tags: Vec<Tag>,
}

/// Relation of a branch to the branch it came from ("from main · +6 / −2", "merged into dev").
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRelation {
    pub name: String,
    pub base: Option<String>,
    pub ahead: usize,
    pub behind: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefLabel {
    /// "branch" | "tag" | "head" (detached HEAD)
    pub kind: String,
    pub name: String,
    pub is_head: bool,
    pub color: u16,
}

/// Line segment within one graph row.
///
/// `half` = 0 is the top half of the row (from the top edge to the commit dot),
/// `half` = 1 is the bottom half (from the dot to the bottom edge).
/// `from` and `to` are lane indexes at the start and end of the segment.
/// `lane` is the identity of the lane instance; its color is sent to the UI layer in
/// [`HistoryPage::lane_colors`], possibly with a later page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub half: u8,
    pub from: u16,
    pub to: u16,
    pub lane: u32,
}

/// One history row (GraphRow + Commit).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphRow {
    pub index: usize,
    pub id: String,
    pub short: String,
    pub subject: String,
    pub author: String,
    /// Author time in seconds since the epoch (UTC).
    pub time: i64,
    pub parents: Vec<String>,
    /// Lane index where the commit dot sits.
    pub column: u16,
    /// Lane instance of the dot (for its color).
    pub lane: u32,
    pub segments: Vec<Segment>,
    /// Number of lanes this row occupies (for the graph column width).
    pub width: u16,
    pub refs: Vec<RefLabel>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub rows: Vec<GraphRow>,
    /// Lane instance colors first resolved in this page: (instance, color index).
    pub lane_colors: Vec<(u32, u16)>,
    /// The whole history is loaded.
    pub done: bool,
    /// How many rows are loaded in total.
    pub loaded: usize,
}

/// One changed path in the working copy, as `git status` lists it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingFile {
    pub path: String,
    /// Original path of a rename.
    pub old_path: Option<String>,
    /// A added, M modified, D deleted, R renamed, T type changed, U conflicted, ? untracked.
    pub kind: String,
    /// The change is in the index (staged).
    pub staged: bool,
}

/// Changes in the working copy (read-only view; nothing is staged or reverted).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingStatus {
    /// At most `limit` files, sorted by path.
    pub files: Vec<WorkingFile>,
    /// All changed paths, also those over the limit.
    pub total: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListCommit {
    pub id: String,
    pub short: String,
    pub subject: String,
    pub author: String,
    pub time: i64,
}

/// Commits of one branch: the ones only this branch has (newest first), then a
/// page of the ones it shares with its base.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchLog {
    /// Commits reachable from the branch but not from its base (first page only).
    pub unique: Vec<ListCommit>,
    /// A page of the commits the branch shares with its base.
    pub shared: Vec<ListCommit>,
    /// No more shared commits after this page.
    pub done: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    /// A (added), M (modified), D (deleted), R (renamed), C (copied), T (type change)
    pub kind: &'static str,
    pub path: String,
    pub old_path: Option<String>,
    pub additions: usize,
    pub deletions: usize,
    pub binary: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub name: String,
    pub email: String,
    pub time: i64,
    /// Time zone offset in minutes.
    pub offset: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    pub id: String,
    pub short: String,
    pub subject: String,
    pub body: String,
    pub author: Person,
    pub committer: Person,
    pub parents: Vec<String>,
    /// Local branches that contain the commit.
    pub branches: Vec<String>,
    /// Tags that contain the commit.
    pub tags: Vec<String>,
    pub files: Vec<ChangedFile>,
    /// Total number of changed files (the `files` list may be truncated).
    pub file_count: usize,
    pub additions: usize,
    pub deletions: usize,
}
