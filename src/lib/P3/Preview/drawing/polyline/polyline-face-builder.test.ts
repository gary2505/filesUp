/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-face-builder.test.ts
 * USED BY: vitest
 * PURPOSE: Verifies canonical loop-to-face builder behavior is width-independent.
 * TRIGGER: test:run
 */

import { describe, expect, it } from 'vitest';
import type { DrawingItem, LineItem, PointN } from '../drawing-model';
import { buildFaceLoopPointsFromChain } from './polyline-face-builder';

function makeRectChain(width: number): { items: DrawingItem[]; lineIds: string[]; closePoint: PointN } {
	const l1: LineItem = {
		id: `l1-${width}`,
		type: 'line',
		color: '#000',
		width,
		opacity: 1,
		createdAt: 1,
		x1: 0.2,
		y1: 0.2,
		x2: 0.8,
		y2: 0.2
	};
	const l2: LineItem = {
		...l1,
		id: `l2-${width}`,
		x1: 0.8,
		y1: 0.2,
		x2: 0.8,
		y2: 0.7
	};
	const l3: LineItem = {
		...l1,
		id: `l3-${width}`,
		x1: 0.8,
		y1: 0.7,
		x2: 0.2,
		y2: 0.7
	};
	const l4: LineItem = {
		...l1,
		id: `l4-${width}`,
		x1: 0.2,
		y1: 0.7,
		x2: 0.2,
		y2: 0.2
	};
	return {
		items: [l1, l2, l3, l4],
		lineIds: [l1.id, l2.id, l3.id, l4.id],
		closePoint: { x: 0.2, y: 0.2 }
	};
}

describe('polyline face builder', () => {
	it('builds the same canonical rectangle for thin and thick strokes', () => {
		const thin = makeRectChain(1);
		const thick = makeRectChain(6);
		const thinPoints = buildFaceLoopPointsFromChain(thin.items, thin.lineIds, thin.closePoint);
		const thickPoints = buildFaceLoopPointsFromChain(thick.items, thick.lineIds, thick.closePoint);
		expect(thinPoints).toEqual(thickPoints);
		expect(thinPoints).toHaveLength(4);
	});
});
