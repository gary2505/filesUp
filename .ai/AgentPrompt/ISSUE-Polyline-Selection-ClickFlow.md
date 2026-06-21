# Line Tool — Polyline Edge/Face Selection Click Flow

You are a senior software engineer working in the existing FilesUp drawing codebase.

Your task is to update **line-like draw tool selection behavior for polyline geometry** so users can target a single edge, a face, or connected faces with predictable 1x / 2x / 3x click behavior **without leaving draw mode**.

---

## 1) Mission
- Keep the active tool as `line` / `dashed-line` / `arrow` / `double-arrow`.
- Let users target individual polyline edges while still preserving current chain/endpoint continuation drawing workflows.
- Reuse existing geometry-selection helpers where possible.
- Do **not** broaden selection to the whole connected geometry component unless the requested click behavior explicitly requires it.

---

## 2) Files in Scope
Primary:
- `src/lib/P3/Preview/drawing/drawing-controller.svelte.ts`
- `src/lib/P3/Preview/drawing/drawing-canvas.svelte`
- `src/lib/P3/Preview/drawing/drawing-controller.test.ts`

Optional small helper extraction is allowed and preferred if the controller patch becomes large. The controller file is already huge, so do not append a giant block if a focused helper file is cleaner.

---

## 3) Current Audited Behavior

### Click-count flow
- `drawing-canvas.svelte` resolves click count during pointer flow and passes it into controller `beginDraw(...)`.
- Browser `ondblclick` is **not** the main implementation path for line-tool geometry selection. Do not move this behavior there.

### Current line-tool multi-click routing
Inside `drawing-controller.svelte.ts`, search for:
- `line tool double triple click select`

Current behavior:
- if line-like draw tool + `clickCount >= 2` and a draft exists, the draft is cancelled first so multi-click can become selection.
- `clickCount >= 3` → `selectConnectedGeometryGroupAtPoint(...)`
- `clickCount === 2` → `selectSingleGeometryAtPoint(...)`

This is too broad / too generic for the requested UX.

### Current hit priority already helps edge targeting
Relevant function:
- `hitTopItemId(...)`

Current behavior for line-like draw tools:
- non-face edge hit already wins over face polygon hit
- if only a face is initially hit, controller retries nearby connected edges at a wider radius before returning the face

Keep this advantage. Do not regress select-tool hit order.

### Existing geometry helpers already available
Relevant functions in `drawing-controller.svelte.ts`:
- `expandPolylineFaceGroup(faceId)`
- `selectSingleGeometryAtPoint(point, addToSelection)`
- `selectFaceWithConnectedEdgesAtPoint(point, addToSelection)`
- `selectEdgeWithConnectedEdgesAtPoint(point, addToSelection)`
- `selectConnectedGeometryGroupAtPoint(point, addToSelection)`
- `areGeometryItemsConnected(...)`
- `areSegmentEdgesEndpointConnected(...)`

Important current semantics:
- `expandPolylineFaceGroup(faceId)` already enforces the app rule that a selected polyline face must include its bound edges.
- `selectFaceWithConnectedEdgesAtPoint(...)` already does the requested **face + bounding edges** style selection.
- `selectEdgeWithConnectedEdgesAtPoint(...)` is edge-focused, but it currently expands to connected edges only, not connected faces.
- `selectConnectedGeometryGroupAtPoint(...)` is broader than the requested triple-click edge behavior.

### Current single-click flow in line-like tools
After the multi-click block, controller currently prefers:
1. endpoint continuation via `getLineContinuationEndpointAtPoint(...)`
2. `beginSelectionInteraction(...)`
3. empty-space new draft start

This means there is **no dedicated one-click polyline edge inspect mode** yet.

### Existing measurement UI that should be reused
In `drawing-canvas.svelte`, there is already a live measurement chip path for:
- active line/arrow/wall draft length + angle
- dragging endpoints of an existing selected line

Search for:
- `Live length + angle label`
- `Live length chip while dragging endpoints of an existing selected line`

Prefer extending/reusing this UI pattern instead of inventing a totally separate measurement widget.

---

## 4) Required New Behavior

### One click on edge (while still in draw mode)
- User can target a single polyline edge/side without switching to select tool.
- Show distance information from the edge start/end points using existing measurement UI patterns where possible.
- Keep draw mode active.
- Do **not** break the current endpoint-continuation workflow when the pointer is intentionally on a continuation endpoint.

Interpretation rule:
- edge-body targeting must not steal the existing endpoint continuation path for normal chained drawing.

### Double click on edge
- Select **only that one edge**.
- Start/end points for that edge must be available so the user can pull/push the edge length or change shape size via that edge.
- Do not auto-expand to the whole connected geometry group.
- Do not auto-add the face when the user explicitly double-clicked an edge.

### Double click on face
- Select **face + bounding edges**.
- Reuse existing face-expansion logic instead of rebuilding it.

### Triple click on edge
- Select **clicked edge + directly connected faces**.
- Do **not** select the entire connected geometry component.
- Because this app binds faces to their edges, any selected face must still obey the face-expansion rule so transforms remain coherent.
- Keep this scoped to faces directly connected to the clicked edge, not distant geometry reachable through generic connectivity fallback.

### Triple click on face
- Select **face + bounding edges**.
- This should not become “select whole connected component.”

---

## 5) Implementation Direction

### A) Rewire line-tool multi-click dispatch in `beginDraw(...)`
Target the existing multi-click block for line-like draw tools.

Desired routing:
- triple-click on edge → new targeted helper (likely needed) for `edge + directly connected faces`
- triple-click on face → `selectFaceWithConnectedEdgesAtPoint(...)`
- double-click on edge → single-edge-only selection path
- double-click on face → `selectFaceWithConnectedEdgesAtPoint(...)`

Avoid routing both edge and face hits through the same generic helper.

### B) Use explicit edge-vs-face seed resolution
Before applying double/triple behavior, resolve the actual seed item under the pointer and branch by:
- geometry edge
- geometry face

The current top-hit priority is already close to what is needed. Reuse it instead of inventing a separate hit-test stack unless necessary.

### C) Add a new helper for triple-click edge behavior
You will likely need a new helper, e.g. something conceptually like:
- `selectEdgeWithConnectedFacesAtPoint(...)`

Expected semantics:
- seed must be an edge
- include the clicked edge
- include only face polygons directly connected to that edge
- if a face is included, expand it with `expandPolylineFaceGroup(...)` so bound edges remain coherent
- avoid generic `areGeometryItemsConnected(...)` flood-fill behavior for this path if it causes over-selection via bounds overlap

### D) Decide how one-click edge inspect state is stored
Likely options:
- lightweight controller state for an “inspected edge” / “active edge under draw tool”
- reuse existing single-selection state only if it does not break draw-mode semantics or chain workflows

Requirements:
- line tool remains active
- edge measurement becomes visible
- endpoint continuation still wins when the click is truly on a continuation endpoint
- do not accidentally start moving geometry when the user expects inspection/select targeting

### E) Reuse existing line endpoint editing UX
For the double-click edge case, prefer landing in the existing selected-line endpoint/handle flow so current pull/push editing works with minimal new UI.

### F) Keep select-tool behavior unchanged
This task is specifically about **line-like draw tools**.
Do not regress current select-tool click/double-click behavior.

---

## 6) Validation Requirements
Add or update tests in `drawing-controller.test.ts` for at least these cases:
1. line tool double-click on polyline edge selects only that edge
2. line tool double-click on face selects face + bounding edges
3. line tool triple-click on edge selects edge + directly connected face set (not whole geometry component)
4. line tool triple-click on face selects face + bounding edges
5. endpoint continuation still works for line tool single-click near a continuation endpoint
6. one-click edge inspection path does not switch away from the active line-like tool

If needed, add focused helper tests instead of overloading one giant controller test.

Also verify:
- no new diagnostics in edited files
- no regression to current connected-line/polyline behavior
- no regression to line draft cancel-on-multiclick behavior

---

## 7) Hard Constraints
- Preserve existing chain drawing / endpoint continuation behavior.
- Preserve current face-binding rule: selecting a face must include its bound edges.
- Do not use browser `dblclick` as the primary source of truth for this feature.
- Do not broaden triple-click edge behavior to the full connected geometry group.
- Keep changes focused; no unrelated refactors.
- Follow repository rules:
  - keep / add file header accuracy
  - add/update `// 🔍 SEARCH:` tags and nearby `// CRITICAL:` notes for changed logic
  - prefer small helper extraction over growing `drawing-controller.svelte.ts` even more

---

## 8) Suggested Report Back
When done, report:
1. files changed
2. exact behavior mapping for 1x / 2x / 3x click on edge vs face
3. tests added/updated
4. any remaining UX ambiguity around one-click edge inspection
