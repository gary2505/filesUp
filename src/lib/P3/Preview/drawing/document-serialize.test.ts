import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from './document-model';
import { documentToSnapshot, getRenderableDocumentItems, getRenderableDocumentLayers, snapshotToDocument } from './document-serialize';
import { migrateDocument } from './document-migrations';
import type { DrawingItem } from './drawing-model';

describe('document serialize helpers', () => {
	it('creates a valid empty document with one default layer', () => {
		const doc = createEmptyDocument();
		expect(doc.version).toBe(1);
		expect(doc.layers).toHaveLength(1);
		expect(doc.layers[0].name).toBe('Drawing');
		expect(doc.layers[0].visible).toBe(true);
		expect(doc.layers[0].locked).toBe(false);
	});

	it('converts a flat snapshot into a one-layer document preserving item order', () => {
		const items: DrawingItem[] = [
			{ id: 'line-1', type: 'line', color: '#000', width: 2, opacity: 1, createdAt: 1, x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.8 },
			{ id: 'rect-1', type: 'rect', color: '#111', width: 3, opacity: 0.8, createdAt: 2, x: 0.2, y: 0.3, w: 0.4, h: 0.2, filled: true, fillColor: '#f00' }
		];
		const doc = snapshotToDocument({ items, baseContent: null, workspace: {} });
		expect(doc.layers).toHaveLength(1);
		expect(doc.layers[0].items.map((item) => item.id)).toEqual(['line-1', 'rect-1']);
	});

	it('converts a layered document back to a flat snapshot in layer order', () => {
		const doc = createEmptyDocument();
		doc.layers = [
			{ id: 'layer-b', name: 'B', visible: true, locked: false, order: 1, items: [{ id: 'b1', type: 'line', color: '#000', width: 1, opacity: 1, createdAt: 1, x1: 0, y1: 0, x2: 1, y2: 1 }] },
			{ id: 'layer-a', name: 'A', visible: true, locked: false, order: 0, items: [{ id: 'a1', type: 'rect', color: '#000', width: 1, opacity: 1, createdAt: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }] }
		];
		const snapshot = documentToSnapshot(doc);
		expect(snapshot.items.map((item) => item.id)).toEqual(['a1', 'b1']);
	});

	it('returns render layers in order and excludes hidden layers', () => {
		const doc = createEmptyDocument();
		doc.layers = [
			{ id: 'layer-hidden', name: 'Hidden', visible: false, locked: false, order: 0, items: [{ id: 'hidden-1', type: 'line', color: '#999', width: 1, opacity: 1, createdAt: 1, x1: 0, y1: 0, x2: 1, y2: 1 }] },
			{ id: 'layer-b', name: 'B', visible: true, locked: false, order: 2, items: [{ id: 'b1', type: 'line', color: '#000', width: 1, opacity: 1, createdAt: 2, x1: 0, y1: 0, x2: 1, y2: 1 }] },
			{ id: 'layer-a', name: 'A', visible: true, locked: false, order: 1, items: [{ id: 'a1', type: 'rect', color: '#000', width: 1, opacity: 1, createdAt: 3, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }] }
		];

		const layers = getRenderableDocumentLayers(doc);
		const items = getRenderableDocumentItems(doc);

		expect(layers.map((layer) => layer.id)).toEqual(['layer-a', 'layer-b']);
		expect(items.map((item) => item.id)).toEqual(['a1', 'b1']);
	});

	it('round-trips gradient items and grouped items', () => {
		const items: DrawingItem[] = [
			{
				id: 'grad-1',
				type: 'gradient',
				color: '#ffffff',
				width: 0,
				opacity: 0.7,
				createdAt: 1,
				x1: 0.1,
				y1: 0.2,
				x2: 0.9,
				y2: 0.8,
				colorFrom: '#123456',
				colorTo: '#abcdef',
				gradientType: 'radial',
				reverse: true
			},
			{
				id: 'group-1',
				type: 'group',
				createdAt: 2,
				children: [
					{ id: 'text-1', type: 'text', color: '#000', width: 1, opacity: 1, createdAt: 3, x: 0.3, y: 0.4, text: 'Hello', fontSize: 18 }
				]
			}
		];
		const doc = snapshotToDocument({ items, baseContent: null, workspace: {} });
		const snapshot = documentToSnapshot(doc);
		expect(snapshot.items).toEqual(items);
	});

	it('round-trips workspace state and style defaults', () => {
		const doc = snapshotToDocument({
			items: [],
			baseContent: { kind: 'image', sourcePath: 'demo.png', width: 1000, height: 800 },
			workspace: {
				overlayRotation: 12,
				gridVisible: true,
				rulersVisible: true,
				guidesVisible: true,
				gridSize: 64,
				gridMajorEvery: 4,
				snapToGrid: true,
				guides: [{ axis: 'x', pos: 120 }],
				rulerMode: 'scale',
				rulerUnit: 'mm',
				rulerScaleFactor: 0.25
			},
			styleDefaults: {
				strokeColor: '#f00',
				fillMode: 'gradient',
				gradientType: 'radial',
				gradientReverse: true,
				textBackground: true
			}
		});
		const snapshot = documentToSnapshot(doc);
		expect(snapshot.baseContent?.sourcePath).toBe('demo.png');
		expect(snapshot.workspace.overlayRotation).toBe(12);
		expect(snapshot.workspace.gridVisible).toBe(true);
		expect(snapshot.workspace.rulerMode).toBe('scale');
		expect(snapshot.styleDefaults?.fillMode).toBe('gradient');
		expect(snapshot.styleDefaults?.gradientType).toBe('radial');
		expect(snapshot.styleDefaults?.textBackground).toBe(true);
	});

	it('migration normalizes legacy top-level items payload into a v1 document', () => {
		const migrated = migrateDocument({
			kind: 'filesup-document',
			items: [{ id: 'legacy-1', type: 'line', color: '#000', width: 1, opacity: 1, createdAt: 1, x1: 0, y1: 0, x2: 1, y2: 1 }],
			workspace: { gridVisible: true }
		});
		expect(migrated.layers).toHaveLength(1);
		expect(migrated.layers[0].items).toHaveLength(1);
		expect(migrated.workspace.gridVisible).toBe(true);
		expect(migrated.styleDefaults.fillMode).toBe('bucket');
	});
});
