// Bridge to the native layer (Rust). Types mirror fork-core::model.
import { invoke } from '@tauri-apps/api/core';

export type BranchKind = 'main' | 'dev' | 'feature' | 'fix' | 'other';
export interface Branch { name: string; tip: string; kind: BranchKind; isHead: boolean; color: number }
export interface Tag { name: string; target: string }
export type Head = { kind: 'branch'; name: string; target: string | null } | { kind: 'detached'; target: string };
export interface RepoRefs { root: string; name: string; head: Head; branches: Branch[]; tags: Tag[] }
export interface DiffTarget { commit: string; path: string; color: number }
export interface RefLabel { kind: 'branch' | 'tag' | 'head'; name: string; isHead: boolean; color: number }
export interface Segment { half: 0 | 1; from: number; to: number; lane: number }
export interface GraphRow {
  index: number; id: string; short: string; subject: string; author: string; time: number;
  parents: string[]; column: number; lane: number; segments: Segment[]; width: number; refs: RefLabel[];
}
export interface HistoryPage { rows: GraphRow[]; laneColors: [number, number][]; done: boolean; loaded: number }
export interface ListCommit { id: string; short: string; subject: string; author: string; time: number }
/** A focused branch: relation to its base, the commits only it has, and where it left the base. */
export interface BranchInfo {
  name: string; base: string | null; ahead: number; behind: number; forkPoint: string | null; unique: ListCommit[]; uniqueIds: string[];
}
/** kind: A added, M modified, D deleted, R renamed, T type changed, U conflicted, ? untracked. */
export interface WorkingFile { path: string; oldPath: string | null; kind: string; staged: boolean }
export interface WorkingStatus { files: WorkingFile[]; total: number }
export interface Person { name: string; email: string; time: number; offset: number }
export interface ChangedFile { kind: string; path: string; oldPath: string | null; additions: number; deletions: number; binary: boolean }
export interface CommitDetail {
  id: string; short: string; subject: string; body: string; author: Person; committer: Person;
  parents: string[]; branches: string[]; tags: string[]; files: ChangedFile[]; fileCount: number; additions: number; deletions: number;
}
export interface DiffLine { kind: '+' | '-' | ' ' | '\\'; oldNo: number | null; newNo: number | null; text: string }
export interface Hunk { header: string; lines: DiffLine[] }
export interface FileDiff { path: string; binary: boolean; tooLarge: boolean; truncated: boolean; totalLines: number; hunks: Hunk[] }
export interface BranchRelation { name: string; base: string | null; ahead: number; behind: number }
export interface RecentRepo { path: string; name: string; branch: string | null; opened: number }
export interface RecentEntry extends RecentRepo { exists: boolean }
export interface RepoPrefs {
  sideWidth?: number | null;
  /** Widths of the Author, ID and Date columns of the history graph. */
  authorWidth?: number | null;
  idWidth?: number | null;
  dateWidth?: number | null;
  /** Sidebar sections the user folded away. */
  branchesCollapsed?: boolean;
  tagsCollapsed?: boolean;
}
export interface Config {
  theme: 'dark' | 'light' | 'system';
  textSize: 'small' | 'medium' | 'large';
  density: 'compact' | 'regular';
  language: 'cs' | 'en';
  dateFormat: 'system' | 'cs' | 'iso' | 'us';
  pageSize: number;
  onStartup: 'last' | 'welcome';
  recent: RecentRepo[];
  /** Command palette: most recently used command IDs (newest first). */
  recentCommands: string[];
  repos: Record<string, RepoPrefs>;
  /** Main window panel widths (the same for every repository); null = default. */
  sidebarWidth: number | null;
  detailWidth: number | null;
  detailCollapsed: boolean;
}
export type OpenErrorKind = 'missing' | 'notARepository' | 'permissionDenied' | 'bare' | 'corrupt' | 'other';
export interface OpenError { kind: OpenErrorKind; path: string | [string, string] }
export interface Opened { generation: number; refs: RepoRefs; prefs: RepoPrefs }
export interface VersionInfo { version: string; os: string; arch: string; libgit2: string; git: string | null }

export type InfoEvent =
  | { kind: 'dirty'; generation: number; count: number }
  | { kind: 'total'; generation: number; count: number }
  | { kind: 'relations'; generation: number; relations: BranchRelation[] }
  | { kind: 'count'; generation: number; name: string; count: number };

export const api = {
  getConfig: () => invoke<Config>('get_config'),
  setConfig: (patch: Partial<Config>) => invoke<Config>('set_config', { patch }),
  listRecent: () => invoke<RecentEntry[]>('list_recent'),
  removeRecent: (path: string) => invoke<void>('remove_recent', { path }),
  clearRecent: () => invoke<RecentRepo[]>('clear_recent'),
  restoreRecent: (recent: RecentRepo[]) => invoke<void>('restore_recent', { recent }),
  setRepoPrefs: (root: string, prefs: RepoPrefs) => invoke<void>('set_repo_prefs', { root, prefs }),
  openRepo: (path: string) => invoke<Opened>('open_repo', { path }),
  startLoading: (generation: number) => invoke<void>('start_loading', { generation }),
  loadMore: (generation: number) => invoke<void>('load_more', { generation }),
  cancelLoading: () => invoke<void>('cancel_loading'),
  closeRepo: () => invoke<void>('close_repo'),
  commitDetail: (id: string) => invoke<CommitDetail>('commit_detail', { id }),
  /** Palette search over all commits (ID prefix or message); a newer call cancels the running one. */
  searchCommits: (query: string, limit: number) => invoke<ListCommit[]>('search_commits', { query, limit }),
  /** `full`: the whole file with its changes marked, instead of the changed hunks only. */
  fileDiff: (id: string, path: string, oldPath: string | null, full: boolean) => invoke<FileDiff>('file_diff', { id, path, oldPath, full }),
  /** Shows a file of a commit in the diff window (opens it, or switches the open one). */
  openDiff: (commit: string, path: string, color: number) => invoke<void>('open_diff', { commit, path, color }),
  diffTarget: () => invoke<DiffTarget | null>('diff_target'),
  /** A branch for the focus and the detail panel. */
  branchInfo: (name: string) => invoke<BranchInfo>('branch_info', { name }),
  /** Changed files in the working copy (read-only). */
  workingStatus: () => invoke<WorkingStatus>('working_status'),
  versionInfo: () => invoke<VersionInfo>('version_info'),
  openSettings: (section?: string) => invoke<void>('open_settings', { section: section ?? null }),
  /** Folder passed on the command line (`fork <path>`), returned once. */
  takeStartPath: () => invoke<string | null>('take_start_path'),
};

export function errorPath(e: OpenError): { path: string; message: string } {
  if (Array.isArray(e.path)) return { path: e.path[0], message: e.path[1] };
  return { path: e.path, message: '' };
}

export function isOpenError(e: unknown): e is OpenError {
  return typeof e === 'object' && e !== null && 'kind' in e;
}
