import type { SelectionClickTarget, SelectionClickTargetKind } from './selection-click-types';

/**
 * FILE: src/lib/P3/Preview/drawing/selection-click/selection-click-target.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Convert hit item ids into normalized click-target kinds.
 * TRIGGER: Selection click handling after top-hit resolution.
 * EVENT FLOW: top hit id -> classifier callbacks -> edge/face/none target.
 * FUNCTIONS: resolveSelectionClickTarget
 * CRITICAL:
 * - Keeps controller logic declarative by isolating edge/face classification mapping.
 * - Target classification must stay cheap; no geometry traversal here.
 */

interface SelectionClickTargetResolver {
	isEdge: (itemId: string) => boolean;
	isFace: (itemId: string) => boolean;
}

// 🔍 SEARCH: "selection click target resolver" - map top hit ids to edge/face/none target kinds
// CRITICAL: 1) Return none for null/unknown ids. 2) Edge classification takes priority over face.
export function resolveSelectionClickTarget(
	itemId: string | null,
	resolver: SelectionClickTargetResolver
): SelectionClickTarget {
	if (!itemId) return { kind: 'none', itemId: null };
	const kind: SelectionClickTargetKind = resolver.isEdge(itemId)
		? 'edge'
		: resolver.isFace(itemId)
			? 'face'
			: 'none';
	if (kind === 'none') return { kind, itemId: null };
	return { kind, itemId };
}
