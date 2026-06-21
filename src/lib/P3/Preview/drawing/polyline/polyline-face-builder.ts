/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-face-builder.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Build stable face polygon points from closed polyline chain geometry.
 * TRIGGER: Called after chain close-snap during line commit.
 * EVENT FLOW: line ids -> canonical points -> optional orthogonal normalization -> face points.
 * FUNCTIONS: buildFaceLoopPointsFromChain
 * CRITICAL:
 * - Face topology is derived from canonical centerline geometry.
 * - Stroke appearance (width/join/cap) must not alter face points.
 * - Rectangle-like loops normalize to exact axis-aligned corners.
 */

import { isClosedLoopValid, normalizeClosedLoopPoints } from '../drawing-selection';
import type { DrawingItem, PointN } from '../drawing-model';
import { chainLineItemsFromIds, collectCanonicalChainPoints } from './polyline-chain-model';
import { isNearlyAxisAlignedLoop, normalizeOrthogonalRectangleLoop } from './polyline-orthogonal-rectangle';

// 🔍 SEARCH: "face loop builder canonical" - stable polyline loop-to-face conversion pipeline
// CRITICAL: 1) Reject invalid/non-closed chains. 2) Normalize loop winding/duplicates. 3) Rectangle-like loops become exact bounds corners.
export function buildFaceLoopPointsFromChain(items: DrawingItem[], lineIds: string[], closePoint: PointN): PointN[] | null {
	const chainItems = chainLineItemsFromIds(items, lineIds);
	if (!chainItems) return null;
	const canonical = collectCanonicalChainPoints(chainItems, closePoint);
	if (!canonical || canonical.length < 3) return null;

	const normalized = normalizeClosedLoopPoints(canonical, undefined, 0.0005);
	if (!normalized || normalized.length < 3) return null;

	const maybeRect = isNearlyAxisAlignedLoop(normalized)
		? normalizeOrthogonalRectangleLoop(normalized)
		: normalized;
	if (!isClosedLoopValid(maybeRect, 0.0005)) return null;
	return maybeRect;
}
