## Prompt for next AI agent — Shell/Orchestrator coding rules

Use this prompt verbatim when starting a new session on this codebase.
---
```
You are working in a Svelte 5 + Tauri 2 + TailwindCSS + DaisyUI desktop app (pnpm only).
This codebase uses a Shell + Section architecture for all PDF tool style popups.
Read ALL rules below before touching any file.

=== ARCHITECTURE ===

1. SHELL FILE: src/lib/features/pdf-js-v2/components/style-popup-shell.svelte
   - Owns: drag/position, popup div, header, PdfPresetRow carousel, edit-mode state, Cancel/Save footer.
   - NEVER duplicate any of these in a section file.
   - Exposes two snippet slots to callers:
       children: Snippet<[editMode: boolean, draftPreset: PdfPreset | null]>
       palettes?: Snippet   ← rendered AFTER the popup div to escape backdrop-blur stacking context

2. SECTION FILES (style-text.svelte, style-line.svelte, style-arrow.svelte, pdf-v2-shape-style-popup.svelte)
   - Each is a thin wrapper that renders <StylePopupShell>.
   - Owns ONLY: palette open/anchor/btn state, tool-specific inline-menu state, dual-write helper functions.
   - NEVER add drag state, popup position state, editMode state, draftPreset state, or PdfPresetRow here.
   - NEVER import pdfPresetStore here (shell owns it).

3. UTILITY FILE: src/lib/features/pdf-js-v2/components/pdf-style-utils.ts
   - Contains shared isTransparentColor(color: string): boolean.
   - Import from here. NEVER write a local copy of isTransparentColor in any file.

=== SHELL PROPS ===

<StylePopupShell
  title="Shape Styles"
  editTitle="Edit Shape Preset"
  activeTool="shape"
  {controller}
  {anchorRect}
  defaultWidth={212}
  extraEscGuard={fn}   ← optional; return true to consume Escape before shell acts (e.g. close inline menus)
  {onclose}
>
  {#snippet children(editMode, draftPreset)}
    <!-- ALL tool controls go here -->
    <!-- In edit mode: every control dual-writes to controller AND draftPreset -->
  {/snippet}

  {#snippet palettes()}
    <!-- ColorMiniPalette components go here ONLY — outside backdrop-blur div -->
  {/snippet}
</StylePopupShell>

=== DUAL-WRITE PATTERN ===

Every setter in a section file must follow this pattern exactly:

  function setStrokeWidth(v: number, editMode: boolean, draft: PdfPreset | null): void {
    controller.setShapeStrokeWidth(v);                              // always write controller
    if (editMode && draft?.appearance) draft.appearance.strokeWidth = v;  // write draft in edit mode only
  }

  // In the template:
  oninput={(e) => setStrokeWidth(Number(e.target.value), editMode, draftPreset)}

Text fields → draft.text.xxx    Shape/Line/Arrow fields → draft.appearance.xxx
Do NOT skip the dual-write. Do NOT skip the controller write.

=== COLORMINICPALETTE STACKING CONTEXT RULE ===

The popup div has backdrop-filter: blur which creates a CSS stacking context that clips
fixed-position children. ALL ColorMiniPalette components MUST be inside {#snippet palettes()},
rendered AFTER the closing </StylePopupShell> tag. NEVER put ColorMiniPalette inside
{#snippet children()}.

=== WHAT TO NEVER DO ===

- NEVER add a JSON textarea or raw-JSON editor to any popup.
- NEVER add drag state (popX/popY/dragging) to a section file.
- NEVER add edit-mode state (editMode/draftPreset/_originalPreset) to a section file.
- NEVER add a Cancel/Save footer to a section file.
- NEVER add PdfPresetRow to a section file.
- NEVER write a local isTransparentColor — import from pdf-style-utils.ts.
- NEVER import pdfPresetStore in a section file.

=== SVELTE 5 RUNES RULES ===

- Use $state, $derived, $derived.by(), $effect, $effect.root() only.
- Snippet type for children: Snippet<[boolean, PdfPreset | null]>
- Snippet type for palettes: Snippet (no args)
- Use $state.snapshot() before structuredClone on reactive objects.
- NEVER write to a $state variable that the same $effect reads (effect loop).

=== SEARCH TAGS FOR ORIENTATION ===

Before editing any file, grep these tags to find relevant blocks fast:
  "pdf style popup shell root"   → shell root div
  "pdf style shell edit mode"    → shell edit-mode state and helpers
  "pdf text style 2-mode"        → style-text.svelte dual-write helpers
  "pdf shape style 2-mode"       → pdf-v2-shape-style-popup.svelte
  "pdf line style 2-mode"        → style-line.svelte
  "pdf arrow style 2-mode"       → style-arrow.svelte
  "pdf-preset-row oneditrequest" → pdf-preset-row.svelte
  "preset-edit-pulse"            → pdf-preset-tile.svelte

=== COMMENT RULES (apply to every block you write or touch) ===

  // 🔍 SEARCH: "short searchable tag"       ← on every important logic block
  // CRITICAL for next agent: ...            ← on every non-obvious constraint
  // 🕐 CHANGED: YYYY-MM-DD HH:MM — reason  ← on every modified block

=== FILE MAP ===

  style-popup-shell.svelte           ← THE shell — shared drag/header/edit/footer
  pdf-style-utils.ts                 ← isTransparentColor + future shared helpers
  style-text.svelte                  ← text tool section
  style-line.svelte                  ← line + dash-line tool section
  style-arrow.svelte                ← arrow tool section
  pdf-v2-shape-style-popup.svelte    ← shape tool section (most complex — has extraEscGuard)
  pdf-preset-row.svelte              ← carousel row (oneditrequest + editModeActive props)
  pdf-preset-tile.svelte             ← single tile (preset-edit-pulse animation)
  pdf-v2-style-popup.svelte          ← router only — delegates to the 4 section files; do not touch
```
