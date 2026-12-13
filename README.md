<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="128" height="128" alt="Fork icon">
</p>

<h1 align="center">Fork</h1>

<p align="center">
  <strong>A fast, read-only Git history viewer for Windows and macOS.</strong><br>
  Branches, tags and the commit graph at a glance, without ever touching your repository.
</p>

<p align="center">
  Windows&nbsp;10/11 · macOS · Rust + libgit2 · Tauri&nbsp;2 · Preact · MIT
</p>

---

## What it is

Fork opens a Git repository and shows its **branches, tags and history as a graph**, with the
details of every commit and the diff of every file. It is a viewer only: it never checks out,
fetches, pushes or writes to the index, so you can keep it open next to your editor or another Git
tool and it simply follows what happens in the repository.

**Use it to**

- see how branches relate: where a branch forked, how far it is ahead of or behind its base,
  whether it is already merged;
- browse history quickly, even in large repositories (the graph is computed page by page in the
  background and cached);
- read a commit: its message, author, parents, the branches that contain it and the changed files;
- review a file's changes in a separate diff window, unified or side by side, with syntax
  highlighting;
- find anything from the keyboard with the command palette.

## Highlights

| Feature | |
|---|---|
| **Commit graph** | One lane per branch, coloured by kind (main, dev, feature, fix), working copy as the first node. |
| **Branch focus** | Click a branch to dim everything else and see its own commits and fork point. |
| **Diff window** | Changes only or the whole file, unified or side by side, syntax-highlighted. |
| **Command palette** | One fuzzy search over commands, branches, tags and commits (Ctrl+K / ⌘K). |
| **Never blocks** | Everything loads in the background; the graph is cached between runs. |
| **Live** | Watches `.git` and reloads in place when another tool commits, fetches or checks out. |
| **Read-only** | No checkout, fetch, push or index writes. Ever. |
| **Dark & light** | Soft style in both themes, following the system; Czech and English UI. |

## Features in detail

### Main window

One window, three flat parts side by side: **sidebar | History | detail panel**, separated by
hairlines, no raised cards or shadows. There are no dialogs: everything selected shows in the detail
panel; only file diffs open in their own window.

The window has no title bar: the top row of its panels is the title bar (drag it, double-click to
maximize). On Windows the page draws minimize / maximize / close at the top right, while resizing,
snapping and the window shadow stay native; on macOS the traffic lights float above the repository
card. The Settings window keeps the native title bar.

**Panel widths.** Drag the hairline between the panels (it turns into an accent line and a chip shows
the width), or focus it and use ← / → (16 px); a double-click restores the default. Sidebar 200–400 px
(default 252), detail panel 300–560 px (default 372), History at least 420 px; both widths are saved
once for all repositories. When the window gets narrower, the detail panel shrinks first; once even its
minimum doesn't fit, it hides and opens over the graph when a commit or the working copy is selected
(Esc or a click beside it closes it).

**Hiding the detail panel.** Dragging its divider more than 80 px past its minimum hides the panel (the
chip says "hidden"; → at the minimum does the same) and the History reaches the right edge. A 7 px strip
on the right edge brings it back: drag it left more than 120 px, double-click it or press ← on it.
Ctrl+I / ⌥⌘I and the palette ("Detail panel: toggle / show / hide") do the same. Selecting a commit
keeps it hidden; Enter or a double-click on a row shows it again. The state is saved. The Author, ID
and When columns can be resized the same way (arrow keys by 8 px) and are saved per repository.

### Sidebar

One flat list with the same hover tint on every row.

- **Repository card** – a folder tile, the repository name and "synced 2 min ago" (exact time and folder
  in tooltips). The icon button on its right reloads; a click anywhere else opens the repository menu
  (recent repositories, Open another folder…, Close repository). Settings is the only link at the bottom.
- **Working copy** – a dashed ring in the HEAD lane colour, the checked-out branch, "2 uncommitted
  changes" and a HEAD chip. It is also the first node of the graph. Selecting it lists the changed files
  as `git status` does (kind, staged), read-only.
- **Branches** – a dot in the lane colour, the name with a muted prefix such as `feature/` (bold for the
  checked-out branch), and ↑ ahead ↓ behind against the base branch (main, or dev when it is closer),
  "base" for a base branch or "merged" when the branch has no commits of its own.

**Branch focus.** A left click focuses the branch: the whole graph stays, commits outside the branch are
dimmed, its own commits are bold and the commit where it left its base is labelled "forked from dev". A
chip "others dimmed" appears in the History header; a second click, × on the chip or Esc clears the
focus. The detail panel then shows the branch: its base, ↑/↓, tip, fork point and its own commits.
Right-click (or Menu / Shift+F10) offers Move graph to tip and Copy branch name.

### History and graph

- **Header** – 40 px: the title, the focus chip and the command palette button.
- **Rows** – 36 px (29 px in compact density). The **When** column shows "today 09:42", "yesterday 16:05",
  older commits the date only, the working copy "now"; the exact time is in the tooltip.
- **Lanes** – one lane per branch, coloured by kind (main blue, dev pink, feature green, fix orange,
  others cyclically); main and dev have fixed lanes on the left. The graph is computed incrementally
  page by page, so large histories work too.

**Loading.** Everything runs in the background and the UI never freezes. Refs come first (the sidebar is
usable at once), then history in pages (2,000 by default, more when scrolling near the end). Uncommitted
changes, ahead/behind and commit counts are computed in a separate thread. The "Loading repository
history…" overlay covers only the graph and can be cancelled; switching the branch or repository cancels
any running load.

**Graph cache.** Computed rows with their lanes are stored in the app cache folder
(`%LOCALAPPDATA%\cz.fork.app\graph`, `~/Library/Caches/cz.fork.app/graph`), one file per repository,
keyed by every ref tip, HEAD, the page size and the format version. When the key matches, the rows
appear at once; any moved branch or tag recomputes them. At most 20,000 rows per repository and 200 MB in
total (least recently used first out).

**Watching `.git`.** Refs, HEAD, packed-refs and the index are watched (debounced 500 ms). When a branch,
tag or HEAD moves, the view reloads in place and keeps the scroll position, selection and focus. An index
change only updates the uncommitted-changes count.

### Detail panel

Shows the selection – a commit, a branch, the working copy – or, with nothing selected, an overview of
the repository (folder, HEAD, branch, tag and commit counts, working copy). The ↑ / ↓ buttons and the
arrow keys in the graph move through the commits and the detail follows at once.

A commit shows the subject with its branch and tag labels; the message formatted (git's hard wraps
joined, bullet and numbered lists, `code`, trailers such as Refs: muted); the author with initials and
e-mail, the date, the full ID with copy, clickable parents and the branches containing it; and the
changed files with +/−.

### Diff window

Clicking a file (or Enter on it) opens its diff in a separate non-modal window, one per commit; another
file of the same commit reuses it.

- The header shows the kind, the path (copyable), +/−, two icon switches with tooltips – **Changes /
  Whole file** and **Unified / Side by side**, both remembered – and previous / next file with "1 / 4"
  (Alt+↑/↓, ⌥↑/⌥↓ on macOS). A second row shows the commit (ID, subject, author, time).
- **Changes** shows the changed hunks with three lines around them; **Whole file** shows every line with
  the changes marked in place. **Side by side** pairs a run of deleted lines with the added lines after it.
- Code is syntax-highlighted (highlight.js, common languages picked by file name; other files stay plain).
- Binary files and files over 4 MB show a note instead; diffs longer than 5,000 lines (20,000 in Whole
  file) are cut off.
- Esc closes the window; opening another repository closes all diff windows.

### Command palette

Ctrl+K / ⌘K (also Ctrl+Shift+P / ⇧⌘P), the ⌘ button in the History header or View › Command Palette… on
macOS. One search over commands, branches, tags and commits, case- and diacritics-insensitive with fuzzy
matching:

| Prefix | Searches |
|---|---|
| *(none)* | everything; an empty search shows the 3 most recent commands, then all |
| `>` | commands |
| `@` | branches and tags |
| `#` | commits, by ID prefix or message text (from 2 characters) |

Running a branch focuses it (no checkout); a tag or commit selects it in the detail panel. Commands: go to
branch / tag / HEAD, clear the branch focus, move the graph to the branch tip, copy its name, find commit,
copy ID (Ctrl+Shift+C / ⇧⌘C), open / switch / close / reload repository, theme, detail panel, row density,
settings, about. None of them changes the repository. Titles, shortcuts and macOS menu labels come from
one table, [`src/commands.json`](src/commands.json).

### Opening repositories

- **Welcome screen** – Choose folder… (native dialog), folder drag and drop, recent repositories (max. 10).
  The repository is found from a subfolder too (`.git` as a folder or a file). Errors (not a repository,
  no permission, bare or corrupted repository) are shown inline; a missing folder in the recent list is
  greyed out with a Remove button.
- **Command line** – `fork <folder>` opens that repository and wins over the "On startup" setting. Fork
  runs as a single instance: a second launch hands its folder to the running window. On macOS
  `open -a Fork <folder>` and Open With do the same.

### Settings

A separate non-modal 820×600 window; changes apply immediately. Windows: navigation on the left. macOS:
tabs with icons at the top, the height follows the content.

- **Appearance** – Dark / Light / System (following the system live), text size, row density.
- **General** – language, date format, page size, on startup, clearing recent repositories with Undo.
- **About** – version, copying version info (OS and git), third-party licenses.

Stored in `%APPDATA%\cz.fork.app\config.json` or `~/Library/Application Support/cz.fork.app/config.json`.

### Keyboard

| Action | Windows | macOS |
|---|---|---|
| Open repository | Ctrl+O | ⌘O |
| Reload | F5 / Ctrl+R | ⌘R |
| Close repository | Ctrl+W | ⌘W |
| Settings | Ctrl+, | ⌘, |
| Command palette | Ctrl+K / Ctrl+Shift+P | ⌘K / ⇧⌘P |
| Copy commit ID | Ctrl+Shift+C | ⇧⌘C |
| Detail panel | Ctrl+I | ⌥⌘I |
| Clear focus / close | Esc | Esc |

The whole window can be operated with the keyboard (lists with arrow keys, the detail follows the
selection), and graph rows have a screen reader label ("Commit … on branch …").

## Installing

Download the Windows setup `.exe` or the macOS `.dmg` from the GitHub releases. The builds are not
code-signed or notarized yet: Windows SmartScreen warns on first run, and on macOS use right-click → Open
the first time.

---

## Development

### Requirements

| | Windows | macOS |
|---|---|---|
| Rust (stable) | [rustup](https://rustup.rs) | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| Node.js 22+ (CI uses 22) | [nodejs.org](https://nodejs.org) or fnm / nvm | the same |
| Native toolchain | Visual Studio Build Tools (C++ workload) | Xcode Command Line Tools: `xcode-select --install` |
| WebView | WebView2 (included in Windows 10/11) | WKWebView (built in) |

### Running

```bash
npm ci                   # install JS dependencies
npm run tauri dev        # run the app with live reload
```

The first `tauri dev` compiles all Rust dependencies and takes a few minutes; later runs start in
seconds. Frontend changes reload instantly, Rust changes rebuild and restart the app.

> **Note:** Fork is a single-instance app. If an installed Fork is already running, the dev build hands
> its arguments to it and exits – quit the installed app first.

### Commands

| Command | What it does |
|---|---|
| `npm run tauri dev` | Run the app in development mode |
| `npm run tauri build` | Build installers: Windows setup `.exe` (NSIS), macOS `.app` + `.dmg` |
| `npm test` | Frontend unit tests ([`scripts/check.ts`](scripts/check.ts)) |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Typecheck and production build of the frontend |
| `cargo test -p fork-core` | Core tests (against the sample repository) |
| `scripts/sample-repo.sh /path/web-shop` | Create the sample web-shop repository from the design |

### Technology

| Layer | Solution |
|---|---|
| Shared core | Rust crate [`crates/fork-core`](crates/fork-core) on top of **libgit2** (`git2`, vendored, no network features) |
| Native layer | [Tauri 2](https://tauri.app): windows, system menu (macOS), folder picker, clipboard, folder drag and drop |
| UI | Preact + TypeScript (Vite), one set of screens for both platforms |
| Style | Soft style tokens in [`src/tokens.ts`](src/tokens.ts), a single source for both platforms and both themes |

### Project structure

```
crates/fork-core/      shared core (repo, refs, paged history, graph, ahead/behind, detail, diff)
  src/graph.rs         incremental graph lane layout
  tests/sample_repo.rs tests against the sample repository from the design
src-tauri/             native layer: commands, background threads, windows, macOS menu, settings
src/                   UI: welcome screen, main window with the detail panel, diff window, settings
  i18n/                strings (Czech by default, English)
scripts/               test runner, sample repository, macOS icon
```

### Continuous integration

GitHub Actions runs the core tests, the frontend build and the frontend tests on every push to `main` and
on pull requests ([`.github/workflows/test.yml`](.github/workflows/test.yml)). Installers are built only
for a release or locally with `npm run tauri build`.

### Releasing

1. Set the new version in `package.json`, `src-tauri/tauri.conf.json` and `Cargo.toml`
   (`[workspace.package]`), optionally write the notes to `.github/release-notes/vX.Y.Z.md`, and commit.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`
3. [`.github/workflows/release.yml`](.github/workflows/release.yml) checks that the tag matches all three
   versions, builds the Windows setup `.exe` (NSIS) and a universal macOS `.dmg`, and creates a **draft**
   release with them and the notes file as its text. It can also be run by hand for an existing tag
   (Actions → Release → Run workflow).
4. Review the draft on GitHub and publish it.

### Not implemented yet

- Installer signing and notarization.

## License

MIT
