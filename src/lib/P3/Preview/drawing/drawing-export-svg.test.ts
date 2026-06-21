import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from './document-model';
import { buildDrawingSvgMarkup } from './drawing-export-svg';

describe('drawing svg export', () => {
	it('renders committed drawing items into standalone svg markup', () => {
		const doc = createEmptyDocument({ kind: 'image', sourcePath: 'demo.jpg', width: 100, height: 50 });
		doc.layers[0].items = [
			{ id: 'line-1', type: 'line', color: '#ff0000', width: 2, opacity: 1, createdAt: 1, x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.8 },
			{ id: 'text-1', type: 'text', color: '#000000', width: 1, opacity: 1, createdAt: 2, x: 0.2, y: 0.3, text: 'Hello', fontSize: 18 }
		];

		const svg = buildDrawingSvgMarkup(doc, 800, 600);

		expect(svg).toContain('<svg');
		expect(svg).toContain('data-layer-id="layer-drawing"');
		expect(svg).toContain('<line ');
		expect(svg).toContain('Hello');
	});

	it('exports dimensions with drafting slash ticks, flat caps, and centered label markup', () => {
		const doc = createEmptyDocument({ kind: 'image', sourcePath: 'demo.jpg', width: 100, height: 50 });
		doc.layers[0].items = [
			{
				id: 'dim-1',
				type: 'measure',
				color: '#aaaaaa',
				width: 4,
				opacity: 1,
				createdAt: 1,
				x1: 0.1,
				y1: 0.7,
				x2: 0.9,
				y2: 0.7,
				measureKind: 'dimension',
				dimensionOffset: -0.12
			}
		];

		const svg = buildDrawingSvgMarkup(doc, 800, 600);

		expect(svg).toContain('stroke-linecap="butt"');
		expect(svg).toContain('stroke-width="1"');
		expect(svg).toContain('dominant-baseline="auto"');
		expect(svg).toContain('480px');
	});
});