/**
 * FILE: src/lib/P3/Preview/drawing/tool-rect.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Builds/updates normalized rectangle drafts with optional Shift square lock.
 * TRIGGER: Draw pointer down/move while rectangle tool active.
 * EVENT FLOW: pointer → controller.begin/update → rect draft → SVG rect render.
 * FUNCTIONS: startRectDraft, updateRectDraft
 * CRITICAL:
 * - Shift enforces square aspect ratio.
 * - Fill support is optional and controlled by style state.
 */

import type { DrawStyleState, PointN, RectItem } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

export function startRectDraft(point: PointN, style: DrawStyleState): RectItem {
	return {
		id: createId('rect'),
		type: 'rect',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		x: clamp01(point.x),
		y: clamp01(point.y),
		w: 0,
		h: 0,
		filled: style.fillEnabled,
		fillColor: style.fillColor,
		shadowCell: style.rectShadowCell,
		cornerRadius: style.cornerRadius > 0 ? style.cornerRadius : undefined
	};
}

/**
 * Update a rectangle draft from the current drag point.
 * @param shift - Lock to square aspect ratio.
 * @param alt   - Draw from center: start point is the center, expands symmetrically.
 */
export function updateRectDraft(rect: RectItem, point: PointN, shift: boolean, alt = false): RectItem {
	const sx = rect.x;
	const sy = rect.y;
	let ex = clamp01(point.x);
	let ey = clamp01(point.y);

	if (shift) {
		// Square-lock: use the smaller dimension for both axes
		const dx = ex - sx;
		const dy = ey - sy;
		const size = Math.min(Math.abs(dx), Math.abs(dy));
		ex = sx + Math.sign(dx || 1) * size;
		ey = sy + Math.sign(dy || 1) * size;
	}

	if (alt) {
		// Draw from center: start point is the center of the rect, expand equally on all sides
		const hw = Math.abs(ex - sx);
		const hh = Math.abs(ey - sy);
		const x = clamp01(sx - hw);
		const y = clamp01(sy - hh);
		const w = clamp01(Math.min(1, sx + hw) - clamp01(sx - hw));
		const h = clamp01(Math.min(1, sy + hh) - clamp01(sy - hh));
		return { ...rect, x, y, w, h };
	}

	const x = Math.min(sx, ex);
	const y = Math.min(sy, ey);
	const w = Math.abs(ex - sx);
	const h = Math.abs(ey - sy);
	return { ...rect, x: clamp01(x), y: clamp01(y), w: clamp01(w), h: clamp01(h) };
}
