import { describe, expect, it } from 'vitest';
import { editItemByHandle, getItemBounds, getSelectionHandleVisualRadii, getSelectionHandles, getSelectionOutlineSvgPath, moveItemByDelta } from './drawing-selection';
import type { DrawingItem } from './drawing-model';
import { buildMeasureLayoutPx } from './tools/tool-measure';

describe('drawing selection helpers', () => {
	it('line exposes start/middle/end handles and supports endpoint plus whole-line edits', () => {
		const line: Extract<DrawingItem, { type: 'line' }> = {
			id: 'l1',
			type: 'line',
			color: '#000',
			width: 2,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.2,
			x2: 0.5,
			y2: 0.5
		};
		const handles = getSelectionHandles(line);
		expect(handles.map((h) => h.key)).toEqual(['start', 'offset', 'end']);
		const middle = handles.find((h) => h.key === 'offset');
		expect(middle).toBeTruthy();
		if (!middle) throw new Error('expected middle handle');
		expect(middle.x).toBeCloseTo(0.35);
		expect(middle.y).toBeCloseTo(0.35);
		const next = editItemByHandle(line, 'end', { x: 0.9, y: 0.1 });
		expect(next.type).toBe('line');
		if (next.type !== 'line') throw new Error('expected line item');
		expect(next.x2).toBeCloseTo(0.9);
		expect(next.y2).toBeCloseTo(0.1);

		const moved = editItemByHandle(line, 'offset', { x: 0.55, y: 0.4 });
		expect(moved.type).toBe('line');
		if (moved.type !== 'line') throw new Error('expected moved line item');
		expect(moved.x1).toBeCloseTo(0.4);
		expect(moved.y1).toBeCloseTo(0.25);
		expect(moved.x2).toBeCloseTo(0.7);
		expect(moved.y2).toBeCloseTo(0.55);
		expect(getSelectionOutlineSvgPath(line, 100, 100)).toBe('M 20.00 20.00 L 50.00 50.00');
	});

	it('path-backed line exposes vertex handles and keeps endpoints synced when a point moves', () => {
		const line: Extract<DrawingItem, { type: 'line' }> = {
			id: 'lp1',
			type: 'line',
			color: '#000',
			width: 2,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.2,
			x2: 0.8,
			y2: 0.2,
			points: [
				{ x: 0.2, y: 0.2 },
				{ x: 0.5, y: 0.2 },
				{ x: 0.8, y: 0.2 }
			]
		};
		const handles = getSelectionHandles(line);
		expect(handles.map((h) => h.key)).toEqual(['vertex-0', 'vertex-1', 'vertex-2']);
		const moved = editItemByHandle(line, 'vertex-1', { x: 0.55, y: 0.35 });
		expect(moved.type).toBe('line');
		if (moved.type !== 'line') throw new Error('expected moved line item');
		expect(moved.points).toEqual([
			{ x: 0.2, y: 0.2 },
			{ x: 0.55, y: 0.35 },
			{ x: 0.8, y: 0.2 }
		]);
		expect(moved.x1).toBeCloseTo(0.2);
		expect(moved.y1).toBeCloseTo(0.2);
		expect(moved.x2).toBeCloseTo(0.8);
		expect(moved.y2).toBeCloseTo(0.2);
		expect(getSelectionOutlineSvgPath(line, 100, 100)).toBe('M 20.00 20.00 L 50.00 20.00 L 80.00 20.00');
	});

	it('moving item clamps within normalized bounds', () => {
		const rect = {
			id: 'r1',
			type: 'rect',
			color: '#000',
			width: 2,
			opacity: 1,
			createdAt: 1,
			x: 0.8,
			y: 0.8,
			w: 0.2,
			h: 0.2,
			filled: false,
			fillColor: '#fff'
		} as const;
		const moved = moveItemByDelta(rect, 0.4, 0.4);
		expect(moved.type).toBe('rect');
		if (moved.type !== 'rect') throw new Error('expected rect item');
		expect(moved.x).toBeCloseTo(0.8);
		expect(moved.y).toBeCloseTo(0.8);
	});

	it('gradient bounds cover full canvas without crashing', () => {
		const gradient = {
			id: 'g1',
			type: 'gradient',
			color: '#fff',
			width: 0,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.3,
			x2: 0.8,
			y2: 0.9,
			colorFrom: '#000000',
			colorTo: '#ffffff',
			gradientType: 'linear',
			reverse: false
		} as const;
		const bounds = getItemBounds(gradient);
		expect(bounds).toEqual({ minX: 0, minY: 0, maxX: 1, maxY: 1 });
	});

	it('bezier exposes endpoints plus both control handles and edits a control point', () => {
		const bezier = {
			id: 'b1',
			type: 'bezier',
			color: '#000',
			width: 2,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.2,
			cp1x: 0.3,
			cp1y: 0.1,
			cp2x: 0.6,
			cp2y: 0.7,
			x2: 0.8,
			y2: 0.8
		} as const;
		const handles = getSelectionHandles(bezier);
		expect(handles.map((h) => h.key)).toEqual(['start', 'cp1', 'cp2', 'end']);
		const next = editItemByHandle(bezier, 'cp1', { x: 0.35, y: 0.15 });
		expect(next.type).toBe('bezier');
		if (next.type !== 'bezier') throw new Error('expected bezier item');
		expect(next.cp1x).toBeCloseTo(0.35);
		expect(next.cp1y).toBeCloseTo(0.15);
		expect(getSelectionOutlineSvgPath(bezier, 100, 100)).toContain('C');
	});

	it('arc exposes two endpoints plus one curve control and edits the curve depth', () => {
		const arc = {
			id: 'a1',
			type: 'arc',
			color: '#000',
			width: 2,
			opacity: 1,
			createdAt: 1,
			cx: 0.5,
			cy: 0.6,
			rx: 0.2,
			ry: 0.15,
			startAngle: 180,
			endAngle: 0
		} as const;
		const handles = getSelectionHandles(arc);
		expect(handles.map((h) => h.key)).toEqual(['start', 'control', 'end']);
		const next = editItemByHandle(arc, 'control', { x: 0.5, y: 0.3 });
		expect(next.type).toBe('arc');
		if (next.type !== 'arc') throw new Error('expected arc item');
		expect(next.ry).toBeGreaterThan(arc.ry);
		expect(next.controlX).toBeCloseTo(0.5);
		expect(next.controlY).toBeCloseTo(0.3);
		expect(getSelectionOutlineSvgPath(next, 100, 100)).toContain('Q');
	});

	it('arc control handle can move freely in x and below the endpoint baseline', () => {
		const arc = {
			id: 'a2',
			type: 'arc',
			color: '#000',
			width: 2,
			opacity: 1,
			createdAt: 1,
			cx: 0.5,
			cy: 0.5,
			rx: 0.2,
			ry: 0.1,
			startAngle: 180,
			endAngle: 0
		} as const;
		const moved = editItemByHandle(arc, 'control', { x: 0.62, y: 0.72 });
		expect(moved.type).toBe('arc');
		if (moved.type !== 'arc') throw new Error('expected arc item');
		expect(moved.controlX).toBeCloseTo(0.62);
		expect(moved.controlY).toBeCloseTo(0.72);
		const bounds = getItemBounds(moved);
		expect(bounds.maxY).toBeCloseTo(0.72);
		expect(getSelectionOutlineSvgPath(moved, 100, 100)).toContain('Q');
	});

	it('dimension selection outline follows extension lines and crossed end ticks instead of a box', () => {
		const dimension = {
			id: 'm1',
			type: 'measure',
			color: '#aaa',
			width: 1,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.3,
			x2: 0.8,
			y2: 0.3,
			measureKind: 'dimension',
			dimensionOffset: -0.08
		} as const;
		const handles = getSelectionHandles(dimension, 100, 100);
		expect(handles.map((h) => h.key)).toEqual(['start', 'offset', 'end']);
		const layout = buildMeasureLayoutPx(dimension, 100, 100, 1);
		expect(layout.tickDirPx.x).toBeGreaterThan(0.6);
		expect(layout.tickDirPx.y).toBeLessThan(-0.6);
		const outline = getSelectionOutlineSvgPath(dimension, 100, 100);
		expect(outline).not.toBeNull();
		expect((outline?.match(/M /g) ?? []).length).toBe(5);
		expect(outline).toContain('L');
	});

	it('dimension endpoint handle radii stay screen-fixed even when zoom-scaled stroke size grows', () => {
		const dimension = {
			id: 'm2',
			type: 'measure',
			color: '#aaa',
			width: 24,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.3,
			x2: 0.8,
			y2: 0.3,
			measureKind: 'dimension',
			dimensionOffset: -0.08
		} as const;
		const line = {
			id: 'l2',
			type: 'line',
			color: '#000',
			width: 24,
			opacity: 1,
			createdAt: 1,
			x1: 0.2,
			y1: 0.2,
			x2: 0.8,
			y2: 0.2
		} as const;

		expect(getSelectionHandleVisualRadii(dimension, 'start', 6)).toEqual({ outer: 4.8, inner: 3.1 });
		expect(getSelectionHandleVisualRadii(dimension, 'start', 72)).toEqual({ outer: 4.8, inner: 3.1 });
		expect(getSelectionHandleVisualRadii(line, 'start', 72).outer).toBeGreaterThan(4.8);
		expect(getSelectionHandleVisualRadii(line, 'start', 72).inner).toBeGreaterThan(3.1);
	});
});
