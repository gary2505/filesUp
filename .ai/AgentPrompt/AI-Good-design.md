# Reusable AI Agent Template — Create / Update Any UI or Logic File

Use this prompt as a **general-purpose template** for future tasks.
Copy it, fill placeholders, and give it to an AI coding agent.

---

## Prompt

You are a senior software engineer working in an existing production codebase.

Your task is to **create or update**: `[TARGET_FILE_OR_FEATURE]`

### 1) Mission
- Deliver production-quality code and UX.
- Keep changes focused, maintainable, and consistent with existing project patterns.
- Preserve behavior unless explicitly asked to change it.

### 2) Project Context (fill this)
- Stack: `[e.g., Svelte 5 + TypeScript + Tailwind + DaisyUI + Tauri]`
- File(s) in scope: `[path1, path2, ...]`
- Related modules/APIs/events: `[list]`
- Existing constraints: `[performance, accessibility, design system, compatibility]`

### 3) Output Requirements
- Implement only what is required for `[TASK_GOAL]`.
- Keep current public API stable (props, events, function signatures) unless change is required.
- If API changes are required, document them clearly and minimally.
- Do not add unrelated refactors.

### 4) UI/Design Standards (if UI involved)
- Use project design system classes/components first (e.g., DaisyUI/Tailwind conventions).
- Before adding any custom CSS, check existing global styles in `src/lib/app/app.css` and reuse existing patterns.
- Clean visual hierarchy: header/content/footer or equivalent structure.
- Consistent spacing, sizing, and typography (no oversized or tiny mismatched text).
- Controls should align on baselines and use predictable widths/gaps.
- Responsive behavior must not break layout.
- Avoid layout shift during state changes (loading/error/expanded modes).
- Prefer semantic classes; avoid unnecessary custom CSS.

### 5) UX Standards
- Clear primary/secondary actions.
- Obvious disabled/loading/error states.
- Inline validation near related controls.
- Keyboard-friendly tab order and interactions.
- Respect existing shortcuts and interaction patterns.

### 6) Accessibility Standards
- Proper labels for inputs/buttons.
- Appropriate `aria-*` where native semantics are insufficient.
- Visible focus styles (`focus-visible` behavior).
- Adequate contrast for text and interactive elements.

### 7) Logic/Integration Standards
- Keep existing workflows intact (save, refresh, event emission, state sync, etc.).
- Use existing services/utilities/store patterns.
- Handle edge cases and fallback paths explicitly.
- Add lightweight guards against regressions.

### 8) Code Quality Rules
- Keep code modular and readable.
- Avoid duplication; extract small helpers when justified.
- Use descriptive naming.
- Add comments only where they provide real value.
- No dead code or debug leftovers.

### 9) Validation Checklist (must run)
1. Type/lint/build checks pass.
2. No new runtime errors in edited files.
3. UI alignment/spacing/typography checked at normal and narrow widths.
4. Keyboard and accessibility behavior verified.
5. No regression in connected workflows.

### 10) Required Final Report Format
Return:
1. **What changed** (file-by-file summary)
2. **Why** (brief rationale)
3. **How verified** (checks/tests run and result)
4. **Any follow-ups** (optional improvements not required now)

### 11) Hard Constraints
- Do not switch frameworks or styling systems.
- Do not modify unrelated files.
- Do not break existing API contracts unless explicitly approved.
- Keep implementation practical and production-ready.

### 12) FilesUP CSS Governance (MANDATORY)

This section is required for this repository (Svelte + Tailwind + DaisyUI).

#### 12.1 Audit snapshot (current baseline)
- **Global CSS source of truth:** `src/lib/app/app.css`
	- Tailwind layers and shared theme tokens (`--row-*`, fallbacks, global focus styles).
	- Global behavior and compatibility overrides (selects, modal/noise shield, tooltip baseline, scrollbar rules).
	- Shared reusable state classes live here, including tabs (`fu-tab-btn`, `fu-tab-btn-active`, `fu-tab-btn-inactive`) and list rows (`fu-list-row-selected`, `fu-list-row-hover`, `fu-list-row-focus`).
- **Local popup CSS:** `src/lib/P3/Preview/drawing/style-popup.svelte`
	- Contains component-specific slider pseudo-element styling, compact tooltip width, and popup text-selection/drag-grip helpers.
- **Local layers panel CSS:** `src/lib/P3/Preview/drawing/drawing-objects-panel.svelte`
	- Contains component-specific lock icon animation only.
- **Draw toolbar extension menus:** `src/lib/P3/Preview/drawing/toolbar/toolbar-tab-draw.svelte`
	- Extension menu rows use shared neutral row-state classes (`fu-list-row-selected`, `fu-list-row-hover`, `fu-list-row-focus`) via a shared row helper; this is the reference pattern for all list/menu rows.
- **Main tab local CSS:** `src/lib/features/tabs/tab-bar.svelte`
	- Contains local `.tab-btn:hover` and `.tab-btn:active` behavior.
- **Known duplication risk:** new components may reintroduce inline tab/list state class strings instead of shared `fu-tab-btn*` and `fu-list-row*` classes.

#### 12.2 Scope rules (where CSS must live)
- **Use DaisyUI/Tailwind utility classes first** for layout, spacing, typography, colors, borders, and states.
- **Use `src/lib/app/app.css`** when style is shared across 2+ components or represents app-wide behavior/tokens.
- **Use component-local `<style>`** only when the style is truly component-specific (e.g., one-off keyframes, pointer-drag affordances, vendor pseudo-elements like range thumbs/tracks).
- **Avoid component-level `:global(...)`** unless required for framework/browser limitations. If used, class must be prefixed and documented.

#### 12.3 Anti-duplication rules
1. Before writing CSS, search for an existing class/token/pattern in:
	 - `src/lib/app/app.css`
	 - the canonical component for that UI pattern
2. If the same style pattern appears or is needed in **2+ places**, extract it to `src/lib/app/app.css` under `@layer components` with a reusable class name.
3. Do not duplicate long class strings across files when a shared class can be introduced safely.
4. No hardcoded colors in component CSS when DaisyUI tokens/classes can represent the same intent.
5. Keep fallback colors only in global fallback sections (`app.css`) unless the UI is intentionally isolated.
6. For any list/menu/tree/table rows, keep one shared row-class helper per component (do not inline repeated row-state class strings).
7. For tab buttons, use the shared stack `fu-tab-btn` + (`fu-tab-btn-active` or `fu-tab-btn-inactive`) instead of repeating long inline tab class strings.

#### 12.4 Style + Layers + shared list/tab rules
- Treat tab visuals as a shared pattern; keep style parity between:
	- `src/lib/features/tabs/tab-bar.svelte`
	- `src/lib/P3/Preview/drawing/style-popup.svelte`
	- `src/lib/P3/Preview/drawing/drawing-objects-panel.svelte`
- Preferred tab-state stack: `fu-tab-btn` + `fu-tab-btn-active` / `fu-tab-btn-inactive`.
- AI agent can and should use `fu-tab-btn`, `fu-tab-btn-active`, `fu-tab-btn-inactive` in any tab component unless a documented exception is required.
- Layers/Structure rows should stay DaisyUI-neutral (base shades) unless product explicitly requests semantic color emphasis.
- In `style-popup.svelte`, keep custom slider pseudo-element CSS local; do not copy that block elsewhere.
- In `drawing-objects-panel.svelte`, keep lock shake animation local unless another component reuses it (then extract globally).
- Preserve `draw-style-popup-selectable` + `draw-style-popup-grip` behavior separation (text selection inside popup, no selection on drag grip).
- Draw toolbar extension menu rows (Object Select, Area Select, Eraser, Pen, Text, Shape, Line, Fill, Brush, Retouch) must match Object Select neutral row styling.
- Preferred row-state stack for extension menus: `fu-list-row-selected` + `fu-list-row-hover` + `fu-list-row-focus`.
- AI agent can and should use `fu-list-row-selected`, `fu-list-row-hover`, `fu-list-row-focus` in any list/menu/tree/table row component unless a documented exception is required.
- Do not use primary-tint active rows (e.g., `bg-primary/10 text-primary`) for extension-menu item selection unless explicitly requested by product/design.

#### 12.5 Agent CSS decision checklist (must pass)
- Did I reuse DaisyUI/Tailwind classes before creating custom CSS?
- Did I check `app.css` for an existing shared pattern?
- Is new CSS duplicated in another component already?
- If yes, did I move it to global shared CSS instead of copy/paste?
- If using `:global`, is it justified and narrowly scoped?
- Did I preserve visual parity for shared tab/list-row patterns?
- For tabs, did I use `fu-tab-btn`, `fu-tab-btn-active`, `fu-tab-btn-inactive` instead of ad-hoc tab class strings?
- Did I avoid introducing hardcoded colors when tokens exist?
- For list/menu/tree/table rows, did I keep row states on `fu-list-row-selected` / `fu-list-row-hover` / `fu-list-row-focus` (or shared helper that resolves to them)?

---

## Quick Fill Example

- `[TARGET_FILE_OR_FEATURE]`: `src/lib/P3/Preview/resize.svelte`
- `[TASK_GOAL]`: Improve layout, typography, and control alignment without breaking save flow
- Stack: `Svelte 5 + TS + Tailwind + DaisyUI`
