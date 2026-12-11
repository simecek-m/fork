use serde::Serialize;

/// Errors when opening a folder. The UI shows them inline above the drop zone.
#[derive(Debug, thiserror::Error, Serialize, Clone)]
#[serde(rename_all = "camelCase", tag = "kind", content = "path")]
pub enum OpenError {
    #[error("Folder does not exist: {0}")]
    Missing(String),
    #[error("Not a Git repository: {0}")]
    NotARepository(String),
    #[error("Permission denied: {0}")]
    PermissionDenied(String),
    #[error("Bare repositories are not supported yet: {0}")]
    Bare(String),
    #[error("Repository is corrupt: {0} ({1})")]
    Corrupt(String, String),
    #[error("Repository cannot be opened: {0} ({1})")]
    Other(String, String),
}
