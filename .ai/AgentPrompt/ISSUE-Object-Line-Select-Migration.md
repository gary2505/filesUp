# Object Select + Line Tool selection logic migration

You are the next AI coding agent working in `filesUp`.

Your job is to **replace the current in-controller selection click logic** for **Object Select** and **Line tool family** with a new split-file implementation, then **switch the app to the new logic and delete the old logic** after the migration is complete.

Reference docs:
- `README/Now/New-Object-Line-Select-logic.md`
- `README/Now/Object-Select-tool-workflow-now.md`

Do **not** change Area Select tool behavior.

---

## 1) Required end-state behavior

### Object Select
Mental model:
- 1 click = piece
- 2 clicks = part
- 3 clicks = block

Required behavior:
- 1 click edge → select one edge
- 1 click inside room → select one room
- 2 click edge → select whole straight wall
- 2 click inside room → select room + border edges
- 3 click edge or inside room → select connected block

### Line tool family
Applies to:
- `line`
- `dashed-line`
- `arrow`
- `double-arrow`

Mental model:
- 1 click = draw
- 2 clicks = piece
- 3 clicks = part

Required behavior:
- 1 click = normal draw behavior
- 2 click edge → select one edge
- 2 click inside room → select one room
- 3 click edge → select whole straight wall
- 3 click inside room → select room + border edges

Important:
- Line tool must **not** use triple-click for full connected-block selection anymore
- full connected-block selection belongs only to Object Select

---

## 2) Current old logic that must be removed after migration

The old logic is still concentrated in `src/lib/P3/Preview/drawing/drawing-controller.svelte.ts`.

Search tags / functions to audit before edits:
- `line tool double triple click select`
- `selection state` + `hit test order`
- `selectSingleGeometryAtPoint(...)`
- `selectFaceWithConnectedEdgesAtPoint(...)`
- `selectConnectedGeometryGroupAtPoint(...)`
- `selectEdgeWithConnectedEdgesAtPoint(...)`
- `enterSelectGeometryEditModeAtPoint(...)`
- `hitTopItemId(...)`
- `beginSelectionInteraction(...)`

Current problems vs new target:
- Object Select single-click currently behaves like select+move, not explicit piece-selection logic
- Object Select double-click currently mixes face+edges selection with geometry edit mode
- Object Select triple-click currently uses broad connected-geometry logic without the new piece/part/block mental model separation
- Line tool double/triple behavior is still wired to the old generic helpers
- Controller owns too much of the selection-click logic directly

After the new system is wired and tested, remove the old duplicated click-routing code from the controller.

---

## 3) File size discipline — mandatory migration shape

Do **not** append a large new block into `drawing-controller.svelte.ts`.

Create a new folder:
- `src/lib/P3/Preview/drawing/selection-click/`

Create these new files:

1. `src/lib/P3/Preview/drawing/selection-click/selection-click-types.ts`
- shared target/action/result types
- examples:
  - click target kind: `edge | face | none`
  - click policy kind: `piece | part | block | draw`
  - tool family kind: `object-select | line-like`

2. `src/lib/P3/Preview/drawing/selection-click/selection-click-target.ts`
- resolve what was clicked for the new system
- responsibilities:
  - detect edge vs face vs none
  - keep Object Select hit rules separate from line-like draw-tool hit rules
  - reuse existing geometry helpers where safe
  - avoid dragging old generic controller behavior along unchanged

3. `src/lib/P3/Preview/drawing/selection-click/selection-click-groups.ts`
- build the actual id groups for:
  - single edge
  - single face
  - whole straight wall
  - room + border edges
  - connected block
- keep this file focused on selection grouping only

4. `src/lib/P3/Preview/drawing/selection-click/selection-click-router.ts`
- route `(tool family + clickCount + target kind)` to a selection policy
- required mapping:
  - Object Select: 1→piece, 2→part, 3→block
  - Line-like: 1→draw, 2→piece, 3→part

5. `src/lib/P3/Preview/drawing/selection-click/index.ts`
- barrel exports

6. `src/lib/P3/Preview/drawing/selection-click/selection-click-groups.test.ts`
- focused tests for grouping rules

7. `src/lib/P3/Preview/drawing/selection-click/selection-click-router.test.ts`
- focused tests for click-count routing

If one of the grouping files becomes too large, split again rather than growing past the repo rule.

---

## 4) Suggested responsibility split

### `selection-click-target.ts`
Keep only target resolution logic here.

Suggested exports:
- `resolveObjectSelectClickTarget(...)`
- `resolveLineLikeSelectClickTarget(...)`

Target result should tell the router whether the click is:
- edge
- face
- none
and include the seed item id.

### `selection-click-groups.ts`
Keep only grouping math / connectivity assembly here.

Suggested exports:
- `buildPieceSelectionIds(...)`
- `buildPartSelectionIds(...)`
- `buildBlockSelectionIds(...)`
- `buildStraightWallSelectionIds(...)`
- `buildRoomWithBorderSelectionIds(...)`

Expected semantics:
- **piece**
  - edge → one edge only
  - face → one face only
- **part**
  - edge → whole straight wall only
  - face → room + border edges
- **block**
  - edge or face → connected block

Important wall rule:
- “whole straight wall” must not mean “all connected geometry”
- it should mean the collinear / same logical straight wall chain only
- if no exact wall-chain helper exists yet, create one in this module or split another helper file

### `selection-click-router.ts`
Keep this file dumb and explicit.

It should only map:
- tool family
- click count
- target kind
into a policy/action

Avoid hiding behavior in vague helper names.

---

## 5) Controller integration plan

`drawing-controller.svelte.ts` should become an orchestrator only.

### Keep in controller
Keep these responsibilities in controller:
- current controller state mutation
- applying selected ids to `selectedItemIds`
- syncing toolbar colors
- selection interaction state
- draft/draw lifecycle

### Move out of controller
Move the new click-routing logic out of the controller.

### Controller branch changes required

#### A) Object Select branch in `beginDraw(...)`
Replace old behavior with:
- resolve click target through new module
- 1 click → piece selection
- 2 clicks → part selection
- 3 clicks → block selection
- if no target → keep marquee behavior as it works now
- preserve area transform crossover behavior for already-existing area selections
- do not touch Area Select tool behavior

#### B) Line-like branch in `beginDraw(...)`
Replace old multi-click block with:
- 1 click → normal draw behavior unchanged
- 2 clicks → piece selection via new module
- 3 clicks → part selection via new module
- remove old mapping:
  - double → `selectSingleGeometryAtPoint(...)`
  - triple → `selectConnectedGeometryGroupAtPoint(...)`

#### C) Keep draw-first priority for line-like tools
Do not break:
- endpoint continuation
- chain drawing
- extend-vs-chain logic
- pending draft cancellation before multi-click selection

---

## 6) Old code removal plan

After the new selection-click modules are wired and tests pass:

### Remove or collapse old controller-only click helpers that become obsolete
If fully replaced, delete or inline-remove old paths such as:
- `selectSingleGeometryAtPoint(...)`
- `selectFaceWithConnectedEdgesAtPoint(...)`
- `selectConnectedGeometryGroupAtPoint(...)`
- `selectEdgeWithConnectedEdgesAtPoint(...)`

Only keep any old helper if it is still used by the new module and still has a clear single responsibility.

### Also remove outdated comments/search tags
Delete or replace old comments/search tags that describe the previous behavior, especially around:
- Object Select double-click geometry-mode-first wording
- line tool double/triple generic selection wording

After migration, comments must describe the new piece / part / block mapping.

---

## 7) Tooltip / UI text updates required

Update tooltips to match the new behavior.

### Object Select tooltip target
- Click edge: Select one edge
- Click inside room: Select room
- Double-click edge: Select whole straight wall
- Double-click inside room: Select room border
- Triple-click: Select connected block

### Line tool tooltip target
- Click: Draw line
- Double-click: Select object
- Triple-click: Select larger part

Audit current tooltip sources in:
- `src/lib/P3/Preview/drawing/tools/tool-registry.ts`
- any menu copy in `toolbar-tab-draw.svelte`

---

## 8) Test plan — mandatory

Add or update tests for at least these cases.

### Object Select
1. single-click edge → one edge only
2. single-click inside room → one room only
3. double-click edge → whole straight wall only
4. double-click inside room → room + border edges
5. triple-click edge → connected block
6. triple-click inside room → connected block
7. empty-space Object Select still starts object marquee
8. existing area bounds still survive Object Select usage; do not change Area Select behavior

### Line tool family
9. single-click line tool still starts draw behavior
10. double-click edge → one edge only
11. double-click inside room → one room only
12. triple-click edge → whole straight wall only
13. triple-click inside room → room + border edges
14. triple-click line tool does **not** select connected block anymore
15. pending draft cancel-on-multiclick still works
16. endpoint continuation still works

Prefer focused tests in the new `selection-click` test files plus a few controller integration tests.

---

## 9) Search-tag / CRITICAL rules — mandatory

Before editing any existing code block:
- grep existing `🔍 SEARCH` tags in that file
- read every nearby `CRITICAL` comment

After creating or editing logic blocks, add or update comments in this exact style:
- `// 🔍 SEARCH: "keyword" - purpose`
- `// CRITICAL: 1) invariant 2) do-not-break rule`

Use strong keywords such as:
- `object select piece part block`
- `line tool piece part routing`
- `selection click router`
- `straight wall grouping`
- `room border grouping`
- `history commit`
- `selection state`

---

## 10) Migration sequence

Implement in this order:

1. read old Object Select + Line tool click logic and mark deletion targets
2. create `selection-click/` folder and base types
3. implement target resolution
4. implement grouping logic
5. implement router logic
6. add focused unit tests for router + grouping
7. wire controller to new modules
8. update tooltips/menu wording
9. run integration tests on controller behavior
10. delete old controller-only selection-click logic that is no longer used
11. re-run tests and ensure app is fully switched to the new code path

The final state must not leave the old click-routing system half-alive.

---

## 11) Hard constraints

- Do not touch Area Select tool logic
- Do not leave both old and new routing systems active
- Do not keep the new logic buried in `drawing-controller.svelte.ts`
- Keep each new file under the repo file-size rule
- Keep Object Select and Line tool click-count behavior intentionally different
- Preserve existing draw lifecycle for line-like tools
- Preserve existing area-selection persistence/crossover behavior in Object Select

---

## 12) Report back when done

Return:
1. files created
2. files cleaned up / deleted old logic from
3. final click-count mapping for Object Select and Line tool
4. tests added/updated
5. confirmation that old logic was removed and new logic is the only active path
