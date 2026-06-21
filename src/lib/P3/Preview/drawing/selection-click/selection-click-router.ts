import type { SelectionClickPolicy, SelectionClickToolFamily } from './selection-click-types';

/**
 * FILE: src/lib/P3/Preview/drawing/selection-click/selection-click-router.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Deterministic click-count -> selection policy routing for Object Select and line-like tools.
 * TRIGGER: beginDraw() click-count handling for selection flows.
 * EVENT FLOW: tool family + click count -> policy (draw/piece/part/block).
 * FUNCTIONS: normalizeSelectionClickCount, resolveSelectionClickPolicy
 * CRITICAL:
 * - Object Select and line-like tools must intentionally diverge.
 * - Router returns policy only; grouping/mutation stays outside.
 */

function normalizeSelectionClickCount(clickCount: number): number {
	if (!Number.isFinite(clickCount)) return 1;
	return Math.max(1, Math.floor(clickCount));
}

// 🔍 SEARCH: "object line click policy" - canonical click-count routing for select vs line-like tools
// CRITICAL: 1) Object Select: 1=piece, 2=part, 3+=block. 2) Line-like: 1=draw, 2=piece, 3+=part.
export function resolveSelectionClickPolicy(toolFamily: SelectionClickToolFamily, clickCount: number): SelectionClickPolicy {
	const clicks = normalizeSelectionClickCount(clickCount);
	if (toolFamily === 'object-select') {
		if (clicks >= 3) return 'block';
		if (clicks === 2) return 'part';
		return 'piece';
	}
	if (toolFamily === 'line-like') {
		if (clicks >= 3) return 'part';
		if (clicks === 2) return 'piece';
		return 'draw';
	}
	return 'none';
}
