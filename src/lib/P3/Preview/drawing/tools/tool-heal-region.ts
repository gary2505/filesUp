/**
 * FILE: src/lib/P3/Preview/drawing/tool-heal-region.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Heal-region tool — drags out a rectangular region intent-annotation for content-aware healing.
 * Mirrors the blur-region pattern. Renders as a green tinted rect with "Heal" label.
 */

import { clamp01, createId, type DrawStyleState, type HealRegionItem, type PointN } from '../drawing-model';

const HEAL_COLOR = '#22c55e'; // green-500

export function startHealDraft(point: PointN, style: DrawStyleState): HealRegionItem {
	return {
		id: createId(),
		type: 'heal-region',
		color: HEAL_COLOR,
		width: style.strokeWidth,
		opacity: 0.85,
		createdAt: Date.now(),
		x: point.x,
		y: point.y,
		w: 0,
		h: 0,
	};
}

/** Update heal rect as user drags; Shift = constrain to square. */
export function updateHealDraft(draft: HealRegionItem, point: PointN, shift: boolean): HealRegionItem {
	let w = clamp01(point.x) - draft.x;
	let h = clamp01(point.y) - draft.y;
	if (shift) {
		const size = Math.max(Math.abs(w), Math.abs(h));
		w = w < 0 ? -size : size;
		h = h < 0 ? -size : size;
	}
	const x = w < 0 ? draft.x + w : draft.x;
	const y = h < 0 ? draft.y + h : draft.y;
	return { ...draft, x, y, w: Math.abs(w), h: Math.abs(h) };
}
