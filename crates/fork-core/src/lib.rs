//! Fork – shared core (Windows and macOS).
//!
//! Opening a repository, reading refs, paged history walk, graph lane layout,
//! ahead/behind and commit detail. The core never modifies the repository.

pub mod cache;
pub mod detail;
pub mod diff;
pub mod error;
pub mod graph;
pub mod history;
pub mod model;
pub mod repo;
pub mod search;

pub use error::OpenError;
pub use git2;

/// libgit2 version the app is built with (for "Copy version info").
pub fn libgit2_version() -> String {
    let (a, b, c) = git2::Version::get().libgit2_version();
    format!("{a}.{b}.{c}")
}
