import { describe, expect, it } from 'vitest';
import { collectStraightWallEdgeIds, type SegmentEdgeSnapshot } from './selection-click-groups';

describe('selection click groups', () => {
	it('collects endpoint-connected collinear straight wall segments only', () => {
		const edges: SegmentEdgeSnapshot[] = [
			{ id: 'a', x1: 0.2, y1: 0.2, x2: 0.5, y2: 0.2 },
			{ id: 'b', x1: 0.5, y1: 0.2, x2: 0.8, y2: 0.2 },
			{ id: 'c', x1: 0.5, y1: 0.2, x2: 0.5, y2: 0.5 }
		];
		const ids = collectStraightWallEdgeIds('a', edges, 0.001);
		expect(ids).toContain('a');
		expect(ids).toContain('b');
		expect(ids).not.toContain('c');
	});

	it('returns empty when seed edge is missing', () => {
		const edges: SegmentEdgeSnapshot[] = [{ id: 'a', x1: 0, y1: 0, x2: 1, y2: 0 }];
		expect(collectStraightWallEdgeIds('missing', edges, 0.001)).toEqual([]);
	});
});
