/**
 * FILE: src/lib/P3/Preview/drawing/polyline/polyline-edge-anchor.test.ts
 * USED BY: vitest
 * PURPOSE: Verifies nearest-segment projection and point insertion on path edges.
 * TRIGGER: test:run
 */

import { describe, expect, it } from 'vitest';
import type { PointN } from '../drawing-model';
import { findNearestSegmentPoint, insertAnchorIntoPathPoints } from './polyline-edge-anchor';

describe('polyline edge anchor helpers', () => {
	it('inserts one anchor into the nearest segment for an open path', () => {
		const points: PointN[] = [
			{ x: 0.1, y: 0.1 },
			{ x: 0.9, y: 0.1 },
			{ x: 0.9, y: 0.9 }
		];
		const hit = findNearestSegmentPoint(points, { x: 0.5, y: 0.1 }, false);
		expect(hit).not.toBeNull();
		const inserted = insertAnchorIntoPathPoints(points, hit!, 0.0001);
		expect(inserted).not.toBeNull();
		expect(inserted).toHaveLength(4);
		expect(inserted?.[1].x).toBeCloseTo(0.5, 6);
		expect(inserted?.[1].y).toBeCloseTo(0.1, 6);
	});
});
