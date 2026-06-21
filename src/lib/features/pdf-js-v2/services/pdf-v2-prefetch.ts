// FILE: src/lib/features/pdf-js-v2/services/pdf-v2-prefetch.ts
// USED BY: pdf-v2-viewer.svelte
// PURPOSE: Idle-time prefetch of page objects only — no canvas render.
// CRITICAL: Only calls getPage() + getViewport() + cleanup(). Never renders to canvas.

import type { PDFDocumentProxy } from './pdf-v2-loader';

// 🔍 SEARCH: "pdf-v2 idle prefetch" - getPage only, no canvas, yields to browser between each page

let currentToken = 0;
const prefetched = new Set<number>();

function idle(): Promise<void> {
	return new Promise((resolve) => {
		if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
			(window as any).requestIdleCallback(() => resolve(), { timeout: 250 });
		} else {
			setTimeout(resolve, 16);
		}
	});
}

export function resetPrefetch(): void {
	currentToken++;
	prefetched.clear();
}

export async function prefetchPagesIdle(pdf: PDFDocumentProxy, pages: number[]): Promise<void> {
	const token = ++currentToken;
	for (const pageNumber of pages) {
		if (token !== currentToken) return;
		if (prefetched.has(pageNumber)) continue;

		await idle();

		if (token !== currentToken) return;

		try {
			const page = await pdf.getPage(pageNumber);
			// Touch viewport to prime internal page structures — do NOT render
			page.getViewport({ scale: 1 });
			page.cleanup?.();
			prefetched.add(pageNumber);
		} catch {
			// Ignore prefetch errors — real render will surface them
		}
	}
}
