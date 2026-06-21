This is a clean **plugin/module architecture** for settings. Here's the full design:

---

### Architecture: Per-Module Settings + Session

Each module owns its own pair of files. All go through the same Tauri app-data API — no hardcoded paths.

```
%APPDATA%\filesup\
├── settings.json              ← core app (theme, language, global prefs)
├── session.json               ← core session (last open module, window state)
├── folder-tree-settings.json
├── folder-tree-session.json
├── drawing-settings.json
├── drawing-session.json
├── db1hub-settings.json
├── db1hub-session.json
├── tauridb-settings.json
├── tauridb-session.json
├── pdf-settings.json
├── pdf-session.json
├── preview-settings.json
├── preview-session.json
├── popular-font-family.json   
└── popular-mssql-types.json   
```

---

### Unified Module Settings Contract

Every module follows the **same interface** — only the file name and types differ:

```ts
// lib/settings/module-settings.ts
export interface ModuleSettingsHandle<S, T> {
  loadSettings(): Promise<S>;
  saveSettings(patch: Partial<S>): Promise<void>;
  resetSettings(): Promise<void>;
  loadSession(): Promise<T>;
  saveSession(patch: Partial<T>): Promise<void>;  // debounced internally
}
```

One factory creates handles for any module:

```ts
export function createModuleSettings<S, T>(
  module: string,           // e.g. 'folder-tree'
  defaultSettings: S,
  defaultSession: T
): ModuleSettingsHandle<S, T>
```

Internally calls Tauri commands:
- `load_module_settings(module)` / `save_module_settings(module, data)`
- `load_module_session(module)` / `save_module_session(module, data)`

---

### Rust Side — Generic Handler

One pair of Tauri commands handles all modules. No per-module Rust code needed:

```rust
// settings_manager.rs
#[tauri::command]
pub async fn load_module_settings(module: &str) -> Result<serde_json::Value, String> {
    let path = app_config_dir()?.join(format!("{}-settings.json", module));
    read_json_or_default(path)
}

#[tauri::command]
pub async fn save_module_settings(module: &str, data: serde_json::Value) -> Result<(), String> {
    let path = app_config_dir()?.join(format!("{}-settings.json", module));
    write_json(path, data)
}
// same pair for session
```

---

### Module Registry

```ts
// lib/settings/registry.ts
export const coreSettings    = createModuleSettings('settings',     defaultCoreSettings,    defaultCoreSession);
export const folderTree      = createModuleSettings('folder-tree',  defaultFolderTreeSettings, defaultFolderTreeSession);
export const drawing         = createModuleSettings('drawing',      defaultDrawingSettings, defaultDrawingSession);
export const db1hub          = createModuleSettings('db1hub',       defaultDb1HubSettings,  defaultDb1HubSession);
export const tauriDB         = createModuleSettings('tauridb',      defaultTauriDBSettings, defaultTauriDBSession);
export const pdf             = createModuleSettings('pdf',          defaultPdfSettings,     defaultPdfSession);
export const preview         = createModuleSettings('preview',      defaultPreviewSettings, defaultPreviewSession);

// User-customizable lists — created only on first change
export const fontFavorites   = createUserList('popular-font-family',  defaultFontFavorites);
export const mssqlFavorites  = createUserList('popular-mssql-types',  defaultMssqlFavorites);
```

---

### Save Behavior Per Type

| File | Save trigger | Debounce |
|---|---|---|
| `*-settings.json` | Explicit `saveSettings()` call | None — immediate |
| `*-session.json` | Svelte store subscriber | 500ms debounce |
| `popular-font-family.json` | User adds/removes font | None — immediate, create on first change |
| `popular-mssql-types.json` | User adds/removes type | None — immediate, create on first change |

---

### Boot Order

```ts
// main boot — parallel where safe
await coreSettings.loadSettings();          // must be first
applyTheme();

await Promise.all([                         // all modules in parallel
  folderTree.loadSettings(),
  folderTree.loadSession(),
  drawing.loadSettings(),
  db1hub.loadSettings(),
  tauriDB.loadSettings(),
  pdf.loadSettings(),
  preview.loadSettings(),
]);

mountApp();

// session can lazy-load after mount (non-blocking)
Promise.all([
  drawing.loadSession(),
  db1hub.loadSession(),
  tauriDB.loadSession(),
  pdf.loadSession(),
  preview.loadSession(),
]);
```

---

### Key Rules

- ✅ Each module is fully self-contained — adding a new module = one `createModuleSettings()` call
- ✅ No per-module Rust code — generic commands handle all files
- ✅ `popular-*.json` files created **only on first user change**, not on first run
- ✅ Session saves never block UI — fire-and-forget with debounce
- ✅ Tauri `app_config_dir()` resolves the correct OS path automatically — no hardcoded paths
- ✅ Reset per module — `folderTree.resetSettings()` only touches `folder-tree-settings.json`

---

Want me to write the full `createModuleSettings` factory implementation and the Rust `settings_manager.rs`?