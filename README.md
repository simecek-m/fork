<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" width="112" height="112" alt="Fork icon">
</p>

<h1 align="center">Fork</h1>

<p align="center">
  <strong>A fast, read-only Git history viewer for Windows and macOS.</strong><br>
  Windows&nbsp;10/11 · macOS · Rust + libgit2 · Tauri&nbsp;2 · Preact
</p>

<p align="center">
  <img src="docs/screenshots/main-dark.png" alt="Fork main window: sidebar, history graph and commit detail">
</p>

Fork shows a repository's **branches, tags and history as a graph**, with the detail of every commit
and the diff of every file. It never checks out, fetches, pushes or writes to the index, so it can stay
open next to your editor and simply follows what other tools do in the repository.

## Features

- **Commit graph** – one lane per branch, coloured by kind; loads in the background page by page and is
  cached between runs, so large histories open fast.
- **Branch focus** – click a branch to dim everything else; see its own commits, fork point and
  ↑ ahead / ↓ behind its base.
- **Foldable sidebar** – collapse the Branches or Tags list; remembered per repository.
- **Commit detail** – formatted message, author, parents, containing branches and changed files.
- **Diff window** – changes only or the whole file, unified or side by side, syntax-highlighted.
- **Working copy** – uncommitted changes as the first node of the graph, read-only.
- **Command palette** – one fuzzy search over commands (`>`), branches and tags (`@`) and commits (`#`).
- **Live** – watches `.git` and reloads in place, keeping scroll position and selection.
- **Dark and light** themes following the system, Czech and English UI, fully keyboard operable.

| Action | Windows | macOS |
|---|---|---|
| Command palette | Ctrl+K | ⌘K |
| Open / close repository | Ctrl+O / Ctrl+W | ⌘O / ⌘W |
| Reload | F5 | ⌘R |
| Copy commit ID | Ctrl+Shift+C | ⇧⌘C |
| Detail panel | Ctrl+I | ⌥⌘I |
| Settings | Ctrl+, | ⌘, |

`fork <folder>` opens a repository from the command line; a second launch reuses the running window.

| Diff window | Light theme |
|---|---|
| <img src="docs/screenshots/diff.png" alt="Diff window with syntax highlighting"> | <img src="docs/screenshots/main-light.png" alt="Main window in the light theme"> |

## Installing

Download the Windows setup `.exe` or the macOS `.dmg` from GitHub Releases. The builds are not signed
yet: Windows SmartScreen warns on first run, on macOS use right-click → Open the first time.

## Development

**Requirements:** Rust stable ([rustup](https://rustup.rs)), Node.js 22+, and Visual Studio Build Tools
(C++) on Windows or the Xcode Command Line Tools (`xcode-select --install`) on macOS.

```bash
npm ci
npm run tauri dev          # run with live reload (first build takes a few minutes)
npm test                   # frontend tests
npm run typecheck          # TypeScript check
cargo test -p fork-core    # core tests
npm run tauri build        # installers: NSIS .exe on Windows, .app + .dmg on macOS
```

Fork is single-instance: quit an installed Fork before `tauri dev`, otherwise the dev build hands over
to it and exits.

```
crates/fork-core/   Rust core on libgit2: refs, paged history, graph, diff
src-tauri/          Tauri layer: commands, windows, menu, settings
src/                Preact UI (i18n in src/i18n)
scripts/            test runner, sample repository (sample-repo.sh)
```

**Releasing:** set the version in `package.json`, `src-tauri/tauri.conf.json` and `Cargo.toml`, commit,
then push a `vX.Y.Z` tag. [`release.yml`](.github/workflows/release.yml) builds the installers and
creates a draft release (notes from `.github/release-notes/vX.Y.Z.md`) to review and publish.
