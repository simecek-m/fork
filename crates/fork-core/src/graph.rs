//! Incremental lane layout for the history graph.
//!
//! Commits arrive in topological order (child always before parent), so the
//! graph can be computed page by page: [`GraphBuilder`] keeps its state between
//! pages and every commit is processed exactly once.
//!
//! Pravidla:
//! * one lane = one branch; a lane continues through first parents,
//! * a commit awaited by several lanes goes into the lane of the most important branch
//!   (main before dev before feature…), the other lanes merge into it,
//! * each lane instance gets its color from the branch of the first commit placed on it.

use std::collections::HashMap;

use git2::Oid;

use crate::model::{BranchKind, Segment};

/// Branch label used for coloring: lower `rank` = higher priority.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Label {
    pub rank: u32,
    pub color: u16,
}

/// Lane colors: 0 main, 1 dev, 2 feature, 3 fix, 4.. others cyclically.
pub const OTHER_COLORS: u16 = 4;

pub fn color_of(kind: BranchKind, other_index: usize) -> u16 {
    match kind {
        BranchKind::Main => 0,
        BranchKind::Dev => 1,
        BranchKind::Feature => 2,
        BranchKind::Fix => 3,
        BranchKind::Other => 4 + (other_index % OTHER_COLORS as usize) as u16,
    }
}

#[derive(Debug, Clone, Copy)]
struct Slot {
    expect: Oid,
    lane: u32,
    /// Reserved lane (main, dev) that is drawn only from the branch tip down.
    hidden: bool,
}

#[derive(Debug, Default)]
pub struct GraphBuilder {
    slots: Vec<Option<Slot>>,
    next_lane: u32,
    /// Color of the lane instance, once known.
    lane_color: HashMap<u32, u16>,
    /// Branch label for commits not processed yet (inherited through first parents).
    pending_label: HashMap<Oid, Label>,
    /// Labels of branch tips.
    tip_labels: HashMap<Oid, Label>,
    /// Colors resolved since the last `take_new_colors`.
    new_colors: Vec<(u32, u16)>,
}

pub struct Placed {
    pub column: u16,
    pub lane: u32,
    pub segments: Vec<Segment>,
    pub width: u16,
}

impl GraphBuilder {
    pub fn new(tip_labels: HashMap<Oid, Label>) -> Self {
        GraphBuilder { tip_labels, ..Default::default() }
    }

    /// Reserves lanes on the left for the main branches (main, then dev) so they
    /// have a fixed place in the graph as in the design, even when their tip is not at the top.
    pub fn reserve(&mut self, tips: &[(Oid, u16)]) {
        for &(tip, color) in tips {
            if self.slots.iter().flatten().any(|s| s.expect == tip) {
                continue;
            }
            let lane = self.new_lane();
            self.set_color(lane, color);
            self.slots.push(Some(Slot { expect: tip, lane, hidden: true }));
        }
    }

    fn new_lane(&mut self) -> u32 {
        let id = self.next_lane;
        self.next_lane += 1;
        id
    }

    fn free_slot(&mut self) -> usize {
        if let Some(i) = self.slots.iter().position(|s| s.is_none()) {
            i
        } else {
            self.slots.push(None);
            self.slots.len() - 1
        }
    }

    fn lane_rank(&self, lane: u32) -> u16 {
        // Unknown color = lowest priority.
        self.lane_color.get(&lane).copied().unwrap_or(u16::MAX)
    }

    fn set_color(&mut self, lane: u32, color: u16) {
        if let std::collections::hash_map::Entry::Vacant(e) = self.lane_color.entry(lane) {
            e.insert(color);
            self.new_colors.push((lane, color));
        }
    }

    pub fn take_new_colors(&mut self) -> Vec<(u32, u16)> {
        std::mem::take(&mut self.new_colors)
    }

    fn label_of(&mut self, id: Oid) -> Option<Label> {
        let inherited = self.pending_label.remove(&id);
        let tip = self.tip_labels.get(&id).copied();
        match (inherited, tip) {
            (Some(a), Some(b)) => Some(if b.rank <= a.rank { b } else { a }),
            (a, b) => a.or(b),
        }
    }

    /// Processes one commit and returns its position and line segments.
    pub fn place(&mut self, id: Oid, parents: &[Oid]) -> Placed {
        let label = self.label_of(id);
        // The first parent inherits the label (unless it has a better one).
        if let (Some(l), Some(p0)) = (label, parents.first()) {
            let e = self.pending_label.entry(*p0).or_insert(l);
            if l.rank < e.rank {
                *e = l;
            }
        }

        let mut segments = Vec::new();

        // Lanes waiting for this commit.
        let waiting: Vec<usize> = self
            .slots
            .iter()
            .enumerate()
            .filter_map(|(i, s)| s.filter(|s| s.expect == id).map(|_| i))
            .collect();

        // Pick a lane: the one with the most important color, leftmost on a tie.
        let column = if waiting.is_empty() {
            let col = self.free_slot();
            let lane = self.new_lane();
            self.slots[col] = Some(Slot { expect: id, lane, hidden: false });
            col
        } else {
            *waiting
                .iter()
                .min_by_key(|&&i| (self.lane_rank(self.slots[i].unwrap().lane), i))
                .unwrap()
        };
        let lane = self.slots[column].unwrap().lane;
        let fresh = waiting.is_empty();

        // The lane instance color is set by the first commit placed on it.
        let color = match label {
            Some(l) => l.color,
            None => 4 + (lane % OTHER_COLORS as u32) as u16,
        };
        self.set_color(lane, color);

        // Top half: pass-through lanes go straight, waiting lanes merge into the dot.
        for (i, s) in self.slots.iter().enumerate() {
            if let Some(s) = s {
                if (fresh && i == column) || s.hidden {
                    continue; // a new (or reserved) lane starts at the dot
                }
                let to = if s.expect == id { column } else { i };
                segments.push(Segment { half: 0, from: i as u16, to: to as u16, lane: s.lane });
            }
        }
        for &i in &waiting {
            if i != column {
                self.slots[i] = None;
            }
        }

        // Bottom half: parents.
        let mut bottom_from_node: Vec<(usize, u32)> = Vec::new();
        match parents.first() {
            None => {
                self.slots[column] = None;
            }
            Some(&p0) => {
                // The lane continues through the first parent until it reaches it; lanes
                // merge only at the common ancestor (one lane = one branch).
                self.slots[column] = Some(Slot { expect: p0, lane, hidden: false });
                bottom_from_node.push((column, lane));
            }
        }
        for &p in parents.iter().skip(1) {
            let existing = self
                .slots
                .iter()
                .enumerate()
                .find(|(_, s)| s.map(|s| s.expect == p).unwrap_or(false))
                .map(|(i, s)| (i, s.unwrap().lane));
            match existing {
                Some((i, l)) => {
                    if let Some(s) = self.slots[i].as_mut() {
                        s.hidden = false;
                    }
                    bottom_from_node.push((i, l))
                }
                None => {
                    let col = self.free_slot();
                    let l = self.new_lane();
                    self.slots[col] = Some(Slot { expect: p, lane: l, hidden: false });
                    bottom_from_node.push((col, l));
                }
            }
        }

        // Other lanes continue straight.
        let from_node: Vec<usize> = bottom_from_node.iter().map(|(i, _)| *i).collect();
        for (i, s) in self.slots.iter().enumerate() {
            if let Some(s) = s {
                if !from_node.contains(&i) && !s.hidden {
                    segments.push(Segment { half: 1, from: i as u16, to: i as u16, lane: s.lane });
                }
            }
        }
        for (i, l) in bottom_from_node {
            segments.push(Segment { half: 1, from: column as u16, to: i as u16, lane: l });
        }

        // Trim free lanes at the end.
        while matches!(self.slots.last(), Some(None)) {
            self.slots.pop();
        }

        let width = segments
            .iter()
            .map(|s| s.from.max(s.to) + 1)
            .chain(std::iter::once(column as u16 + 1))
            .max()
            .unwrap_or(1);

        Placed { column: column as u16, lane, segments, width }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn oid(n: u8) -> Oid {
        let mut b = [0u8; 20];
        b[19] = n;
        Oid::from_bytes(&b).unwrap()
    }

    #[test]
    fn linear_history_stays_in_one_lane() {
        let mut g = GraphBuilder::new(HashMap::new());
        let a = g.place(oid(3), &[oid(2)]);
        let b = g.place(oid(2), &[oid(1)]);
        let c = g.place(oid(1), &[]);
        assert_eq!((a.column, b.column, c.column), (0, 0, 0));
        assert_eq!(a.lane, c.lane);
        assert_eq!(c.width, 1);
    }

    #[test]
    fn branch_and_merge() {
        // 4 = merge(3, 2); 3 -> 1; 2 -> 1; 1 root
        let mut tips = HashMap::new();
        tips.insert(oid(4), Label { rank: 0, color: 0 });
        let mut g = GraphBuilder::new(tips);
        let m = g.place(oid(4), &[oid(3), oid(2)]);
        assert_eq!(m.column, 0);
        assert!(m.segments.iter().any(|s| s.half == 1 && s.from == 0 && s.to == 1));
        let x = g.place(oid(3), &[oid(1)]);
        assert_eq!(x.column, 0);
        let y = g.place(oid(2), &[oid(1)]);
        assert_eq!(y.column, 1);
        let r = g.place(oid(1), &[]);
        assert_eq!(r.column, 0);
        // lane 1 merges into lane 0
        assert!(r.segments.iter().any(|s| s.half == 0 && s.from == 1 && s.to == 0));
        assert_eq!(r.width, 2);
    }

    #[test]
    fn main_lane_wins_when_two_lanes_wait() {
        // feature tip 5 -> 3, main tip 4 -> 3, 3 root
        let mut tips = HashMap::new();
        tips.insert(oid(5), Label { rank: 2, color: 2 });
        tips.insert(oid(4), Label { rank: 0, color: 0 });
        let mut g = GraphBuilder::new(tips);
        let f = g.place(oid(5), &[oid(3)]);
        let m = g.place(oid(4), &[oid(3)]);
        assert_eq!((f.column, m.column), (0, 1));
        let r = g.place(oid(3), &[]);
        // the common ancestor sits on the main lane (column 1)
        assert_eq!(r.column, 1);
        assert_eq!(r.lane, m.lane);
    }

    #[test]
    fn reserved_main_lane_stays_left() {
        // feature tip 3 -> 1, main tip 2 -> 1, 1 root; main has reserved column 0
        let mut tips = HashMap::new();
        tips.insert(oid(3), Label { rank: 2, color: 2 });
        tips.insert(oid(2), Label { rank: 0, color: 0 });
        let mut g = GraphBuilder::new(tips);
        g.reserve(&[(oid(2), 0)]);
        let f = g.place(oid(3), &[oid(1)]);
        assert_eq!(f.column, 1);
        // the reserved lane is not drawn above its tip
        assert!(f.segments.iter().all(|s| s.from != 0 && s.to != 0));
        let m = g.place(oid(2), &[oid(1)]);
        assert_eq!(m.column, 0);
        assert!(m.segments.iter().all(|s| !(s.half == 0 && s.from == 0)));
        let r = g.place(oid(1), &[]);
        assert_eq!(r.column, 0);
    }
}
