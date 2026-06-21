// FILE: src/lib/features/pdf-js-v2/types/pdf-page-model.ts
// USED BY: pdf-v2-workspace.svelte, pdf-v2-thumbnails.svelte, pdf-document-id.ts
// PURPOSE: Stable per-page identity model for the pdf-js-v2 workspace.
//
// 🔍 SEARCH: "pdf-v2 page model" | "PdfPageView" - stable page identity separate from visible page number
// CRITICAL for next agent:
// 1) pageId is the ONLY stable identity — never changes after load or reorder.
// 2) pageNumber = visible label in current order (changes after reorder).
// 3) originalPageNumber = position in the on-disk PDF (used as input to pdf_reorder_pages).
// 4) orderIndex = current 0-based position in the display array (redundant but useful for O(1) lookups).
// 5) IDs are in-memory only — never written into the PDF file on disk.

export interface PdfPageView {
	/** Stable identity — never changes after load or reorder.
	 *  Format for disk-loaded pages: `${documentId}:page:${originalPageNumber}` e.g. "a3f9c2b1:page:7"
	 *  Format for copied/inserted pages: crypto.randomUUID() */
	pageId: string;

	/** Visible page number in the current order: 1, 2, 3… (changes after reorder) */
	pageNumber: number;

	/** Page number as it exists on disk — input to pdf_reorder_pages Tauri command */
	originalPageNumber: number;

	/** Current 0-based position in the display array */
	orderIndex: number;

	width: number;
	height: number;
	scale: number;

	status: 'idle' | 'queued' | 'rendering' | 'rendered' | 'error';
	textStatus: 'idle' | 'indexed' | 'ocr-needed' | 'error';
	thumbnailStatus: 'idle' | 'rendering' | 'rendered' | 'error';

	renderHandle?: {
		cancel: () => void;
	};
}

/** Derive the order array needed by `pdf_reorder_pages` (Vec<u32> of original page numbers) */
export function pageViewsToReorderInput(pages: PdfPageView[]): number[] {
	return pages.map((p) => p.originalPageNumber);
}

/** Build initial PdfPageView array from a fresh PDF load (no reorder yet) */
export function buildInitialPageViews(documentId: string, numPages: number): PdfPageView[] {
	return Array.from({ length: numPages }, (_, i) => ({
		pageId: `${documentId}:page:${i + 1}`,
		pageNumber: i + 1,
		originalPageNumber: i + 1,
		orderIndex: i,
		width: 0,
		height: 0,
		scale: 1,
		status: 'idle',
		textStatus: 'idle',
		thumbnailStatus: 'idle'
	}));
}
