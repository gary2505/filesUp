/**
 * FILE: src/lib/P3/Preview/drawing/tool-clone.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Clone stamp tool — records a src point (pointerdown) and dst point (drag end) as an
 * intent-annotation overlay. Renders as two circles (src/dst) connected by an arrow.
 */

import { clamp01, createId, type CloneItem, type DrawStyleState, type PointN } from '../drawing-model';

const CLONE_COLOR = '#f59e0b'; // amber-400
const DEFAULT_RADIUS = 0.04; // normalized

export function startCloneDraft(point: PointN, style: DrawStyleState): CloneItem {
	return {
		id: createId(),
		type: 'clone',
		color: CLONE_COLOR,
		width: style.strokeWidth,
		opacity: 0.85,
		createdAt: Date.now(),
		srcX: point.x,
		srcY: point.y,
		dstX: point.x,
		dstY: point.y,
		radius: DEFAULT_RADIUS,
	};
}

/** Update clone dst as user drags. */
export function updateCloneDraft(draft: CloneItem, point: PointN): CloneItem {
	return { ...draft, dstX: clamp01(point.x), dstY: clamp01(point.y) };
}
