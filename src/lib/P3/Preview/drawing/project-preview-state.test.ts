import { describe, expect, it } from 'vitest';
import type { DrawingControllerDocumentSnapshot } from './document-serialize';
import { hasUnsavedDrawingProjectChanges, isDrawingSnapshotEqual } from './project-preview-state';

function makeSnapshot(overrides: Partial<DrawingControllerDocumentSnapshot> = {}): DrawingControllerDocumentSnapshot {
	return {
		items: [],
		baseContent: {
			kind: 'image',
			sourcePath: 'C:\\images\\demo.png',
			width: 100,
			height: 80
		},
		workspace: {
			overlayRotation: 0,
			rulersVisible: false,
			gridVisible: false,
			guidesVisible: false,
			gridSize: 50,
			gridMajorEvery: 5,
			gridShowMinor: true,
			snapToGrid: false,
			rulerMode: 'pixel',
			rulerUnit: 'px',
			rulerScaleFactor: 1,
			rulerFontSize: 9,
			rulerBgColor: 'dark',
			guides: []
		},
		styleDefaults: {
			strokeColor: '#3b82f6',
			fillColor: '#00000000',
			strokeWidth: 4,
			opacity: 1,
			fontSize: 18,
			arrowHead: true,
			fillEnabled: false,
			brushHardness: 1,
			brushFlow: 1,
			strokeAlign: 'center',
			lineStyle: 'solid',
			angleSnapStep: 0,
			lengthSnapStep: 0,
			fillTolerance: 40,
			fillContiguous: true,
			fillMode: 'bucket',
			gradientType: 'linear',
			gradientReverse: false,
			textBackground: false
		},
		...overrides
	};
}

describe('project preview state helpers', () => {
	it('treats identical snapshots as equal', () => {
		const snapshot = makeSnapshot();
		expect(isDrawingSnapshotEqual(snapshot, makeSnapshot())).toBe(true);
	});

	it('detects item changes as unsaved project edits', () => {
		const saved = makeSnapshot();
		const current = makeSnapshot({
			items: [
				{
					id: 'line-1',
					type: 'line',
					x1: 0.1,
					y1: 0.1,
					x2: 0.8,
					y2: 0.8,
					color: '#ff0000',
					width: 2,
					opacity: 1,
					createdAt: 1
				}
			]
		});
		expect(hasUnsavedDrawingProjectChanges(current, saved)).toBe(true);
	});

	it('detects workspace changes as unsaved project edits', () => {
		const saved = makeSnapshot();
		const current = makeSnapshot({
			workspace: {
				...saved.workspace!,
				gridVisible: true
			}
		});
		expect(hasUnsavedDrawingProjectChanges(current, saved)).toBe(true);
	});

	it('returns false when either snapshot is missing', () => {
		expect(hasUnsavedDrawingProjectChanges(makeSnapshot(), null)).toBe(false);
		expect(hasUnsavedDrawingProjectChanges(null, makeSnapshot())).toBe(false);
	});
});
