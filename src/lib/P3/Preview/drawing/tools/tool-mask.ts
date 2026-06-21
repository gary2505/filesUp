/**
 * FILE: src/lib/P3/Preview/drawing/tool-mask.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Freehand selection-mask tool — paints a closed polygon intent-annotation overlay.
 * The drawn polygon is stored for export-time mask processing; renders as a translucent purple fill.
 */

import { createId, type DrawStyleState, type MaskItem, type PointN } from '../drawing-model';

const MASK_COLOR = '#a855f7'; // purple-500

export function startMaskDraft(point: PointN, style: DrawStyleState): MaskItem {
	return {
		id: createId(),
		type: 'mask',
		color: MASK_COLOR,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		points: [point],
	};
}

/** Append next point to mask polygon; enforces minimum spacing to avoid redundant points. */
export function extendMaskDraft(draft: MaskItem, point: PointN, minSpacing = 0.005): MaskItem {
	const last = draft.points[draft.points.length - 1];
	if (last && Math.hypot(point.x - last.x, point.y - last.y) < minSpacing) return draft;
	return { ...draft, points: [...draft.points, point] };
}
