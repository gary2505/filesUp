import { describe, expect, it } from 'vitest';
import { resolveSelectionClickPolicy } from './selection-click-router';

describe('selection click router', () => {
	it('routes object select clicks to piece/part/block', () => {
		expect(resolveSelectionClickPolicy('object-select', 1)).toBe('piece');
		expect(resolveSelectionClickPolicy('object-select', 2)).toBe('part');
		expect(resolveSelectionClickPolicy('object-select', 3)).toBe('block');
		expect(resolveSelectionClickPolicy('object-select', 5)).toBe('block');
	});

	it('routes line-like clicks to draw/piece/part', () => {
		expect(resolveSelectionClickPolicy('line-like', 1)).toBe('draw');
		expect(resolveSelectionClickPolicy('line-like', 2)).toBe('piece');
		expect(resolveSelectionClickPolicy('line-like', 3)).toBe('part');
		expect(resolveSelectionClickPolicy('line-like', 4)).toBe('part');
	});
});
