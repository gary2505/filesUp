import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from './document-model';
import { getDefaultFilesUpProjectName, getDocumentBaseContentSavePath, isFilesUpProjectPath, parseFilesUpDocument, prepareFilesUpDocumentForSave, resolveDocumentBaseContentPath, resolveDocumentBaseContentCandidates, serializeFilesUpDocument } from './document-io';

describe('document io helpers', () => {
	it('detects filesup project paths and default project names', () => {
		expect(isFilesUpProjectPath('C:\\work\\demo.flsup')).toBe(true);
		expect(isFilesUpProjectPath('C:\\work\\demo.png')).toBe(false);
		expect(getDefaultFilesUpProjectName('C:\\work\\demo.png')).toBe('demo.png.flsup');
	});

	it('resolves relative document base content paths from the project path', () => {
		expect(resolveDocumentBaseContentPath('C:\\work\\demo.flsup', 'assets\\image.png')).toBe('C:\\work\\assets\\image.png');
		expect(resolveDocumentBaseContentPath('C:\\work\\demo.flsup', 'D:\\data\\image.png')).toBe('D:\\data\\image.png');
	});

	it('provides fallback candidate paths for stale absolute base image paths', () => {
		expect(resolveDocumentBaseContentCandidates('E:\\moved\\demo.flsup', 'D:\\1ext\\1.png')).toEqual([
			'D:\\1ext\\1.png',
			'E:\\moved\\1.png',
			'E:\\moved\\1ext\\1.png'
		]);

		expect(resolveDocumentBaseContentCandidates('C:\\work\\demo.flsup', 'assets\\image.png')).toEqual([
			'C:\\work\\assets\\image.png',
			'C:\\work\\image.png'
		]);
	});

	it('stores relative base content paths when the source is under the project tree', () => {
		expect(getDocumentBaseContentSavePath('C:\\work\\demo.flsup', 'C:\\work\\assets\\image.png')).toBe('assets\\image.png');
		expect(getDocumentBaseContentSavePath('C:\\work\\projects\\demo.flsup', 'C:\\work\\images\\image.png')).toBe('..\\images\\image.png');
		expect(getDocumentBaseContentSavePath('C:\\work\\demo.flsup', 'D:\\data\\image.png')).toBe('D:\\data\\image.png');
	});

	it('serializes and parses filesup documents with metadata timestamps', () => {
		const doc = createEmptyDocument({ kind: 'image', sourcePath: 'demo.png', width: 100, height: 50 });
		doc.layers[0].items = [{ id: 'line-1', type: 'line', color: '#000', width: 1, opacity: 1, createdAt: 1, x1: 0, y1: 0, x2: 1, y2: 1 }];

		const prepared = prepareFilesUpDocumentForSave(doc);
		const parsed = parseFilesUpDocument(serializeFilesUpDocument(prepared));

		expect(prepared.metadata?.createdAt).toBeTruthy();
		expect(prepared.metadata?.updatedAt).toBeTruthy();
		expect(parsed.baseContent?.sourcePath).toBe('demo.png');
		expect(parsed.layers[0].items).toHaveLength(1);
	});
});