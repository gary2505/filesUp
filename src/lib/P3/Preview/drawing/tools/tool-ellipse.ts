/**
 * FILE: src/lib/P3/Preview/drawing/tool-ellipse.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Builds/updates normalized ellipse drafts with optional Shift circle lock.
 * TRIGGER: Draw pointer down/move while ellipse tool active.
 * EVENT FLOW: pointer → controller.begin/update → ellipse draft → SVG ellipse render.
 * FUNCTIONS: startEllipseDraft, updateEllipseDraft
 * CRITICAL:
 * - Shift constrains ellipse to a circle.
 * - Stores center/radii for direct SVG mapping.
 */

import type { DrawStyleState, EllipseItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

export function startEllipseDraft(point: PointN, style: DrawStyleState): EllipseItem {
	return {
		id: createId('ellipse'),
		type: 'ellipse',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		cx: clamp01(point.x),
		cy: clamp01(point.y),
		rx: 0,
		ry: 0,
		filled: style.fillEnabled,
		fillColor: style.fillColor
	};
}

export function updateEllipseDraft(ellipse: EllipseItem, point: PointN, shift: boolean): EllipseItem {
	const sx = ellipse.cx;
	const sy = ellipse.cy;
	let rx = Math.abs(point.x - sx);
	let ry = Math.abs(point.y - sy);
	if (shift) {
		const r = Math.min(rx, ry);
		rx = r;
		ry = r;
	}
	return {
		...ellipse,
		rx: clamp01(rx),
		ry: clamp01(ry)
	};
}
