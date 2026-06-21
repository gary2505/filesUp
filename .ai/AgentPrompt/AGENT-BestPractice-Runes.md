# rules ◀ / ▶
After restore backup:
1.  pnpm install
2. src-tauri/cargo check
3. pnpm run dev
4. pnpm run tauri:dev
⚠️
Be concise. Brief. No thoughts. No reasoning. Action only.
No extras. No any md docs. Just that!
Be terse. Code only. No explanations. Just answer/fix
1-line summary report only. 
List of what needs testing.

Not regex/global replace.
## Dialog Pattern Rules

**Problem**: Dialogs rendered inside panels get trapped in stacking context → z-index fails, positioning breaks.

**Solution: Global Host + Stores (STANDARD)**
- Mount dialog components globally in Tab1Layout (top-level, no parent stacking context)
- Use Svelte stores for state/control: `renameErrorDialog.open(payload)` / `renameErrorDialog.close()`
- Panels call store functions, never direct refs
- Dialog listens to store, self-renders when needed

**Implementation**:
1. Create store: `src/lib/features/dialogs/rename-error-dialog.store.ts`
   ```ts
   import { writable } from 'svelte/store';
   export const renameErrorDialogStore = writable({ visible: false, payload: null });
   export function openRenameErrorDialog(payload) { renameErrorDialogStore.set({ visible: true, payload }); }
   export function closeRenameErrorDialog() { renameErrorDialogStore.set({ visible: false, payload: null }); }
   ```
2. Mount in Tab1Layout: `<RenameErrorDialog />`
3. Panels use: `import { openRenameErrorDialog }; await openRenameErrorDialog({ ... });`

**Alternative: Portal/Top-Layer (Option B - use if store pattern not possible)**
- Keep component in panel, render overlay via `<svelte:component this={Portal} />`
- Or use native `<dialog>` with `showModal()` (true top-layer, no CSS stacking issues)
- Requires explicit mount point or native API

**Enforce**: ALL dialogs use Option A (Global Host + Stores). No exceptions. No panel-scoped dialogs.
List of what needs testing

# best practice

1. to remove the inline attributes and let CSS control all sizing for easier maintenance.
2. use Existing Infrastructure:
   Component | Purpose | Location
   GPS | Global Processing Service with sliding-window timeouts| lib/system/GPS.ts
   safeInvoke | Safe IPC wrapper with CancelToken + fallback | lib/services/safeInvoke.ts
   CancelToken | Cooperative cancellation with UUID | lib/services/CancelToken.ts
   invokeWithId | Adds request_id to invoke | lib/system/async/invoke.ts
   3.✅
   I. Use indexes to sort array, not reorders items. Avoid re-sorting when possible.
   R. Uses fast .reverse(.reverse() on indices) for ASC <-> DESC on items array (O(N)), not re-sort (O(N log N)) - direction toggle cached & optimized in AdaptiveSortManager.ts lines 94-107

# It boils down toPerformance:

OLD: 450ms bucket sort + 70s headers = freeze
NEW: 120ms index sort + ~10ms header scan = <150ms total
Testing needed:

165K items with grouping (<150ms)
Headers show correct ranges
Expand/collapse groups works
No re-sorting on group toggle

Reactivity: top-level let x = ... is not reactive in runes mode → use let x: Type = $state(initial) (don’t do $state<Type>(...)).
GitHub
+1
## ⚠️ CRITICAL: Never write plain `let` inside `$effect` and read it from `$derived`

**Problem**: A plain `let` variable written inside `$effect()` is invisible to `$derived()`. The `$derived` captures the initial value and never updates.

**Anti-pattern (BROKEN)**:
```svelte
let visibleNodes: TreeNode[] = [];          // ❌ plain let — NOT reactive
$effect(() => {
    visibleNodes = nodes.filter(...);       // ❌ writes to non-reactive var
});
let nodesWithUID = $derived(visibleNodes.map(ensureUID));  // ❌ always sees []
```

**Fix Option A — Convert to `$derived` (preferred for pure computations)**:
```svelte
let visibleNodes = $derived(
    nodes.filter((n) => !deletedItems.isDeleted(n.item.path, $deletedItems))
);
let nodesWithUID = $derived(visibleNodes.map(ensureUID));  // ✅ reactively chains
```

**Fix Option B — Use `$state` (when `$effect` side-effects are needed)**:
```svelte
let visibleNodes: TreeNode[] = $state([]);  // ✅ $state — reactive
$effect(() => {
    visibleNodes = nodes.filter(...);       // ✅ $derived downstream will track
});
```

**Real bugs caused by this pattern**:
- `tree-node-view.svelte`: `visibleNodes` plain `let` → drives loaded (5) but tree rendered empty
- `Tab1Layout.svelte`: `uiReadyLegacy`/`uiReadyHybrid` plain `let` → `canRenderPanels` $derived never became true
- `NewViewControl.svelte`: `selectedView`/`buttonDisplayText` $state written by cascading $effects → effect_update_depth_exceeded

**Rule**: If a variable is READ by `$derived` or the template, it MUST be `$state()` or `$derived()`. Plain `let` is dead to the reactive system.
Derived: replace $: reactive assignments with $derived(expression); use $derived.by(() => { ... }) for multi-step logic.
GitHub
+1

Effects: use $effect(() => { ... }) for reactive side-effects (dependencies are what you read inside the effect).
GitHub
+1

Props: replace export let with let { ... } = $props(); make bindable props explicit via $bindable().
GitHub
+2
Svelte
+2

Slots/snippets: use children from $props() and render with {@render children()}.
GitHub

Events: use onclick=... (no on:click).
Tauri: UI is Svelte; native ops via Rust commands. Keep Rust #[tauri::command] small/typed. Wrap calls in client module, handle errors explicitly.

Working: Before editing, summarize: (1) what you'll change, (2) which files, (3) why. Small focused patches.

 * use lib/features/ui/warning-modals.ts
 * 
 * Centralized helper functions for showing warning modals (yellow bg-warning)
 * with Technical Details. All 14 user-visible warnings use ErrorModal instead

 Current gap
warning-modals.ts currently has many hardcoded English strings (title, message, details) and does not use i18n keys directly.
 * of snackbar for better visibility and error context.
 So for your new Pro huge-image warning chip, best practice is:
use message-catalog.ts + locale keys (or at minimum tWithFallback with new warnings.resize.* keys), not hardcoded text.

## CRITICAL comments and quick-search
ALWAYS leave quick-search + CRITICAL comments when editing important logic.

Format:
// 🔍 SEARCH: "keyword 1" | "keyword 2" - purpose
// CRITICAL for next agent:
// 1) invariant
// 2) invariant
// 3) do-not-break rule

Use strong grep keywords like:
"snap priority", "selection state", "history commit", "popup close guard", "hit test order".
Add this for every changed critical block.
 
 ## Hotkey policy
- Ctrl/Cmd = document/object command
- Shift = add / constrain / bigger step
- Alt/Option = alternate / subtract / duplicate-on-drag
- Shift+Alt = intersect / advanced selection modifier
- Ctrl/Cmd+Shift = advanced version of Ctrl/Cmd command
- Tab = focus / UI navigation only
- Keep tool families on one base key, Shift cycles variants
- Use Shift for additive selection everywhere
- Use Alt for subtractive selection everywhere
- Do not assign primary drawing gestures to Tab

Вот hotkey policy for AI agent — коротко и по правилам популярных apps:

Ctrl / Cmd = команды документа и объекта: copy / paste / undo / group / duplicate / transform.
Shift = добавить, ограничить, удержать пропорцию, шагнуть сильнее.
Примеры: add/remove selection, angle snap, Shift+Arrow = big nudge.
Alt / Option = альтернативное действие.
Обычно: subtract from selection, duplicate on drag, draw/transform from center, alternate tool behavior.
Shift + Alt / Option = пересечение или более специальная модификация selection/shape операции.
Ctrl + Shift / Cmd + Shift = “усиленная” версия Ctrl-команды: redo, front/back, bigger step, advanced command variant.
Пример: Ctrl+Shift+Z = redo.
Tab = UI/focus/navigation, не основной draw modifier.
Обычно: перейти к следующему sibling/focus target, hide/show panels.
Не вешать draw-жесты на Tab.
Draw modifiers держать на Shift / Alt, а document commands — на Ctrl/Cmd. Это ближе к Figma/Adobe-паттерну.
Семейства tools держать на одной букве + Shift для cycle.
Примеры: M / Shift+M, L / Shift+L, R / Shift+R, O / Shift+O.
Selection rules
Shift = add/toggle selection
Alt = subtract
Shift+Alt = intersect or advanced selection mode
plain click = replace.
Main FilesUp rule
Ctrl/Cmd = command
Shift = add/constrain
Alt = alternate/subtract
Ctrl+Shift = stronger command variant
Tab = focus/UI only

## for Drawing tools
	## Zoom-aware jitter threshold rule (2026-04-04) ##

### Core policy ###

- Use a **fixed screen-pixel threshold** for pointer jitter (UX-stable across zoom/image size).
- Convert to normalized/doc space **only** for geometry minimum-size checks.

### Conversion rule ###

- `docPxThreshold = screenPxThreshold / zoomScale`
- Equivalent normalized distance uses current display/image mapping from controller/canvas.

### Threshold defaults ###

- Desktop mouse:
	- drag-start threshold: **4 px**
	- keep-min/commit-min threshold: **6 px**
- Touch:
	- drag-start threshold: **6 px**
	- keep-min/commit-min threshold: **8 px**

### Example ###

- 64×64 image at 400% zoom (`zoomScale = 4`):
	- 4 screen px = 1 image px
	- 6 screen px = 1.5 image px

### Critical next-agent rules ###

1. Jitter gating must use **client/screen pixel travel** (`clientX/clientY`) not normalized deltas.
2. Selection-first behavior must remain: tiny move after click stays click/select intent.
3. Tiny-line suppression must stay active in both paths:
	- pointer-move draft update gate
	- pointer-up commit/cancel gate
4. `isItemTooSmall(...)` for line-like items must use zoom/display-aware conversion from fixed screen px.
5. Do not mix geometry-edit handle activation into single-click selection path.
6. Keep CRITICAL invariants in code comments around jitter/selection/commit logic (`drawing-canvas.svelte`, `drawing-controller.svelte.ts`).

### File anchors for this rule ###

- `src/lib/P3/Preview/drawing/drawing-canvas.svelte`
	- pointer start tracking + pointer-move jitter gate
	- pointer-up tiny-drag cancel/keep logic
- `src/lib/P3/Preview/drawing/drawing-controller.svelte.ts`
	- `screenPxToNormDistance(...)`
	- `isItemTooSmall(...)` line-like thresholds

## 🚨 CRITICAL BLOCKER — Prevent `effect_update_depth_exceeded` ##

This is a **hard rule block for the next AI agent**.
If you see:
- `effect_update_depth_exceeded`
- `Maximum update depth exceeded`
then assume an effect is re-triggering itself via reactive state writes.

### Non-negotiable rules ###

1. Never read and write the same reactive state in one `$effect`.
	- If an effect reads `X` and writes `X`, it is a loop candidate.

2. Use `$derived` / `$derived.by` for computed state, not `$effect`.
	- `$effect` is for side-effects (DOM, subscriptions, I/O), not state synchronization.

3. All effect-driven assignments must be idempotent.
	- Always guard with equality before assignment:
	- `if (target === next) return;`

4. All controller setters called from reactive UI must be idempotent.
	- Setter must early-return when sanitized `next` equals current value.

5. Use plain `let` for local effect memory flags.
	- Do not store previous-value sentinels as `$state` if that value is only for loop prevention.

6. Avoid effect ping-pong across files/components.
	- Pattern to avoid: Component effect writes controller state → controller update changes derived input → same effect writes again.

7. If state write inside `$effect` is unavoidable, isolate reads with `untrack(...)` and enforce settle guards.
	- Only for rare escape-hatch cases.

8. Do not write to reactive state in cleanup as a feedback mechanism.
	- Cleanup should release resources only.

### Mandatory pre-merge checklist (for any touched reactive file) ###

- Search touched files for `$effect(` and inspect each effect for read/write cycles.
- Verify every reactive setter used by UI has idempotent early return.
- Verify sync effects that mirror formatted values use equality guards.
- Validate no new reactive state is used only as previous-value memory.
- Run focused drawing tests + quick manual reproduce path:
	- open Draw mode
	- open Style popup
	- switch Object Select properties repeatedly (Mode/Style/Opacity)
	- confirm no `Maximum update depth exceeded`

### Known hot files for this class of bug ###

- `src/lib/P3/Preview/P3-preview.svelte`
- `src/lib/P3/Preview/drawing/style-popup.svelte`
- `src/lib/P3/Preview/drawing/drawing-canvas.svelte`
- `src/lib/P3/Preview/drawing/drawing-controller.svelte.ts`

## generalAutofillEnabled:off

Tauri documents generalAutofillEnabled as the setting that controls WebView browser-level autofill. On Windows, it targets WebView2 “Suggestions,” which may appear even when autocomplete="off" is used. src\lib\system\ux-controller\disable-input-assist.ts

## Best dev rule
Never update $state inside:
- $derived(...)
- $derived.by(...)
- $inspect(...)
- template expressions
- functions called during rendering

Only update $state inside:
- event handlers
- explicit callbacks
- lifecycle/effect code when really needed

Good pattern:
function enterEditMode(preset: PdfPreset) {
  draftPreset = structuredClone(preset);
  editMode = true;
}