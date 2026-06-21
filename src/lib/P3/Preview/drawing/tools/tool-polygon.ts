/**
 * FILE: src/lib/P3/Preview/drawing/tool-polygon.ts
 * USED BY: drawing-controller.svelte.ts, drawing-canvas.svelte
 * PURPOSE: Builds/updates regular polygon drafts (drag from center to set radius/orientation).
 * TRIGGER: Draw pointer down/move while polygon tool active.
 * EVENT FLOW: pointer → controller.begin/update → tool-polygon → draft polygon → SVG render.
 * FUNCTIONS: startPolygonDraft, updatePolygonDraft, polygonPoints
 * CRITICAL:
 * - Center drag model: mousedown = center, drag = sets radius and rotation.
 * - Default 5 sides (pentagon); caller can pass different side count.
 * - polygonPoints returns a space-separated "x,y" string for SVG <polygon points="...">.
 */

import type { DrawStyleState, PointN, PolygonItem } from '../drawing-model';
import { clamp01, createId } from '../drawing-model';

export function startPolygonDraft(center: PointN, style: DrawStyleState, sides = 6): PolygonItem {
	return {
		id: createId('polygon'),
		type: 'polygon',
		color: style.strokeColor,
		width: style.strokeWidth,
		opacity: style.opacity,
		createdAt: Date.now(),
		cx: clamp01(center.x),
		cy: clamp01(center.y),
		r: 0,
		sides,
		rotation: 0,
		cornerRadius: Math.max(0, Math.min(0.5, (style.cornerRadius || 0) / 100)),
		filled: style.fillEnabled,
		fillColor: style.fillColor,
		strokeAlign: style.strokeAlign
	};
}

export function updatePolygonDraft(poly: PolygonItem, point: PointN, aspectRatio = 1): PolygonItem {
	const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
	const dx = point.x - poly.cx;
	const dy = point.y - poly.cy;
	const r = Math.hypot(dx * safeAspect, dy);
	const rotation = Math.atan2(dy, dx * safeAspect) * (180 / Math.PI);
	return { ...poly, r: clamp01(r), rotation };
}

function polygonSideOffsetDeg(sides: number): number {
	if ([3, 5, 7, 9, 11].includes(sides)) return 90 - (180 / sides);
	if (sides === 8) return 22.5;
	return 0;
}

function polygonVertices(
	cx: number,
	cy: number,
	r: number,
	sides: number,
	rotation: number,
	scaleX: number,
	scaleY: number
): Array<{ x: number; y: number }> {
	const pts: Array<{ x: number; y: number }> = [];
	const angleStep = (2 * Math.PI) / sides;
	const sideOffsetDeg = polygonSideOffsetDeg(sides);
	const startAngle = ((rotation + sideOffsetDeg) * Math.PI) / 180;
	const safeScaleY = scaleY > 0 ? scaleY : 1;
	const aspect = scaleX > 0 ? scaleX / safeScaleY : 1;
	const rxNorm = r / Math.max(1e-6, aspect);
	const ryNorm = r;
	for (let i = 0; i < sides; i++) {
		const angle = startAngle + angleStep * i;
		pts.push({
			x: cx * scaleX + rxNorm * scaleX * Math.cos(angle),
			y: cy * scaleY + ryNorm * scaleY * Math.sin(angle)
		});
	}
	return pts;
}

/** Returns SVG <polygon> points string from normalized item coords. */
export function polygonPoints(
	cx: number,
	cy: number,
	r: number,
	sides: number,
	rotation: number,
	scaleX: number,
	scaleY: number
): string {
	return polygonVertices(cx, cy, r, sides, rotation, scaleX, scaleY)
		.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`)
		.join(' ');
}

/** Rounded regular polygon path. cornerRadius is normalized ratio (0..0.5). */
export function polygonPathD(
	cx: number,
	cy: number,
	r: number,
	sides: number,
	rotation: number,
	scaleX: number,
	scaleY: number,
	cornerRadius = 0
): string {
	const pts = polygonVertices(cx, cy, r, sides, rotation, scaleX, scaleY);
	if (pts.length < 3) return '';

	const cr = Math.max(0, Math.min(0.5, cornerRadius || 0));
	if (cr <= 0) {
		return `M ${pts.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L ')} Z`;
	}

	const edgeLens = pts.map((p, i) => {
		const n = pts[(i + 1) % pts.length];
		return Math.hypot(n.x - p.x, n.y - p.y);
	});
	const minEdge = Math.max(1, Math.min(...edgeLens));
	const radiusPx = Math.max(0, Math.min(minEdge * 0.45, minEdge * cr));
	if (radiusPx <= 0.25) {
		return `M ${pts.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L ')} Z`;
	}

	const starts: Array<{ x: number; y: number }> = [];
	const ends: Array<{ x: number; y: number }> = [];

	for (let i = 0; i < pts.length; i++) {
		const prev = pts[(i - 1 + pts.length) % pts.length];
		const curr = pts[i];
		const next = pts[(i + 1) % pts.length];

		const vPrevX = prev.x - curr.x;
		const vPrevY = prev.y - curr.y;
		const vNextX = next.x - curr.x;
		const vNextY = next.y - curr.y;
		const lenPrev = Math.hypot(vPrevX, vPrevY);
		const lenNext = Math.hypot(vNextX, vNextY);
		const off = Math.max(0, Math.min(radiusPx, lenPrev * 0.45, lenNext * 0.45));

		const s = {
			x: curr.x + (vPrevX / Math.max(1e-6, lenPrev)) * off,
			y: curr.y + (vPrevY / Math.max(1e-6, lenPrev)) * off
		};
		const e = {
			x: curr.x + (vNextX / Math.max(1e-6, lenNext)) * off,
			y: curr.y + (vNextY / Math.max(1e-6, lenNext)) * off
		};
		starts.push(s);
		ends.push(e);
	}

	let d = `M ${ends[0].x.toFixed(2)} ${ends[0].y.toFixed(2)}`;
	for (let i = 1; i < pts.length; i++) {
		d += ` L ${starts[i].x.toFixed(2)} ${starts[i].y.toFixed(2)}`;
		d += ` Q ${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)} ${ends[i].x.toFixed(2)} ${ends[i].y.toFixed(2)}`;
	}
	d += ` L ${starts[0].x.toFixed(2)} ${starts[0].y.toFixed(2)}`;
	d += ` Q ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} ${ends[0].x.toFixed(2)} ${ends[0].y.toFixed(2)} Z`;
	return d;
}
