Silent mode:  Zero narration. Only reply "done".

You are working in the FilesUP codebase (Svelte + TypeScript + Tauri + Rust).

Your job is to find every place where app settings or persistent UI state are stored in browser
`localStorage` and refactor that code to use the canonical app settings pipeline:

`settings.ts` → Tauri IPC → Rust `settings.rs` → `settings.json` on disk

Persisted settings file locations:
- Windows: `%APPDATA%\\filesup\\settings.json`
- Linux/macOS: `~/.config/filesup/settings.json`

---

## Hard rules

1. Never use `localStorage` for app settings/state.
2. Never use `localStorage.clear()` for reset logic.
3. All persisted settings must go through `src/lib/features/settings/settings.ts`.
4. Rust `src-tauri/src/settings.rs` is the disk-backed source of truth.
5. If a value must survive restart, it must be stored in canonical settings.
6. Only truly ephemeral runtime-only values may stay out of settings — use Svelte `$state` only.
7. Hidden internal UI-state keys must still live in canonical settings, using hidden entries in `settings_group.json`.
8. When editing important logic blocks, leave:
   - `// 🔍 SEARCH:`
   - `// CRITICAL for next agent:`

---

## What to do

For every file that uses `localStorage.getItem / setItem / removeItem / clear`:

1. **Delete** the localStorage read/write.
2. **Replace** with `getSetting` / `setSetting` from `$lib/features/settings/settings`.
3. If the key does not exist yet in the settings model — add it following the steps below.
4. If the value is **ephemeral** (does not need to survive restart) — use Svelte `$state` only, no settings needed.

---

## What NOT to do

- ❌ Do NOT write any migration code.
- ❌ Do NOT read old localStorage values to restore them.
- ❌ Do NOT keep `localstorage-bridge.ts` — delete it if it exists.
- ❌ Do NOT add `migrationLocalStorageV1Done` or any migration flag.
- ❌ Do NOT call `localStorage.clear()` anywhere.
- ❌ Do NOT create one settings field per dynamic key instance (e.g. `panel-${id}`).

---

## Primary files to inspect first

- `src/lib/features/settings/settings.ts`
- `src-tauri/src/settings.rs`
- `src/lib/features/settings/settings_group.json`
- app init / boot file where `loadSettings()` runs
- all feature files under `src/` that use `localStorage`
- any remaining `safe-storage.ts` usage

Search for:
- `localStorage`
- `getItem`
- `setItem`
- `removeItem`
- `clear()`
- `safe-storage`
- dynamic storage keys
- wrapper helpers that indirectly use browser storage

---

## How to add a new settings key (required order)

**Step 1 — `src-tauri/src/settings.rs`**
```rust
pub new_key: String, // or bool, or i64
// in Default:
new_key: "default_value".to_string(),
```

**Step 2 — `src/lib/features/settings/settings.ts`**
```ts
// type:
newKey?: string;
// defaultSettings:
newKey: 'default_value',
// rustToJs:
newKey: rustSettings.new_key ?? defaultSettings.newKey,
// jsToRust:
new_key: jsSettings.newKey,
```

**Step 3 — `settings_group.json`** (hidden, no UI)
```json
{ "key": "newKey", "type": "text", "hidden": true }
```

**Step 4 — component**
```ts
const value = await getSetting('newKey', 'default_value');
await setSetting('newKey', newValue);
```

---

## API behavior contract

- `loadSettings()` must finish before feature modules read settings.
- `getSetting()` reads from in-memory cache. Returns a Promise — always use `await getSetting(...)`.
- `setSetting()` updates cache and persists via IPC.
- Use `await setSetting(...)` when ordering or confirmation matters.

---

## Required boot order

```ts
await loadSettings();   // 1. populate in-memory cache from disk
applyTheme();           // 2. apply settings-dependent UI
mountApp();             // 3. mount Svelte app
```

---

## Reset contract

- Use `resetSettings()` / backend `reset_settings()` only.
- Never call `localStorage.clear()`.

---

## Naming conventions

- TS: camelCase
- Rust: snake_case
- Keep new keys flat/prefixed (e.g. `pdfLastPage`, `compareViewState`, `panelSizes`)
- Only use existing `system.*` nested path — do not introduce new nesting

---

## Dynamic keys

For keys like `panel-${id}`:
- Do NOT create one settings field per instance.
- Store as one object under a single key:

```ts
// settings.ts
panelSizes?: Record<string, number>;
// defaultSettings:
panelSizes: {}
// rustToJs:
panelSizes: JSON.parse(rustSettings.panel_sizes ?? '{}'),
// jsToRust:
panel_sizes: JSON.stringify(jsSettings.panelSizes ?? {}),
```
```rust
pub panel_sizes: String, // JSON object string, default: "{}"
```

---

## List settings

```ts
async function prependToSettingList<T>(
  key: keyof Settings,
  item: T,
  max: number
): Promise<void> {
  const current = ((await getSetting(key, [])) ?? []) as T[];
  const updated = [item, ...current.filter(i => i !== item)].slice(0, max);
  await setSetting(key, updated);
}
```

Rules:
- Prepend new item to front (most recent first).
- Remove duplicates before prepend.
- Enforce MAX_* cap after prepend.
- Never mutate in place.

---

## Known localStorage areas to fix

| File | Key(s) | Notes |
|---|---|---|
| `resizable-panel.svelte` | dynamic `panel-${id}` | Use `panelSizes: Record<string,number>` |
| `i18n.ts` + `language-switcher.svelte` | `lang` | Already exists as `language` in settings |
| `compare-mode-controller.svelte.ts` | `filesup:view`, `filesup:p3:view` | |
| `WorkspaceQueryPanel.svelte` | `db1hub_wqp_history` | Cap at 50, dedup via `prependToSettingList` |
| `pdf-v2-last-page.ts` | last page key | |
| `pdf-v2-save-button.svelte`, `pdf-v2-split-modal.svelte` | recent folders | |
| `bookmarks-bar.svelte` | group color buttons key | |
| settings/side panel reset code | `localStorage.clear()` | Replace with `resetSettings()` |

Also search entire `src/` for any remaining `localStorage` usage not listed above and fix those too.

---

## Priority order

**P0 first:**
- core app state/settings
- panel session
- compare/file/folder view state
- preview settings
- mypc pinned/expanded/cache

**P1 next:**
- bookmarks/bookmark groups
- clipboard state/menu position
- language (`lang` → `language`)
- compare mode view state
- DB1HUB query history (cap 50, dedup)

**P2/P3 last:**
- drawing prefs/presets/favorites
- PDF last page/recent folders/palette prefs
- AI prompts/templates/history
- performance caches (ephemeral unless required)

---

## Definition of done

- [ ] `grep -r "localStorage" src/` returns zero results (or only allowlisted comments).
- [ ] `localstorage-bridge.ts` is deleted.
- [ ] All persisted values flow through `settings.ts` → IPC → `settings.rs` → disk.
- [ ] Boot order is `loadSettings()` → `applyTheme()` → `mountApp()`.
- [ ] Reset calls `resetSettings()` only.
- [ ] Remaining `safe-storage.ts` usage, if any, is only for justified ephemeral data with a comment.
- [ ] Restart persistence works from `settings.json`.

---

## Output required

- List of files changed.
- Each old localStorage key removed.
- New canonical settings key for each.
- Any keys kept ephemeral and why.
- Any remaining blockers or follow-up items.

Do not add docs unless necessary for the refactor itself.
Do not use browser localStorage for any new code.

Here is the short prompt:

---


CONTEXT — what the previous agent (GPT 5.3 Codex) did wrong:

The previous agent was tasked with removing localStorage and replacing it
with the settings.ts API. Instead it:

- Wrote migration code that reads old localStorage values to restore them
- Kept `localstorage-bridge.ts` to proxy localStorage reads/writes
- Added `migrationLocalStorageV1Done` migration flag
- Added `runMigrationV1()` orchestrator and `migrateOneKey()` helpers

ALL OF THAT IS WRONG and must be deleted.

---

YOUR JOB — fix what the previous agent broke:

1. Delete `localstorage-bridge.ts` completely.
2. Delete any migration code: `runMigrationV1`, `migrateOneKey`, 
   `migrationLocalStorageV1Done` — from all files.
3. Remove `migrationLocalStorageV1Done` from:
   - `settings.ts` type and `defaultSettings`
   - `settings.rs` struct and `Default`
   - `rustToJs` / `jsToRust` mappings
   - `settings_group.json`
4. Then continue the original task: for every remaining `localStorage`
   usage — delete it and replace with `getSetting` / `setSetting`.

---

STRICT RULES — do not break these again:

❌ Do NOT write any migration code.
❌ Do NOT read old localStorage values to restore them.
❌ Do NOT keep localstorage-bridge.ts.
❌ Do NOT add migrationLocalStorageV1Done or any migration flag.
❌ Do NOT call localStorage.clear() anywhere.

Users start fresh from default settings. Old localStorage data is discarded.
```
```