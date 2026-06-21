/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-chain-model.ts
 * USED BY: drawing-controller.svelte.ts, polyline-face-builder.ts
 * PURPOSE: Canonical chain point extraction for line/arrow polyline loops.
 * TRIGGER: Called when committing closed chain or rebuilding face points.
 * EVENT FLOW: lineIds -> item lookup -> normalized point list -> downstream face creation.
 * FUNCTIONS: chainLineItemsFromIds, collectCanonicalChainPoints
 * CRITICAL:
 * - Never use stroke width in topology extraction.
 * - Keep closure checks tolerant but deterministic.
 * - Returned points are canonical geometry, not rendering offsets.
 */

import { clamp01, type ArrowItem, type DrawingItem, type LineItem, type PointN } from '../drawing-model';

export type ChainLineLike = LineItem | ArrowItem;

function pointsNear(a: PointN, b: PointN, eps: number): boolean {
	return Math.hypot(a.x - b.x, a.y - b.y) <= eps;
}

function dedupeConsecutive(points: PointN[], eps: number): PointN[] {
	if (points.length === 0) return [];
	const out: PointN[] = [{ x: clamp01(points[0].x), y: clamp01(points[0].y) }];
	for (let i = 1; i < points.length; i++) {
		const next = { x: clamp01(points[i].x), y: clamp01(points[i].y) };
		if (!pointsNear(out[out.length - 1], next, eps)) out.push(next);
	}
	return out;
}

// 🔍 SEARCH: "chain item lookup" - resolves ordered line-like items from chain ids
// CRITICAL: 1) Preserve provided order. 2) Return null when any id is not line/arrow.
export function chainLineItemsFromIds(items: DrawingItem[], lineIds: string[]): ChainLineLike[] | null {
	const out: ChainLineLike[] = [];
	for (const id of lineIds) {
		const item = items.find((it) => it.id === id);
		if (!item || (item.type !== 'line' && item.type !== 'arrow')) return null;
		out.push(item);
	}
	return out;
}

// 🔍 SEARCH: "canonical chain points" - builds width-independent closed loop points from line centers
// CRITICAL: 1) Chain topology comes from endpoints only. 2) closePoint is closure authority. 3) Output has no duplicate closing point.
export function collectCanonicalChainPoints(chainItems: ChainLineLike[], closePoint: PointN, eps = 0.0008): PointN[] | null {
	if (chainItems.length < 3) return null;
	const raw: PointN[] = [];
	for (let i = 0; i < chainItems.length; i++) {
		const item = chainItems[i];
		if (i === 0) raw.push({ x: item.x1, y: item.y1 });
		raw.push({ x: item.x2, y: item.y2 });
	}
	const normalized = dedupeConsecutive(raw, eps * 0.5);
	if (normalized.length < 3) return null;

	const first = normalized[0];
	const last = normalized[normalized.length - 1];
	const closed = pointsNear(last, closePoint, eps) || pointsNear(last, first, eps);
	if (!closed) return null;

	if (!pointsNear(last, first, eps)) {
		normalized.push({ x: clamp01(first.x), y: clamp01(first.y) });
	}
	const withoutDuplicateTail = normalized.slice(0, -1);
	return dedupeConsecutive(withoutDuplicateTail, eps * 0.5);
}
