//! Paged history walk with incremental graph layout.

use std::collections::HashMap;

use git2::{Oid, Repository, Revwalk, Sort};

use crate::graph::GraphBuilder;
use crate::model::{BranchKind, GraphRow, HistoryPage, RefLabel, RepoRefs};
use crate::repo::{push_all, ref_labels, short, tip_labels};

/// History loading state for one repository. It keeps the `Revwalk`, so the next
/// page continues where the previous one stopped.
pub struct History<'r> {
    repo: &'r Repository,
    walk: Revwalk<'r>,
    graph: GraphBuilder,
    labels: HashMap<String, Vec<RefLabel>>,
    loaded: usize,
    done: bool,
}

impl<'r> History<'r> {
    pub fn new(repo: &'r Repository, refs: &RepoRefs) -> Result<Self, git2::Error> {
        let mut walk = repo.revwalk()?;
        walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
        push_all(&mut walk, refs)?;
        let mut graph = GraphBuilder::new(tip_labels(refs));
        // Fixed lanes from the left: main (blue), then dev (pink).
        let mut reserved = Vec::new();
        for kind in [BranchKind::Main, BranchKind::Dev] {
            if let Some(b) = refs.branches.iter().find(|b| b.kind == kind) {
                if let Ok(oid) = Oid::from_str(&b.tip) {
                    reserved.push((oid, b.color));
                }
            }
        }
        graph.reserve(&reserved);
        Ok(History { repo, walk, graph, labels: ref_labels(refs), loaded: 0, done: false })
    }

    pub fn loaded(&self) -> usize {
        self.loaded
    }

    pub fn is_done(&self) -> bool {
        self.done
    }

    /// Walks `n` commits without returning them: used after rows were served from
    /// the on-disk cache, so the next page continues with identical lanes.
    pub fn skip(&mut self, n: usize, cancel: &dyn Fn() -> bool) -> Result<(), git2::Error> {
        while self.loaded < n && !self.done {
            let step = (n - self.loaded).min(1000);
            self.next_page(step, &mut |_| {}, cancel)?;
            if cancel() {
                break;
            }
        }
        // Colors were already sent with the cached rows.
        let _ = self.graph.take_new_colors();
        Ok(())
    }

    /// Loads up to `limit` more commits. `progress(n)` is called along the way;
    /// `cancel()` can stop loading early (whatever is done is returned).
    pub fn next_page(
        &mut self,
        limit: usize,
        progress: &mut dyn FnMut(usize),
        cancel: &dyn Fn() -> bool,
    ) -> Result<HistoryPage, git2::Error> {
        let mut rows = Vec::with_capacity(limit.min(4096));
        while rows.len() < limit {
            let Some(oid) = self.walk.next() else {
                self.done = true;
                break;
            };
            let oid = oid?;
            let c = self.repo.find_commit(oid)?;
            let parents: Vec<Oid> = c.parent_ids().collect();
            let placed = self.graph.place(oid, &parents);
            let id = oid.to_string();
            let refs = self.labels.get(&id).cloned().unwrap_or_default();
            rows.push(GraphRow {
                index: self.loaded,
                short: short(&oid),
                subject: c.summary().map(str::to_string).unwrap_or_else(|| String::from_utf8_lossy(c.message_bytes()).lines().next().unwrap_or("").to_string()),
                author: c.author().name().unwrap_or("").to_string(),
                time: c.author().when().seconds(),
                parents: parents.iter().map(|p| p.to_string()).collect(),
                column: placed.column,
                lane: placed.lane,
                segments: placed.segments,
                width: placed.width,
                refs,
                id,
            });
            self.loaded += 1;
            if rows.len() % 250 == 0 {
                progress(rows.len());
                if cancel() {
                    break;
                }
            }
        }
        Ok(HistoryPage { rows, lane_colors: self.graph.take_new_colors(), done: self.done, loaded: self.loaded })
    }
}
