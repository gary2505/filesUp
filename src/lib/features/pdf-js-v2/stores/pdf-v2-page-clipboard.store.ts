/**
 * FILE: src/lib/features/pdf-js-v2/stores/pdf-v2-page-clipboard.store.ts
 * PURPOSE: In-memory clipboard for PDF page reorder/copy/cut within the thumbnail panel.
 *          Separate from the file-system clipboard (clipboard.store.ts).
 *          Stores page numbers only — no file I/O at this layer.
 * USED BY: pdf-v2-thumb-context-menu.svelte, pdf-v2-thumbnails.svelte
 */

import { writable, derived } from 'svelte/store';

export type PdfPageClipKind = 'copy' | 'cut';

export interface PdfPageClipState {
	kind: PdfPageClipKind | null;
	pages: number[]; // page numbers that were copied/cut
}

const _store = writable<PdfPageClipState>({ kind: null, pages: [] });

// 🔍 SEARCH: "pdf-v2 page clipboard" - shared store for thumbnail context menu copy/cut/paste
export const pdfPageClipboard = { subscribe: _store.subscribe };

/** True if clipboard has PDF pages to paste */
export const canPastePdfPages = derived(_store, (s) => s.pages.length > 0 && s.kind !== null);

export function copyPdfPages(pages: number[]) {
	_store.set({ kind: 'copy', pages: [...pages] });
}

export function cutPdfPages(pages: number[]) {
	_store.set({ kind: 'cut', pages: [...pages] });
}

export function clearPdfPageClipboard() {
	_store.set({ kind: null, pages: [] });
}

export function getPdfPageClipboard(): PdfPageClipState {
	let snap: PdfPageClipState = { kind: null, pages: [] };
	_store.subscribe((s) => (snap = s))();
	return snap;
}
