/**
 * FILE: src/lib/P3/Preview/drawing/selection-click/selection-click-groups.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Group connected collinear segment edges for "whole straight wall" selection.
 * TRIGGER: Part-selection policy when click target is an edge.
 * EVENT FLOW: seed edge -> endpoint-connected/collinear traversal -> straight-wall ids.
 * FUNCTIONS: collectStraightWallEdgeIds
 * CRITICAL:
 * - "Straight wall" means endpoint-connected + collinear chain, not full connected block.
 * - Keep math width-independent and normalized-coordinate safe.
 */

export interface SegmentEdgeSnapshot {
	id: string;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

function endpointPairs(edge: SegmentEdgeSnapshot): Array<{ x: number; y: number }> {
	return [
		{ x: edge.x1, y: edge.y1 },
		{ x: edge.x2, y: edge.y2 }
	];
}

function areEndpointConnected(a: SegmentEdgeSnapshot, b: SegmentEdgeSnapshot, tolerance: number): boolean {
	for (const ea of endpointPairs(a)) {
		for (const eb of endpointPairs(b)) {
			if (Math.hypot(ea.x - eb.x, ea.y - eb.y) <= tolerance) return true;
		}
	}
	return false;
}

function segmentAngleDeg(edge: SegmentEdgeSnapshot): number {
	const dx = edge.x2 - edge.x1;
	const dy = edge.y2 - edge.y1;
	if (Math.hypot(dx, dy) < 1e-9) return 0;
	return Math.atan2(dy, dx) * (180 / Math.PI);
}

function smallestAngleDiffDeg(a: number, b: number): number {
	let diff = Math.abs(a - b) % 360;
	if (diff > 180) diff = 360 - diff;
	return diff;
}

function isCollinearWithSeed(seedAngleDeg: number, candidate: SegmentEdgeSnapshot, angleToleranceDeg: number): boolean {
	const candidateAngle = segmentAngleDeg(candidate);
	const diff = smallestAngleDiffDeg(seedAngleDeg, candidateAngle);
	return diff <= angleToleranceDeg || Math.abs(diff - 180) <= angleToleranceDeg;
}

// 🔍 SEARCH: "straight wall grouping" - endpoint-connected collinear traversal for edge-part selection
// CRITICAL: 1) Only endpoint-connected + collinear edges join the wall group. 2) Never flood-fill all connected geometry.
export function collectStraightWallEdgeIds(
	seedId: string,
	edges: SegmentEdgeSnapshot[],
	endpointTolerance: number,
	angleToleranceDeg = 8
): string[] {
	if (!Array.isArray(edges) || edges.length === 0) return [];
	const byId = new Map(edges.map((edge) => [edge.id, edge]));
	const seed = byId.get(seedId);
	if (!seed) return [];

	const seedAngleDeg = segmentAngleDeg(seed);
	const visited = new Set<string>();
	const queue: string[] = [seedId];

	while (queue.length > 0) {
		const currentId = queue.shift()!;
		if (visited.has(currentId)) continue;
		visited.add(currentId);
		const current = byId.get(currentId);
		if (!current) continue;

		for (const candidate of edges) {
			if (visited.has(candidate.id)) continue;
			if (!areEndpointConnected(current, candidate, endpointTolerance)) continue;
			if (!isCollinearWithSeed(seedAngleDeg, candidate, angleToleranceDeg)) continue;
			queue.push(candidate.id);
		}
	}

	return [...visited];
}
