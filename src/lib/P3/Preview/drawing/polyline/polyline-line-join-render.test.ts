import { describe, expect, it } from 'vitest';
import type { LineItem } from '../drawing-model';
import { buildJoinedLineRenderGroups } from './polyline-line-join-render';

function line(id: string, x1: number, y1: number, x2: number, y2: number, width = 8): LineItem {
	return {
		id,
		type: 'line',
		color: '#334155',
		width,
		opacity: 1,
		createdAt: 1,
		x1,
		y1,
		x2,
		y2,
		endShape: 'flat',
		dash: 'solid'
	};
}

describe('polyline line join render', () => {
	it('builds one joined open-chain group for connected two-line corner', () => {
		const groups = buildJoinedLineRenderGroups([
			line('a', 0.1, 0.2, 0.6, 0.2),
			line('b', 0.6, 0.2, 0.6, 0.7)
		]);

		expect(groups).toHaveLength(1);
		expect(groups[0].closed).toBe(false);
		expect(groups[0].memberIds).toEqual(['a', 'b']);
		expect(groups[0].points).toEqual([
			{ x: 0.1, y: 0.2 },
			{ x: 0.6, y: 0.2 },
			{ x: 0.6, y: 0.7 }
		]);
	});

	it('does not merge lines with different style', () => {
		const groups = buildJoinedLineRenderGroups([
			line('a', 0.1, 0.2, 0.6, 0.2, 4),
			line('b', 0.6, 0.2, 0.6, 0.7, 6)
		]);
		expect(groups).toHaveLength(0);
	});

	it('rejects branching node components', () => {
		const groups = buildJoinedLineRenderGroups([
			line('a', 0.5, 0.5, 0.8, 0.5),
			line('b', 0.5, 0.5, 0.5, 0.8),
			line('c', 0.5, 0.5, 0.2, 0.5)
		]);
		expect(groups).toHaveLength(0);
	});

	it('builds a closed group for rectangle loop', () => {
		const groups = buildJoinedLineRenderGroups([
			line('a', 0.2, 0.2, 0.8, 0.2),
			line('b', 0.8, 0.2, 0.8, 0.7),
			line('c', 0.8, 0.7, 0.2, 0.7),
			line('d', 0.2, 0.7, 0.2, 0.2)
		]);

		expect(groups).toHaveLength(1);
		expect(groups[0].closed).toBe(true);
		expect(groups[0].memberIds).toEqual(['a', 'b', 'c', 'd']);
		expect(groups[0].points).toHaveLength(4);
	});
});
