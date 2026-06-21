// FILE: src/lib/features/pdf-js-v2/services/pdf-v2-loader.ts
// USED BY: pdf-v2-workspace.svelte
// PURPOSE: Open PDF via convertFileSrc — no full Uint8Array load into RAM.
// CRITICAL: disableStream:false + disableAutoFetch:false = Firefox mode.
//   PDF.js fetches only xref table first (~few KB), resolves getDocument(), then fetches page data on demand.
//   rangeChunkSize:524288 = 512KB chunks — fewer HTTP round-trips on local Tauri asset server.

import { convertFileSrc } from '@tauri-apps/api/core';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { llog } from '$lib/system/logging/llog';

type PdfJsModule = typeof import('pdfjs-dist');
export type PDFDocumentProxy = import('pdfjs-dist').PDFDocumentProxy;

let pdfjsPromise: Promise<PdfJsModule> | null = null;

// 🔍 SEARCH: "pdf-v2 pdfjs singleton" - lazy-load pdfjs once, reuse worker across all opens
async function getPdfJs(): Promise<PdfJsModule> {
	if (!pdfjsPromise) {
		pdfjsPromise = import('pdfjs-dist').then((pdfjs) => {
			pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
			/* LLOG-T:V2LD:start */ llog('V2', 'WK', 'worker', `src=${workerSrc.slice(-30)}`); /* LLOG-T:V2LD:end */
			return pdfjs;
		});
	}
	return pdfjsPromise;
}

export function prewarmPdfV2Worker(): void {
	void getPdfJs();
}

export async function loadPdfV2(filePath: string): Promise<PDFDocumentProxy> {
	const pdfjs = await getPdfJs();
	const url = convertFileSrc(filePath);
	/* LLOG-T:V2LD:start */ llog('V2', 'LD', filePath.split(/[\\/]/).pop() ?? '-', `url=${url.slice(0, 60)}`); /* LLOG-T:V2LD:end */
	// 🔍 SEARCH: "pdf-v2 getDocument options" - streaming mode matches Firefox for fast initial resolve
	// CRITICAL: disableStream:false → resolves after xref parse (~100-300ms), NOT after full download
	// rangeChunkSize:524288 → 512KB chunks reduce HTTP requests on local asset server vs default 64KB
	const doc = await pdfjs
		.getDocument({
			url,
			disableRange: false,
			disableStream: false,
			disableAutoFetch: false,
			rangeChunkSize: 524288
		})
		.promise;
	/* LLOG-T:V2LD:start */ llog('V2', 'LK', filePath.split(/[\\/]/).pop() ?? '-', `pages=${doc.numPages}`); /* LLOG-T:V2LD:end */
	return doc;
}
