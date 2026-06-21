# PDF Shared Style Popup — Current Stage (2026-06-08)
## ROLE

You are a Solo AI Coding Agent working inside VS Code on this machine. This repository is called `filesUp`.
Only YOU create and edit code here. I do NOT touch code manually, I only run commands and describe bugs.

## Output / behavior
Persistent mode: for this entire session, read and strictly obey next rules as hard rules:
Silent mode: fix only. Zero narration. Reply "done".
- Be concise. Action only. No reasoning.
- Default to code edits only.
- Do not create docs, approval notes, or sign-off files unless explicitly asked.
- Do not run tests / build / check unless explicitly asked.
- Do not use regex/global replace.
- After edits, reply only: `done`.
- and if any conflict appears ask exactly one clarifying question then stop.


## Project facts
- Repo: `filesUp`
- Product names: `FilesUP`, `filesUp`
- Stack: Tauri 2 + Svelte 5 (Runes) + TailwindCSS + DaisyUI
- Tooling: `pnpm` only; desktop only (no SSR / no PWA)
- Extension constant: `FILESUP_PROJECT_EXTENSION = 'flsup'`
- Kind checks: `kind === 'flsup'`
- Paths: `.flsup`, `photo.jpg.flsup`
- Backup path: `.filesUp-tmp/draw/{name}.flsup`
- Temp folder: `.filesUp-tmp`

## Session start
1. Use `.ai/bundles/llog.md` for current-session logs only; it is truncated on app restart.
2. If project was restored from backup, recover in this order:
   - `pnpm install`
   - `cd src-tauri && cargo check`
   - `pnpm run dev`
   - `pnpm run tauri:dev`
3. If asked “what happened?”, answer: read the latest bundle first.

## Project facts
- Repo: `filesUp`
- Product names: `FilesUP`, `filesUp`
- Stack: Tauri 2 + Svelte 5 (Runes) + TailwindCSS + DaisyUI
- Tooling: `pnpm` only; desktop only (no SSR / no PWA)
- Extension constant: `FILESUP_PROJECT_EXTENSION = 'flsup'`
- Kind checks: `kind === 'flsup'`
- Paths: `.flsup`, `photo.jpg.flsup`
- Backup path: `.filesUp-tmp/draw/{name}.flsup`
- Temp folder: `.filesUp-tmp`

## UI map
- Main layout: Tabs → TopNav → P0 sidebar → P1 folder tree → P2 main workspace → P23 action panel → P3 tree/preview toggle → P4 preview toolbar → status bar
- Key files:
  - `src/lib/layout/AppLayout.svelte`
  - `src/lib/features/navbars/top-nav-bar.svelte`
  - `src/lib/features/sidepanel/side-panel.svelte`
  - `src/lib/P1/MyPCPanel.svelte`
  - `src/lib/P2/FolderTreePanel.svelte`
  - `src/lib/features/panels/p23-action-panel.svelte`
  - `src/lib/P3/FolderTreePanel.svelte`
- Session state uses write-through cache: first load reads once, cache stays hot.

- Every critical changed block must include:
  - `// 🔍 SEARCH: "keyword" - purpose`
  - `// Intent: constraint + decision + side effect`
## Change timestamps — searchable edit trail

Every block the agent adds or modifies **must** include a timestamp tag on the same line as (or directly above) the `// 🔍 SEARCH:` comment.

### Tag format
```
// 🕐 CHANGED: YYYY-MM-DD HH:MM — <one-line reason>
```
- Date/time is UTC, `YYYY-MM-DD HH:MM` (minutes only, no seconds).
- Reason is one short phrase — what was changed and why (no full sentences).
- Always paired with the nearest `// 🔍 SEARCH:` comment.

### Example (TypeScript / Svelte)
```ts
// 🕐 CHANGED: 2026-06-03 14:30 — fix double-load guard in openPdf
// 🔍 SEARCH: "pdf-v2 same-path guard" - skip duplicate load on remount
// Intent: _modLoadingPath never cleared after load; forceReloadPdf() resets it explicitly
if (_modLoadingPath === path) return;
```

### Example (Rust)
```rust
// 🕐 CHANGED: 2026-06-03 14:31 — add read_file_bytes for IPC binary read
// 🔍 SEARCH: "read_file_bytes" - read whole file, return base64 for IPC transport
#[tauri::command]
pub async fn read_file_bytes(path: String) -> Result<String, String> {
```

### How to find recent changes
- **Last hour:** `grep -r "CHANGED: 2026-06-03 1[4-5]:" src/`
- **Last day:** `grep -r "CHANGED: 2026-06-03" src/ src-tauri/`
- **By keyword:** `grep -r "CHANGED:" src/ | grep "pdf-v2"`
- **In VS Code Search:** search `🕐 CHANGED: 2026-06-03` across workspace with `files to include: src/**,src-tauri/**`

### Rules
- One `🕐 CHANGED:` tag per logical change block (not per line).
- When editing an existing tagged block, **update** the existing timestamp — do not stack duplicate tags.
- When a block has no tag yet, add one on first edit.
- File-level header comments (`FILE / USED BY / PURPOSE`) do **not** need the tag.

## Naming / imports
- Folders: lowercase only.
- Files: kebab-case only, one dot before extension.

## Mission for next AI agent
Finish/maintain **Drawing-style tool popup architecture in PDF** (no drawing-file edits).
Goal: keep one shared popup router + small tool sections, with controller as single style source of truth.

## Core architecture (must keep)

### Main popup router
- `src/lib/features/pdf-js-v2/components/pdf-v2-style-popup.svelte`
- Responsibilities:
  - popup shell
  - drag / position / anchor
  - close guards
  - active tool switch
  - shared header
  - shared tabs/sections container
  - mount correct tool-specific property sections

### Style state source of truth
- `src/lib/features/pdf-js-v2/services/pdf-annotation-controller.svelte.ts`
- Rule:
  - popup files read controller values
  - popup files call controller setters
  - popup files do **not** deep-mutate annotation arrays directly

## Tool section files
- `src/lib/features/pdf-js-v2/components/style-shape.svelte`
- `src/lib/features/pdf-js-v2/components/style-text.svelte`
- `src/lib/features/pdf-js-v2/components/style-line.svelte`
- `src/lib/features/pdf-js-v2/components/style-arrrow.svelte`

Planned reusable rows (if needed next):
- `src/lib/features/pdf-js-v2/components/style-look-row.svelte`
- `src/lib/features/pdf-js-v2/components/style-opacity-row.svelte`
- `src/lib/features/pdf-js-v2/components/style-font-family-dropdown.svelte`

## How to copy logic from Drawing → PDF
1. Use Drawing as behavior template only (UI/interaction parity), but implement inside PDF files only.
2. For each tool section, copy in this order:
   - preset tiles/buttons behavior
   - look rows (fill/stroke/type/shadow)
   - properties rows (width/opacity/style/length/radius)
3. Move all style values into PDF controller fields + setters first.
4. Wire tool button click in PDF tools panel to open shared popup in correct mode.
5. Keep section files focused; avoid oversized monoliths and over-splitting tiny rows.

## Current intent
- Shared popup system should support: `shape`, `text`, `line`, `dash-line`, `arrow`.
- Continue aligning arrow/line popup UX with Drawing while preserving PDF-specific controller/overlay flow.

## Use Logging for debugin.
- Canonical files:
  - `.ai/bundles/llog.md`
`Agent-llog-format-guide.md`.- `llog` format:
  - `<t_ms>|<component>|<event>|<path>|<note>`
- Use short, stable uppercase codes.
- Log meaningful checkpoints only: start / finish / fail / lock / retry / guard.
- Temporary logs use `T:<id>`.
- Monitor logs use `M:<id>` and stay commented out by default.
- Frontend call: `llog(component, event, context?, note?)`
- Rust call: `debug_bundle::log_event(component, event, context?, note?)`
- Follow the helper-block + one-line call-site rule from 

