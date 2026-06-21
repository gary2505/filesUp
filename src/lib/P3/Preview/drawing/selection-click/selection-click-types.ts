/**
 * FILE: src/lib/P3/Preview/drawing/selection-click/selection-click-types.ts
 * USED BY: selection-click-router.ts, selection-click-target.ts, drawing-controller.svelte.ts
 * PURPOSE: Shared type contracts for object/line selection click routing.
 * TRIGGER: Selection click dispatch in draw controller.
 * EVENT FLOW: clickCount + tool family + hit target -> policy -> controller selection action.
 * FUNCTIONS: (types only)
 * CRITICAL:
 * - Keep tool-family mapping explicit so Object Select and line-like tools can diverge safely.
 * - Keep target kind coarse (`edge|face|none`) to avoid controller coupling.
 */

export type SelectionClickToolFamily = 'object-select' | 'line-like';

export type SelectionClickPolicy = 'draw' | 'piece' | 'part' | 'block' | 'none';

export type SelectionClickTargetKind = 'edge' | 'face' | 'none';

export interface SelectionClickTarget {
	kind: SelectionClickTargetKind;
	itemId: string | null;
}
