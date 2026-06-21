import { describe, expect, it } from 'vitest';
import { solveSmartGuides } from './smart-guides-math';

describe('smart guides math', () => {
	it('finds nearest horizontal and vertical edge/center matches within tolerance', () => {
		const result = solveSmartGuides({
			active: { minX: 0.395, minY: 0.41, maxX: 0.595, maxY: 0.61 },
			targets: [{ minX: 0.2, minY: 0.2, maxX: 0.6, maxY: 0.6 }],
			toleranceX: 0.01,
			toleranceY: 0.01
		});

		expect(result.deltaX).toBeCloseTo(0.005, 6);
		expect(result.deltaY).toBeCloseTo(-0.01, 6);
		expect(result.guides.length).toBeGreaterThanOrEqual(2);
		expect(result.guides.some((g) => g.axis === 'x')).toBe(true);
		expect(result.guides.some((g) => g.axis === 'y')).toBe(true);
		expect(result.guides.some((g) => g.reason === 'right-right')).toBe(true);
	});

	it('returns no matches when outside tolerance', () => {
		const result = solveSmartGuides({
			active: { minX: 0.1, minY: 0.1, maxX: 0.2, maxY: 0.2 },
			targets: [{ minX: 0.8, minY: 0.8, maxX: 0.9, maxY: 0.9 }],
			toleranceX: 0.01,
			toleranceY: 0.01
		});

		expect(result.deltaX).toBe(0);
		expect(result.deltaY).toBe(0);
		expect(result.guides).toHaveLength(0);
	});
});
