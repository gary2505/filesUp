/**
 * FILE: src/lib/P3/Preview/drawing/tool-ruler.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Builds/updates RulerItem drafts — a dimension-annotation line with endpoint ticks and a distance label.
 * TRIGGER: Draw pointer down/move while ruler tool active.
 * EVENT FLOW: pointer → controller.begin/update → tool-ruler updater → draft ruler.
 * FUNCTIONS: startRulerDraft, updateRulerDraft
 * CRITICAL:
 * - Coordinates are normalized image-local values (0..1).
 * - Shift constrains to 45° increments; angle-lock constrains to H/V only.
 */

import type { DrawStyleState, RulerItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';
import { constrainAngle45, constrainAngle90 } from './tool-line';

export function startRulerDraft(point: PointN, style: DrawStyleState): RulerItem {
	return {
		id: createId('ruler'),
		type: 'ruler',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		x1: clamp01(point.x),
		y1: clamp01(point.y),
		x2: clamp01(point.x),
		y2: clamp01(point.y)
	};
}

export function updateRulerDraft(ruler: RulerItem, point: PointN, shift: boolean, angleLock = false): RulerItem {
	const start = { x: ruler.x1, y: ruler.y1 };
	const next = angleLock
		? constrainAngle90(start, point)
		: shift
			? constrainAngle45(start, point)
			: point;
	return {
		...ruler,
		x2: clamp01(next.x),
		y2: clamp01(next.y)
	};
}
