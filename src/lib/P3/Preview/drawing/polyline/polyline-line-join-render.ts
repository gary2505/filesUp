/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-line-join-render.ts
 * USED BY: drawing-canvas.svelte
 * PURPOSE: Build deterministic connected-line render groups so polyline corners render as joined paths.
 * TRIGGER: Called at SVG render time for visible line items.
 * EVENT FLOW: line items -> style-consistent connectivity groups -> ordered path points.
 * FUNCTIONS: buildJoinedLineRenderGroups
 * CRITICAL:
 * - Render-only helper: never mutates canonical geometry.
 * - Groups only simple chains/loops (no branching degree > 2).
 * - Keeps closed-loop and open-chain behavior width-independent.
 */

import type { LineItem, PointN } from '../drawing-model';

export interface JoinedLineRenderGroup {
	ownerId: string;
	memberIds: string[];
	points: PointN[];
	closed: boolean;
	color: string;
	width: number;
	opacity: number;
	dash?: LineItem['dash'];
	endShape?: LineItem['endShape'];
	shadowCell?: number;
}

interface SegmentNode {
	id: string;
	index: number;
	line: LineItem;
	aKey: string;
	bKey: string;
	styleKey: string;
}

interface NodeAccum {
	x: number;
	y: number;
	count: number;
}

function keyForPoint(point: PointN, eps: number): string {
	const qx = Math.round(point.x / eps);
	const qy = Math.round(point.y / eps);
	return `${qx}:${qy}`;
}

function lineStyleKey(line: LineItem): string {
	const dash = line.dash ?? 'solid';
	const endShape = line.endShape ?? 'flat';
	const shadow = line.shadowCell ?? 4;
	return `${line.color}|${line.width}|${line.opacity}|${dash}|${endShape}|${shadow}`;
}

function buildNodePoints(segments: SegmentNode[]): Map<string, PointN> {
	const acc = new Map<string, NodeAccum>();
	for (const seg of segments) {
		const a = acc.get(seg.aKey) ?? { x: 0, y: 0, count: 0 };
		a.x += seg.line.x1;
		a.y += seg.line.y1;
		a.count += 1;
		acc.set(seg.aKey, a);

		const b = acc.get(seg.bKey) ?? { x: 0, y: 0, count: 0 };
		b.x += seg.line.x2;
		b.y += seg.line.y2;
		b.count += 1;
		acc.set(seg.bKey, b);
	}

	const out = new Map<string, PointN>();
	for (const [key, value] of acc.entries()) {
		out.set(key, {
			x: value.x / Math.max(1, value.count),
			y: value.y / Math.max(1, value.count)
		});
	}
	return out;
}

function collectConnectedComponents(
	segments: SegmentNode[],
	nodeToSegmentIds: Map<string, string[]>
): string[][] {
	const segmentById = new Map<string, SegmentNode>(segments.map((segment) => [segment.id, segment]));
	const visited = new Set<string>();
	const components: string[][] = [];

	for (const segment of segments) {
		if (visited.has(segment.id)) continue;
		const stack = [segment.id];
		visited.add(segment.id);
		const component: string[] = [];

		while (stack.length > 0) {
			const currentId = stack.pop();
			if (!currentId) continue;
			component.push(currentId);
			const current = segmentById.get(currentId);
			if (!current) continue;
			for (const nodeKey of [current.aKey, current.bKey]) {
				const neighborIds = nodeToSegmentIds.get(nodeKey) ?? [];
				for (const neighborId of neighborIds) {
					if (visited.has(neighborId)) continue;
					visited.add(neighborId);
					stack.push(neighborId);
				}
			}
		}

		components.push(component);
	}

	return components;
}

// 🔍 SEARCH: "line join group traversal" - order connected segments into one open/closed path without topology mutation
// CRITICAL for next agent:
// 1) Reject branching nodes (degree > 2) to avoid ambiguous ordering.
// 2) Support both open chains (2 endpoints) and closed loops (0 endpoints).
// 3) do-not-break rule: if traversal cannot consume every segment, fall back to per-segment rendering.
function orderedPointKeysForComponent(
	component: SegmentNode[],
	nodeToSegmentIds: Map<string, string[]>
): { pointKeys: string[]; closed: boolean } | null {
	if (component.length < 2) return null;
	const componentIds = new Set(component.map((seg) => seg.id));
	const segmentById = new Map<string, SegmentNode>(component.map((seg) => [seg.id, seg]));

	const degree = new Map<string, number>();
	for (const seg of component) {
		degree.set(seg.aKey, (degree.get(seg.aKey) ?? 0) + 1);
		degree.set(seg.bKey, (degree.get(seg.bKey) ?? 0) + 1);
	}

	for (const value of degree.values()) {
		if (value > 2) return null;
	}

	const endpoints = [...degree.entries()]
		.filter(([, value]) => value === 1)
		.map(([nodeKey]) => nodeKey);
	const closed = endpoints.length === 0;
	if (!closed && endpoints.length !== 2) return null;

	const startNode = closed ? component[0].aKey : endpoints[0];
	const expectedEnd = closed ? startNode : endpoints[1];
	const used = new Set<string>();
	const pointKeys: string[] = [startNode];
	let currentNode = startNode;
	let prevSegmentId: string | null = null;

	while (true) {
		const candidates = (nodeToSegmentIds.get(currentNode) ?? [])
			.filter((id) => componentIds.has(id))
			.filter((id) => id !== prevSegmentId && !used.has(id));
		if (candidates.length === 0) break;

		const nextSegmentId = candidates[0];
		used.add(nextSegmentId);
		const segment = segmentById.get(nextSegmentId);
		if (!segment) return null;
		const nextNode = segment.aKey === currentNode ? segment.bKey : segment.aKey;
		pointKeys.push(nextNode);
		prevSegmentId = nextSegmentId;
		currentNode = nextNode;

		if (closed && currentNode === startNode) break;
		if (!closed && currentNode === expectedEnd && used.size === component.length) break;
	}

	if (used.size !== component.length) return null;
	if (!closed && currentNode !== expectedEnd) return null;
	if (pointKeys.length < 3) return null;

	if (closed) {
		if (pointKeys[pointKeys.length - 1] === startNode) {
			pointKeys.pop();
		}
		if (pointKeys.length < 3) return null;
	}

	return { pointKeys, closed };
}

export function buildJoinedLineRenderGroups(lines: LineItem[], eps = 0.0012): JoinedLineRenderGroup[] {
	if (!Array.isArray(lines) || lines.length < 2) return [];
	const safeEps = Math.max(0.0002, eps);

	const segments: SegmentNode[] = [];
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		if (line.dash === 'revision') continue;
		const aKey = keyForPoint({ x: line.x1, y: line.y1 }, safeEps);
		const bKey = keyForPoint({ x: line.x2, y: line.y2 }, safeEps);
		segments.push({
			id: line.id,
			index,
			line,
			aKey,
			bKey,
			styleKey: lineStyleKey(line)
		});
	}
	if (segments.length < 2) return [];

	const byStyle = new Map<string, SegmentNode[]>();
	for (const segment of segments) {
		const bucket = byStyle.get(segment.styleKey);
		if (bucket) bucket.push(segment);
		else byStyle.set(segment.styleKey, [segment]);
	}

	const groups: JoinedLineRenderGroup[] = [];
	for (const styleSegments of byStyle.values()) {
		if (styleSegments.length < 2) continue;
		const nodePoints = buildNodePoints(styleSegments);
		const nodeToSegmentIds = new Map<string, string[]>();
		for (const segment of styleSegments) {
			const a = nodeToSegmentIds.get(segment.aKey) ?? [];
			a.push(segment.id);
			nodeToSegmentIds.set(segment.aKey, a);
			const b = nodeToSegmentIds.get(segment.bKey) ?? [];
			b.push(segment.id);
			nodeToSegmentIds.set(segment.bKey, b);
		}

		const components = collectConnectedComponents(styleSegments, nodeToSegmentIds);
		for (const componentIds of components) {
			if (componentIds.length < 2) continue;
			const componentSegments = componentIds
				.map((id) => styleSegments.find((segment) => segment.id === id))
				.filter((segment): segment is SegmentNode => !!segment);
			if (componentSegments.length < 2) continue;

			const ordered = orderedPointKeysForComponent(componentSegments, nodeToSegmentIds);
			if (!ordered) continue;

			const points = ordered.pointKeys
				.map((nodeKey) => nodePoints.get(nodeKey))
				.filter((point): point is PointN => !!point);
			if (points.length < 3) continue;

			const sortedMembers = [...componentSegments].sort((a, b) => a.index - b.index);
			const owner = sortedMembers[0];
			groups.push({
				ownerId: owner.id,
				memberIds: sortedMembers.map((segment) => segment.id),
				points,
				closed: ordered.closed,
				color: owner.line.color,
				width: owner.line.width,
				opacity: owner.line.opacity,
				dash: owner.line.dash,
				endShape: owner.line.endShape,
				shadowCell: owner.line.shadowCell
			});
		}
	}

	return groups.sort((a, b) => {
		const aIdx = lines.findIndex((line) => line.id === a.ownerId);
		const bIdx = lines.findIndex((line) => line.id === b.ownerId);
		return aIdx - bIdx;
	});
}
