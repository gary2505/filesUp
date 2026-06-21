/**
 * FILE: src/lib/P3/Preview/drawing/tool-bezier.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Builds/updates BezierItem drafts — a cubic Bezier curve with auto-bow control points.
 * TRIGGER: Draw pointer down/move while bezier tool active.
 * EVENT FLOW: pointer → controller.begin/update → tool-bezier updater → draft bezier.
 * FUNCTIONS: startBezierDraft, updateBezierDraft
 * CRITICAL:
 * - Coordinates are normalized image-local values (0..1).
 * - Shift constrains endpoint to 45° increments.
 * - Control points auto-bow 10% of line length perpendicular to create a visible curve.
 *   The bow direction is always consistent (perp = (-dy, dx)), creating a smooth arc.
 * - After creation, use node-edit tool to drag individual control handles.
 */

import type { DrawStyleState, BezierItem, PointN } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';
import { constrainAngle45 } from './tool-line';

export function startBezierDraft(point: PointN, style: DrawStyleState): BezierItem {
	return {
		id: createId('bezier'),
		type: 'bezier',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		x1: clamp01(point.x),
		y1: clamp01(point.y),
		cp1x: clamp01(point.x),
		cp1y: clamp01(point.y),
		cp2x: clamp01(point.x),
		cp2y: clamp01(point.y),
		x2: clamp01(point.x),
		y2: clamp01(point.y)
	};
}

export function updateBezierDraft(bez: BezierItem, point: PointN, shift: boolean): BezierItem {
	const target = shift ? constrainAngle45({ x: bez.x1, y: bez.y1 }, point) : point;
	const dx = target.x - bez.x1;
	const dy = target.y - bez.y1;
	// Auto-bow: 10% perpendicular offset each cp creates a smooth visible arc.
	// Perpendicular to (dx, dy) is (-dy, dx); both handles bow the same direction.
	const bow = 0.10;
	const px = -dy * bow;
	const py = dx * bow;
	return {
		...bez,
		cp1x: clamp01(bez.x1 + dx / 3 + px),
		cp1y: clamp01(bez.y1 + dy / 3 + py),
		cp2x: clamp01(bez.x1 + 2 * dx / 3 + px),
		cp2y: clamp01(bez.y1 + 2 * dy / 3 + py),
		x2: clamp01(target.x),
		y2: clamp01(target.y)
	};
}
