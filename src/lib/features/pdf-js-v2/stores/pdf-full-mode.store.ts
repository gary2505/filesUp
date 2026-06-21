/**
 * FILE: src/lib/features/pdf-js-v2/stores/pdf-full-mode.store.ts
 * USED BY: pdf-v2-workspace.svelte (subscriber + trigger)
 * PURPOSE: Store bridge for PDF full mode (Enhance overlay architecture pattern).
 * CRITICAL:
 *  - Store is tiny — visibility controller only; PDF viewer state stays in workspace
 *  - Do NOT reset viewer state on toggle; workspace subscribes and switches CSS classes only
 * ====================================================================
 */
import { writable } from 'svelte/store';

// 🔍 SEARCH: "pdf-full-mode store state"
export interface PdfFullModeState {
	visible: boolean;
}

const initial: PdfFullModeState = { visible: false };

export const pdfFullModeStore = writable<PdfFullModeState>(initial);

/** Enter PDF full mode. */
export function openPdfFullMode() {
	pdfFullModeStore.update(s => ({ ...s, visible: true }));
}

/** Exit PDF full mode. */
export function closePdfFullMode() {
	pdfFullModeStore.update(s => ({ ...s, visible: false }));
}

/** Toggle PDF full mode on/off. */
export function togglePdfFullMode() {
	pdfFullModeStore.update(s => ({ ...s, visible: !s.visible }));
}
