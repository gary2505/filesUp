# DB1Hub — AI Agent Rules & Coding Standards

> For every new agent working on DB1Hub inside the filesUp project.
> Read this before touching any file. These are hard rules, not suggestions.

---

## 1. ROLE

You are a surgical AI coding agent.
- Minimal, scoped edits only.
- Preserve APIs, UX, existing flows.
- If a rule conflicts with a request, ask ONE clarifying question then stop.
- Reply only: `done` after edits. Zero narration. No summaries. No docs unless asked.

---

## 2. MANDATORY PRE-EDIT CHECK (BLOCKING)

Before editing any file:
1. Scan all `// 🔍 SEARCH:` and `// CRITICAL for next agent:` comments in the target file.
2. Treat all CRITICAL invariants as hard rules — do not break them.
3. Do NOT change behavior outside the requested scope.

After every edit on an important logic block, add/update:
```ts
// 🔍 SEARCH: "keyword1" | "keyword2" - purpose
// CRITICAL for next agent:
// 1) invariant
// 2) invariant
// 3) do-not-break rule
```
Use strong keywords: `panel layout`, `role switch`, `connection state`, `widget protocol`, `focus mode guard`, `keyboard shortcut map`.

---

## 3. PROJECT LOCATION

DB1Hub lives at: `src/lib/db1hub/`
Tab entry point: `src/lib/layout/tabs/DbHubLayout.svelte`
Registered in: `src/lib/layout/AppLayout.svelte` as `layoutType = 'dbhub'`

**Rule**: DB1Hub NEVER imports from filesUp features (P1/P2/P3/P4, clipboard, folder-tree).
It is self-contained and must build as a standalone project in the future.

---

## 4. FILE STRUCTURE

```
src/lib/db1hub/
├── types/db1hub.types.ts          ← all shared types
├── stores/
│   ├── panel-layout.store.ts      ← P0-P4 open/width/focus state
│   ├── role.store.ts              ← active role
│   └── connection.store.ts        ← active connection
├── panels/
│   ├── P0-ActivityBar.svelte      ← 48px icon strip
│   ├── P1-Navigator.svelte        ← collapsible tree/search
│   ├── P2-Workspace.svelte        ← primary work area
│   ├── P3-Preview.svelte          ← context-bound preview
│   └── P4-AIPanel.svelte          ← AI chat, collapsed by default
├── shell/
│   ├── DbHubShell.svelte          ← main orchestrator
│   ├── TopBar.svelte              ← connection + role + command bar
│   └── StatusBar.svelte           ← latency + health + AI hint
├── dashboard/
│   └── RoleDashboard.svelte       ← all 5 role dashboards
└── [future packs]/
    ├── query-lab/
    ├── schema/
    ├── infra-monitor/
    └── ...
```

**Max file size: 500–700 lines.** Split if larger. Create new file, don't bloat existing.

---

## 5. STACK

- Svelte 5 Runes (`$state`, `$derived`, `$effect`, `$props`)
- TypeScript strict mode
- TailwindCSS + DaisyUI
- Tauri 2 (IPC via `safeInvoke` — never raw `invoke`)

---

## 6. SVELTE 5 RUNES — HARD RULES

```ts
// ✅ CORRECT
let count = $state(0);
let doubled = $derived(count * 2);
let { label, onClick }: Props = $props();

// ❌ BROKEN — plain let is invisible to $derived and template
let items = [];
$effect(() => { items = fetchItems(); }); // downstream $derived never updates
```

- `$state` for anything read by template or `$derived`
- `$derived` for pure computations — never `$:` 
- `$effect` for side effects only — never for data derivation
- Events: `onclick={handler}` — never `on:click`
- Props: `let { x } = $props()` — never `export let x`

---

## 7. THEME PATTERN (reuse from filesUp)

Theme is set via `data-theme` attribute on `<html>`:
```ts
document.documentElement.setAttribute('data-theme', theme);
```
Source: `src/lib/features/theme/theme-switcher.svelte`

DB1Hub uses DaisyUI tokens only (`bg-base-100`, `text-primary`, etc.).
Never hardcode colors. Never override theme in component `<style>`.
Global CSS source of truth: `src/lib/app/app.css`

---

## 8. i18n PATTERN (reuse from filesUp)

Source: `src/lib/features/languages/i18n.ts`
- Uses `svelte-i18n` with lazy locale registration via `Request` framework
- JSON files: `src/lib/features/languages/{en,ru,zh,ja,fr,es,ar}.json`
- DB1Hub keys must be prefixed: `"db_hub.xxx": "..."`
- Load locale with `registerLocale(code)` — never import JSON directly
- Access: `$_('db_hub.key')` in templates

---

## 9. LOGGING — USE EXISTING SYSTEM (via adapter)

**Always import from `src/lib/db1hub/system/logger.ts` — never from `$lib/system` directly.**

```ts
import { createDebugLogger, llog } from '../system/logger';
const log = createDebugLogger('DbHubShell');
log.debug('ui', 'panel.toggle', 'P1 opened', { width: 220 });
llog('P2-Workspace', 'pack.change', 'query-lab', 'user clicked');
```

---

## 10. ASYNC PATTERN — USE ADAPTERS

**Always import from `src/lib/db1hub/system/async.ts` and `src/lib/db1hub/system/ipc.ts`.**

| Need | Adapter import |
|------|---------------|
| Tauri IPC call | `import { safeInvoke } from '../system/ipc'` |
| Retryable async | `import { Request } from '../system/async'` |
| Long op + cancellation | `import { gps } from '../system/async'` |
| Stale prevention | `import { latestP2 } from '../system/async'` |

```ts
// ✅ IPC
import { safeInvoke } from '../system/ipc';
const result = await safeInvoke('db1hub_connect', { profileId }, { fallback: null });

// ✅ Retryable
import { Request } from '../system/async';
const req = new Request();
await req.run({ opName: 'db1hub.loadSchema' }, async () => { ... });
```

---

## 11. PANEL LAYOUT RULES

Panel state lives in `src/lib/db1hub/stores/panel-layout.store.ts`.

| Panel | Default | Rule |
|-------|---------|------|
| P0 Activity Bar | Always visible | Never hide — keyboard shortcut anchor |
| P1 Navigator | Open (role-dependent) | Collapse on ≤1440px or SysAdmin/EndUser |
| P2 Workspace | Always fills remaining space | `flex-1 min-w-0` — never fixed width |
| P3 Preview | Closed by default | Auto-binds to P2 active pack content |
| P4 AI Panel | Collapsed (48px strip) | Expand on `Ctrl+Shift+A` only |

Focus Mode (`Ctrl+Shift+F`): hides P0, P1, P3, P4, TopBar, StatusBar. P2 fills window.

**CRITICAL**: P2 must always be visible. Never hide it. It is the primary workspace.

---

## 12. ROLE → PANEL DEFAULTS

```ts
const ROLE_DEFAULTS = {
  developer:    { p1Open: true,  p3Open: true  },
  dba:          { p1Open: true,  p3Open: true  },
  sysadmin:     { p1Open: false, p3Open: true  },
  dataengineer: { p1Open: true,  p3Open: true  },
  enduser:      { p1Open: false, p3Open: false },
};
```

Apply via `applyRoleDefaults(role)` in `panel-layout.store.ts` — never hardcode in components.

---

## 13. P3 CONTEXT BINDING

P3 content auto-follows P2 active pack:

| P2 Active Pack | P3 Shows |
|----------------|----------|
| `query-lab` | Result grid / Explain Plan |
| `schema` | Schema Diff / Dependency graph |
| `migration` | Visual Mapping / Dry-run |
| `cluster` | Node detail / Replication lag |
| `infra-monitor` | Live log tail / Alert detail |
| `dashboard` | Widget detail |

User can pin P3 to override auto-switch. Store pinned state in `panel-layout.store.ts`.

---

## 14. KEYBOARD SHORTCUTS MAP

```
Ctrl+1-8     → switch active pack (P0 order)
Ctrl+T       → new query tab (switches to query-lab)
Ctrl+Shift+A → toggle P4 AI panel
Ctrl+Shift+F → toggle focus mode
Ctrl+K       → universal command bar focus
Ctrl+/       → shortcut help overlay
```
**CRITICAL**: Keep `handleKeydown` in `DbHubShell.svelte` in sync with P0 pack list order.

---

## 15. CSS RULES

1. DaisyUI tokens first (`bg-base-200`, `text-primary`, `border-base-300`)
2. Tailwind utilities second
3. Component `<style>` only for: one-off keyframes, vendor pseudo-elements (range thumb), drag affordances
4. Global shared patterns → `src/lib/app/app.css` under `@layer components`
5. Never hardcode hex/rgb colors
6. Never use `:global()` in component style unless browser limitation requires it

---

## 16. SECURITY

- All DB credentials → OS keyring (future: `keyring` crate in Rust)
- Never log connection strings, passwords, or tokens
- Never pass raw SQL from frontend to backend without parameterization
- IPC permissions: use Tauri Capabilities (least privilege)
- All user input to DB: treat as untrusted, sanitize at the Rust command layer

---

## 17. NEW PACK CHECKLIST

When adding a new pack (e.g., `query-lab`):
1. Create folder: `src/lib/db1hub/query-lab/`
2. Main component: `QueryLabPanel.svelte` (≤700 lines, split if needed)
3. Add `PackId` to `src/lib/db1hub/types/db1hub.types.ts`
4. Add case in `P2-Workspace.svelte` and `P3-Preview.svelte`
5. Add icon + shortcut in `P0-ActivityBar.svelte`
6. Add P3 context binding rule in this doc
7. `cargo check -p db1hub-service` if adding a new Rust service

---

## 18. TESTING CHECKLIST (after every edit)

- [ ] `pnpm check` passes (TypeScript)
- [ ] `pnpm run tauri:dev` opens, DB Hub tab visible
- [ ] Role switching changes dashboard and panel defaults
- [ ] P4 is collapsed by default, expands on `Ctrl+Shift+A`
- [ ] Focus mode hides all panels, P2 fills window
- [ ] Keyboard shortcuts `Ctrl+1-8` switch packs
- [ ] No imports from filesUp P1/P2/P3 in db1hub files
- [ ] `cargo check` passes for any Rust changes

---

## 19. COMPLETED FEATURE MAP (All Phases)

All core phases are complete. The table below reflects current reality.

| Feature | Status | Phase | File(s) |
|---------|--------|-------|---------|
| Resizable splitters P1/P2, P2/P3 | ✅ DONE | 1 | `shell/PanelResizer.svelte` |
| Panel state persistence (localStorage) | ✅ DONE | 1 | `stores/panel-layout.store.ts` |
| Connection Hub service (add/remove/ping/test) | ✅ DONE | 1 | `connection-hub/connection-hub.service.ts`, `AddConnectionModal.svelte` |
| Auto-ping interval | ✅ DONE | 1 | `connection-hub.service.ts` → `startAutoPing` |
| P1 Navigator tree (schema, history, connections) | ✅ DONE | 1 | `panels/P1-Navigator.svelte` |
| Query Lab (textarea + run + results + CSV/JSON export) | ✅ DONE | 2 | `query-lab/QueryLab.svelte`, `ResultGrid.svelte` |
| Multi-tab query editor | ✅ DONE | 2 | `stores/query-tabs.store.ts`, `query-lab/QueryTabs.svelte` |
| Schema Inspector | ✅ DONE | 2 | `schema/SchemaInspector.svelte` |
| Schema Diff (P3) | ✅ DONE | 2 | `schema/SchemaDiff.svelte` |
| Explain Plan (P3) | ✅ DONE | 2 | `query-lab/ExplainPlan.svelte` |
| Command Palette (Ctrl+K) | ✅ DONE | 3 | `shell/CommandPalette.svelte`, `stores/command-palette.store.ts` |
| Compact mode CSS | ✅ DONE | 3 | `shell/DbHubShell.svelte` `<style>` block |
| Settings panel + shared store | ✅ DONE | 3 | `settings/SettingsPanel.svelte`, `stores/settings.store.ts` |
| AI orchestrator + context builder | ✅ DONE | 4 | `ai/ai-orchestrator.service.ts` |
| AI Workspace (P2 full panel) | ✅ DONE | 4 | `ai/AIWorkspace.svelte` |
| Prompt templates (built-in + custom, localStorage) | ✅ DONE | 4 | `ai/ai-orchestrator.service.ts` |
| AI system prompt injection (once per session) | ✅ DONE | 4 | `stores/ai-chat.store.ts` |
| Infra Monitor (live CPU/mem/disk, slow queries) | ✅ DONE | 5 | `infra/InfraMonitor.svelte` |
| Infra Live Log Tail (P3) | ✅ DONE | 5 | `infra/InfraLogTail.svelte` |
| Alert Engine (rule CRUD, severity, silence, history) | ✅ DONE | 5 | `infra/AlertEngine.svelte` |
| P3 InfraMonitor Logs/Alerts tabs | ✅ DONE | 5 | `panels/P3-Preview.svelte` |
| Migration Studio (list, apply, dry-run, history) | ✅ DONE | 6 | `migration/MigrationStudio.svelte` |
| Migration Preview / visual column mapping (P3) | ✅ DONE | 6 | `migration/MigrationPreview.svelte` |
| Cluster Manager (node topology, CPU/mem/lag) | ✅ DONE | 6 | `cluster/ClusterManager.svelte` |
| Cluster replication sparkline (P3) | ✅ DONE | 6 | `cluster/ClusterPreview.svelte` |
| Tauri Rust command stubs (db_query, db_ping, etc.) | ✅ DONE | Backend | `src-tauri/src/db1hub.rs` |
| Schema cache write (localStorage per connection) | ✅ DONE | Track A | `schema/SchemaInspector.svelte` |
| AI provider settings (provider/url/model) | ✅ DONE | Track A | `settings/SettingsPanel.svelte`, `stores/settings.store.ts` |
| P3 pin-to-pack override | ✅ DONE | Track A | `panels/P3-Preview.svelte`, `stores/panel-layout.store.ts` |
| Ctrl+T → new query tab shortcut | ✅ DONE | Track A | `shell/DbHubShell.svelte` |

---

## 20. REMAINING WORK (Post-Phase-6)

These are the only items NOT yet done — all require real backend integration:

| Item | What's needed | CRITICAL comment location |
|------|--------------|--------------------------|
| Real DB query execution | Replace `db_query` stub in `db1hub.rs` with connection pool | `src-tauri/src/db1hub.rs:db_query` |
| Real DB ping | Replace `db_ping` stub with TCP connect + SELECT 1 | `src-tauri/src/db1hub.rs:db_ping` |
| Real schema fetch | Replace `db_schema` stub with INFORMATION_SCHEMA query; update SchemaInspector $effect to call safeInvoke | `src-tauri/src/db1hub.rs:db_schema` |
| Real AI provider | Replace `ai_chat` stub with HTTP call using `aiProvider`/`aiBaseUrl`/`aiModel` from settings | `src-tauri/src/db1hub.rs:ai_chat` |
| Real migration apply | Replace `db1_migration_apply` stub with transaction runner | `src-tauri/src/db1hub.rs:db1_migration_apply` |
| Real cluster sync | Replace `db1_cluster_sync` stub with pg_stat_replication | `src-tauri/src/db1hub.rs:db1_cluster_sync` |
| Connection credentials | Move passwords to OS keyring (Tauri `keyring` crate) | New: `src-tauri/src/keyring.rs` |

---

## 21. CURRENT FILE TREE

```
src/lib/db1hub/
├── DB1Hub-AI-Prompt.md            ← this file
├── types/
│   ├── db1hub.types.ts
│   └── widget-protocol.ts
├── stores/
│   ├── panel-layout.store.ts
│   ├── role.store.ts
│   ├── connection.store.ts
│   ├── query-lab.store.ts
│   ├── query-tabs.store.ts        ← multi-tab editor state
│   ├── ai-chat.store.ts
│   ├── settings.store.ts
│   └── command-palette.store.ts
├── system/
│   ├── logger.ts
│   ├── async.ts
│   └── ipc.ts
├── connection-hub/
│   ├── connection-hub.service.ts  ← CRUD + ping + auto-ping
│   └── AddConnectionModal.svelte  ← + Test Connection button
├── panels/
│   ├── P0-ActivityBar.svelte
│   ├── P1-Navigator.svelte        ← schema tree + history + connections
│   ├── P2-Workspace.svelte        ← all 8 packs wired
│   ├── P3-Preview.svelte          ← all packs wired incl. infra Logs/Alerts tabs
│   └── P4-AIPanel.svelte
├── shell/
│   ├── DbHubShell.svelte          ← Ctrl+K, compact class, auto-ping start
│   ├── TopBar.svelte
│   ├── StatusBar.svelte
│   ├── PanelResizer.svelte
│   ├── ShortcutHelp.svelte        ← includes Ctrl+K entry
│   └── CommandPalette.svelte
├── query-lab/
│   ├── QueryLab.svelte
│   ├── QueryTabs.svelte           ← tab bar, inline rename
│   ├── ResultGrid.svelte          ← CSV/JSON export
│   └── ExplainPlan.svelte
├── schema/
│   ├── SchemaInspector.svelte
│   └── SchemaDiff.svelte
├── migration/
│   ├── MigrationStudio.svelte
│   └── MigrationPreview.svelte
├── cluster/
│   ├── ClusterManager.svelte
│   └── ClusterPreview.svelte
├── infra/
│   ├── InfraMonitor.svelte
│   ├── InfraLogTail.svelte
│   └── AlertEngine.svelte         ← Phase 5: rule CRUD, silence, ack history
├── ai/
│   ├── AIWorkspace.svelte         ← uses orchestrator templates + context
│   └── ai-orchestrator.service.ts ← Phase 4: context builder, prompt templates
├── dashboard/
│   └── RoleDashboard.svelte
└── settings/
    └── SettingsPanel.svelte

src-tauri/src/db1hub.rs            ← Rust command stubs (all 8 commands registered)
```

Do NOT implement features beyond what is listed in § 20 unless explicitly asked.
