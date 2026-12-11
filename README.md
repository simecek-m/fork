# Fork

A **read-only** Git repository viewer for Windows and macOS, built from the "Fork / UI" design
(Soft style, dark theme by default). It shows branches, tags and history and never changes the
repository: no checkout, fetch, push or index writes.

## Technology

| Layer | Solution |
|---|---|
| Shared core | Rust crate [`crates/fork-core`](crates/fork-core) on top of **libgit2** (`git2`, vendored, no network features) |
| Native layer | [Tauri 2](https://tauri.app): windows, system menu (macOS), folder picker, clipboard, folder drag and drop |
| UI | Preact + TypeScript (Vite), one set of screens for both platforms |
| Style | Soft style tokens in [`src/tokens.ts`](src/tokens.ts), a single source for both platforms and both themes |

The application window is native: on Windows a system title bar with buttons on the right (WebView2),
on macOS a hidden title bar with the traffic lights at the top of the left panel (WKWebView).

## Structure

```
crates/fork-core/      shared core (repo, refs, paged history, graph, ahead/behind, detail)
  src/graph.rs         incremental graph lane layout
  tests/sample_repo.rs tests against the sample repository from the design
src-tauri/             native layer: commands, background threads, windows, macOS menu, settings
src/                   UI: welcome screen, main window, branch window, commit detail, settings
  i18n/                strings (Czech by default, English)
scripts/sample-repo.sh sample web-shop repository from the design
```

## Building

Requirements: Rust (stable), Node.js 22+, on Windows also Visual Studio Build Tools (C++) and WebView2
(included in Windows 10/11), on macOS the Xcode Command Line Tools.

```bash
npm ci
npm run tauri dev        # development with live reload
npm run tauri build      # installers: Windows .msi + .exe, macOS .app + .dmg
cargo test -p fork-core  # core tests
```

GitHub Actions runs the core tests and the frontend build on every push to `main` and on pull requests
([`.github/workflows/test.yml`](.github/workflows/test.yml)). It builds no installers: those are built locally
with `npm run tauri build`. Signing and notarization are not set up yet.

Sample repository from the design: `scripts/sample-repo.sh /path/web-shop`.

## How the design is implemented

**Main window**: two columns: branches and tags | History card with the graph at full width. The window
title is just "Fork" on both platforms. The repository switcher is a card at the top of the left panel (recent
repositories, Open another folder…, Close repository) and works with the keyboard too; Settings is at the
bottom of the left panel. The History header shows when the history was refreshed ("refreshed 3 min ago",
the exact time in a tooltip, "loading…" while loading), and on the right the Reload button and the Search
button that opens the command palette. The graph has Message, Author, ID and Date columns; the left panel
and the Author, ID and Date columns can be resized (drag, or the arrow keys on a column handle; double-click
restores the default) and are saved per repository.

**Branches in the sidebar**: there is no branch selection. Only the checked-out branch is marked: a 6 px bar in its
lane colour on a neutral tint, in place of its dot; a plain click on a branch does nothing (nothing is checked out). Its
actions are in the context menu.

**Uncommitted changes**: the first row of the graph, a dashed hollow dot on the HEAD lane with the number of
changed files. It is information only: it cannot be selected or opened.

**Branch context menu**: right-click a branch, or press the Menu key / Shift+F10 on it: Open commits in new
window (Alt+Enter / ⌥↵), Move graph to tip, Copy branch name. The same commands are in the command palette,
acting on the checked-out branch.

**Branch window**: a separate non-modal 760×640 window per branch (opening it again focuses the open one),
titled "Fork". The header shows the branch and its relation ("from dev · +3 / −5 · 8 commits"), a pin
button that keeps the window on top and a filter (message, ID or author; diacritics-insensitive; Ctrl+F / ⌘F).
The list has Date, ID, Message and Author columns: commits only this branch has come first, highlighted, then a
"Shared with dev" divider and the shared commits, muted. Enter or a double-click opens the commit detail in the
main window and focuses it. Branch windows refresh together with the main window (Reload or a change on disk)
and close when the repository closes or another one opens.

**Graph**: 40 px rows (32 px in compact density), one lane = one branch, colors by kind
(main blue, dev pink, feature green, fix orange, others cyclically); main and dev have fixed lanes
on the left. It is computed incrementally page by page, so it also works for large histories.

**Loading**: everything runs in the background and the UI never freezes. Refs come first (the left panel is
usable right away), then history in pages (2,000 by default, more when scrolling near the end). Uncommitted
changes, ahead/behind, commit counts and the total count are computed in a separate thread. The
"Loading repository history…" overlay covers only the graph and can be cancelled. Switching
the branch or repository cancels any running load.

**Graph cache**: computed history rows with their lanes are stored in the app cache folder
(`%LOCALAPPDATA%\cz.fork.app\graph`, `~/Library/Caches/cz.fork.app/graph`), one file per repository, keyed
by a hash of every ref tip, HEAD, the page size and the format version. When the key matches on reopen, the
rows appear at once; any moved branch or tag recomputes them. At most 20,000 rows per repository and 200 MB
in total (least recently used files are removed first).

**Watching `.git`**: refs, HEAD, packed-refs and the index are watched (debounced 500 ms). When a branch,
tag or HEAD moves (a commit, fetch or checkout in another tool), the view reloads in place and keeps the scroll
position and an open detail. An index change only updates the uncommitted-changes count.
The watcher stops when the repository is closed; Fork itself never writes to `.git`.

**Commit detail**: a modal dialog centered in the window on both platforms: full message, full ID
with copy, author and e-mail, author and commit dates (when they differ), clickable parents, branches and
tags containing the commit, changed files with +/−. Esc closes it, arrow keys move to adjacent commits.
Clicking a file (or Enter on it) expands its diff inline: hunk headers, old and new line numbers, +/− colours.
Binary files and files over 4 MB show a note instead, diffs longer than 5,000 lines are cut off.
Settings › Appearance › Commit detail can switch it to a non-modal inspector on the right: the graph stays
usable and the inspector follows the commit focused with the arrow keys.

**Command palette**: Ctrl+Shift+P / ⇧⌘P (also Ctrl+K / ⌘K), the Search button in the History header or
View › Command Palette… on macOS. One search over commands, branches, tags and commits, case- and
diacritics-insensitive with fuzzy matching; `>` limits it to commands, `@` to branches and tags, `#` to commits.
Commits are found by ID prefix or message text from 2 characters (at most 5, searched in the background in large
repositories). An empty search shows the 3 most recently used commands, then all available ones. A branch is
moves the graph to its tip (no checkout), a tag or commit opens its detail. Commands: go to branch / tag / HEAD, open the checked-out
branch's commits in a new window, move the graph to its tip, copy its name, find commit, open detail, copy ID (Ctrl+Shift+C / ⇧⌘C), open / switch / close / reload repository, theme, row density, settings,
about. None of them changes the repository. Titles, shortcuts and macOS menu labels come from one table,
[`src/commands.json`](src/commands.json).

**Welcome screen**: Choose folder… (native dialog), folder drag and drop, recent repositories (max. 10).
The repository is found from a subfolder too (`.git` as a folder or a file). Errors (not a repository, no
permission, bare repository, corrupted repository) are shown inline above the drop zone. A missing folder in
the recent list is greyed out with a Remove button.

**Command line**: `fork <folder>` opens that repository (a subfolder works too) and wins over the
"On startup" setting. Fork runs as a single instance: a second launch hands its folder to the running
window instead of opening another one. On macOS `open -a Fork <folder>` and Open With do the same.

**Settings**: a separate non-modal 820×600 window, single instance, changes apply immediately.
Windows: navigation on the left. macOS: tabs with icons at the top, the window height follows the content.
Appearance (Dark / Light / System, following the system live; text size; row density; commit detail as a dialog or an inspector),
General (language, date format, page size, on startup, clearing recent repositories with Undo),
About (version, copying version info including OS and git, third-party licenses).
Stored in `%APPDATA%\cz.fork.app\config.json` or `~/Library/Application Support/cz.fork.app/config.json`.

**Shortcuts**: Windows: Ctrl+O, F5 (also Ctrl+R), Ctrl+W, Ctrl+,, Ctrl+Shift+P (Ctrl+K), Ctrl+Shift+C, Alt+Enter. macOS: ⌘O, ⌘R,
⌘W, ⌘,, ⇧⌘P (⌘K), ⇧⌘C from the system menu (Fork, File with Recent, Edit, View, Window, Help); ⌥↵ for the branch window.

**Accessibility**: the whole window can be operated with the keyboard (lists with arrow keys, Enter opens
the detail), graph rows have a screen reader label ("Commit … on branch …").

## Not implemented yet (marked "later" / "optional" in the design)

- installer signing and notarization.
