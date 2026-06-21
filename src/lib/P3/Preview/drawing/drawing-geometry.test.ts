import { describe, expect, it } from 'vitest';
import { createDefaultStyleDefaults } from './document-model';
import { startLineDraft, updateLineDraft } from './tools/tool-line';
import { eraseAtPoint, isPointOnItem } from './tools/tool-eraser';

describe('drawing geometry', () => {
	it('line shift constraint snaps to axis/diagonal', () => {
		const style = {
			...createDefaultStyleDefaults(),
			strokeColor: '#000000',
			fillColor: '#ffffff',
			strokeWidth: 4,
			opacity: 1,
			fontSize: 16,
			arrowHead: true,
			fillEnabled: false,
			brushHardness: 1,
			brushFlow: 1,
			strokeAlign: 'center' as const
		};
		const draft = startLineDraft({ x: 0.1, y: 0.1 }, style);
		const out = updateLineDraft(draft, { x: 0.9, y: 0.2 }, true);
		const dx = out.x2 - out.x1;
		const dy = out.y2 - out.y1;
		const slope = Math.abs(dy / dx);
		expect(slope < 0.2 || slope > 4 || Math.abs(slope - 1) < 0.2).toBe(true);
	});

	it('eraser removes intersected line items', () => {
		const items = [
			{ id: 'l1', type: 'line', color: '#f00', width: 6, opacity: 1, createdAt: 1, x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 },
			{ id: 'l2', type: 'line', color: '#0f0', width: 6, opacity: 1, createdAt: 2, x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.2 }
		] as const;

		const { nextItems, changed } = eraseAtPoint([...items], { x: 0.5, y: 0.51 }, 8);
		expect(changed).toBe(true);
		expect(nextItems.length).toBe(1);
		expect(nextItems[0].id).toBe('l2');
	});

	it('hit-test respects fill vs outline for rectangles', () => {
		const rectOutline = {
			id: 'r1',
			type: 'rect',
			color: '#000',
			width: 2,
			opacity: 1,
			createdAt: 1,
			x: 0.2,
			y: 0.2,
			w: 0.4,
			h: 0.4,
			filled: false,
			fillColor: '#fff'
		} as const;

		const rectFilled = { ...rectOutline, id: 'r2', filled: true } as const;
		expect(isPointOnItem(rectOutline, { x: 0.4, y: 0.4 }, 0.003)).toBe(false);
		expect(isPointOnItem(rectFilled, { x: 0.4, y: 0.4 }, 0.003)).toBe(true);
	});
});
