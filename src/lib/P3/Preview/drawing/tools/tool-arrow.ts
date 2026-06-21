/**
 * FILE: src/lib/P3/Preview/drawing/tool-arrow.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Builds/updates arrow drafts with optional Shift-angle constraint.
 * TRIGGER: Draw pointer down/move while arrow tool active.
 * EVENT FLOW: pointer → controller.begin/update → tool-arrow updater → draft arrow.
 * FUNCTIONS: startArrowDraft, updateArrowDraft
 * CRITICAL:
 * - Keeps V1 to a single simple arrowhead style.
 * - Uses normalized coordinates for serialization.
 */

import type { ArrowItem, DrawStyleState, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';
import { constrainAngle45 } from './tool-line';

export function startArrowDraft(point: PointN, style: DrawStyleState): ArrowItem {
	return {
		id: createId('arrow'),
		type: 'arrow',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		x1: clamp01(point.x),
		y1: clamp01(point.y),
		x2: clamp01(point.x),
		y2: clamp01(point.y),
		arrowHead: style.arrowHead,
		shadowCell: style.rectShadowCell
	};
}

export function updateArrowDraft(arrow: ArrowItem, point: PointN, shift: boolean): ArrowItem {
	const next = shift ? constrainAngle45({ x: arrow.x1, y: arrow.y1 }, point) : point;
	return { ...arrow, x2: clamp01(next.x), y2: clamp01(next.y) };
}
