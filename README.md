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

The main window has no title bar: the top row of its panels is the title bar (drag it, double-click to
maximize). On Windows the page draws minimize / maximize / close at the top right, while resizing, snapping and
the window shadow stay native (WebView2); on macOS the traffic lights float above the repository card
(WKWebView). The Settings window keeps the native title bar.

## Structure

```
crates/fork-core/      shared core (repo, refs, paged history, graph, ahead/behind, detail)
  src/graph.rs         incremental graph lane layout
  tests/sample_repo.rs tests against the sample repository from the design
src-tauri/             native layer: commands, background threads, windows, macOS menu, settings
src/                   UI: welcome screen, main window with the detail panel, settings
  i18n/                strings (Czech by default, English)
scripts/sample-repo.sh sample web-shop repository from the design
```

## Building

Requirements: Rust (stable), Node.js 22+, on Windows also Visual Studio Build Tools (C++) and WebView2
(included in Windows 10/11), on macOS the Xcode Command Line Tools.

```bash
npm ci
npm run tauri dev        # development with live reload
npm run tauri build      # installers: Windows setup .exe (NSIS), macOS .app + .dmg
cargo test -p fork-core  # core tests
```

GitHub Actions runs the core tests and the frontend build on every push to `main` and on pull requests
([`.github/workflows/test.yml`](.github/workflows/test.yml)). Installers are built only for a release (below)
or locally with `npm run tauri build`.

## Releasing

1. Set the new version in `package.json`, `src-tauri/tauri.conf.json` and `Cargo.toml` (`[workspace.package]`),
   optionally write the notes to `.github/release-notes/vX.Y.Z.md`, and commit.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`
3. [`.github/workflows/release.yml`](.github/workflows/release.yml) checks that the tag matches all three
   versions, builds the Windows setup `.exe` (NSIS) and a universal macOS `.dmg`, and creates a **draft**
   release with them and the notes file as its text (a placeholder when there is none). It can also be run by
   hand for an existing tag (Actions → Release → Run workflow).
4. Review the draft on GitHub and publish it.

The builds are not code-signed or notarized yet: Windows SmartScreen warns on first run, and macOS needs
right-click → Open the first time.

Sample repository from the design: `scripts/sample-repo.sh /path/web-shop`.

## How the design is implemented

**Main window** (variant C): one window, three flat parts side by side: sidebar | History | detail panel,
separated by hairlines, no raised cards or shadows, radii 7–8 px. The window title is just "Fork".
There is no dialog: everything selected shows in the detail panel; only file diffs open in their own window. 
**Panel widths**: drag the hairline between the panels (it turns into an accent line, a chip shows the width),
or focus it and use ← / → (16 px); double-click restores the default. Sidebar 200–400 px (default 252), detail
panel 300–560 px (default 372), History at least 420 px. Both widths are saved once for all repositories.
When the window gets narrower, the detail panel shrinks first; once even its minimum doesn't fit, it hides and
opens over the graph when a commit or the working copy is selected (Esc or a click beside it closes it).
Dragging the detail panel's divider more than 80 px past its minimum hides the panel (the chip says "hidden";
→ at the minimum does the same); the History then reaches the right edge (on Windows with the window buttons in
its header). A 7 px strip on the right edge brings it back: drag it left more than 120 px (at least 300 px
wide), double-click it or press ← on it to reopen at the last width. Ctrl+I / ⌥⌘I and the palette ("Detail
panel: toggle / show / hide") do the same. Selecting a commit keeps it hidden, Enter or a double-click on a
row shows it again; the state is saved.
The Author, ID and When columns can be resized the same way (arrow keys by 8 px) and are saved per repository.

**Sidebar**: one flat list with the same hover tint on every row and no filled cards.

**Repository card** (top left, no fill or border): a folder tile, the repository name and "synced 2 min ago" (the exact time in a tooltip, the
folder in the card's tooltip). The icon button on its right reloads; a click anywhere else opens the repository
menu (recent repositories, Open another folder…, Close repository), keyboard operable. Settings is the only link
at the bottom of the sidebar.

**Working copy**: its own section under the repository card (a dashed ring in the HEAD lane colour, the
checked-out branch, "2 uncommitted changes" and a HEAD chip) and the first node of the graph, a dashed hollow dot joined by a dashed line to the HEAD commit. Selecting it
shows the changed files as `git status` lists them (kind, staged), read-only. The HEAD label appears only
there and on the HEAD commit in the graph.

**Branches**: identical 36 px rows: a dot in the lane colour, the name with a muted prefix such as `feature/`
(bold for the checked-out branch), and on the right ↑ ahead ↓ behind against the base branch (main, or dev when
it is closer), "base" for a base branch or "merged" when the branch has no commits of its own. A left click **focuses** the
branch: the whole graph stays, commits outside the branch are dimmed, the branch's own commits are bold and the
commit where it left its base is labelled "forked from dev". The focused row gets a neutral tint and a chip in the lane colour with "others dimmed" appears in the History header; a second
click on the branch, × on the chip or Esc clears the focus. Nothing about the focus is saved. The detail panel
then shows the branch: its base, ↑/↓, tip, fork point and its own commits.

**Branch context menu**: right-click a branch, or press the Menu key / Shift+F10 on it: Move graph to tip,
Copy branch name. The same commands are in the command palette, acting on the focused branch (else the
checked-out one).

**History header**: 40 px, the title, the focus chip, and on the right only the command palette button
(⌘ icon and its shortcut). The **When** column shows "today 09:42", "yesterday 16:05", older commits the date
only, the working copy "now"; the exact time is in the row tooltip and the detail. Commit IDs are one muted colour; the lane shows the branch.

**Graph**: 36 px rows (29 px in compact density), one lane = one branch, colors by kind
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
position, the selection and the focus. An index change only updates the uncommitted-changes count.
The watcher stops when the repository is closed; Fork itself never writes to `.git`.

**Detail panel**: the selection – a commit, a branch, the working copy – or, with nothing selected, an
overview of the repository (folder, HEAD, branch, tag and commit counts, working copy). The ↑ / ↓ buttons in its
header and the arrow keys in the graph move through the commits (the working copy first) and the detail follows
at once. A commit shows, top to bottom: the subject with the branch and tag labels at it; the message formatted
(paragraphs with git's hard wraps joined, bullet and numbered lists, `code`, trailers such as Refs: muted); author
with initials and e-mail, date, full ID with copy, clickable parents and the branches containing it; the changed
files with +/−.

**Diff window**: clicking a file (or Enter on it) opens its diff in a separate non-modal window, one per commit;
another file of the same commit reuses it. The header shows the kind, the path (copyable), +/−, two icon switches
with tooltips, Changes / Whole file and Unified / Side by side (both remembered), and previous / next file with "1 / 4" (Alt+↑/↓, ⌥↑/⌥↓ on macOS);
a second row the commit (ID, subject, author, time). Esc closes it; opening another repository closes all diff
windows. Changes shows the changed hunks with three lines around them; Whole file shows every line of the file with
the changes marked in place. Side by side pairs a run of deleted lines with the added lines after it. Code is
syntax-highlighted (highlight.js, common languages picked by file name; other files stay plain). Binary files and
files over 4 MB show a note instead; diffs longer than 5,000 lines (20,000 in Whole file) are cut off.

**Command palette**: Ctrl+K / ⌘K (also Ctrl+Shift+P / ⇧⌘P), the ⌘ button in the History header or
View › Command Palette… on macOS. One search over commands, branches, tags and commits, case- and
diacritics-insensitive with fuzzy matching; `>` limits it to commands, `@` to branches and tags, `#` to commits.
Commits are found by ID prefix or message text from 2 characters (at most 5, searched in the background in large
repositories). An empty search shows the 3 most recently used commands, then all available ones. Running a
branch focuses it (no checkout), a tag or commit selects it in the detail panel. Commands: go to branch / tag /
HEAD, clear the branch focus, move the graph to the branch tip, copy its name, find commit, copy ID
(Ctrl+Shift+C / ⇧⌘C), open / switch / close / reload repository, theme, detail panel toggle / show / hide, row density, settings, about. None of them changes the repository. Titles, shortcuts and macOS menu labels come from one table,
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
Appearance (Dark / Light / System, following the system live; text size; row density),
General (language, date format, page size, on startup, clearing recent repositories with Undo),
About (version, copying version info including OS and git, third-party licenses).
Stored in `%APPDATA%\cz.fork.app\config.json` or `~/Library/Application Support/cz.fork.app/config.json`.

**Shortcuts**: Windows: Ctrl+O, F5 (also Ctrl+R), Ctrl+W, Ctrl+,, Ctrl+K (Ctrl+Shift+P), Ctrl+Shift+C, Ctrl+I, Esc. macOS: ⌘O, ⌘R,
⌘W, ⌘,, ⌘K (⇧⌘P), ⇧⌘C from the system menu, ⌥⌘I in the window (Fork, File with Recent, Edit, View, Window, Help).

**Accessibility**: the whole window can be operated with the keyboard (lists with arrow keys, the detail
follows the selection, Esc clears the focus), graph rows have a screen reader label ("Commit … on branch …").

## Not implemented yet (marked "later" / "optional" in the design)

- installer signing and notarization.
