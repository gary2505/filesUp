/**
 * FILE: src/lib/features/pdf-workspace/services/pdf-renderer.ts
 * Lightweight pdf.js loader/render helpers for the PDF workspace.
 *
 * USED BY:
 * - src/lib/features/pdf-workspace/components/pdf-canvas.svelte
 */

import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

type PdfJsModule = typeof import('pdfjs-dist');

export interface PdfPageHandle {
	getViewport(args: { scale: number }): {
		width: number;
		height: number;
		scale: number;
		transform: number[];
		convertToViewportRectangle(rect: number[]): number[];
	};
	getTextContent(): Promise<{
		items: Array<{
			str?: string;
			transform?: number[];
			width?: number;
			height?: number;
		}>;
	}>;
	render(args: {
		canvasContext: CanvasRenderingContext2D;
		viewport: { width: number; height: number };
		transform?: number[];
		background?: string;
	}): { promise: Promise<unknown>; cancel?(): void };
	getAnnotations(args?: { intent?: string }): Promise<Array<Record<string, unknown>>>;
	cleanup(): void;
}

export interface PdfDocumentHandle {
	numPages: number;
	getPage(pageNumber: number): Promise<PdfPageHandle>;
	cleanup(): void;
	destroy(): void;
}

export interface LoadedPdfDocument {
	document: PdfDocumentHandle;
	destroy: () => Promise<void>;
}

export interface PdfPageRenderResult {
	width: number;
	height: number;
}

export interface PdfPageTextItem {
	text: string;
	x: number;
	y: number;
	width: number;
	height: number;
	start: number;
	end: number;
}

export interface PdfPageTextSnapshot {
	text: string;
	items: PdfPageTextItem[];
}

export interface PdfPageFormFieldOption {
	label: string;
	value: string;
}

export type PdfPageFormFieldKind = 'text' | 'checkbox' | 'radio' | 'choice' | 'signature';

export interface PdfPageFormField {
	id: string;
	pageNumber: number;
	name: string;
	kind: PdfPageFormFieldKind;
	x: number;
	y: number;
	width: number;
	height: number;
	value?: string | string[];
	checked?: boolean;
	buttonValue?: string;
	options?: PdfPageFormFieldOption[];
	combo?: boolean;
	multiSelect?: boolean;
	readOnly: boolean;
	required: boolean;
}

let pdfjsPromise: Promise<PdfJsModule> | null = null;

async function getPdfJs(): Promise<PdfJsModule> {
	if (!pdfjsPromise) {
		pdfjsPromise = import('pdfjs-dist').then((pdfjs) => {
			pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
			return pdfjs;
		});
	}

	return pdfjsPromise;
}

// 🔍 SEARCH: "pdf worker prewarm" - call at app startup so worker is ready before first PDF open
// CRITICAL for next agent: fire-and-forget; never await this at startup — just kicks off the dynamic import
export function prewarmPdfWorker(): void { void getPdfJs(); }

export function stripPdfViewerHash(srcUrl: string | null | undefined): string {
	if (!srcUrl) return '';
	return srcUrl.split('#')[0] ?? srcUrl;
}

export async function loadPdfDocument(srcUrl: string): Promise<LoadedPdfDocument> {
	const pdfjs = await getPdfJs();
	const loadingTask = pdfjs.getDocument({
		url: stripPdfViewerHash(srcUrl),
		enableXfa: false,
		isEvalSupported: false
	});
	const document = (await loadingTask.promise) as unknown as PdfDocumentHandle;

	return {
		document,
		destroy: async () => {
			try {
				loadingTask.destroy();
			} catch {
				// ignore cleanup failures
			}
			try {
				document.cleanup();
			} catch {
				// ignore cleanup failures
			}
			try {
				document.destroy();
			} catch {
				// ignore cleanup failures
			}
		}
	};
}

// 🔍 SEARCH: "pdf scale resolver" - shared zoom translation layer between PdfZoomController hashes and pdf.js canvas rendering
// CRITICAL for next agent:
// 1) Keep hash semantics aligned with existing PdfZoomController values (`page-fit`, `page-width`, numeric percentages).
// 2) This is the only place that should translate toolbar zoom presets into pdf.js render scale.
// 3) Do-not-break rule: numeric zoom presets must allow widths larger than the viewport so horizontal scrolling still works.
export function resolvePdfScale(
	page: PdfPageHandle,
	containerWidth: number,
	containerHeight: number,
	zoomHash: string
): number {
	const baseViewport = page.getViewport({ scale: 1 });
	const safeWidth = Math.max(200, containerWidth);
	const safeHeight = Math.max(200, containerHeight);

	if (zoomHash === 'page-width') {
		return Math.max(0.1, safeWidth / baseViewport.width);
	}

	if (zoomHash === 'page-fit') {
		return Math.max(0.1, Math.min(safeWidth / baseViewport.width, safeHeight / baseViewport.height));
	}

	const pct = Number.parseFloat(zoomHash);
	if (Number.isFinite(pct) && pct > 0) {
		return Math.max(0.1, pct / 100);
	}

	return Math.max(0.1, Math.min(safeWidth / baseViewport.width, safeHeight / baseViewport.height));
}

export async function renderPdfPage(
	page: PdfPageHandle,
	canvas: HTMLCanvasElement,
	scale: number
): Promise<PdfPageRenderResult> {
	const viewport = page.getViewport({ scale });
	const context = canvas.getContext('2d', { alpha: false });
	if (!context) {
		throw new Error('Could not create PDF canvas context.');
	}

	const outputScale = typeof window === 'undefined' ? 1 : Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
	canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
	canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
	canvas.style.width = `${Math.max(1, Math.floor(viewport.width))}px`;
	canvas.style.height = `${Math.max(1, Math.floor(viewport.height))}px`;

	context.clearRect(0, 0, canvas.width, canvas.height);

	const transform = outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0];
	const renderTask = page.render({
		canvasContext: context,
		viewport,
		transform,
		background: 'rgb(255,255,255)'
	});
	await renderTask.promise;

	return {
		width: viewport.width,
		height: viewport.height
	};
}

export interface PdfPageRenderHandle {
	result: Promise<PdfPageRenderResult>;
	cancel(): void;
}

// 🔍 SEARCH: "pdf page render cancellable startRenderPdfPage"
// CRITICAL for next agent:
// 1) Used only from pdf-canvas.svelte render $effect to support RenderTask.cancel() on cleanup.
// 2) renderPdfPage (async) is kept as-is for thumbnails/organizer/workspace callers.
// 3) Do-not-break: cancel() is safe to call after render completes — pdf.js silently ignores it.
export function startRenderPdfPage(
	page: PdfPageHandle,
	canvas: HTMLCanvasElement,
	scale: number
): PdfPageRenderHandle {
	const viewport = page.getViewport({ scale });
	const context = canvas.getContext('2d', { alpha: false });
	if (!context) {
		return {
			result: Promise.reject(new Error('Could not create PDF canvas context.')),
			cancel: () => {}
		};
	}

	const outputScale = typeof window === 'undefined' ? 1 : Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
	canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
	canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
	canvas.style.width = `${Math.max(1, Math.floor(viewport.width))}px`;
	canvas.style.height = `${Math.max(1, Math.floor(viewport.height))}px`;

	context.clearRect(0, 0, canvas.width, canvas.height);

	const transform = outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0];
	const renderTask = page.render({
		canvasContext: context,
		viewport,
		transform,
		background: 'rgb(255,255,255)'
	});

	return {
		result: (renderTask.promise as Promise<unknown>).then(() => ({
			width: viewport.width,
			height: viewport.height
		})) as Promise<PdfPageRenderResult>,
		cancel() {
			try {
				renderTask.cancel?.();
			} catch {
				// ignore cancellation errors from pdf.js
			}
		}
	};
}

export function resolvePdfThumbnailScale(
	page: PdfPageHandle,
	maxWidth: number,
	maxHeight: number
): number {
	const viewport = page.getViewport({ scale: 1 });
	const safeWidth = Math.max(24, maxWidth);
	const safeHeight = Math.max(24, maxHeight);
	return Math.max(0.05, Math.min(safeWidth / viewport.width, safeHeight / viewport.height));
}

	function clamp01(value: number): number {
		return Math.max(0, Math.min(1, value));
	}

function normalizeFormFieldRect(
	viewport: ReturnType<PdfPageHandle['getViewport']>,
	rect: number[]
): { x: number; y: number; width: number; height: number } {
	const viewportRect = viewport.convertToViewportRectangle(rect);
	const left = Math.min(viewportRect[0] ?? 0, viewportRect[2] ?? 0);
	const top = Math.min(viewportRect[1] ?? 0, viewportRect[3] ?? 0);
	const width = Math.abs((viewportRect[2] ?? 0) - (viewportRect[0] ?? 0));
	const height = Math.abs((viewportRect[3] ?? 0) - (viewportRect[1] ?? 0));
	return {
		x: clamp01(left / Math.max(1, viewport.width)),
		y: clamp01(top / Math.max(1, viewport.height)),
		width: clamp01(width / Math.max(1, viewport.width)),
		height: clamp01(height / Math.max(1, viewport.height))
	};
}

function getSingleFormValue(value: unknown): string {
	if (typeof value === 'string') return value;
	if (Array.isArray(value)) {
		const firstValue = value.find((entry) => typeof entry === 'string');
		return typeof firstValue === 'string' ? firstValue : '';
	}
	return '';
}

function getFormStringValues(value: unknown): string[] {
	if (typeof value === 'string') {
		return value ? [value] : [];
	}
	if (!Array.isArray(value)) return [];
	return value.filter((entry): entry is string => typeof entry === 'string');
}

function getChoiceFieldOptions(annotation: Record<string, unknown>): PdfPageFormFieldOption[] {
	if (!Array.isArray(annotation.options)) return [];
	return annotation.options.flatMap((option) => {
		if (typeof option === 'string') {
			return [{ label: option, value: option }];
		}
		if (!option || typeof option !== 'object') return [];
		const displayValue =
			typeof option.displayValue === 'string'
				? option.displayValue
				: typeof option.exportValue === 'string'
					? option.exportValue
					: '';
		const exportValue =
			typeof option.exportValue === 'string'
				? option.exportValue
				: typeof option.displayValue === 'string'
					? option.displayValue
					: '';
		if (!displayValue && !exportValue) return [];
		return [{
			label: displayValue || exportValue,
			value: exportValue || displayValue
		}];
	});
}

// 🔍 SEARCH: "pdf text snapshot" - extracts searchable text plus normalized glyph-ish boxes so search can highlight directly on rendered pages
// CRITICAL for next agent:
// 1) Geometry is normalized against a scale-1 viewport so it survives zoom changes without recomputing.
// 2) Match offsets are stored on each item so page counts and page highlights derive from the same source.
// 3) Do-not-break rule: keep this approximation lightweight; it must remain read-only and never block rendering.
export async function extractPdfPageTextSnapshot(page: PdfPageHandle): Promise<PdfPageTextSnapshot> {
	const pdfjs = await getPdfJs();
	const viewport = page.getViewport({ scale: 1 });
	const textContent = await page.getTextContent();
	const items: PdfPageTextItem[] = [];
	const textParts: string[] = [];
	let cursor = 0;

	for (const item of textContent.items) {
		const text = typeof item?.str === 'string' ? item.str.replace(/\s+/g, ' ').trim() : '';
		if (!text) continue;

		const rawTransform = Array.isArray(item?.transform) && item.transform.length >= 6 ? item.transform : null;
		if (!rawTransform) {
			if (cursor > 0) cursor += 1;
			const start = cursor;
			cursor += text.length;
			const end = cursor;
			textParts.push(text);
			items.push({
				text,
				x: 0,
				y: 0,
				width: 0,
				height: 0,
				start,
				end
			});
			continue;
		}

		const transform = pdfjs.Util.transform(viewport.transform, rawTransform);
		const fontHeight = Math.max(
			0.001,
			Math.hypot(Number(transform[2] ?? 0), Number(transform[3] ?? 0)) || Number(item?.height ?? 0) || 0
		);
		const left = Number(transform[4] ?? 0);
		const top = Number(transform[5] ?? 0) - fontHeight;
		const width = Math.max(0.001, Math.abs(Number(item?.width ?? 0)) * viewport.scale);
		const height = fontHeight;

		if (cursor > 0) cursor += 1;
		const start = cursor;
		cursor += text.length;
		const end = cursor;
		textParts.push(text);
		items.push({
			text,
			x: clamp01(left / Math.max(1, viewport.width)),
			y: clamp01(top / Math.max(1, viewport.height)),
			width: clamp01(width / Math.max(1, viewport.width)),
			height: clamp01(height / Math.max(1, viewport.height)),
			start,
			end
		});
	}

	return {
		text: textParts.join(' '),
		items
	};
}

// 🔍 SEARCH: "pdf form widget extraction" - maps pdf.js widget annotations into normalized editable form overlays for the workspace canvas.
// CRITICAL for next agent:
// 1) Geometry is normalized against a scale-1 viewport so form overlays stay aligned across zoom changes.
// 2) This slice supports text, checkboxes, radio buttons, and choice widgets including multi-select list boxes; signature widgets stay out.
// 3) Do-not-break rule: ignore unsupported widgets quietly instead of throwing and breaking page rendering.
export async function extractPdfPageFormFields(page: PdfPageHandle, pageNumber: number): Promise<PdfPageFormField[]> {
	const viewport = page.getViewport({ scale: 1 });
	const annotations = await page.getAnnotations({ intent: 'display' });

	return annotations.flatMap((annotation, index) => {
		if (annotation.subtype !== 'Widget') return [];
		const fieldType = typeof annotation.fieldType === 'string' ? annotation.fieldType : '';
		const fieldName = typeof annotation.fieldName === 'string' ? annotation.fieldName.trim() : '';
		const rect = Array.isArray(annotation.rect)
			? annotation.rect.map((value) => Number(value)).filter((value) => Number.isFinite(value))
			: [];
		if (!fieldName || rect.length < 4) return [];

		const normalizedRect = normalizeFormFieldRect(viewport, rect);
		const readOnly = Boolean(annotation.readOnly);
		const required = Boolean(annotation.required);
		const id = `${pageNumber}:${fieldName}:${index}`;

		if (fieldType === 'Tx') {
			return [{
				id,
				pageNumber,
				name: fieldName,
				kind: 'text',
				...normalizedRect,
				value: typeof annotation.fieldValue === 'string' ? annotation.fieldValue : '',
				readOnly,
				required
			}];
		}

		if (fieldType === 'Btn' && annotation.checkBox === true) {
			const fieldValue = typeof annotation.fieldValue === 'string' ? annotation.fieldValue : '';
			return [{
				id,
				pageNumber,
				name: fieldName,
				kind: 'checkbox',
				...normalizedRect,
				checked: Boolean(fieldValue && fieldValue !== 'Off'),
				readOnly,
				required
			}];
		}

		if (fieldType === 'Btn' && annotation.radioButton === true) {
			const buttonValue = typeof annotation.buttonValue === 'string' ? annotation.buttonValue : '';
			if (!buttonValue) return [];
			return [{
				id,
				pageNumber,
				name: fieldName,
				kind: 'radio',
				...normalizedRect,
				value: getSingleFormValue(annotation.fieldValue),
				buttonValue,
				readOnly,
				required
			}];
		}

		if (fieldType === 'Ch') {
			const isMultiSelect = annotation.multiSelect === true;
			return [{
				id,
				pageNumber,
				name: fieldName,
				kind: 'choice',
				...normalizedRect,
				value: isMultiSelect ? getFormStringValues(annotation.fieldValue) : getSingleFormValue(annotation.fieldValue),
				options: getChoiceFieldOptions(annotation),
				combo: Boolean(annotation.combo),
				multiSelect: isMultiSelect,
				readOnly,
				required
			}];
		}

		if (fieldType === 'Sig') {
			return [{
				id,
				pageNumber,
				name: fieldName,
				kind: 'signature',
				...normalizedRect,
				value: getSingleFormValue(annotation.fieldValue),
				readOnly,
				required
			}];
		}

		return [];
	});
}
