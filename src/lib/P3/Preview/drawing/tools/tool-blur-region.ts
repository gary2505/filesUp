/**
 * FILE: src/lib/P3/Preview/drawing/tool-blur-region.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Builds/updates BlurItem drafts — a rectangular blur-region overlay.
 *   At export time the backend applies actual Gaussian blur; in the SVG view it
 *   renders as a frosted semi-transparent overlay so the user can see placement.
 * TRIGGER: Draw pointer down/move while blur tool active.
 * EVENT FLOW: pointer → controller.begin/update → tool-blur-region updater → draft blur.
 * FUNCTIONS: startBlurDraft, updateBlurDraft
 * CRITICAL:
 * - x/y/w/h are normalized image-local values (0..1).
 * - blurAmount is in SVG px units (not normalized) — default 12.
 * - Shift constrains to square aspect ratio.
 */

import type { DrawStyleState, BlurItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

export function startBlurDraft(point: PointN, _style: DrawStyleState): BlurItem {
	return {
		id: createId('blur'),
		type: 'blur',
		color: '#6b7280',  // gray-500 — only used for the dashed outline indicator
		width: 1,
		opacity: 0.85,
		createdAt: Date.now(),
		x: clamp01(point.x),
		y: clamp01(point.y),
		w: 0,
		h: 0,
		blurAmount: 12
	};
}

export function updateBlurDraft(blur: BlurItem, point: PointN, shift: boolean): BlurItem {
	const sx = blur.x;
	const sy = blur.y;
	let ex = clamp01(point.x);
	let ey = clamp01(point.y);

	if (shift) {
		const dx = ex - sx;
		const dy = ey - sy;
		const size = Math.min(Math.abs(dx), Math.abs(dy));
		ex = sx + Math.sign(dx || 1) * size;
		ey = sy + Math.sign(dy || 1) * size;
	}

	return {
		...blur,
		x: clamp01(Math.min(sx, ex)),
		y: clamp01(Math.min(sy, ey)),
		w: Math.abs(ex - sx),
		h: Math.abs(ey - sy)
	};
}
