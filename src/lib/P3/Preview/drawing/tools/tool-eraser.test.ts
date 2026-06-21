import { describe, expect, it } from 'vitest';
import { isPointOnItem } from './tool-eraser';
import type { RectItem } from '../drawing-model';

describe('tool-eraser isPointOnItem rectangle hit-test', () => {
	const rect: RectItem = {
		id: 'r1',
		type: 'rect',
		color: '#000000',
		width: 2,
		opacity: 1,
		createdAt: 1,
		x: 0.2,
		y: 0.2,
		w: 0.2,
		h: 0.2,
		filled: false,
		fillColor: '#00000000',
		strokeAlign: 'center',
		cornerRadius: 0,
		shadowCell: 4,
		rotation: 0,
		dash: 'solid'
	};

	it('does not hit when sharing edge X but outside edge segment Y range', () => {
		const p = { x: rect.x + rect.w, y: rect.y + rect.h + 0.2 };
		expect(isPointOnItem(rect, p, 0.006)).toBe(false);
	});

	it('hits near actual rectangle edge segment', () => {
		const p = { x: rect.x + rect.w + 0.001, y: rect.y + rect.h * 0.5 };
		expect(isPointOnItem(rect, p, 0.006)).toBe(true);
	});
});
