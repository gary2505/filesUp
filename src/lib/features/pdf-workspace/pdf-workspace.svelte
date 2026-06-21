<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/features/pdf-workspace/pdf-workspace.svelte
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - src/lib/P3/Preview/P3-preview.svelte

PURPOSE:
  Minimal job-first PDF workspace shell for filesUp.
  Hosts the compact PDF toolbar, AI command bar, thumbnails rail, and canvas.

TRIGGER:
  - Mounted when P3 preview detects kind === 'pdf'

EVENT FLOW:
  P3Preview → PdfWorkspace → toolbar / command bar / thumbnails / canvas

FUNCTIONS:
  - handleToggleThumbnails
  - handleCommand

CRITICAL:
  - Keeps PDF work inside P3 (not a separate app surface)
  - Current canvas is renderer-agnostic; swap iframe fallback to pdf.js in one place later
  - Command bar is the job-first entry point for future AI actions
═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	// @ts-ignore - convertFileSrc exists at runtime in Tauri builds for local file asset URLs.
	import { convertFileSrc } from '@tauri-apps/api/core';
	import type { PdfZoomController } from '$lib/P3/Preview/use-pdf-zoom.svelte.ts';
	import type {
		OcrImageDetailedResult,
		PdfFormFieldValueInput,
		PdfInfoResult,
		PdfNativeRedactionPageInput,
		PdfOcrLineInput,
		PdfOcrPageInput,
		PdfNormalizedRectInput,
		PdfProtectionOptionsInput,
		PdfProtectionPermissionsPreset,
		PdfRasterPageInput
	} from './services/pdf-commands';
	import {
		extractPdfPageFormFields,
		extractPdfPageTextSnapshot,
		loadPdfDocument,
		renderPdfPage,
		type PdfPageFormField
	} from './services/pdf-renderer';
	import {
		safeLocalStorageGet,
		safeLocalStorageRemove,
		safeLocalStorageSet
	} from '$lib/shared/safe-storage';
	import { llog } from '$lib/system/logging/llog';
	import { showMessageToast } from '$lib/features/toast/toast-center-store';
	import type { PdfAnnotation, PdfAnnotationPoint, PdfAnnotationTool } from './types/pdf-annotations';
	import PdfCanvas from './components/pdf-canvas.svelte';
	import PdfCommandBar from './components/pdf-command-bar.svelte';
	import PdfOrganizer from './components/pdf-organizer.svelte';
	import PdfProtectionPanel from './components/pdf-protection-panel.svelte';
	import PdfThumbnails from './components/pdf-thumbnails.svelte';
	import PdfToolbar from './components/pdf-toolbar.svelte';
	import {
		buildMovedPageOrder,
		buildSwappedPageOrder,
		pickOpenPdfPath,
		pickSaveImagePath,
		pickSavePdfPath,
		pickSaveTextPath,
		pdfGetInfo,
		pdfCompress,
		pdfDeletePages,
		pdfExportHighlights,
		pdfFillFormFields,
		pdfExportSignatureStamp,
		pdfExtractPages,
		pdfInsertPages,
		pdfMerge,
		pdfRotatePages,
		pdfReorderPages,
		pdfSaveCopy,
		pdfSaveNativeRedactedCopy,
		pdfSaveRedactedCopy,
		pdfSaveProtectedCopy,
		pdfSaveSearchableOcrCopy,
		pdfSplit,
		ocrImageBase64,
		ocrImageBase64Detailed,
		saveFileBase64,
		saveFileText
	} from './services/pdf-commands';

	const PDF_ANNOTATIONS_STORAGE_PREFIX = 'filesup:pdf-annotations:';
	const PDF_FORM_VALUES_STORAGE_PREFIX = 'filesup:pdf-form-values:';
	const PDF_SEARCH_STORAGE_PREFIX = 'filesup:pdf-search:';
	const MAX_ANNOTATION_HISTORY = 60;
	const PDF_IMAGE_EXPORT_RENDER_SCALE = 2;
	const PDF_OCR_RENDER_SCALE = 2.25;
	const PDF_REDACTION_EXPORT_SCALE = 2.25;
	const PDF_BLANK_PAGE_RENDER_SCALE = 0.65;
	const PDF_BLANK_PAGE_ALPHA_THRESHOLD = 14;
	const PDF_BLANK_PAGE_DARKNESS_THRESHOLD = 245;
	const PDF_BLANK_PAGE_INK_RATIO_THRESHOLD = 0.0035;
	type ManagedAnnotationTool = Exclude<PdfAnnotationTool, 'none'>;
	type PdfTextCollectionResult = {
		text: string;
		embeddedPages: number[];
		ocrPages: number[];
		emptyPages: number[];
	};
	type PdfSearchableOcrCollectionResult = {
		pages: PdfOcrPageInput[];
		embeddedPages: number[];
		ocrPages: number[];
		emptyPages: number[];
	};
	type PdfWorkspaceAnalysis = {
		blankPages: number[];
		textPages: number[];
		scannedPages: number[];
		emptyPages: number[];
	};
	type SmartPdfCommand =
		| { kind: 'compress' }
		| { kind: 'compare-pdf'; forcePicker?: boolean }
		| { kind: 'extract-structured-json'; pageNumbers?: number[] }
		| { kind: 'extract-structured-csv'; pageNumbers?: number[] }
		| { kind: 'save-copy' }
		| { kind: 'save-native-redacted-copy' }
		| { kind: 'save-redacted-copy' }
		| { kind: 'save-protected-copy' }
		| { kind: 'delete-pages'; pageNumbers: number[] }
		| { kind: 'delete-blank'; pageNumbers?: number[] }
		| { kind: 'extract-pages'; pageNumbers: number[] }
		| { kind: 'extract-text'; pageNumbers?: number[] }
		| { kind: 'rotate-pages'; pageNumbers: number[] }
		| { kind: 'ocr-text'; pageNumbers?: number[] }
		| { kind: 'ocr-copy'; pageNumbers?: number[] }
		| { kind: 'convert-png'; pageNumbers?: number[] }
		| { kind: 'split-pages'; pageNumbers?: number[]; everyPage?: boolean };
	type PendingPdfAction = {
		title: string;
		description: string;
		applyLabel: string;
		runner: () => Promise<void>;
	};
	type PdfCompareSource = 'other-panel' | 'picked-file';
	type PdfComparePageStatus = 'same' | 'different' | 'current-only' | 'target-only';
	type PdfComparePageSummary = {
		pageNumber: number;
		status: PdfComparePageStatus;
		reason: string;
		currentHasText: boolean;
		targetHasText: boolean;
		currentTextLength: number;
		targetTextLength: number;
		currentSizeLabel: string | null;
		targetSizeLabel: string | null;
	};
	type PdfCompareResult = {
		targetPath: string;
		targetLabel: string;
		source: PdfCompareSource;
		comparedAtLabel: string;
		currentPageCount: number;
		targetPageCount: number;
		samePages: number;
		differentPages: number;
		currentOnlyPages: number;
		targetOnlyPages: number;
		pages: PdfComparePageSummary[];
	};
	type PdfComparePageSnapshot = {
		normalizedText: string;
		visualSignature: string;
		sizeLabel: string;
		hasText: boolean;
		textLength: number;
	};
	type PdfStructuredField = {
		pageNumber: number;
		label: string;
		value: string;
		source: 'line' | 'form';
	};
	type PdfStructuredTable = {
		pageNumber: number;
		headers: string[];
		rows: string[][];
	};
	type PdfStructuredPageData = {
		pageNumber: number;
		textLength: number;
		preview: string;
		fields: PdfStructuredField[];
		tables: PdfStructuredTable[];
	};
	type PdfStructuredLine = {
		pageNumber: number;
		y: number;
		text: string;
		columns: string[];
	};
	type PdfStructuredInvoiceSignal = {
		pageNumber: number;
		field: string;
		value: string;
	};
	type PdfStructuredExtractResult = {
		sourcePath: string;
		extractedAt: string;
		pageCount: number;
		pageNumbers: number[];
		summary: {
			fieldCount: number;
			tableCount: number;
			formFieldCount: number;
			invoiceSignalCount: number;
		};
		pages: PdfStructuredPageData[];
		invoiceSignals: PdfStructuredInvoiceSignal[];
	};
	type PdfProtectionDraft = {
		userPassword: string;
		confirmPassword: string;
		useCustomOwnerPassword: boolean;
		ownerPassword: string;
		permissionsPreset: PdfProtectionPermissionsPreset;
		errorMessage: string;
	};

	function createEmptyPdfWorkspaceAnalysis(): PdfWorkspaceAnalysis {
		return {
			blankPages: [],
			textPages: [],
			scannedPages: [],
			emptyPages: []
		};
	}

	function createDefaultProtectionDraft(): PdfProtectionDraft {
		return {
			userPassword: '',
			confirmPassword: '',
			useCustomOwnerPassword: false,
			ownerPassword: '',
			permissionsPreset: 'read-only',
			errorMessage: ''
		};
	}
	const DEFAULT_ANNOTATION_APPEARANCE: Record<ManagedAnnotationTool, { color: string; strokeWidth: number }> = {
		highlight: { color: '#fde047', strokeWidth: 0.006 },
		box: { color: '#2563eb', strokeWidth: 0.004 },
		ink: { color: '#0f766e', strokeWidth: 0.006 },
		redaction: { color: '#111111', strokeWidth: 0.004 },
		underline: { color: '#f59e0b', strokeWidth: 0.004 },
		strikeout: { color: '#dc2626', strokeWidth: 0.004 },
		note: { color: '#fef08a', strokeWidth: 0.004 },
		stamp: { color: '#ef4444', strokeWidth: 0.004 },
		signature: { color: '#1d4ed8', strokeWidth: 0.003 }
	};

	interface Props {
		path: string;
		srcUrl: string;
		comparisonCandidatePath?: string | null;
		pdfZoom: PdfZoomController;
		onReveal: () => void;
		onOpenExternally: () => void;
		onOpenNewWindow: () => void;
		onReload: () => void;
		onClose: () => void;
		onCommand?: (command: string) => void;
	}

	type PdfWorkspaceFormValue = string | boolean | string[];

	let {
		path,
		srcUrl,
		comparisonCandidatePath = null,
		pdfZoom,
		onReveal,
		onOpenExternally,
		onOpenNewWindow,
		onReload,
		onClose,
		onCommand
	}: Props = $props();

	// 🔍 SEARCH: "pdf workspace shell" - central PDF layout controller for toolbar, commands, thumbnails, and canvas
	// CRITICAL for next agent:
	// 1) Replace PdfCanvas internals with pdf.js later without changing P3Preview wiring.
	// 2) Keep thumbnails rail state here so job modes can toggle it contextually.
	// 3) Do-not-break rule: preserve compact, P3-native layout rather than introducing a separate PDF app shell.
	let showThumbnails = $state(false);
	let thumbnailWidth = $state(144); // 1.5x of original w-24 (96px)
	let thumbnailAutoOpenedForPath = $state('');
	let pageCount = $state(0);
	let activeMode = $state<'view' | 'organize' | 'annotate'>('view');
	let selectedPage = $state(1);
	let organizerSelectedPages = $state<number[]>([]);
	let isRunningCommand = $state(false);
	let annotationTool = $state<PdfAnnotationTool>('none');
	let annotations = $state<PdfAnnotation[]>([]);
	let pageImageExportRequestId = $state(0);
	let pageImageExportPage = $state(1);
	let pendingPageImageExportDestPath = $state('');
	let searchQuery = $state('');
	let searchMatches = $state<Record<number, number>>({});
	let searchHitPages = $state<number[]>([]);
	let activeSearchHitIndex = $state(0);
	let seenPath = $state('');
	let hydratedAnnotationPath = $state('');
	let hydratedSearchPath = $state('');
	let annotationUndoStack = $state<PdfAnnotation[][]>([]);
	let annotationRedoStack = $state<PdfAnnotation[][]>([]);
	let selectedAnnotationId = $state<string | null>(null);
	let formFields = $state<PdfPageFormField[]>([]);
	let formValues = $state<Record<string, PdfWorkspaceFormValue>>({});
	let hydratedFormPath = $state('');
	let pendingPdfAction = $state<PendingPdfAction | null>(null);
	let protectionDraft = $state<PdfProtectionDraft | null>(null);
	let protectionSourceInfo = $state<PdfInfoResult | null>(null);
	let isLoadingProtectionSourceInfo = $state(false);
	let pdfCompareResult = $state<PdfCompareResult | null>(null);
	let focusedComparePageNumber = $state<number | null>(null);
	let pdfAnalysis = $state<PdfWorkspaceAnalysis>(createEmptyPdfWorkspaceAnalysis());
	let isAnalyzingPdf = $state(false);
	let isComparingPdf = $state(false);
	let analyzedPdfSignature = $state('');
	let lastSelectedPageForComparedFocus = 1;
	let annotationAppearance = $state<Record<ManagedAnnotationTool, { color: string; strokeWidth: number }>>({
		highlight: { ...DEFAULT_ANNOTATION_APPEARANCE.highlight },
		box: { ...DEFAULT_ANNOTATION_APPEARANCE.box },
		ink: { ...DEFAULT_ANNOTATION_APPEARANCE.ink },
		redaction: { ...DEFAULT_ANNOTATION_APPEARANCE.redaction },
		underline: { ...DEFAULT_ANNOTATION_APPEARANCE.underline },
		strikeout: { ...DEFAULT_ANNOTATION_APPEARANCE.strikeout },
		note: { ...DEFAULT_ANNOTATION_APPEARANCE.note },
		stamp: { ...DEFAULT_ANNOTATION_APPEARANCE.stamp },
		signature: { ...DEFAULT_ANNOTATION_APPEARANCE.signature }
	});

	function annotationStorageKey(filePath: string): string {
		return `${PDF_ANNOTATIONS_STORAGE_PREFIX}${encodeURIComponent(filePath)}`;
	}

	function searchStorageKey(filePath: string): string {
		return `${PDF_SEARCH_STORAGE_PREFIX}${encodeURIComponent(filePath)}`;
	}

	function formValuesStorageKey(filePath: string): string {
		return `${PDF_FORM_VALUES_STORAGE_PREFIX}${encodeURIComponent(filePath)}`;
	}

	function normalizeStoredFormValues(value: unknown): Record<string, PdfWorkspaceFormValue> {
		if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
		const entries: Array<[string, PdfWorkspaceFormValue]> = [];
		for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
			if (typeof entryValue === 'string' || typeof entryValue === 'boolean') {
				entries.push([key, entryValue]);
				continue;
			}
			if (Array.isArray(entryValue) && entryValue.every((item) => typeof item === 'string')) {
				entries.push([key, [...entryValue]]);
			}
		}
		return Object.fromEntries(entries);
	}

	function getInitialFormFieldValue(field: PdfPageFormField): PdfWorkspaceFormValue {
		if (field.kind === 'checkbox') {
			return Boolean(field.checked);
		}
		if (field.kind === 'signature') {
			return Array.isArray(field.value) ? field.value[0] ?? '' : (field.value ?? '');
		}
		if (field.kind === 'choice' && field.multiSelect) {
			return Array.isArray(field.value) ? field.value : [];
		}
		return Array.isArray(field.value) ? field.value[0] ?? '' : (field.value ?? '');
	}

	function normalizeStoredAnnotations(value: unknown): PdfAnnotation[] {
		if (!Array.isArray(value)) return [];
		return value.flatMap((item) => {
			if (!item || typeof item !== 'object') return [];
			const candidate = item as Partial<PdfAnnotation>;
			const kind =
				candidate.kind === 'box' ||
				candidate.kind === 'ink' ||
				candidate.kind === 'redaction' ||
				candidate.kind === 'note' ||
				candidate.kind === 'stamp' ||
				candidate.kind === 'signature' ||
				candidate.kind === 'underline' ||
				candidate.kind === 'strikeout'
					? candidate.kind
					: 'highlight';
			const text =
				typeof candidate.text === 'string'
					? candidate.text
					: kind === 'note'
						? 'Note'
						: kind === 'stamp'
							? 'APPROVED'
							: kind === 'signature'
								? 'Signed'
							: undefined;
			const points = Array.isArray(candidate.points)
				? candidate.points.flatMap((point) => {
					if (!point || typeof point !== 'object') return [];
					const candidatePoint = point as Partial<PdfAnnotationPoint>;
					if (typeof candidatePoint.x !== 'number' || typeof candidatePoint.y !== 'number') {
						return [];
					}
					return [{ x: candidatePoint.x, y: candidatePoint.y }];
				})
				: undefined;
			const strokeWidth =
				typeof candidate.strokeWidth === 'number'
					? candidate.strokeWidth
					: DEFAULT_ANNOTATION_APPEARANCE[kind].strokeWidth;
			if (
				typeof candidate.id !== 'string' ||
				typeof candidate.pageNumber !== 'number' ||
				typeof candidate.x !== 'number' ||
				typeof candidate.y !== 'number' ||
				typeof candidate.width !== 'number' ||
				typeof candidate.height !== 'number' ||
				typeof candidate.color !== 'string'
			) {
				return [];
			}

			return [{
				id: candidate.id,
				kind,
				pageNumber: candidate.pageNumber,
				x: candidate.x,
				y: candidate.y,
				width: candidate.width,
				height: candidate.height,
				color: candidate.color,
				text,
				points,
				strokeWidth
			}];
		});
	}

	function cloneAnnotation(annotation: PdfAnnotation): PdfAnnotation {
		return {
			...annotation,
			points: annotation.points?.map((point) => ({ ...point }))
		};
	}

	function cloneAnnotationSnapshot(snapshot: PdfAnnotation[]): PdfAnnotation[] {
		return snapshot.map(cloneAnnotation);
	}

	function resetAnnotationHistory(): void {
		annotationUndoStack = [];
		annotationRedoStack = [];
	}

	// 🔍 SEARCH: "pdf pending confirmation" - workspace-scoped preview-plan queue for destructive PDF actions before they are applied.
	// CRITICAL for next agent:
	// 1) Keep this lightweight and command-bar-native; it is a confirmation strip, not a modal workflow engine.
	// 2) Only queue destructive actions here; non-destructive export/copy flows should stay immediate.
	// 3) Do-not-break rule: clear pending actions on path swaps so stale plans never target the wrong PDF.
	function queuePendingPdfAction(action: PendingPdfAction): void {
		pendingPdfAction = action;
	}

	function cancelPendingPdfAction(): void {
		pendingPdfAction = null;
	}

	async function applyPendingPdfAction(): Promise<void> {
		const nextAction = pendingPdfAction;
		if (!nextAction) return;
		pendingPdfAction = null;
		await nextAction.runner();
	}

	function getSelectedAnnotation(): PdfAnnotation | null {
		return annotations.find((annotation) => annotation.id === selectedAnnotationId) ?? null;
	}

	// 🔍 SEARCH: "pdf annotation appearance state" - per-tool color/thickness memory used by the toolbar and new draft annotations.
	// CRITICAL for next agent:
	// 1) Appearance is stored per tool so switching between highlight/ink/note keeps each tool's last-used style.
	// 2) This state only affects newly created annotations; editing existing annotations stays independent for now.
	// 3) Do-not-break rule: keep defaults predictable even when old stored annotations are missing `strokeWidth`.
	function getAnnotationStyleTarget(): PdfAnnotationTool {
		if (annotationTool !== 'none') {
			return annotationTool;
		}
		return getSelectedAnnotation()?.kind ?? 'none';
	}

	function getManagedAnnotationTool(target: PdfAnnotationTool = getAnnotationStyleTarget()): ManagedAnnotationTool {
		return target === 'none' ? 'highlight' : target;
	}

	function getCurrentAnnotationColor(): string {
		const selectedAnnotation = annotationTool === 'none' ? getSelectedAnnotation() : null;
		return selectedAnnotation?.color ?? annotationAppearance[getManagedAnnotationTool()].color;
	}

	function getCurrentAnnotationStrokeWidth(): number {
		const selectedAnnotation = annotationTool === 'none' ? getSelectedAnnotation() : null;
		return selectedAnnotation?.strokeWidth ?? annotationAppearance[getManagedAnnotationTool()].strokeWidth;
	}

	function handleChangeAnnotationColor(color: string): void {
		const selectedAnnotation = annotationTool === 'none' ? getSelectedAnnotation() : null;
		if (selectedAnnotation) {
			handleUpdateAnnotation(selectedAnnotation.id, { color });
			annotationAppearance = {
				...annotationAppearance,
				[selectedAnnotation.kind]: {
					...annotationAppearance[selectedAnnotation.kind],
					color
				}
			};
			return;
		}
		const tool = getManagedAnnotationTool();
		annotationAppearance = {
			...annotationAppearance,
			[tool]: {
				...annotationAppearance[tool],
				color
			}
		};
	}

	function handleChangeAnnotationStrokeWidth(strokeWidth: number): void {
		const selectedAnnotation = annotationTool === 'none' ? getSelectedAnnotation() : null;
		if (selectedAnnotation) {
			handleUpdateAnnotation(selectedAnnotation.id, { strokeWidth });
			annotationAppearance = {
				...annotationAppearance,
				[selectedAnnotation.kind]: {
					...annotationAppearance[selectedAnnotation.kind],
					strokeWidth
				}
			};
			return;
		}
		const tool = getManagedAnnotationTool();
		annotationAppearance = {
			...annotationAppearance,
			[tool]: {
				...annotationAppearance[tool],
				strokeWidth
			}
		};
	}

	// 🔍 SEARCH: "pdf annotation undo history" - bounded per-document annotation snapshot history used for lightweight undo/redo
	// CRITICAL for next agent:
	// 1) History stores deep-cloned annotation snapshots so later point/text edits cannot mutate older states.
	// 2) Undo/redo is intentionally annotation-only and must reset on document remaps/path swaps to avoid stale page references.
	// 3) Do-not-break rule: any new annotation mutation path should flow through `applyAnnotationChange` or history will silently drift.
	function applyAnnotationChange(mutator: (current: PdfAnnotation[]) => PdfAnnotation[]): void {
		const previousSnapshot = cloneAnnotationSnapshot(annotations);
		const workingSnapshot = cloneAnnotationSnapshot(previousSnapshot);
		const nextAnnotations = mutator(workingSnapshot);
		annotationUndoStack = [...annotationUndoStack, previousSnapshot]
			.slice(-MAX_ANNOTATION_HISTORY)
			.map(cloneAnnotationSnapshot);
		annotationRedoStack = [];
		annotations = cloneAnnotationSnapshot(nextAnnotations);
	}

	function undoAnnotations(): void {
		const previousSnapshot = annotationUndoStack[annotationUndoStack.length - 1];
		if (!previousSnapshot) {
			showMessageToast({ message: 'Nothing to undo' });
			return;
		}
		annotationUndoStack = annotationUndoStack.slice(0, -1);
		annotationRedoStack = [...annotationRedoStack, cloneAnnotationSnapshot(annotations)]
			.slice(-MAX_ANNOTATION_HISTORY)
			.map(cloneAnnotationSnapshot);
		annotations = cloneAnnotationSnapshot(previousSnapshot);
	}

	function redoAnnotations(): void {
		const nextSnapshot = annotationRedoStack[annotationRedoStack.length - 1];
		if (!nextSnapshot) {
			showMessageToast({ message: 'Nothing to redo' });
			return;
		}
		annotationRedoStack = annotationRedoStack.slice(0, -1);
		annotationUndoStack = [...annotationUndoStack, cloneAnnotationSnapshot(annotations)]
			.slice(-MAX_ANNOTATION_HISTORY)
			.map(cloneAnnotationSnapshot);
		annotations = cloneAnnotationSnapshot(nextSnapshot);
	}

	$effect(() => {
		if (path === seenPath) return;
		seenPath = path;
		annotationTool = 'none';
		selectedAnnotationId = null;
		pendingPdfAction = null;
		protectionDraft = null;
		protectionSourceInfo = null;
		isLoadingProtectionSourceInfo = false;
		pdfCompareResult = null;
		focusedComparePageNumber = null;
		isComparingPdf = false;
		resetAnnotationHistory();
		organizerSelectedPages = [];
		searchMatches = {};
		searchHitPages = [];
		activeSearchHitIndex = 0;
		formFields = [];
		pdfAnalysis = createEmptyPdfWorkspaceAnalysis();
		isAnalyzingPdf = false;
		analyzedPdfSignature = '';
		searchQuery = safeLocalStorageGet<string>(searchStorageKey(path), '');
		formValues = normalizeStoredFormValues(safeLocalStorageGet<unknown>(formValuesStorageKey(path), {}));
		annotations = normalizeStoredAnnotations(
			safeLocalStorageGet<unknown>(annotationStorageKey(path), [])
		);
		hydratedAnnotationPath = path;
		hydratedFormPath = path;
		hydratedSearchPath = path;
		if (activeMode === 'annotate') {
			activeMode = 'view';
		}
	});

	$effect(() => {
		const currentPath = path;
		if (!currentPath || hydratedFormPath !== currentPath) return;
		const storageKey = formValuesStorageKey(currentPath);
		if (Object.keys(formValues).length === 0) {
			safeLocalStorageRemove(storageKey);
			return;
		}
		safeLocalStorageSet(storageKey, formValues);
	});

	$effect(() => {
		if (!selectedAnnotationId) return;
		if (annotations.some((annotation) => annotation.id === selectedAnnotationId)) return;
		selectedAnnotationId = null;
	});

	// 🔍 SEARCH: "pdf annotation persistence" - per-file highlight hydration/save path using safe localStorage helpers
	// CRITICAL for next agent:
	// 1) Keep persistence keyed by encoded file path so highlights stay bound to one PDF.
	// 2) Only save after the current path has been hydrated to avoid stomping stored data during path swaps.
	// 3) Do-not-break rule: invalid stored JSON must collapse to an empty annotation array, never crash the workspace.
	$effect(() => {
		const currentPath = path;
		const currentAnnotations = annotations;
		if (!currentPath || hydratedAnnotationPath !== currentPath) return;
		const storageKey = annotationStorageKey(currentPath);
		if (currentAnnotations.length === 0) {
			safeLocalStorageRemove(storageKey);
			return;
		}
		safeLocalStorageSet(storageKey, currentAnnotations);
	});

	// 🔍 SEARCH: "pdf search persistence" - keep per-file search text so users can reopen a PDF and keep their current query
	// CRITICAL for next agent:
	// 1) Search text is persisted per encoded PDF path, just like annotations, so documents do not leak state into each other.
	// 2) Save only after the current path has been hydrated or path swaps can overwrite persisted search text with blanks.
	// 3) Do-not-break rule: clearing search must remove storage and clear match navigation cleanly.
	$effect(() => {
		const currentPath = path;
		const currentSearchQuery = searchQuery.trim();
		if (!currentPath || hydratedSearchPath !== currentPath) return;
		const storageKey = searchStorageKey(currentPath);
		if (!currentSearchQuery) {
			safeLocalStorageRemove(storageKey);
			return;
		}
		safeLocalStorageSet(storageKey, currentSearchQuery);
	});

	$effect(() => {
		if (pageCount <= 0) {
			selectedPage = 1;
			return;
		}
		if (selectedPage > pageCount) {
			selectedPage = pageCount;
		}
	});

	$effect(() => {
		const currentSelectedPage = selectedPage;
		if (currentSelectedPage === lastSelectedPageForComparedFocus) return;
		lastSelectedPageForComparedFocus = currentSelectedPage;
		focusedComparePageNumber = null;
	});

	$effect(() => {
		const currentPageCount = pageCount;
		const currentSelection = organizerSelectedPages;
		const nextSelection = currentSelection
			.filter((pageNumber, index, source) => source.indexOf(pageNumber) === index)
			.filter((pageNumber) => pageNumber >= 1 && pageNumber <= currentPageCount)
			.sort((left, right) => left - right);
		const selectionChanged =
			nextSelection.length !== currentSelection.length ||
			nextSelection.some((pageNumber, index) => pageNumber !== currentSelection[index]);
		if (selectionChanged) {
			organizerSelectedPages = nextSelection;
		}
	});

	function handleToggleThumbnails(): void {
		showThumbnails = !showThumbnails;
		// Mark as manually toggled so auto-open doesn't override for this path
		thumbnailAutoOpenedForPath = path;
	}

	// 🔍 SEARCH: "pdf thumbnail auto-show" - auto-open thumbnails when a multi-page PDF loads, once per file path
	$effect(() => {
		if (pageCount > 1 && path && thumbnailAutoOpenedForPath !== path) {
			showThumbnails = true;
			thumbnailAutoOpenedForPath = path;
		}
	});

	function handleToggleAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'highlight') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'highlight';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf box annotation tool" - second rectangle annotation mode for notes/callouts that export as bordered boxes instead of filled highlights
	// CRITICAL for next agent:
	// 1) `box` is a first-class annotation tool and must remain distinct from `highlight` in storage and export.
	// 2) Keep the shared annotate mode, but let the active tool switch between highlight and box cleanly.
	// 3) Do-not-break rule: toggling the same box tool twice must return the workspace to plain view mode.
	function handleToggleBoxAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'box') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'box';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf ink annotation tool" - freehand drawing mode that stores normalized path points and exports as real PDF ink annotations
	// CRITICAL for next agent:
	// 1) Ink points are stored normalized to the rendered page, just like the rest of the annotation system.
	// 2) This tool should remain lightweight and page-local; no separate canvas/document state is needed.
	// 3) Do-not-break rule: toggling ink twice returns the workspace to plain view mode.
	function handleToggleInkAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'ink') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'ink';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf redaction annotation tool" - rectangle-based redaction markup mode for staging opaque redaction boxes before export.
	// CRITICAL for next agent:
	// 1) This is the workspace's redaction-mark tool and intentionally uses the same normalized rectangle flow as other box-style annotations.
	// 2) Redaction stays distinct from highlight/box in saved kind data so export can render it as opaque black coverage.
	// 3) Do-not-break rule: toggling redaction twice returns the workspace to plain view mode.
	function handleToggleRedactionAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'redaction') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'redaction';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf underline annotation tool" - text-markup style underline mode that shares the rectangle gesture and exports as a real underline annotation
	// CRITICAL for next agent:
	// 1) Underline keeps the same normalized rectangle gesture as highlight so export can derive PDF quad-points cleanly.
	// 2) This stays distinct from highlight visually and in persisted `kind` data.
	// 3) Do-not-break rule: toggling underline twice returns the workspace to plain view mode.
	function handleToggleUnderlineAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'underline') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'underline';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf strikeout annotation tool" - text-markup strikeout mode that shares the drag gesture but exports as a real strikeout annotation
	// CRITICAL for next agent:
	// 1) Strikeout must stay distinct from underline/highlight in both visuals and persisted `kind` state.
	// 2) This intentionally reuses the normalized rectangle gesture so export can derive stable quad-points.
	// 3) Do-not-break rule: toggling strikeout twice returns the workspace to plain view mode.
	function handleToggleStrikeoutAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'strikeout') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'strikeout';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf note annotation tool" - sticky-note style comment mode that creates inline editable notes on the rendered page
	// CRITICAL for next agent:
	// 1) Notes share the annotation persistence/export pipeline, but their UI stays inline and lightweight.
	// 2) Entering note mode must not disturb existing page focus or organizer state.
	// 3) Do-not-break rule: toggling the same note tool twice returns the workspace to plain view mode.
	function handleToggleNoteAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'note') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'note';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf stamp annotation tool" - lightweight review stamp mode that drops editable approval-style stamps onto the current page.
	// CRITICAL for next agent:
	// 1) Stamps stay in the same annotation pipeline as notes so storage/export stay unified.
	// 2) The first shipped stamp is editable text, not a huge stamp library UI.
	// 3) Do-not-break rule: toggling stamp twice returns the workspace to plain view mode.
	function handleToggleStampAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'stamp') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'stamp';
		activeMode = 'annotate';
	}

	// 🔍 SEARCH: "pdf signature annotation tool" - lightweight handwritten-signature style overlay for reviewer sign-off inside the annotation workflow.
	// CRITICAL for next agent:
	// 1) Signature stays in the annotation pipeline and is separate from the existing one-shot sign/export command.
	// 2) The first slice is editable text with signature styling, not biometric drawing or certificate signing.
	// 3) Do-not-break rule: toggling signature twice returns the workspace to plain view mode.
	function handleToggleSignatureAnnotate(): void {
		if (activeMode === 'annotate' && annotationTool === 'signature') {
			annotationTool = 'none';
			activeMode = 'view';
			return;
		}

		annotationTool = 'signature';
		activeMode = 'annotate';
	}

	function handleSelectPage(pageNumber: number): void {
		selectedPage = pageNumber;
	}

	// 🔍 SEARCH: "pdf current page sync" | "pdf last page restore sync" - keeps workspace selectedPage aligned with the viewer's restored/most-visible page
	// CRITICAL for next agent:
	// 1) PdfCanvas owns scroll/visibility truth; PdfWorkspace mirrors that into selectedPage for pager/tool state.
	// 2) Organizer mode keeps its own multi-selection model, so this sync only updates the focused page.
	// 3) Do-not-break rule: keep the equality guard or passive scroll updates will churn selectedPage effects.
	function handleCurrentPageChange(pageNumber: number): void {
		if (pageNumber < 1 || pageNumber > pageCount || selectedPage === pageNumber) return;
		selectedPage = pageNumber;
	}

	function handleAddAnnotation(annotation: Omit<PdfAnnotation, 'id'>): void {
		const appearance = annotationAppearance[annotation.kind];
		const annotationId = `${annotation.pageNumber}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		applyAnnotationChange((current) => [
			...current,
			{
				...annotation,
				id: annotationId,
				color: annotation.color ?? appearance.color,
				text:
					annotation.kind === 'note'
						? (annotation.text ?? 'Note')
						: annotation.kind === 'stamp'
							? (annotation.text ?? 'APPROVED')
							: annotation.kind === 'signature'
								? (annotation.text ?? 'Signed')
							: annotation.text,
					strokeWidth: annotation.strokeWidth ?? appearance.strokeWidth
			}
		]);
		selectedAnnotationId = annotationId;
		selectedPage = annotation.pageNumber;
	}

	function handleSelectAnnotation(annotationId: string | null): void {
		selectedAnnotationId = annotationId;
	}

	// 🔍 SEARCH: "pdf annotation delete summary" - compact label/detail helper for previewing single-annotation deletion in the shared confirmation strip.
	// CRITICAL for next agent:
	// 1) Keep labels short and page-aware so the command bar strip stays readable.
	// 2) Note/stamp/signature text can hint at which annotation is being removed without dumping long content.
	// 3) Do-not-break rule: always fall back to kind + page wording when optional text is missing.
	function getAnnotationDeleteSummary(annotation: PdfAnnotation): { titleLabel: string; description: string } {
		const kindLabel = annotation.kind === 'box'
			? 'box'
			: annotation.kind === 'ink'
				? 'ink stroke'
				: annotation.kind === 'note'
					? 'note'
					: annotation.kind === 'stamp'
						? 'stamp'
						: annotation.kind === 'signature'
							? 'signature annotation'
							: annotation.kind === 'underline'
								? 'underline'
								: annotation.kind === 'strikeout'
									? 'strikeout'
									: annotation.kind === 'redaction'
										? 'redaction box'
										: 'highlight';
		const trimmedText = typeof annotation.text === 'string' ? annotation.text.trim() : '';
		const previewText = trimmedText ? trimmedText.slice(0, 40) : '';
		const quotedPreview = previewText ? ` "${previewText}${trimmedText.length > previewText.length ? '…' : ''}"` : '';
		return {
			titleLabel: `${kindLabel} on page ${annotation.pageNumber}`,
			description: `Remove the ${kindLabel}${quotedPreview} from page ${annotation.pageNumber} in this PDF workspace.`
		};
	}

	// 🔍 SEARCH: "pdf annotation delete handler" - removes one local annotation by id from the current workspace state.
	// CRITICAL for next agent:
	// 1) Deletion must flow through the shared pending-action strip and then `applyAnnotationChange` so undo/redo stays accurate.
	// 2) Clearing the selected id when the deleted annotation was active keeps the toolbar state sane.
	// 3) Do-not-break rule: deleting an unknown id should be a silent no-op.
	function handleDeleteAnnotation(annotationId: string): void {
		if (!annotationId) return;
		const annotationToDelete = annotations.find((annotation) => annotation.id === annotationId);
		if (!annotationToDelete) return;
		const summary = getAnnotationDeleteSummary(annotationToDelete);
		queuePendingPdfAction({
			title: `Delete ${summary.titleLabel}?`,
			description: summary.description,
			applyLabel: 'Delete annotation',
			runner: async () => {
				applyAnnotationChange((current) => current.filter((annotation) => annotation.id !== annotationId));
				if (selectedAnnotationId === annotationId) {
					selectedAnnotationId = null;
				}
				showMessageToast({ message: `Deleted ${summary.titleLabel}` });
			}
		});
	}

	function areStringArraysEqual(left: string[] = [], right: string[] = []): boolean {
		if (left.length !== right.length) return false;
		return left.every((value, index) => value === right[index]);
	}

	function areFormFieldOptionsEqual(left: PdfPageFormField['options'], right: PdfPageFormField['options']): boolean {
		const normalizedLeft = left ?? [];
		const normalizedRight = right ?? [];
		if (normalizedLeft.length !== normalizedRight.length) return false;
		return normalizedLeft.every((option, index) => {
			const nextOption = normalizedRight[index];
			return option?.label === nextOption?.label && option?.value === nextOption?.value;
		});
	}

	function arePdfWorkspaceFormValuesEqual(
		left: PdfWorkspaceFormValue | undefined,
		right: PdfWorkspaceFormValue | undefined
	): boolean {
		if (Array.isArray(left) || Array.isArray(right)) {
			if (!Array.isArray(left) || !Array.isArray(right)) return false;
			return areStringArraysEqual(left, right);
		}
		return left === right;
	}

	// 🔍 SEARCH: "pdf form field equality guard" - prevents repeated PdfCanvas field callbacks from rewriting equivalent workspace state and triggering effect loops.
	// CRITICAL for next agent:
	// 1) `PdfCanvas` can resend the same extracted field set after parent rerenders; these guards must treat structurally equal payloads as no-ops.
	// 2) Compare option/value arrays by content, not reference, or identical pdf.js field snapshots will still look "changed".
	// 3) Do-not-break rule: keep equality conservative and field-shape based so real PDF widget changes still propagate immediately.
	function arePdfFormFieldsEqual(left: PdfPageFormField[], right: PdfPageFormField[]): boolean {
		if (left.length !== right.length) return false;
		return left.every((field, index) => {
			const nextField = right[index];
			if (!nextField) return false;
			return (
				field.id === nextField.id &&
				field.pageNumber === nextField.pageNumber &&
				field.name === nextField.name &&
				field.kind === nextField.kind &&
				field.x === nextField.x &&
				field.y === nextField.y &&
				field.width === nextField.width &&
				field.height === nextField.height &&
				arePdfWorkspaceFormValuesEqual(field.value, nextField.value) &&
				field.checked === nextField.checked &&
				field.buttonValue === nextField.buttonValue &&
				areFormFieldOptionsEqual(field.options, nextField.options) &&
				field.combo === nextField.combo &&
				field.multiSelect === nextField.multiSelect &&
				field.readOnly === nextField.readOnly &&
				field.required === nextField.required
			);
		});
	}

	function areFormValueMapsEqual(
		left: Record<string, PdfWorkspaceFormValue>,
		right: Record<string, PdfWorkspaceFormValue>
	): boolean {
		const leftKeys = Object.keys(left);
		const rightKeys = Object.keys(right);
		if (leftKeys.length !== rightKeys.length) return false;
		return leftKeys.every((key) => key in right && arePdfWorkspaceFormValuesEqual(left[key], right[key]));
	}

	// 🔍 SEARCH: "pdf workspace form sync llog" - one-shot parent-side trace for field/value sync to expose callback storms without instrumenting every child render.
	// CRITICAL for next agent:
	// 1) Keep this parent log focused on sync deltas only; the detailed load/render checkpoints live in `pdf-canvas.svelte`.
	// 2) Tag `T:PDF11` is temporary investigation logging and should be removed after the freeze is diagnosed/fixed.
	// 3) Do-not-break rule: this helper must stay fire-and-forget and never participate in reactive control flow.
	function logPdfWorkspaceFormSync(event: string, note: string, context: string = path): void {
		const normalizedContext = context.trim().replace(/\\/g, '/');
		const safeContext = normalizedContext ? (normalizedContext.length > 180 ? `…${normalizedContext.slice(-180)}` : normalizedContext) : 'pdf:none';
		llog('PW', event, safeContext, `T:PDF11 ${note}`.replace(/\s+/g, ' ').trim().slice(0, 240));
	}

	// 🔍 SEARCH: "pdf form workspace state" - keeps extracted PDF widget fields and current user-entered values in workspace state.
	// CRITICAL for next agent:
	// 1) Field geometry comes from PdfCanvas/pdf.js, but edited values live here so save/export can use a single source of truth.
	// 2) Default values should hydrate from the PDF once, then local edits win, including shared radio/text widgets and multi-select choice values.
	// 3) Do-not-break rule: unknown field ids must be pruned when a different PDF loads or stale values will leak across documents.
	function handleFormFieldsChange(nextFields: PdfPageFormField[]): void {
		const fieldsChanged = !arePdfFormFieldsEqual(formFields, nextFields);
		if (fieldsChanged) {
			formFields = nextFields;
		}
		const nextIds = new Set(nextFields.map((field) => field.id));
		const nextValues: Record<string, PdfWorkspaceFormValue> = {};
		for (const [fieldId, entryValue] of Object.entries(formValues)) {
			if (nextIds.has(fieldId)) {
				nextValues[fieldId] = entryValue;
			}
		}
		for (const field of nextFields) {
			if (field.id in nextValues) continue;
			nextValues[field.id] = getInitialFormFieldValue(field);
		}
		const valuesChanged = !areFormValueMapsEqual(formValues, nextValues);
		if (valuesChanged) {
			formValues = nextValues;
		}
		/* LLOG-T:PDF11:start */
		// 🔍 SEARCH: "pdf FS llog no-op guard" - skip log when nothing changed to suppress duplicate PW|FS events with 0 writes
		if (fieldsChanged || valuesChanged) {
			logPdfWorkspaceFormSync(
				'FS',
				`nextFields=${nextFields.length} fieldWrites=${fieldsChanged ? 1 : 0} valueWrites=${valuesChanged ? 1 : 0} currentFields=${formFields.length} currentValues=${Object.keys(formValues).length}`
			);
		}
		/* LLOG-T:PDF11:end */
	}

	// 🔍 SEARCH: "pdf form value sync" - keeps repeated widgets and radio groups mirrored by logical field name inside workspace state.
	// CRITICAL for next agent:
	// 1) Multiple widgets can share one AcroForm field name, so local state must sync siblings by logical field name.
	// 2) Radio widgets store the selected export value as a string on each sibling widget id, and multi-select widgets keep string arrays intact.
	// 3) Do-not-break rule: unknown ids must still update directly so delayed canvas events do not get dropped.
	function handleFormValueChange(fieldId: string, value: PdfWorkspaceFormValue): void {
		const targetField = formFields.find((field) => field.id === fieldId);
		if (!targetField) {
			formValues = {
				...formValues,
				[fieldId]: value
			};
			return;
		}

		const relatedFieldIds = formFields
			.filter((field) => field.name === targetField.name && field.kind === targetField.kind)
			.map((field) => field.id);
		if (relatedFieldIds.length <= 1 || targetField.kind === 'signature') {
			formValues = {
				...formValues,
				[fieldId]: value
			};
			return;
		}

		const nextValues = { ...formValues };
		for (const relatedFieldId of relatedFieldIds) {
			nextValues[relatedFieldId] = value;
		}
		formValues = nextValues;
	}

	// 🔍 SEARCH: "pdf form export inputs" - collapses workspace field state into one save payload per logical AcroForm field name.
	// CRITICAL for next agent:
	// 1) Multiple widgets can point to the same field name, so export payloads must be deduplicated by logical field name.
	// 2) Radio and single-choice fields export one selected value string, while multi-select choice fields export string arrays; signature widgets stay out of form-fill export.
	// 3) Do-not-break rule: keep read-only fields out of the payload or save-filled-copy can overwrite protected widgets.
	function buildFormFieldInputs(): PdfFormFieldValueInput[] {
		const fieldsByName = new Map<string, PdfFormFieldValueInput>();
		for (const field of formFields) {
			if (field.readOnly || field.kind === 'signature') continue;
			const currentValue = formValues[field.id];
			fieldsByName.set(field.name, {
				name: field.name,
				pageNumber: field.pageNumber,
				kind: field.kind,
				value:
					field.kind === 'checkbox' || (field.kind === 'choice' && field.multiSelect)
						? undefined
						: String(currentValue ?? (Array.isArray(field.value) ? field.value[0] ?? '' : field.value ?? '')),
				values:
					field.kind === 'choice' && field.multiSelect
						? Array.isArray(currentValue)
							? currentValue.filter((entry): entry is string => typeof entry === 'string')
							: Array.isArray(field.value)
								? field.value
								: []
						: undefined,
				checked: field.kind === 'checkbox' ? Boolean(currentValue ?? field.checked) : undefined
			});
		}
		return Array.from(fieldsByName.values());
	}

	function getEditableFillFormFields(): PdfPageFormField[] {
		return formFields.filter((field) => !field.readOnly && field.kind !== 'signature');
	}

	function getSignableSignatureField(pageNumber: number = selectedPage): PdfPageFormField | null {
		return (
			formFields.find(
				(field) => field.kind === 'signature' && !field.readOnly && field.pageNumber === pageNumber
			) ?? null
		);
	}

	// 🔍 SEARCH: "pdf signature field action" - routes visible PDF signature widgets into the existing non-cryptographic sign/export flow using the field bounds.
	// CRITICAL for next agent:
	// 1) This remains a derived-file sign/export action, not certificate-based form signing.
	// 2) The widget's normalized rect is passed through so the signature stamp lands on the intended field instead of the default page corner.
	// 3) Do-not-break rule: signature widgets must stay out of `saveFilledFormCopy()` so plain form fill and sign/export remain separate flows.
	async function handleSignatureFieldRequest(field: PdfPageFormField): Promise<void> {
		if (field.kind !== 'signature') return;
		const destPath = (await pickSavePdfPath(path, defaultDerivedPdfName(path, `signed-p${field.pageNumber}`)).catch(() => null))?.trim();
		if (!destPath) return;
		const signatureLabel = `Signed with filesUp · ${new Date().toISOString().slice(0, 10)}`;

		await runWorkspaceMutation(async () => {
			const result = await pdfExportSignatureStamp(path, field.pageNumber, signatureLabel, destPath, {
				x: field.x,
				y: field.y,
				width: field.width,
				height: field.height
			});
			showMessageToast({ message: `Signed field ${field.name} → ${result.output_path}` });
		}, `Signed field ${field.name}`);
	}

	// 🔍 SEARCH: "pdf contextual action chips" - prioritizes the most relevant PDF actions based on the analyzed document content and available form fields.
	// CRITICAL for next agent:
	// 1) Keep chips additive and conservative; they should suggest likely jobs, not hide core actions completely.
	// 2) OCR chips appear only when scanned pages are detected, while form save appears only when editable fields exist.
	// 3) Do-not-break rule: dedupe chip labels at the end so analysis overlaps never render duplicate buttons.
	function hasOrganizerPageSelection(): boolean {
		return normalizePageNumbers(organizerSelectedPages).length > 0;
	}

	// 🔍 SEARCH: "pdf scoped action chip labels" - lightweight helper for turning organizer selection into current-page vs selected-page chip commands.
	// CRITICAL for next agent:
	// 1) Chips should mirror real command phrases so clicking a suggestion is the same as typing it.
	// 2) Organizer multi-select wins over current-page focus whenever it is active.
	// 3) Do-not-break rule: keep this helper label-only so command routing logic stays centralized in `handleCommand` / `parseSmartPdfCommand`.
	function getSelectionAwareCommandLabel(selectedLabel: string, currentLabel: string): string {
		return hasOrganizerPageSelection() ? selectedLabel : currentLabel;
	}

	function getCommandBarActionChips(): string[] {
		const hasPageSelection = hasOrganizerPageSelection();
		const selectedPageCount = normalizePageNumbers(organizerSelectedPages).length;
		const compareChangedPages = getPdfCompareChangedPages();
		const compareExtractablePages = getPdfCompareExtractablePageNumbers();
		const compareTextPages = getPdfCompareTextPageNumbers();
		const compareStructuredPages = getPdfCompareStructuredPageNumbers();
		const compareScannedPages = getPdfCompareScannedPageNumbers();
		const chips = ['Organize', 'Redact', 'Lock copy'];
		chips.unshift(getResolvedComparisonCandidatePath() ? 'Compare other panel' : 'Compare PDF');
		if (pdfCompareResult) {
			chips.push('Clear compare');
			if (pdfCompareResult.targetOnlyPages > 0 && compareChangedPages.length > 1) {
				// 🔍 SEARCH: "pdf compare page action chips" - keeps all-changed compare-page navigation symmetric with the command parser for review-only compared pages.
				// CRITICAL for next agent:
				// 1) These labels must stay identical to real command phrases so clicking a chip and typing the command route through the same handler.
				// 2) First/last compare-page chips only appear when there is more than one changed compare page to review.
				// 3) Do-not-break rule: this block is for all changed compare pages, not the narrower current-PDF change-review sequence.
				chips.push('Jump first compare page', 'Jump last compare page', 'Previous compare page', 'Next compare page');
			}
			if (getFirstPdfComparePage()) {
				chips.push('Jump first change');
				if (getPdfCompareExtractablePageNumbers().length > 1) {
					chips.push('Jump last change', 'Previous change', 'Next change');
				}
			}
			if (compareExtractablePages.length > 0) {
				chips.push('Select changed pages');
				chips.push('Extract changed pages');
				chips.push('Convert changed pages');
				if (compareTextPages.length > 0) {
					chips.push('Select text changed pages');
					chips.push('Extract text changed pages');
				}
				if (compareStructuredPages.length > 0) {
					chips.push('Select structured changed pages');
					chips.push('Extract JSON changed pages', 'Export CSV changed pages');
				}
				if (compareScannedPages.length > 0) {
					chips.push('Select scanned changed pages');
					chips.push('OCR changed pages');
					chips.push('Save OCR changed copy');
				}
			}
		}
		if (pdfAnalysis.textPages.length > 0 || formFields.length > 0) {
			chips.push(
				'Extract JSON',
				'Export CSV',
				getSelectionAwareCommandLabel('Extract JSON selected', 'Extract JSON current page'),
				getSelectionAwareCommandLabel('Export CSV selected', 'Export CSV current page')
			);
		}
		if (getRedactionAnnotations().length > 0 && pdfAnalysis.textPages.length > 0) {
			chips.push('Save native redacted copy');
		}
		if (getRedactionAnnotations().length > 0) {
			chips.push('Save redacted copy');
		}
		if (pdfAnalysis.blankPages.length > 0) {
			chips.push('Delete blank pages');
			if (hasPageSelection) {
				chips.push('Delete blank selected pages');
			}
		}
		if (pdfAnalysis.scannedPages.length > 0) {
			chips.push(
				'Save OCR copy',
				getSelectionAwareCommandLabel('Save OCR selected copy', 'Save OCR page copy'),
				'OCR',
				getSelectionAwareCommandLabel('OCR selected pages', 'OCR current page')
			);
		}
		if (pdfAnalysis.textPages.length > 0) {
			chips.push('Extract text', getSelectionAwareCommandLabel('Extract text selected', 'Extract text current page'));
		}
		if (pdfCompareResult) {
			if (currentPageIsCompareExtractable()) {
				chips.push('Select current page', 'Extract current page', 'Convert current page');
			}
			if (currentPageIsCompareExtractable() && currentPageHasExtractableText()) {
				chips.push('Extract text current page');
			}
			if (currentPageIsCompareExtractable() && currentPageSupportsStructuredExtraction()) {
				chips.push('Extract JSON current page', 'Export CSV current page');
			}
			if (currentPageIsCompareExtractable() && currentPageIsScanned()) {
				chips.push('OCR current page', 'Save OCR page copy');
			}
		}
		if (getEditableFillFormFields().length > 0) {
			chips.push('Save filled');
		}
		if (pageCount > 0) {
			chips.push(
				getSelectionAwareCommandLabel('Rotate selected pages', 'Rotate current page'),
				getSelectionAwareCommandLabel('Split selected pages', 'Split current page'),
				getSelectionAwareCommandLabel('Convert selected pages', 'Convert current page'),
				getSelectionAwareCommandLabel('Delete selected pages', 'Delete current page')
			);
		}
		if (pageCount > 1) {
			if (selectedPageCount < pageCount) {
				chips.push('Select all pages');
			}
			if (hasPageSelection) {
				chips.push('Clear selection');
			}
		}
		chips.push('Save copy', 'Highlight', 'Sign', 'Convert', 'Compress', 'Merge', 'Insert');
		if (!isAnalyzingPdf && pdfAnalysis.textPages.length === 0 && pdfAnalysis.scannedPages.length === 0) {
			chips.push('Extract');
		}
		return chips.filter((chip, index, source) => source.indexOf(chip) === index);
	}

	function handleUpdateAnnotation(
		annotationId: string,
		updates: Partial<Omit<PdfAnnotation, 'id' | 'pageNumber'>>
	): void {
		applyAnnotationChange((current) => current.map((annotation) =>
			annotation.id === annotationId
				? {
					...annotation,
					...updates,
					text:
						annotation.kind === 'note' || updates.kind === 'note'
						? typeof updates.text === 'string'
							? updates.text
							: annotation.text ?? 'Note'
						: annotation.kind === 'stamp' || updates.kind === 'stamp'
							? typeof updates.text === 'string'
								? updates.text
								: annotation.text ?? 'APPROVED'
							: annotation.kind === 'signature' || updates.kind === 'signature'
								? typeof updates.text === 'string'
									? updates.text
									: annotation.text ?? 'Signed'
								: updates.text ?? annotation.text
				}
				: annotation
		));
	}

	function clearAnnotations(): void {
		if (annotations.length === 0) {
			showMessageToast({ message: 'No annotations to clear' });
			return;
		}
		const annotationCount = annotations.length;
		queuePendingPdfAction({
			title: `Clear ${annotationCount} annotation${annotationCount === 1 ? '' : 's'}?`,
			description: 'Remove the current local annotations from this PDF workspace.',
			applyLabel: 'Apply',
			runner: async () => {
				applyAnnotationChange(() => []);
				selectedAnnotationId = null;
				showMessageToast({ message: 'Annotations cleared' });
			}
		});
	}

	function remapAnnotationsAfterDelete(deletedPage: number): void {
		resetAnnotationHistory();
		annotations = annotations
			.filter((annotation) => annotation.pageNumber !== deletedPage)
			.map((annotation) =>
				annotation.pageNumber > deletedPage
					? { ...annotation, pageNumber: annotation.pageNumber - 1 }
					: annotation
			);
	}

	function remapAnnotationsAfterSwap(pageA: number, pageB: number): void {
		resetAnnotationHistory();
		annotations = annotations.map((annotation) => {
			if (annotation.pageNumber === pageA) return { ...annotation, pageNumber: pageB };
			if (annotation.pageNumber === pageB) return { ...annotation, pageNumber: pageA };
			return annotation;
		});
	}

	// 🔍 SEARCH: "pdf annotation move remap" - keeps local annotation page numbers aligned after arbitrary organizer drag reorder.
	// CRITICAL for next agent:
	// 1) The moved page keeps its annotations while pages in the crossed range shift by ±1.
	// 2) This only remaps local workspace annotations; persisted PDF content is handled by backend reorder.
	// 3) Do-not-break rule: reset annotation history because old snapshots would point at stale page numbers after reorder.
	function remapAnnotationsAfterMove(fromPage: number, toPage: number): void {
		if (fromPage === toPage) return;
		resetAnnotationHistory();
		annotations = annotations.map((annotation) => {
			if (annotation.pageNumber === fromPage) {
				return { ...annotation, pageNumber: toPage };
			}
			if (fromPage < toPage && annotation.pageNumber > fromPage && annotation.pageNumber <= toPage) {
				return { ...annotation, pageNumber: annotation.pageNumber - 1 };
			}
			if (fromPage > toPage && annotation.pageNumber >= toPage && annotation.pageNumber < fromPage) {
				return { ...annotation, pageNumber: annotation.pageNumber + 1 };
			}
			return annotation;
		});
	}

	// 🔍 SEARCH: "pdf organizer selection" - workspace-owned organizer multi-page selection used for batch page mutations
	// CRITICAL for next agent:
	// 1) Keep organizer batch selection separate from the viewer's single selectedPage focus.
	// 2) All stored page numbers must stay unique, sorted, and 1-based.
	// 3) Do-not-break rule: when batch selection is empty, destructive actions must fall back to the current focused page only.
	function normalizePageNumbers(pageNumbers: number[]): number[] {
		return pageNumbers
			.filter((pageNumber, index, source) => source.indexOf(pageNumber) === index)
			.filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber >= 1 && pageNumber <= pageCount)
			.sort((left, right) => left - right);
	}

	function parsePageNumbersFromFragment(fragment?: string | null): number[] {
		if (!fragment) return [];
		const normalizedFragment = fragment
			.toLowerCase()
			.replace(/\b(?:page|pages|pg|p)\b/g, ' ')
			.replace(/\b(?:and|&|plus)\b/g, ',')
			.replace(/\b(?:through|thru|to)\b/g, '-')
			.replace(/[^\d,\-\s]/g, ' ');
		const pageNumbers: number[] = [];
		const matcher = /(\d+)\s*-\s*(\d+)|(\d+)/g;
		for (const match of normalizedFragment.matchAll(matcher)) {
			if (match[1] && match[2]) {
				const start = Number.parseInt(match[1], 10);
				const end = Number.parseInt(match[2], 10);
				if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
				const low = Math.min(start, end);
				const high = Math.max(start, end);
				for (let pageNumber = low; pageNumber <= high; pageNumber += 1) {
					pageNumbers.push(pageNumber);
				}
				continue;
			}
			const value = Number.parseInt(match[3] ?? '', 10);
			if (Number.isFinite(value)) {
				pageNumbers.push(value);
			}
		}
		return normalizePageNumbers(pageNumbers);
	}

	function parsePageNumbersOrScope(fragment?: string | null, scopeSource?: string): number[] | undefined {
		const pageNumbers = parsePageNumbersFromFragment(fragment);
		if (pageNumbers.length > 0) return pageNumbers;
		const normalizedScope = `${scopeSource ?? ''} ${fragment ?? ''}`.trim();
		if (!normalizedScope) return [];
		if (/\bselected\b/.test(normalizedScope)) {
			return getBatchPageSelection();
		}
		if (/\b(?:current|this)\s+page\b/.test(normalizedScope)) {
			return pageCount > 0 ? [selectedPage] : [];
		}
		if (/\b(?:changed|different)\s+pages?\b/.test(normalizedScope) || /\bcompare(?:d)?\s+changes?\b/.test(normalizedScope)) {
			const normalizedSource = (scopeSource ?? '').toLowerCase();
			if (/\b(?:structured|json|csv|invoice|form|table|line\s+items?)\b/.test(normalizedSource)) {
				return getPdfCompareStructuredPageNumbers();
			}
			if (/\b(?:ocr|searchable)\b/.test(normalizedSource)) {
				return getPdfCompareScannedPageNumbers();
			}
			if (/\btext\b/.test(normalizedSource)) {
				return getPdfCompareTextPageNumbers();
			}
			return getPdfCompareExtractablePageNumbers();
		}
		if (/\b(?:all|whole|entire)\b/.test(normalizedScope) || /\bthis\s+(?:pdf|document)\b/.test(normalizedScope)) {
			return undefined;
		}
		return [];
	}

	// 🔍 SEARCH: "pdf smart command parser" - lightweight rule-based intent parser that maps natural language PDF jobs onto existing workspace actions.
	// CRITICAL for next agent:
	// 1) Keep this parser conservative and only route commands that map cleanly to existing PDF actions.
	// 2) Multi-page parsing should normalize into the same 1-based page-number arrays used everywhere else in the workspace.
	// 3) Do-not-break rule: return `null` for uncertain phrases so the exact command router and parent command flow still work.
	function parseSmartPdfCommand(command: string): SmartPdfCommand | null {
		if (!command) return null;

		const structuredJsonMatch = command.match(
			/^(?:extract|export|save)\s+(?:structured\s+)?(?:data|json|invoice(?:s)?|form(?:s)?|table(?:s)?)\s*(?:as\s+json)?(?:\s+(?:from|for|on|in)?\s*(selected|current\s+page|this\s+page|changed(?:\s+pages?)?|different\s+pages?|all|whole|entire|pages?\s+.+))?$/
		);
		if (structuredJsonMatch || /^extract\s+structured\s+data$/.test(command)) {
			const scopedPages = structuredJsonMatch?.[1]
				? parsePageNumbersOrScope(structuredJsonMatch[1], command)
				: undefined;
			if (structuredJsonMatch?.[1] && Array.isArray(scopedPages) && scopedPages.length === 0) {
				return null;
			}
			return scopedPages && scopedPages.length > 0
				? { kind: 'extract-structured-json', pageNumbers: scopedPages }
				: { kind: 'extract-structured-json' };
		}

		const structuredCsvMatch = command.match(
			/^(?:extract|export|save)\s+(?:structured\s+)?(?:csv|invoice(?:s)?|table(?:s)?|line\s+items?)\s*(?:as\s+csv)?(?:\s+(?:from|for|on|in)?\s*(selected|current\s+page|this\s+page|changed(?:\s+pages?)?|different\s+pages?|all|whole|entire|pages?\s+.+))?$/
		);
		if (structuredCsvMatch) {
			const scopedPages = structuredCsvMatch[1]
				? parsePageNumbersOrScope(structuredCsvMatch[1], command)
				: undefined;
			if (structuredCsvMatch[1] && Array.isArray(scopedPages) && scopedPages.length === 0) {
				return null;
			}
			return scopedPages && scopedPages.length > 0
				? { kind: 'extract-structured-csv', pageNumbers: scopedPages }
				: { kind: 'extract-structured-csv' };
		}

		if (
			/^(?:compare|diff)(?:\s+(?:this|current))?\s*(?:pdf|document)?(?:\s+with\s+(?:another|picked)\s+(?:pdf|document|file))?$/.test(command)
		) {
			return { kind: 'compare-pdf', forcePicker: true };
		}

		if (
			/^(?:compare|diff)(?:\s+(?:this|current))?\s*(?:pdf|document)?(?:\s+with\s+(?:the\s+)?)?(?:other\s+panel|other\s+pdf|selected\s+pdf|pdf)?$/.test(command)
		) {
			return { kind: 'compare-pdf' };
		}

		if (/^(?:make|compress|shrink|reduce)\b.*(?:smaller|file size|size|lighter|under\s+\d+\s*(?:kb|mb|gb)|pdf|document)/.test(command)) {
			return { kind: 'compress' };
		}

		if (/^(?:save|make|create)\b.*\b(?:copy|duplicate)\b(?:.*\bpdf\b)?$/.test(command) && !/\b(?:ocr|searchable|redacted?|redactions?)\b/.test(command)) {
			return { kind: 'save-copy' };
		}

		if (
			/^(?:save|make|create|export)\b.*\b(?:protected|locked|password(?:-protected)?)\b.*\b(?:copy|pdf)\b$/.test(command) ||
			/^(?:lock|protect|password-protect)\b(?:\s+(?:this|the))?\s*(?:copy|pdf|document)?$/.test(command)
		) {
			return { kind: 'save-protected-copy' };
		}

		if (
			/^(?:save|export|apply|make|create)\b.*\b(?:native|object(?:-level)?|text-aware)\b.*\b(?:redacted|redactions?)\b.*\b(?:copy|pdf)?$/.test(command) ||
			/^(?:save|export|apply|make|create)\b.*\b(?:redacted|redactions?)\b.*\b(?:native|object(?:-level)?|text-aware)\b.*\b(?:copy|pdf)?$/.test(command)
		) {
			return { kind: 'save-native-redacted-copy' };
		}

		if (/^(?:save|export|apply|make|create)\b.*\b(?:redacted|redactions?)\b.*\b(?:copy|pdf)?$/.test(command)) {
			return { kind: 'save-redacted-copy' };
		}

		if (/^make\s+(?:this\s+)?searchable(?:\s+pdf)?$/.test(command)) {
			return { kind: 'ocr-copy' };
		}

		const deleteBlankMatch = command.match(/^(?:delete|remove|clean)\s+blank\s+pages?(?:\s+(.+))?$/);
		if (deleteBlankMatch) {
			const pageNumbers = parsePageNumbersOrScope(deleteBlankMatch[1], command);
			return pageNumbers && pageNumbers.length > 0 ? { kind: 'delete-blank', pageNumbers } : { kind: 'delete-blank' };
		}

		const deleteScopedPagesMatch = command.match(/^(?:delete|remove)\s+(selected\s+pages?|current\s+page|this\s+page)$/);
		if (deleteScopedPagesMatch) {
			const pageNumbers = parsePageNumbersOrScope(deleteScopedPagesMatch[1], command);
			if (pageNumbers && pageNumbers.length > 0) {
				return { kind: 'delete-pages', pageNumbers };
			}
			return null;
		}

		const deletePagesMatch = command.match(/^(?:delete|remove)\s+pages?\s+(.+)$/);
		if (deletePagesMatch) {
			const pageNumbers = parsePageNumbersFromFragment(deletePagesMatch[1]);
			if (pageNumbers.length > 0) return { kind: 'delete-pages', pageNumbers };
		}

		const extractTextMatch = command.match(/^(?:extract|save|export)\s+text(?:\s+from)?\s+(?:pages?\s+)?(.+)$/);
		if (extractTextMatch) {
			const pageNumbers = parsePageNumbersOrScope(extractTextMatch[1], command);
			return pageNumbers && pageNumbers.length > 0 ? { kind: 'extract-text', pageNumbers } : { kind: 'extract-text' };
		}

		const extractPagesMatch = command.match(/^(?:extract)\s+pages?\s+(.+)$/);
		if (extractPagesMatch) {
			const pageNumbers = parsePageNumbersFromFragment(extractPagesMatch[1]);
			if (pageNumbers.length > 0) return { kind: 'extract-pages', pageNumbers };
		}

		const extractScopedPagesMatch = command.match(/^(?:extract)\s+(selected\s+pages?|current\s+page|this\s+page|changed\s+pages?|different\s+pages?|compare(?:d)?\s+changes?)$/);
		if (extractScopedPagesMatch) {
			const pageNumbers = parsePageNumbersOrScope(extractScopedPagesMatch[1], command);
			if (pageNumbers && pageNumbers.length > 0) {
				return { kind: 'extract-pages', pageNumbers };
			}
			return null;
		}

		const rotatePagesMatch = command.match(/^(?:rotate)\s+pages?\s+(.+)$/);
		if (rotatePagesMatch) {
			const pageNumbers = parsePageNumbersFromFragment(rotatePagesMatch[1]);
			if (pageNumbers.length > 0) return { kind: 'rotate-pages', pageNumbers };
		}

		const rotateScopedPagesMatch = command.match(/^(?:rotate)\s+(selected\s+pages?|current\s+page|this\s+page)$/);
		if (rotateScopedPagesMatch) {
			const pageNumbers = parsePageNumbersOrScope(rotateScopedPagesMatch[1], command);
			if (pageNumbers && pageNumbers.length > 0) {
				return { kind: 'rotate-pages', pageNumbers };
			}
			return null;
		}

		const ocrCopyPagesMatch = command.match(/^(?:save|make|create)\b.*\b(?:searchable|ocr)\b.*\b(?:copy|pdf)\b(?:.*?pages?\s+(.+))?$/);
		if (ocrCopyPagesMatch) {
			const pageNumbers = parsePageNumbersOrScope(ocrCopyPagesMatch[1], command);
			return pageNumbers && pageNumbers.length > 0 ? { kind: 'ocr-copy', pageNumbers } : { kind: 'ocr-copy' };
		}

		const ocrPagesMatch = command.match(/^(?:ocr)\s+(?:pages?\s+)?(.+)$/);
		if (ocrPagesMatch && !command.includes('copy')) {
			const pageNumbers = parsePageNumbersOrScope(ocrPagesMatch[1], command);
			return pageNumbers && pageNumbers.length > 0 ? { kind: 'ocr-text', pageNumbers } : { kind: 'ocr-text' };
		}

		const convertPngMatch = command.match(/^(?:convert|export)\s+pages?\s+(.+?)\s+(?:to|as)\s+png$/);
		if (convertPngMatch) {
			const pageNumbers = parsePageNumbersOrScope(convertPngMatch[1], command);
			if (pageNumbers && pageNumbers.length > 0) return { kind: 'convert-png', pageNumbers };
			if (pageNumbers === undefined) return { kind: 'convert-png' };
			return null;
		}

		const convertScopedPngMatch = command.match(/^(?:convert|export)\s+(selected\s+pages?|current\s+page|this\s+page)\s+(?:to|as)\s+png$/);
		if (convertScopedPngMatch) {
			const pageNumbers = parsePageNumbersOrScope(convertScopedPngMatch[1], command);
			if (pageNumbers && pageNumbers.length > 0) return { kind: 'convert-png', pageNumbers };
			return null;
		}

		if (/^split(?:\s+(?:this|pdf|document))?\s+into\s+one\s+file\s+per\s+page$/.test(command) || /^split\s+each\s+page$/.test(command)) {
			return { kind: 'split-pages', everyPage: true };
		}

		const splitPagesMatch = command.match(/^split\s+pages?\s+(.+)$/);
		if (splitPagesMatch) {
			const pageNumbers = parsePageNumbersFromFragment(splitPagesMatch[1]);
			if (pageNumbers.length > 0) return { kind: 'split-pages', pageNumbers };
		}

		const splitScopedPagesMatch = command.match(/^split\s+(selected\s+pages?|current\s+page|this\s+page)$/);
		if (splitScopedPagesMatch) {
			const pageNumbers = parsePageNumbersOrScope(splitScopedPagesMatch[1], command);
			if (pageNumbers && pageNumbers.length > 0) {
				return { kind: 'split-pages', pageNumbers };
			}
			return null;
		}

		return null;
	}

	function getBatchPageSelection(): number[] {
		const normalizedSelection = normalizePageNumbers(organizerSelectedPages);
		if (normalizedSelection.length > 0) {
			return normalizedSelection;
		}
		return pageCount > 0 ? [selectedPage] : [];
	}

	function handleOrganizerSelectPage(pageNumber: number): void {
		selectedPage = pageNumber;
	}

	function handleOrganizerTogglePageSelection(pageNumber: number): void {
		const hasPage = organizerSelectedPages.includes(pageNumber);
		organizerSelectedPages = hasPage
			? organizerSelectedPages.filter((candidate) => candidate !== pageNumber)
			: normalizePageNumbers([...organizerSelectedPages, pageNumber]);
		selectedPage = pageNumber;
	}

	function handleOrganizerSelectAllPages(): void {
		organizerSelectedPages = Array.from({ length: Math.max(0, pageCount) }, (_, index) => index + 1);
		if (pageCount > 0) {
			selectedPage = organizerSelectedPages[0] ?? 1;
		}
	}

	function handleOrganizerClearSelection(): void {
		organizerSelectedPages = [];
	}

	// 🔍 SEARCH: "pdf organizer selection commands" - command-bar helpers for quickly promoting all pages into organizer selection or clearing the current organizer batch.
	// CRITICAL for next agent:
	// 1) These helpers should keep selection actions lightweight and UI-only; they never mutate the PDF.
	// 2) Command-driven selection should switch into organizer mode so the resulting batch is immediately visible.
	// 3) Do-not-break rule: empty/unchanged selection states need friendly toasts instead of silent no-ops.
	function selectAllPagesForOrganize(sourceLabel = 'command bar'): void {
		if (pageCount <= 0) {
			showMessageToast({ message: 'No pages available to select' });
			return;
		}
		annotationTool = 'none';
		activeMode = 'organize';
		handleOrganizerSelectAllPages();
		showMessageToast({ message: `Selected all ${pageCount} pages from ${sourceLabel}` });
	}

	function clearOrganizerSelectionFromCommand(sourceLabel = 'command bar'): void {
		if (normalizePageNumbers(organizerSelectedPages).length === 0) {
			showMessageToast({ message: 'No organizer page selection to clear' });
			return;
		}
		annotationTool = 'none';
		activeMode = 'organize';
		handleOrganizerClearSelection();
		showMessageToast({ message: `Cleared page selection from ${sourceLabel}` });
	}

	// 🔍 SEARCH: "pdf organizer page-number selection" - command-bar helper for turning typed page numbers into the active organizer batch.
	// CRITICAL for next agent:
	// 1) This is selection-only and should never mutate the PDF; it only prepares the next organizer batch.
	// 2) Page-number commands should normalize into the same unique sorted 1-based list used by the organizer panel.
	// 3) Do-not-break rule: invalid or empty page lists must fail with a toast instead of leaving stale selection behind.
	function selectPagesForOrganize(pageNumbers: number[], sourceLabel = 'command bar'): void {
		const normalizedPages = normalizePageNumbers(pageNumbers);
		if (normalizedPages.length === 0) {
			showMessageToast({ message: 'No valid pages available to select' });
			return;
		}
		annotationTool = 'none';
		activeMode = 'organize';
		selectedPage = normalizedPages[0] ?? selectedPage;
		organizerSelectedPages = normalizedPages;
		showMessageToast({ message: `Selected ${describePages(normalizedPages)} from ${sourceLabel}` });
	}

	function describePages(pageNumbers: number[]): string {
		if (pageNumbers.length === 0) return 'pages';
		if (pageNumbers.length <= 4) {
			return `page${pageNumbers.length === 1 ? '' : 's'} ${pageNumbers.join(', ')}`;
		}
		return `${pageNumbers.length} pages`;
	}

	function defaultDerivedPdfName(filePath: string, suffix: string): string {
		const fileName = filePath.split(/[/\\]/).pop() ?? 'document.pdf';
		const baseName = fileName.toLowerCase().endsWith('.pdf') ? fileName.slice(0, -4) : fileName;
		return `${baseName}.${suffix}.pdf`;
	}

	function defaultDerivedPageImageName(filePath: string, pageNumber: number): string {
		const fileName = filePath.split(/[/\\]/).pop() ?? 'document.pdf';
		const baseName = fileName.toLowerCase().endsWith('.pdf') ? fileName.slice(0, -4) : fileName;
		return `${baseName}.page-${pageNumber}.png`;
	}

	function defaultDerivedPageImagePath(filePath: string, pageNumber: number): string {
		const lastSeparatorIndex = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
		const fileName = defaultDerivedPageImageName(filePath, pageNumber);
		if (lastSeparatorIndex < 0) return fileName;
		return `${filePath.slice(0, lastSeparatorIndex + 1)}${fileName}`;
	}

	function defaultDerivedTextName(filePath: string, suffix: string): string {
		const fileName = filePath.split(/[/\\]/).pop() ?? 'document.pdf';
		const baseName = fileName.toLowerCase().endsWith('.pdf') ? fileName.slice(0, -4) : fileName;
		return `${baseName}.${suffix}.txt`;
	}

	function defaultDerivedDataName(filePath: string, suffix: string, extension: 'json' | 'csv'): string {
		const fileName = filePath.split(/[/\\]/).pop() ?? 'document.pdf';
		const baseName = fileName.toLowerCase().endsWith('.pdf') ? fileName.slice(0, -4) : fileName;
		return `${baseName}.${suffix}.${extension}`;
	}

	// 🔍 SEARCH: "pdf structured export naming" - derived structured JSON/CSV filename helper that reflects the selected page scope.
	// CRITICAL for next agent:
	// 1) Whole-document exports keep the plain `structured` suffix.
	// 2) Scoped exports should reflect the page range so users can tell partial exports apart on disk.
	// 3) Do-not-break rule: keep names deterministic from normalized page numbers, not transient UI labels.
	function defaultDerivedStructuredDataName(
		filePath: string,
		extension: 'json' | 'csv',
		pageNumbers?: number[]
	): string {
		const normalizedPages = normalizePageNumbers(pageNumbers ?? []);
		if (normalizedPages.length === 0 || normalizedPages.length >= Math.max(1, pageCount)) {
			return defaultDerivedDataName(filePath, 'structured', extension);
		}
		if (normalizedPages.length === 1) {
			return defaultDerivedDataName(filePath, `structured-p${normalizedPages[0]}`, extension);
		}
		return defaultDerivedDataName(
			filePath,
			`structured-p${normalizedPages[0]}-${normalizedPages[normalizedPages.length - 1]}`,
			extension
		);
	}

	function defaultDerivedSearchableOcrPdfName(filePath: string, pageNumbers?: number[]): string {
		const normalizedPages = normalizePageNumbers(pageNumbers ?? []);
		if (normalizedPages.length === 0 || normalizedPages.length >= Math.max(1, pageCount)) {
			return defaultDerivedPdfName(filePath, 'ocr-searchable');
		}
		if (normalizedPages.length === 1) {
			return defaultDerivedPdfName(filePath, `ocr-searchable-p${normalizedPages[0]}`);
		}
		return defaultDerivedPdfName(
			filePath,
			`ocr-searchable-p${normalizedPages[0]}-${normalizedPages[normalizedPages.length - 1]}`
		);
	}

	function defaultDerivedRedactedPdfName(filePath: string): string {
		return defaultDerivedPdfName(filePath, 'redacted');
	}

	function defaultDerivedNativeRedactedPdfName(filePath: string): string {
		return defaultDerivedPdfName(filePath, 'redacted-native');
	}

	function defaultDerivedProtectedPdfName(filePath: string): string {
		return defaultDerivedPdfName(filePath, 'protected');
	}

	function normalizeWorkspacePath(filePath: string): string {
		return filePath.replace(/\\/g, '/').toLowerCase();
	}

	function isPdfFilePath(filePath?: string | null): boolean {
		return typeof filePath === 'string' && /\.pdf$/i.test(filePath.trim());
	}

	function resolvePdfFileUrl(filePath: string): string {
		try {
			return convertFileSrc(filePath);
		} catch {
			const normalized = filePath.replace(/\\/g, '/');
			return `asset://localhost/${encodeURIComponent(normalized)}`;
		}
	}

	function getResolvedComparisonCandidatePath(): string | null {
		const candidatePath = typeof comparisonCandidatePath === 'string' ? comparisonCandidatePath.trim() : '';
		if (!candidatePath || !isPdfFilePath(candidatePath)) return null;
		if (normalizeWorkspacePath(candidatePath) === normalizeWorkspacePath(path)) return null;
		return candidatePath;
	}

	function normalizePdfCompareText(text: string): string {
		return text.replace(/\s+/g, ' ').trim().toLowerCase();
	}

	function buildCanvasCompareSignature(canvas: HTMLCanvasElement): string {
		const context = canvas.getContext('2d', { willReadFrequently: true });
		if (!context) return '';
		const { width, height } = canvas;
		if (width <= 0 || height <= 0) return '';
		const sampleSize = 20;
		const values: number[] = [];
		for (let row = 0; row < sampleSize; row += 1) {
			for (let column = 0; column < sampleSize; column += 1) {
				const sampleX = Math.min(width - 1, Math.floor(((column + 0.5) / sampleSize) * width));
				const sampleY = Math.min(height - 1, Math.floor(((row + 0.5) / sampleSize) * height));
				const [red = 255, green = 255, blue = 255] = context.getImageData(sampleX, sampleY, 1, 1).data;
				values.push((red + green + blue) / 3);
			}
		}
		const average = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
		return values.map((value) => (value < average ? '1' : '0')).join('');
	}

	async function buildPdfComparePageSnapshot(
		loadedPdf: Awaited<ReturnType<typeof loadPdfDocument>>,
		pageNumber: number
	): Promise<PdfComparePageSnapshot> {
		const page = await loadedPdf.document.getPage(pageNumber);
		try {
			const snapshot = await extractPdfPageTextSnapshot(page);
			const viewport = page.getViewport({ scale: 1 });
			const canvas = document.createElement('canvas');
			await renderPdfPage(page, canvas, 0.35);
			return {
				normalizedText: normalizePdfCompareText(snapshot.text),
				visualSignature: buildCanvasCompareSignature(canvas),
				sizeLabel: `${Math.round(viewport.width)}×${Math.round(viewport.height)}`,
				hasText: snapshot.text.trim().length > 0,
				textLength: snapshot.text.trim().length
			};
		} finally {
			page.cleanup();
		}
	}

	function buildPdfComparePageSummary(
		pageNumber: number,
		currentSnapshot: PdfComparePageSnapshot | null,
		targetSnapshot: PdfComparePageSnapshot | null
	): PdfComparePageSummary {
		if (!currentSnapshot) {
			return {
				pageNumber,
				status: 'target-only',
				reason: 'Only in compared PDF',
				currentHasText: false,
				targetHasText: targetSnapshot?.hasText ?? false,
				currentTextLength: 0,
				targetTextLength: targetSnapshot?.textLength ?? 0,
				currentSizeLabel: null,
				targetSizeLabel: targetSnapshot?.sizeLabel ?? null
			};
		}
		if (!targetSnapshot) {
			return {
				pageNumber,
				status: 'current-only',
				reason: 'Only in current PDF',
				currentHasText: currentSnapshot.hasText,
				targetHasText: false,
				currentTextLength: currentSnapshot.textLength,
				targetTextLength: 0,
				currentSizeLabel: currentSnapshot.sizeLabel,
				targetSizeLabel: null
			};
		}

		const sameSize = currentSnapshot.sizeLabel === targetSnapshot.sizeLabel;
		const sameText = currentSnapshot.normalizedText === targetSnapshot.normalizedText;
		const sameVisual = currentSnapshot.visualSignature === targetSnapshot.visualSignature;
		const samePage = sameSize && sameText && sameVisual;
		let reason = 'Same content';
		if (!samePage) {
			if (!sameSize) {
				reason = 'Page size changed';
			} else if (!sameText) {
				reason = 'Text changed';
			} else if (currentSnapshot.hasText || targetSnapshot.hasText) {
				reason = 'Visual content changed';
			} else {
				reason = 'Scanned page changed';
			}
		}

		return {
			pageNumber,
			status: samePage ? 'same' : 'different',
			reason,
			currentHasText: currentSnapshot.hasText,
			targetHasText: targetSnapshot.hasText,
			currentTextLength: currentSnapshot.textLength,
			targetTextLength: targetSnapshot.textLength,
			currentSizeLabel: currentSnapshot.sizeLabel,
			targetSizeLabel: targetSnapshot.sizeLabel
		};
	}

	// 🔍 SEARCH: "pdf compare analysis" - lightweight page-by-page PDF compare that prefers the other-panel target and falls back to a picked PDF.
	// CRITICAL for next agent:
	// 1) Compare is read-only and stays inside P3; it never mutates either PDF.
	// 2) Text, page size, and a low-scale visual signature are combined so both text PDFs and scanned pages can diverge meaningfully.
	// 3) Do-not-break rule: keep same-file targets filtered out or the compare strip becomes misleading noise.
	async function buildPdfCompareResult(targetPath: string, source: PdfCompareSource): Promise<PdfCompareResult> {
		const currentPdf = await loadPdfDocument(srcUrl);
		const targetPdf = await loadPdfDocument(resolvePdfFileUrl(targetPath));
		try {
			const currentPageCount = currentPdf.document.numPages;
			const targetPageCount = targetPdf.document.numPages;
			const totalPages = Math.max(currentPageCount, targetPageCount);
			const pages: PdfComparePageSummary[] = [];
			for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
				const [currentSnapshot, targetSnapshot] = await Promise.all([
					pageNumber <= currentPageCount
						? buildPdfComparePageSnapshot(currentPdf, pageNumber)
						: Promise.resolve(null),
					pageNumber <= targetPageCount
						? buildPdfComparePageSnapshot(targetPdf, pageNumber)
						: Promise.resolve(null)
				]);
				pages.push(buildPdfComparePageSummary(pageNumber, currentSnapshot, targetSnapshot));
			}

			return {
				targetPath,
				targetLabel: targetPath.split(/[\\/]/).pop() ?? targetPath,
				source,
				comparedAtLabel: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
				currentPageCount,
				targetPageCount,
				samePages: pages.filter((page) => page.status === 'same').length,
				differentPages: pages.filter((page) => page.status === 'different').length,
				currentOnlyPages: pages.filter((page) => page.status === 'current-only').length,
				targetOnlyPages: pages.filter((page) => page.status === 'target-only').length,
				pages
			};
		} finally {
			await Promise.all([currentPdf.destroy(), targetPdf.destroy()]);
		}
	}

	function clearPdfCompare(): void {
		pdfCompareResult = null;
		focusedComparePageNumber = null;
	}

	// 🔍 SEARCH: "pdf compare summary helpers" - compact helpers for surfacing the most important compare differences and next actions.
	// CRITICAL for next agent:
	// 1) Keep summaries concise and page-focused so compare stays a lightweight review strip, not a second report view.
	// 2) Prefer stable page-order output so repeated compare runs stay visually predictable.
	// 3) Do-not-break rule: when no compare result exists, every helper must collapse to empty output instead of throwing.
	function getPdfComparePagesByStatus(status: PdfComparePageStatus): PdfComparePageSummary[] {
		return pdfCompareResult?.pages.filter((page) => page.status === status) ?? [];
	}

	function getPdfCompareChangedPages(): PdfComparePageSummary[] {
		return pdfCompareResult?.pages.filter((page) => page.status !== 'same') ?? [];
	}

	// 🔍 SEARCH: "pdf compare changed-page scope" - current-PDF compare deltas that can safely feed extraction and command scopes.
	// CRITICAL for next agent:
	// 1) Only pages that exist in the current PDF can be extracted here, so compared-only additions must stay out.
	// 2) Keep the page list normalized and stable so compare chips, buttons, and command parsing agree.
	// 3) Do-not-break rule: when no compare result exists, this must collapse to an empty list instead of inventing scope.
	function getPdfCompareExtractablePageNumbers(): number[] {
		return normalizePageNumbers(
			(pdfCompareResult?.pages ?? [])
				.filter((page) => page.status === 'different' || page.status === 'current-only')
				.map((page) => page.pageNumber)
		);
	}

	// 🔍 SEARCH: "pdf compare scoped subsets" - compare-delta helpers for follow-up exports that should target only the changed current-PDF pages.
	// CRITICAL for next agent:
	// 1) These helpers keep compare follow-up chips honest by intersecting compare deltas with analyzed page categories.
	// 2) Current-PDF page order must stay normalized so compare buttons and typed commands resolve the same pages.
	// 3) Do-not-break rule: when compare is cleared, these helpers must collapse to empty arrays instead of falling back to current selection.
	function getPdfCompareScopedPageSubset(pageNumbers: number[]): number[] {
		const scopeSet = new Set(getPdfCompareExtractablePageNumbers());
		return normalizePageNumbers(pageNumbers.filter((pageNumber) => scopeSet.has(pageNumber)));
	}

	function getPdfCompareTextPageNumbers(): number[] {
		return getPdfCompareScopedPageSubset(pdfAnalysis.textPages);
	}

	function getPdfCompareStructuredPageNumbers(): number[] {
		return getPdfCompareScopedPageSubset([
			...pdfAnalysis.textPages,
			...formFields.map((field) => field.pageNumber)
		]);
	}

	function getPdfCompareScannedPageNumbers(): number[] {
		return getPdfCompareScopedPageSubset(pdfAnalysis.scannedPages);
	}

	// 🔍 SEARCH: "pdf compare current-page actions" - helper predicates that keep compare-strip current-page follow-up buttons aligned with the selected current PDF page.
	// CRITICAL for next agent:
	// 1) These helpers are page-local and should answer what the currently focused current-PDF page can actually do right now.
	// 2) Structured extraction on one page can come from embedded text or non-signature form widgets.
	// 3) Do-not-break rule: compared-only pages must never masquerade as current-page actions inside the compare strip.
	function currentPageHasExtractableText(): boolean {
		return pdfAnalysis.textPages.includes(selectedPage);
	}

	function currentPageIsCompareExtractable(): boolean {
		if ((pdfCompareResult?.pages.find((page) => page.pageNumber === focusedComparePageNumber) ?? null)?.status === 'target-only') {
			return false;
		}
		return getPdfCompareExtractablePageNumbers().includes(selectedPage);
	}

	function currentPageSupportsStructuredExtraction(): boolean {
		return currentPageHasExtractableText() || formFields.some((field) => field.pageNumber === selectedPage && field.kind !== 'signature');
	}

	function currentPageIsScanned(): boolean {
		return pdfAnalysis.scannedPages.includes(selectedPage);
	}

	function getFirstPdfComparePage(
		statuses: PdfComparePageStatus[] = ['different', 'current-only', 'target-only']
	): PdfComparePageSummary | null {
		return pdfCompareResult?.pages.find((page) => statuses.includes(page.status)) ?? null;
	}

	function jumpToFirstComparedChange(): void {
		const firstChangedPage = getFirstPdfComparePage(['different', 'current-only']);
		if (!firstChangedPage) {
			const firstComparedOnlyPage = getFirstPdfComparePage(['target-only']);
			showMessageToast({
				message: firstComparedOnlyPage
					? `Page ${firstComparedOnlyPage.pageNumber} exists only in the compared PDF`
					: 'No compared changes to review'
			});
			return;
		}
		jumpToComparedPage(firstChangedPage.pageNumber);
	}

	// 🔍 SEARCH: "pdf compare edge navigation" - quick jump helper for landing on the final current-PDF compare change from chips, commands, or the compare strip.
	// CRITICAL for next agent:
	// 1) This should only target reviewable current-PDF compare changes, never compared-only pages.
	// 2) Keep the same toast behavior style as `jumpToFirstComparedChange()` when no reviewable change exists.
	// 3) Do-not-break rule: the last-change jump must stay aligned with the same ordered diff sequence used by previous/next review navigation.
	function jumpToLastComparedChange(): void {
		const reviewablePages = getPdfCompareExtractablePageNumbers();
		const lastChangedPage = reviewablePages.at(-1);
		if (!lastChangedPage) {
			const firstComparedOnlyPage = getFirstPdfComparePage(['target-only']);
			showMessageToast({
				message: firstComparedOnlyPage
					? `Page ${firstComparedOnlyPage.pageNumber} exists only in the compared PDF`
					: 'No compared changes to review'
			});
			return;
		}
		jumpToComparedPage(lastChangedPage);
	}

	// 🔍 SEARCH: "pdf compare all-changes navigation" - lightweight review helpers for stepping across every changed compare page, including compared-only pages.
	// CRITICAL for next agent:
	// 1) This broader compare review path should include compared-only pages without pretending they can become current-PDF extraction targets.
	// 2) Current-PDF pages still reuse the normal compare-page focus path so canvas/organizer state stays aligned when possible.
	// 3) Do-not-break rule: if no compare changes exist, fail with a toast instead of manufacturing a bogus page focus.
	function jumpToFirstComparedPage(): void {
		const firstComparedPage = getFirstPdfComparePage();
		if (!firstComparedPage) {
			showMessageToast({ message: 'No compare pages to review' });
			return;
		}
		focusComparedPage(firstComparedPage.pageNumber);
	}

	function jumpToLastComparedPage(): void {
		const lastComparedPage = getPdfCompareChangedPages().at(-1);
		if (!lastComparedPage) {
			showMessageToast({ message: 'No compare pages to review' });
			return;
		}
		focusComparedPage(lastComparedPage.pageNumber);
	}

	function getAdjacentComparedPage(direction: -1 | 1): number | null {
		const changedPages = getPdfCompareChangedPages().map((page) => page.pageNumber);
		if (changedPages.length === 0) {
			return null;
		}
		const focusedPageNumber = getFocusedPdfComparePage()?.pageNumber ?? selectedPage;
		const orderedPages = direction > 0 ? changedPages : [...changedPages].reverse();
		const candidate = orderedPages.find((pageNumber) => direction > 0 ? pageNumber > focusedPageNumber : pageNumber < focusedPageNumber);
		return candidate ?? orderedPages[0] ?? null;
	}

	function jumpToAdjacentComparedPage(direction: -1 | 1): void {
		const targetPage = getAdjacentComparedPage(direction);
		if (!targetPage) {
			showMessageToast({ message: 'No compare pages to review' });
			return;
		}
		focusComparedPage(targetPage);
	}

	// 🔍 SEARCH: "pdf compare sequential navigation" - review helpers for walking the current-PDF changed pages without leaving the compare strip.
	// CRITICAL for next agent:
	// 1) This navigation should only target current-PDF compare deltas, never compared-only pages.
	// 2) Wraparound keeps review quick when users repeatedly step through a small changed-page set.
	// 3) Do-not-break rule: if no reviewable changed pages exist, fail with a toast instead of moving focus unpredictably.
	function getAdjacentComparedReviewPage(direction: -1 | 1): number | null {
		const reviewablePages = getPdfCompareExtractablePageNumbers();
		if (reviewablePages.length === 0) {
			return null;
		}
		const orderedPages = direction > 0 ? reviewablePages : [...reviewablePages].reverse();
		const candidate = orderedPages.find((pageNumber) => direction > 0 ? pageNumber > selectedPage : pageNumber < selectedPage);
		return candidate ?? orderedPages[0] ?? null;
	}

	function jumpToAdjacentComparedReviewPage(direction: -1 | 1): void {
		const targetPage = getAdjacentComparedReviewPage(direction);
		if (!targetPage) {
			showMessageToast({ message: 'No current-PDF compare changes to review' });
			return;
		}
		jumpToComparedPage(targetPage);
	}

	// 🔍 SEARCH: "pdf current page organizer handoff" - promotes the focused current page into organizer selection so follow-up batch actions can start from the page under review.
	// CRITICAL for next agent:
	// 1) This is selection-only; it should never mutate the PDF by itself.
	// 2) Keep the organizer handoff compact so compare review can turn into page actions without manual checkbox clicks.
	// 3) Do-not-break rule: if no current page exists yet, fail softly with a toast instead of leaving stale organizer selection behind.
	function selectCurrentPageForOrganize(sourceLabel = 'current page'): void {
		if (pageCount <= 0 || selectedPage < 1) {
			showMessageToast({ message: 'No current page available to select' });
			return;
		}
		annotationTool = 'none';
		activeMode = 'organize';
		organizerSelectedPages = [selectedPage];
		showMessageToast({ message: `Selected page ${selectedPage} from ${sourceLabel}` });
	}

	// 🔍 SEARCH: "pdf compare subset selection" - promotes compare subset pages into organizer selection so users can batch-act on only text/structured/scanned changed pages.
	// CRITICAL for next agent:
	// 1) This should reuse the same organizer-entry behavior as full compare selection.
	// 2) Empty subset selections need specific toasts so users know why a subset button did nothing.
	// 3) Do-not-break rule: keep subset selection current-PDF-only and preserve normalized page order.
	function selectComparedPageSubset(pageNumbers: number[], emptyMessage: string, sourceLabel: string): void {
		const normalizedPages = normalizePageNumbers(pageNumbers);
		if (normalizedPages.length === 0) {
			showMessageToast({ message: emptyMessage });
			return;
		}
		annotationTool = 'none';
		activeMode = 'organize';
		selectedPage = normalizedPages[0] ?? selectedPage;
		organizerSelectedPages = normalizedPages;
		showMessageToast({ message: `Selected ${describePages(normalizedPages)} from ${sourceLabel}` });
	}

	// 🔍 SEARCH: "pdf compare page selection" - promotes compare deltas into organizer selection so follow-up page actions can target only changed current-PDF pages.
	// CRITICAL for next agent:
	// 1) Only current-PDF pages should be selected here; compared-only additions are review-only, not organizer targets.
	// 2) Enter organizer mode automatically so batch page actions become immediately visible after compare.
	// 3) Do-not-break rule: when no extractable compared pages exist, exit with a toast instead of leaving stale organizer selection behind.
	function selectComparedPages(pageNumbers?: number[]): void {
		selectComparedPageSubset(
			pageNumbers ?? getPdfCompareExtractablePageNumbers(),
			'No current-PDF compare changes available to select',
			'compare'
		);
	}

	function selectComparedTextPages(): void {
		selectComparedPageSubset(
			getPdfCompareTextPageNumbers(),
			'No text-based current-PDF compare changes available to select',
			'compare text changes'
		);
	}

	function selectComparedStructuredPages(): void {
		selectComparedPageSubset(
			getPdfCompareStructuredPageNumbers(),
			'No structured current-PDF compare changes available to select',
			'compare structured changes'
		);
	}

	function selectComparedScannedPages(): void {
		selectComparedPageSubset(
			getPdfCompareScannedPageNumbers(),
			'No scanned current-PDF compare changes available to select',
			'compare scanned changes'
		);
	}

	function describePdfComparePages(pages: PdfComparePageSummary[], maxPages = 4): string {
		if (pages.length === 0) return '';
		const labels = pages.slice(0, maxPages).map((page) => `P${page.pageNumber}`);
		return pages.length <= maxPages ? labels.join(', ') : `${labels.join(', ')} +${pages.length - maxPages} more`;
	}

	function getPdfComparePrimaryChangeLabel(): string {
		const changedPages = getPdfComparePagesByStatus('different');
		if (changedPages.length === 0) return '';
		const counts = changedPages.reduce(
			(summary, page) => {
				const normalizedReason = page.reason.toLowerCase();
				if (normalizedReason.includes('text')) {
					summary.text += 1;
				} else if (normalizedReason.includes('size')) {
					summary.size += 1;
				} else if (normalizedReason.includes('visual')) {
					summary.visual += 1;
				} else if (normalizedReason.includes('scanned')) {
					summary.scan += 1;
				} else {
					summary.other += 1;
				}
				return summary;
			},
			{ text: 0, size: 0, visual: 0, scan: 0, other: 0 }
		);
		const primaryEntry = Object.entries(counts).sort((left, right) => right[1] - left[1])[0];
		if (!primaryEntry || primaryEntry[1] <= 0) return '';
		if (primaryEntry[0] === 'text') return 'mostly text changes';
		if (primaryEntry[0] === 'size') return 'mostly page-size changes';
		if (primaryEntry[0] === 'visual') return 'mostly visual changes';
		if (primaryEntry[0] === 'scan') return 'mostly scanned-page changes';
		return 'mixed changes';
	}

	function getPdfCompareSummaryHeadline(): string {
		const result = pdfCompareResult;
		if (!result) return '';
		if (result.differentPages === 0 && result.currentOnlyPages === 0 && result.targetOnlyPages === 0) {
			return `All ${result.samePages} compared pages match.`;
		}
		const parts: string[] = [];
		if (result.differentPages > 0) {
			const primaryChangeLabel = getPdfComparePrimaryChangeLabel();
			parts.push(primaryChangeLabel ? `${result.differentPages} changed · ${primaryChangeLabel}` : `${result.differentPages} changed`);
		}
		if (result.currentOnlyPages > 0) {
			parts.push(`${result.currentOnlyPages} only in current`);
		}
		if (result.targetOnlyPages > 0) {
			parts.push(`${result.targetOnlyPages} only in compared`);
		}
		return parts.join(' · ');
	}

	function getPdfCompareSummaryDetails(): string {
		const parts: string[] = [];
		const changedPages = getPdfComparePagesByStatus('different');
		const currentOnlyPages = getPdfComparePagesByStatus('current-only');
		const targetOnlyPages = getPdfComparePagesByStatus('target-only');
		if (changedPages.length > 0) {
			parts.push(`Changed: ${describePdfComparePages(changedPages)}`);
		}
		if (currentOnlyPages.length > 0) {
			parts.push(`Only in current: ${describePdfComparePages(currentOnlyPages)}`);
		}
		if (targetOnlyPages.length > 0) {
			parts.push(`Only in compared: ${describePdfComparePages(targetOnlyPages)}`);
		}
		return parts.join(' · ');
	}

	// 🔍 SEARCH: "pdf compare focused-page summary" - concise helper text for the currently selected current-PDF page inside the compare strip.
	// CRITICAL for next agent:
	// 1) This should stay compact and page-local so it complements the document summary instead of duplicating it.
	// 2) Focused-page details should prefer reason/size/text-count hints that help users pick the next action quickly.
	// 3) Do-not-break rule: unchanged pages still need useful context, while missing compare context must collapse to empty text.
	function getFocusedPdfComparePage(): PdfComparePageSummary | null {
		const targetOnlyFocusedPage = focusedComparePageNumber === null
			? null
			: (pdfCompareResult?.pages.find((page) => page.pageNumber === focusedComparePageNumber) ?? null);
		if (targetOnlyFocusedPage?.status === 'target-only') {
			return targetOnlyFocusedPage;
		}
		return pdfCompareResult?.pages.find((page) => page.pageNumber === selectedPage) ?? null;
	}

	function getFocusedPdfCompareHeadline(): string {
		const page = getFocusedPdfComparePage();
		if (!page) return '';
		if (page.status === 'same') {
			return `Focused page P${page.pageNumber} matches.`;
		}
		if (page.status === 'current-only') {
			return `Focused page P${page.pageNumber} exists only in the current PDF.`;
		}
		if (page.status === 'target-only') {
			return `Focused page P${page.pageNumber} exists only in the compared PDF.`;
		}
		return `Focused page P${page.pageNumber} · ${page.reason}.`;
	}

	function getFocusedPdfCompareDetails(): string {
		const page = getFocusedPdfComparePage();
		if (!page) return '';
		const parts: string[] = [];
		if (page.currentSizeLabel && page.targetSizeLabel) {
			parts.push(
				page.currentSizeLabel === page.targetSizeLabel
					? `Size ${page.currentSizeLabel}`
					: `Size ${page.currentSizeLabel} vs ${page.targetSizeLabel}`
			);
		}
		if (page.currentHasText || page.targetHasText) {
			parts.push(`Text ${page.currentTextLength} vs ${page.targetTextLength} chars`);
		} else if (page.status === 'same') {
			parts.push('Scanned/visual match');
		} else {
			parts.push('Scanned/visual review');
		}
		return parts.join(' · ');
	}

	function getFocusedPdfCompareReviewPositionText(): string {
		const focusedPage = getFocusedPdfComparePage();
		if (!focusedPage) return '';
		if (focusedPage.status === 'target-only') {
			const changedPages = getPdfCompareChangedPages();
			const compareIndex = changedPages.findIndex((page) => page.pageNumber === focusedPage.pageNumber);
			if (compareIndex < 0) return '';
			return changedPages.length > 1
				? `Reviewing compare page ${compareIndex + 1} of ${changedPages.length} · compared-only review`
				: 'Reviewing the only compared-only page';
		}
		const reviewablePages = getPdfCompareExtractablePageNumbers();
		if (reviewablePages.length === 0) return '';
		const reviewIndex = reviewablePages.indexOf(focusedPage.pageNumber);
		if (reviewIndex < 0) return '';
		return reviewablePages.length > 1
			? `Reviewing change ${reviewIndex + 1} of ${reviewablePages.length}`
			: 'Reviewing the only current-PDF change';
	}

	// 🔍 SEARCH: "pdf compare review index jump" - maps 1-based compare review positions onto current-PDF changed pages for direct command-bar jumps.
	// CRITICAL for next agent:
	// 1) Review indexing must use `getPdfCompareExtractablePageNumbers()` so it stays aligned with the compare strip's previous/next flow.
	// 2) This is review-order navigation, not raw PDF page numbering.
	// 3) Do-not-break rule: invalid indices must fail softly with a toast instead of changing the current page.
	function getComparedReviewPageByIndex(reviewIndex: number): number | null {
		if (!Number.isFinite(reviewIndex) || reviewIndex < 1) return null;
		const reviewablePages = getPdfCompareExtractablePageNumbers();
		return reviewablePages[reviewIndex - 1] ?? null;
	}

	function getComparedReviewIndexForPage(pageNumber: number): number | null {
		const reviewIndex = getPdfCompareExtractablePageNumbers().indexOf(pageNumber);
		return reviewIndex >= 0 ? reviewIndex + 1 : null;
	}

	function jumpToComparedReviewIndex(reviewIndex: number): void {
		const targetPage = getComparedReviewPageByIndex(reviewIndex);
		if (!targetPage) {
			const totalChanges = getPdfCompareExtractablePageNumbers().length;
			showMessageToast({
				message: totalChanges > 0
					? `Change ${reviewIndex} is out of range for this compare (${totalChanges} total)`
					: 'No current-PDF compare changes available to review'
			});
			return;
		}
		jumpToComparedPage(targetPage);
	}

	// 🔍 SEARCH: "pdf compare review action command" - resolves a compare review index into the matching current-PDF changed page before running a page-scoped action.
	// CRITICAL for next agent:
	// 1) This must follow the same review ordering as previous/next change and `review change N`.
	// 2) Selecting the resolved page first keeps follow-up UI context aligned with the command that just ran.
	// 3) Do-not-break rule: invalid review indices must short-circuit without calling the supplied action runner.
	async function runComparedReviewAction(
		reviewIndex: number,
		runner: (pageNumber: number) => Promise<void>
	): Promise<void> {
		const targetPage = getComparedReviewPageByIndex(reviewIndex);
		if (!targetPage) {
			const totalChanges = getPdfCompareExtractablePageNumbers().length;
			showMessageToast({
				message: totalChanges > 0
					? `Change ${reviewIndex} is out of range for this compare (${totalChanges} total)`
					: 'No current-PDF compare changes available to review'
			});
			return;
		}
		selectedPage = targetPage;
		if (activeMode === 'organize') {
			organizerSelectedPages = [targetPage];
		}
		await runner(targetPage);
	}

	// 🔍 SEARCH: "pdf compare review selection command" - resolves a compare review index into organizer selection so one reviewed change can become the active organize batch.
	// CRITICAL for next agent:
	// 1) This must use the same review ordering as `review change N` and numbered compare actions.
	// 2) Selecting a numbered change should switch into organizer mode with only that current-PDF changed page selected.
	// 3) Do-not-break rule: invalid indices must fail softly with the same out-of-range toast pattern as the other review-index helpers.
	function selectComparedReviewIndex(reviewIndex: number): void {
		const targetPage = getComparedReviewPageByIndex(reviewIndex);
		if (!targetPage) {
			const totalChanges = getPdfCompareExtractablePageNumbers().length;
			showMessageToast({
				message: totalChanges > 0
					? `Change ${reviewIndex} is out of range for this compare (${totalChanges} total)`
					: 'No current-PDF compare changes available to review'
			});
			return;
		}
		selectComparedPages([targetPage]);
	}

	// 🔍 SEARCH: "pdf compare review range command" - resolves change-sequence indices into current-PDF changed pages for small batch compare actions.
	// CRITICAL for next agent:
	// 1) These indices target review order, not raw PDF page numbers.
	// 2) Batch review commands should fail if any requested change index is out of range, rather than silently running a partial action.
	// 3) Do-not-break rule: keep returned pages normalized in compare review order so organizer selection and exports stay predictable.
	function getComparedReviewPagesByIndices(reviewIndices: number[]): number[] | null {
		const normalizedIndices = normalizePageNumbers(reviewIndices);
		if (normalizedIndices.length === 0) return [];
		const reviewablePages = getPdfCompareExtractablePageNumbers();
		const resolvedPages = normalizedIndices.map((reviewIndex) => reviewablePages[reviewIndex - 1] ?? null);
		if (resolvedPages.some((pageNumber) => pageNumber === null)) {
			return null;
		}
		return normalizePageNumbers(resolvedPages.filter((pageNumber): pageNumber is number => pageNumber !== null));
	}

	function getComparedReviewPagesFromFragment(fragment: string): number[] | null {
		return getComparedReviewPagesByIndices(parsePageNumbersFromFragment(fragment));
	}

	async function runComparedReviewBatchAction(
		reviewIndices: number[],
		runner: (pageNumbers: number[]) => Promise<void>
	): Promise<void> {
		const targetPages = getComparedReviewPagesByIndices(reviewIndices);
		if (targetPages === null || targetPages.length === 0) {
			const totalChanges = getPdfCompareExtractablePageNumbers().length;
			const describedIndices = describePages(normalizePageNumbers(reviewIndices));
			showMessageToast({
				message: totalChanges > 0
					? `${describedIndices.replace(/^pages?\s+/, 'Change set ')} is out of range for this compare (${totalChanges} total)`
					: 'No current-PDF compare changes available to review'
			});
			return;
		}
		selectedPage = targetPages[0] ?? selectedPage;
		if (activeMode === 'organize') {
			organizerSelectedPages = [...targetPages];
		}
		await runner(targetPages);
	}

	function selectComparedReviewIndices(reviewIndices: number[]): void {
		const targetPages = getComparedReviewPagesByIndices(reviewIndices);
		if (targetPages === null || targetPages.length === 0) {
			const totalChanges = getPdfCompareExtractablePageNumbers().length;
			const describedIndices = describePages(normalizePageNumbers(reviewIndices));
			showMessageToast({
				message: totalChanges > 0
					? `${describedIndices.replace(/^pages?\s+/, 'Change set ')} is out of range for this compare (${totalChanges} total)`
					: 'No current-PDF compare changes available to review'
			});
			return;
		}
		selectComparedPages(targetPages);
	}

	// 🔍 SEARCH: "pdf compare page button state" - compact style helper that makes the currently focused changed page stand out in the compare page list.
	// CRITICAL for next agent:
	// 1) Keep status coloring intact while switching the focused page from outline to filled styling.
	// 2) Only current-PDF pages can become truly focused here, but the helper should stay safe for compared-only rows too.
	// 3) Do-not-break rule: visual emphasis should not change page ordering or click behavior in the compare list.
	function getPdfComparePageButtonClass(page: PdfComparePageSummary): string {
		const isFocusedPage = getFocusedPdfComparePage()?.pageNumber === page.pageNumber;
		if (page.status === 'different') {
			return isFocusedPage ? 'btn-warning' : 'btn-warning btn-outline';
		}
		if (page.status === 'current-only') {
			return isFocusedPage ? 'btn-info' : 'btn-info btn-outline';
		}
		if (page.status === 'target-only') {
			return isFocusedPage ? 'btn-secondary' : 'btn-secondary btn-outline';
		}
		return 'btn-secondary btn-outline';
	}

	// 🔍 SEARCH: "pdf compare focused action guidance" - keeps compare summary guidance aligned with the currently focused changed page.
	// CRITICAL for next agent:
	// 1) This must stay suggestion-only; button visibility and command routing still live elsewhere.
	// 2) Focus-aware guidance should include organizer handoff first so reviewed compare pages can become the active batch without manual selection.
	// 3) Do-not-break rule: when no focused compare action applies, fall back to the broader document-level compare guidance below.
	function describeFocusedPdfCompareNextActions(): string {
		if (!currentPageIsCompareExtractable()) return '';
		const actions = ['select it into organizer', 'extract it as a PDF page', 'convert it to PNG'];
		if (currentPageHasExtractableText()) {
			actions.push('extract its text');
		}
		if (currentPageSupportsStructuredExtraction()) {
			actions.push('export JSON/CSV from it');
		}
		if (currentPageIsScanned()) {
			actions.push('run OCR/searchable OCR on it');
		}
		if (actions.length === 0) return '';
		if (actions.length === 1) return actions[0] ?? '';
		if (actions.length === 2) return `${actions[0]} or ${actions[1]}`;
		return `${actions.slice(0, -1).join(', ')}, or ${actions.at(-1)}`;
	}

	function getPdfCompareNextStepText(): string {
		const firstChangedPage = getFirstPdfComparePage();
		const extractableChangedPages = getPdfCompareExtractablePageNumbers();
		const textChangedPages = getPdfCompareTextPageNumbers();
		const scannedChangedPages = getPdfCompareScannedPageNumbers();
		const focusedPage = getFocusedPdfComparePage();
		if (!pdfCompareResult) return '';
		if (focusedPage && (focusedPage.status === 'different' || focusedPage.status === 'current-only')) {
			const focusedActions = describeFocusedPdfCompareNextActions();
			if (focusedActions) {
				return `Focused page P${focusedPage.pageNumber} is ready: ${focusedActions}.`;
			}
			if (focusedPage.status === 'current-only') {
				return `Focused page P${focusedPage.pageNumber} exists only in the current PDF.`;
			}
		}
		if (focusedPage?.status === 'target-only') {
			return `Focused page P${focusedPage.pageNumber} exists only in the compared PDF, so it stays review-only here.`;
		}
		if (!firstChangedPage) {
			return 'No follow-up needed unless you want to rerun compare against a new PDF.';
		}
		if (firstChangedPage.status === 'different') {
			if (textChangedPages.length === 0 && scannedChangedPages.length > 0) {
				return scannedChangedPages.length > 1
					? `Start on page ${firstChangedPage.pageNumber}, or run OCR/searchable OCR on ${describePages(scannedChangedPages)} for a deeper review.`
					: `Start on page ${firstChangedPage.pageNumber}, then run OCR or searchable OCR on the changed scanned page if you need a deeper review.`;
			}
			return extractableChangedPages.length > 1
				? `Start on page ${firstChangedPage.pageNumber}, or extract ${describePages(extractableChangedPages)} as text or structured data for a deeper review.`
				: `Start on page ${firstChangedPage.pageNumber}, then extract text or structured data from the focused page if you need a deeper review.`;
		}
		if (firstChangedPage.status === 'current-only') {
			return `Start on page ${firstChangedPage.pageNumber}; it exists only in the current PDF.`;
		}
		return `Start on page ${firstChangedPage.pageNumber}; it exists only in the compared PDF.`;
	}

	function jumpToComparedPage(pageNumber: number): void {
		focusedComparePageNumber = null;
		const comparePage = pdfCompareResult?.pages.find((page) => page.pageNumber === pageNumber) ?? null;
		if (comparePage?.status === 'target-only' || pageNumber < 1 || pageNumber > pageCount) {
			showMessageToast({ message: `Page ${pageNumber} exists only in the compared PDF` });
			return;
		}
		selectedPage = pageNumber;
		if (activeMode === 'organize') {
			organizerSelectedPages = [selectedPage];
		}
	}

	// 🔍 SEARCH: "pdf compared-only review focus" - lets compare-only pages drive the strip summary without pretending they can jump into the current PDF.
	// CRITICAL for next agent:
	// 1) Compared-only pages stay review-only; this is focus state, not navigation into the current document.
	// 2) Current-PDF compare pages should still route through normal page navigation so the canvas and organizer stay aligned.
	// 3) Do-not-break rule: clear any compared-only focus as soon as the user navigates the current PDF or reruns/clears compare.
	function focusComparedPage(pageNumber: number): void {
		const comparePage = pdfCompareResult?.pages.find((page) => page.pageNumber === pageNumber) ?? null;
		if (!comparePage) return;
		if (comparePage.status === 'target-only') {
			focusedComparePageNumber = comparePage.pageNumber;
			return;
		}
		jumpToComparedPage(comparePage.pageNumber);
	}

	// 🔍 SEARCH: "pdf compare page review command" - exact command-bar route for focusing one compare page, including compared-only review pages.
	// CRITICAL for next agent:
	// 1) This should reuse `focusComparedPage()` so button clicks and typed commands stay behaviorally identical.
	// 2) Compared-only pages remain review-only, while current-PDF compare pages still jump the live document focus.
	// 3) Do-not-break rule: invalid page numbers need a toast instead of failing silently when entered from the command bar.
	function reviewComparedPage(pageNumber: number): void {
		const comparePage = pdfCompareResult?.pages.find((page) => page.pageNumber === pageNumber) ?? null;
		if (!comparePage) {
			showMessageToast({
				message: pdfCompareResult
					? `Page ${pageNumber} is not part of the current compare result`
					: 'No PDF compare result available to review'
			});
			return;
		}
		focusComparedPage(comparePage.pageNumber);
	}

	async function compareCurrentPdf(forcePicker = false): Promise<void> {
		if (isComparingPdf || isRunningCommand) return;
		const candidatePath = getResolvedComparisonCandidatePath();
		let targetPath = !forcePicker ? candidatePath : null;
		let source: PdfCompareSource = candidatePath && !forcePicker ? 'other-panel' : 'picked-file';
		if (!targetPath) {
			targetPath = (await pickOpenPdfPath(candidatePath ?? path).catch(() => null))?.trim() ?? null;
			if (!targetPath) return;
			source = candidatePath && normalizeWorkspacePath(targetPath) === normalizeWorkspacePath(candidatePath)
				? 'other-panel'
				: 'picked-file';
		}
		if (!isPdfFilePath(targetPath)) {
			showMessageToast({ message: 'Pick a PDF file to compare' });
			return;
		}
		if (normalizeWorkspacePath(targetPath) === normalizeWorkspacePath(path)) {
			showMessageToast({ message: 'Pick a different PDF to compare' });
			return;
		}

		isComparingPdf = true;
		try {
			const result = await buildPdfCompareResult(targetPath, source);
			pdfCompareResult = result;
			focusedComparePageNumber = null;
			showMessageToast({
				message: source === 'other-panel'
					? `Compared with other-panel PDF → ${result.targetLabel}`
					: `Compared with ${result.targetLabel}`
			});
		} catch (error) {
			showMessageToast({ message: error instanceof Error ? error.message : 'PDF compare failed' });
		} finally {
			isComparingPdf = false;
		}
	}

	async function rerunPdfCompare(): Promise<void> {
		if (!pdfCompareResult) {
			await compareCurrentPdf();
			return;
		}
		if (isComparingPdf || isRunningCommand) return;
		isComparingPdf = true;
		try {
			const result = await buildPdfCompareResult(pdfCompareResult.targetPath, pdfCompareResult.source);
			pdfCompareResult = result;
			focusedComparePageNumber = null;
		} catch (error) {
			showMessageToast({ message: error instanceof Error ? error.message : 'PDF compare failed' });
		} finally {
			isComparingPdf = false;
		}
	}

	// 🔍 SEARCH: "pdf protection panel state" - inline protection draft used for password validation and preset selection before saving a locked copy.
	// CRITICAL for next agent:
	// 1) Protection stays non-destructive and only prepares options for the eventual save-copy export.
	// 2) Confirm-password and permission preset validation live here so the backend receives a clean typed payload.
	// 3) Do-not-break rule: closing the panel must clear any stale validation message before the next protection attempt.
	function updateProtectionDraft(updates: Partial<PdfProtectionDraft>): void {
		if (!protectionDraft) return;
		protectionDraft = {
			...protectionDraft,
			...updates,
			errorMessage: updates.errorMessage ?? ''
		};
	}

	function formatFileSize(bytes: number): string {
		if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
		const units = ['B', 'KB', 'MB', 'GB'];
		let value = bytes;
		let unitIndex = 0;
		while (value >= 1024 && unitIndex < units.length - 1) {
			value /= 1024;
			unitIndex += 1;
		}
		return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
	}

	// 🔍 SEARCH: "pdf protection preset messaging" - central labels/summaries for protected-copy presets and result feedback.
	// CRITICAL for next agent:
	// 1) Keep preset wording synchronized between the inline panel and save-result toasts.
	// 2) Owner-password messaging must stay explicit so users understand auto-generated vs custom owner passwords.
	// 3) Do-not-break rule: keep the fallback preset conservative when new preset values appear.
	function getProtectionPresetLabel(preset: PdfProtectionPermissionsPreset): string {
		if (preset === 'editable') return 'Editable';
		if (preset === 'review') return 'Review';
		return 'Read only';
	}

	function getProtectionPresetSummary(): string {
		const draft = protectionDraft;
		if (!draft) return '';
		const ownerSummary = draft.useCustomOwnerPassword
			? 'Custom owner password will control permission changes.'
			: 'Owner password will be auto-generated for this saved copy.';
		if (draft.permissionsPreset === 'editable') {
			return `Editable preset: printing, copy, commenting, filling, assembling, and editing stay allowed. ${ownerSummary}`;
		}
		if (draft.permissionsPreset === 'review') {
			return `Review preset: printing, copy, commenting, and form filling stay allowed while broader editing stays locked. ${ownerSummary}`;
		}
		return `Read only preset: opening and printing stay allowed while copy/edit actions stay locked except accessibility extraction. ${ownerSummary}`;
	}

	function getProtectionSourceSummary(): string {
		if (isLoadingProtectionSourceInfo) {
			return 'Checking source PDF protection state…';
		}
		if (!protectionSourceInfo) {
			return '';
		}
		return `${protectionSourceInfo.page_count} pages · ${formatFileSize(protectionSourceInfo.file_size_bytes)} · PDF ${protectionSourceInfo.version}${protectionSourceInfo.is_encrypted ? ' · already encrypted' : ''}`;
	}

	function getProtectionSaveDisabled(): boolean {
		return Boolean(protectionSourceInfo?.is_encrypted);
	}

	// 🔍 SEARCH: "pdf protection preflight" - lightweight source-PDF metadata check used to warn about encrypted inputs before saving a protected copy.
	// CRITICAL for next agent:
	// 1) This is read-only preflight metadata, not a mutation.
	// 2) The panel should still open immediately while metadata loads so the workflow stays lightweight.
	// 3) Do-not-break rule: ignore stale async results after path changes or panel re-open races.
	async function loadProtectionSourceInfo(): Promise<void> {
		const currentPath = path;
		if (!currentPath) return;
		isLoadingProtectionSourceInfo = true;
		try {
			const info = await pdfGetInfo(currentPath);
			if (path !== currentPath) return;
			protectionSourceInfo = info;
		} catch {
			if (path !== currentPath) return;
			protectionSourceInfo = null;
		} finally {
			if (path !== currentPath) return;
			isLoadingProtectionSourceInfo = false;
		}
	}

	function formatProtectedCopyError(error: unknown): string {
		const message = error instanceof Error ? error.message : String(error || 'Could not save protected PDF copy');
		if (message.includes('pdf_save_protected_copy_source_already_encrypted')) {
			return 'This PDF is already encrypted. Unlock it or save a plain copy before creating a new protected copy.';
		}
		if (message.includes('pdf_save_protected_copy_same_path')) {
			return 'Choose a different output path for the protected copy.';
		}
		if (message.includes('pdf_protection_password_empty')) {
			return 'Open password is required.';
		}
		return message;
	}

	function openProtectedCopyPanel(): void {
		if (isRunningCommand) return;
		protectionDraft = protectionDraft ?? createDefaultProtectionDraft();
		void loadProtectionSourceInfo();
	}

	function closeProtectedCopyPanel(): void {
		protectionDraft = null;
	}

	function buildProtectionOptionsFromDraft(): PdfProtectionOptionsInput | null {
		const draft = protectionDraft;
		if (!draft) return null;
		if (protectionSourceInfo?.is_encrypted) {
			updateProtectionDraft({
				errorMessage: 'This PDF is already encrypted. Unlock it or save a plain copy before creating a new protected copy.'
			});
			return null;
		}
		if (!draft.userPassword.trim()) {
			updateProtectionDraft({ errorMessage: 'Open password is required.' });
			return null;
		}
		if (draft.confirmPassword !== draft.userPassword) {
			updateProtectionDraft({ errorMessage: 'Passwords do not match.' });
			return null;
		}
		if (draft.useCustomOwnerPassword && !draft.ownerPassword.trim()) {
			updateProtectionDraft({ errorMessage: 'Owner password cannot be empty when custom owner password is enabled.' });
			return null;
		}
		return {
			userPassword: draft.userPassword,
			ownerPassword: draft.useCustomOwnerPassword ? draft.ownerPassword : undefined,
			permissionsPreset: draft.permissionsPreset
		};
	}

	function clampNormalizedValue(value: number): number {
		return Math.max(0, Math.min(1, value));
	}

	function normalizeOcrLines(result: OcrImageDetailedResult): PdfOcrLineInput[] {
		if (result.imageWidth <= 0 || result.imageHeight <= 0) return [];
		return result.lines.flatMap((line) => {
			const text = line.text.trim();
			if (!text) return [];
			const x = clampNormalizedValue(line.x / result.imageWidth);
			const y = clampNormalizedValue(line.y / result.imageHeight);
			const width = Math.min(clampNormalizedValue(line.width / result.imageWidth), 1 - x);
			const height = Math.min(clampNormalizedValue(line.height / result.imageHeight), 1 - y);
			if (width <= 0 || height <= 0) return [];
			return [{ text, x, y, width, height }];
		});
	}

	function measureCanvasInkRatio(canvas: HTMLCanvasElement): number {
		const context = canvas.getContext('2d', { willReadFrequently: true });
		if (!context) return 0;
		const { width, height } = canvas;
		if (width <= 0 || height <= 0) return 0;
		const { data } = context.getImageData(0, 0, width, height);
		let inkPixels = 0;
		for (let index = 0; index < data.length; index += 4) {
			const red = data[index] ?? 255;
			const green = data[index + 1] ?? 255;
			const blue = data[index + 2] ?? 255;
			const alpha = data[index + 3] ?? 0;
			if (alpha <= PDF_BLANK_PAGE_ALPHA_THRESHOLD) continue;
			if (
				red >= PDF_BLANK_PAGE_DARKNESS_THRESHOLD &&
				green >= PDF_BLANK_PAGE_DARKNESS_THRESHOLD &&
				blue >= PDF_BLANK_PAGE_DARKNESS_THRESHOLD
			) {
				continue;
			}
			inkPixels += 1;
		}
		return inkPixels / (width * height);
	}

	function remapAnnotationsAfterDeletePages(deletedPages: number[]): void {
		resetAnnotationHistory();
		const normalizedDeletedPages = normalizePageNumbers(deletedPages);
		const deletedSet = new Set(normalizedDeletedPages);
		annotations = annotations.flatMap((annotation) => {
			if (deletedSet.has(annotation.pageNumber)) {
				return [];
			}

			let shift = 0;
			for (const deletedPage of normalizedDeletedPages) {
				if (deletedPage >= annotation.pageNumber) break;
				shift += 1;
			}

			return [{
				...annotation,
				pageNumber: annotation.pageNumber - shift
			}];
		});
	}

	async function runWorkspaceMutation(
		runner: () => Promise<void>,
		successMessage: string
	): Promise<void> {
		if (isRunningCommand) return;
		isRunningCommand = true;
		try {
			await runner();
			showMessageToast({ message: successMessage });
		} catch (error) {
			showMessageToast({
				message: error instanceof Error ? error.message : String(error || 'PDF action failed')
			});
		} finally {
			isRunningCommand = false;
		}
	}

	async function extractSelectedPage(): Promise<void> {
		const pageToExtract = selectedPage;
		await runWorkspaceMutation(async () => {
			const result = await pdfExtractPages(path, [pageToExtract]);
			showMessageToast({ message: `Extracted page ${pageToExtract} → ${result.output_path}` });
		}, `Extracted page ${pageToExtract}`);
	}

	async function extractSelectedPages(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length <= 1) {
			await extractSelectedPage();
			return;
		}

		await runWorkspaceMutation(async () => {
			const result = await pdfExtractPages(path, normalizedPages);
			showMessageToast({ message: `Extracted ${describePages(normalizedPages)} → ${result.output_path}` });
		}, `Extracted ${describePages(normalizedPages)}`);
	}

	// 🔍 SEARCH: "pdf text layout formatter" - reconstructs readable lines and paragraphs from normalized pdf.js text item geometry.
	// CRITICAL for next agent:
	// 1) Items are grouped into visual lines by Y proximity (LINE_TOLERANCE) then sorted left-to-right within each line.
	// 2) A blank line is inserted whenever the gap between consecutive lines exceeds PARA_GAP (paragraph break heuristic).
	// 3) Items with no geometry (x=y=0 fallback) are treated as top-of-page and grouped normally.
	// 🔍 SEARCH: "pdf text layout formatter" - reconstructs readable lines and paragraphs from normalized pdf.js text item geometry.
	// CRITICAL for next agent:
	// 1) Items are grouped into visual lines by Y proximity (LINE_TOLERANCE) then sorted left-to-right within each line.
	// 2) PARA_GAP is computed dynamically as 1.6× the median inter-line gap so dense legal/form text gets correct paragraph breaks.
	// 3) No-geometry fallback (all items at y=0) uses sequential order with sentence-boundary heuristics.
	function formatExtractedPageText(items: { text: string; x: number; y: number }[]): string {
		if (items.length === 0) return '';

		// Detect no-geometry items (OCR layers or malformed PDFs produce x=0, y=0 for every item)
		const hasGeometry = items.some((item) => item.y > 0.001);
		if (!hasGeometry) {
			// Sequential fallback: join text in document order with sentence/heading heuristics
			const parts = items.map((i) => i.text);
			const out: string[] = [];
			for (let idx = 0; idx < parts.length; idx++) {
				const cur = parts[idx] ?? '';
				const prev = out[out.length - 1] ?? '';
				// Blank line before all-caps section headers (e.g. "III. RENT PAYMENTS")
				const looksLikeHeading = /^[IVXLCDM]+\.|^[A-Z][A-Z ]{3,}$/.test(cur.trim());
				// Blank line after sentence-ending punctuation followed by capital
				const sentenceEnd = /[.!?]$/.test(prev.trim());
				const nextCapital = /^[A-Z]/.test(cur.trim());
				if (out.length > 0 && (looksLikeHeading || (sentenceEnd && nextCapital))) {
					out.push('');
				}
				out.push(cur);
			}
			return out.join('\n');
		}

		// Sort all items top-to-bottom, left-to-right
		const sorted = [...items].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));

		// Group into visual lines by Y proximity
		const LINE_TOLERANCE = 0.012; // ~1.2% of page height — stays within same rendered line
		const lineGroups: Array<{ y: number; items: typeof sorted }> = [];
		for (const item of sorted) {
			const last = lineGroups[lineGroups.length - 1];
			if (last && item.y - last.y <= LINE_TOLERANCE) {
				last.items.push(item);
			} else {
				lineGroups.push({ y: item.y, items: [item] });
			}
		}

		if (lineGroups.length <= 1) {
			return lineGroups[0]?.items.map((i) => i.text).join(' ') ?? '';
		}

		// Compute median inter-line gap to dynamically set paragraph break threshold.
		// CRITICAL: hardcoded gaps fail on dense legal/form text; dynamic gap adapts to the document's own typography.
		const gaps: number[] = [];
		for (let g = 1; g < lineGroups.length; g++) {
			gaps.push((lineGroups[g]?.y ?? 0) - (lineGroups[g - 1]?.y ?? 0));
		}
		gaps.sort((a, b) => a - b);
		const medianGap = gaps[Math.floor(gaps.length / 2)] ?? LINE_TOLERANCE;
		// 1.6× median line gap = paragraph break; catches single-blank-line separators in legal docs
		const PARA_GAP = medianGap * 1.6;

		const outputLines: string[] = [];
		let prevY = lineGroups[0]?.y ?? 0;
		for (const group of lineGroups) {
			if (outputLines.length > 0 && group.y - prevY > PARA_GAP) {
				outputLines.push('');
			}
			const lineText = [...group.items]
				.sort((a, b) => a.x - b.x)
				.map((i) => i.text)
				.join(' ');
			if (lineText.trim()) outputLines.push(lineText);
			prevY = group.y;
		}
		return outputLines.join('\n');
	}

	// 🔍 SEARCH: "pdf text extraction export" - reads pdf.js text snapshots and writes derived .txt exports for the current page or whole PDF.
	// CRITICAL for next agent:
	// 1) This is read-only extraction and must never mutate the source PDF.
	// 2) Export uses pdf.js text snapshots so it matches the workspace search source as closely as possible.
	// 3) Do-not-break rule: always destroy the loaded PDF document handle even when extraction or save fails.
	async function extractPdfText(pageNumbers?: number[]): Promise<string> {
		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const normalizedPages = normalizePageNumbers(
				(pageNumbers?.length ? pageNumbers : Array.from({ length: loadedPdf.document.numPages }, (_, index) => index + 1))
					.filter((pageNumber) => pageNumber >= 1 && pageNumber <= loadedPdf.document.numPages)
			);
			const chunks: string[] = [];
			const isMultiPage = normalizedPages.length > 1;
			for (const pageNumber of normalizedPages) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const snapshot = await extractPdfPageTextSnapshot(page);
					const pageText = formatExtractedPageText(snapshot.items);
					if (!pageText) continue;
					// Page header only for multi-page exports so single-page exports stay clean
					chunks.push(isMultiPage ? `=== Page ${pageNumber} ===\n\n${pageText}` : pageText);
				} finally {
					page.cleanup();
				}
			}
			// Form-feed (\f) is the standard plain-text page break character
			return chunks.join('\f').trim();
		} finally {
			await loadedPdf.destroy();
		}
	}

	// 🔍 SEARCH: "pdf ocr text collection" - combines embedded text extraction with OCR fallback for image-only PDF pages.
	// CRITICAL for next agent:
	// 1) Embedded PDF text wins immediately; OCR runs only for pages that have no extractable text.
	// 2) OCR renders an offscreen PNG from the same pdf.js page model so page selection stays aligned with the visible workspace.
	// 3) Do-not-break rule: always destroy the loaded PDF handle and clean up each page even when OCR fails on a later page.
	async function collectPdfTextWithOcr(pageNumbers?: number[]): Promise<PdfTextCollectionResult> {
		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const requestedPages = pageNumbers?.length
				? pageNumbers
				: Array.from({ length: loadedPdf.document.numPages }, (_, index) => index + 1);
			const normalizedPages = requestedPages
				.filter((pageNumber, index, source) => source.indexOf(pageNumber) === index)
				.filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber >= 1 && pageNumber <= loadedPdf.document.numPages)
				.sort((left, right) => left - right);
			const chunks: string[] = [];
			const embeddedPages: number[] = [];
			const ocrPages: number[] = [];
			const emptyPages: number[] = [];

			for (const pageNumber of normalizedPages) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const snapshot = await extractPdfPageTextSnapshot(page);
					const embeddedText = snapshot.text.trim();
					if (embeddedText) {
						embeddedPages.push(pageNumber);
						chunks.push(`Page ${pageNumber}\n\n${embeddedText}`);
						continue;
					}

					const canvas = document.createElement('canvas');
					await renderPdfPage(page, canvas, PDF_OCR_RENDER_SCALE);
					const base64Data = canvas.toDataURL('image/png').split(',')[1]?.trim() ?? '';
					if (!base64Data) {
						emptyPages.push(pageNumber);
						continue;
					}

					const ocrText = (await ocrImageBase64(base64Data)).trim();
					if (!ocrText) {
						emptyPages.push(pageNumber);
						continue;
					}

					ocrPages.push(pageNumber);
					chunks.push(`Page ${pageNumber}\n\n${ocrText}`);
				} finally {
					page.cleanup();
				}
			}

			return {
				text: chunks.join('\n\n---\n\n').trim(),
				embeddedPages,
				ocrPages,
				emptyPages
			};
		} finally {
			await loadedPdf.destroy();
		}
	}

	// 🔍 SEARCH: "pdf searchable ocr collection" - gathers OCR line boxes for scanned pages so the backend can write an invisible searchable text layer.
	// CRITICAL for next agent:
	// 1) Embedded PDF text still wins; OCR geometry is collected only for image-only pages.
	// 2) The frontend normalizes OCR boxes into page-relative coordinates before sending them to Rust.
	// 3) Do-not-break rule: always destroy the loaded PDF handle and clean up each page after render/OCR work.
	async function collectSearchableOcrPages(pageNumbers?: number[]): Promise<PdfSearchableOcrCollectionResult> {
		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const requestedPages = pageNumbers?.length
				? pageNumbers
				: Array.from({ length: loadedPdf.document.numPages }, (_, index) => index + 1);
			const normalizedPages = requestedPages
				.filter((pageNumber, index, source) => source.indexOf(pageNumber) === index)
				.filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber >= 1 && pageNumber <= loadedPdf.document.numPages)
				.sort((left, right) => left - right);
			const pages: PdfOcrPageInput[] = [];
			const embeddedPages: number[] = [];
			const ocrPages: number[] = [];
			const emptyPages: number[] = [];

			for (const pageNumber of normalizedPages) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const snapshot = await extractPdfPageTextSnapshot(page);
					if (snapshot.text.trim()) {
						embeddedPages.push(pageNumber);
						continue;
					}

					const canvas = document.createElement('canvas');
					await renderPdfPage(page, canvas, PDF_OCR_RENDER_SCALE);
					const base64Data = canvas.toDataURL('image/png').split(',')[1]?.trim() ?? '';
					if (!base64Data) {
						emptyPages.push(pageNumber);
						continue;
					}

					const detailedOcr = await ocrImageBase64Detailed(base64Data);
					const lines = normalizeOcrLines(detailedOcr);
					if (lines.length === 0) {
						emptyPages.push(pageNumber);
						continue;
					}

					ocrPages.push(pageNumber);
					pages.push({ pageNumber, lines });
				} finally {
					page.cleanup();
				}
			}

			return {
				pages,
				embeddedPages,
				ocrPages,
				emptyPages
			};
		} finally {
			await loadedPdf.destroy();
		}
	}

	// 🔍 SEARCH: "pdf blank page detection" - analyzes rendered PDF pages plus extracted text to find safely removable blank pages.
	// CRITICAL for next agent:
	// 1) A page counts as blank only when it has no extractable text and almost no visible ink in a low-scale render.
	// 2) This avoids misclassifying scanned image pages as blank just because embedded text is missing.
	// 3) Do-not-break rule: keep this read-only analysis separate from deletion so the preview-plan stays trustworthy.
	async function detectBlankPages(pageNumbers?: number[]): Promise<number[]> {
		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const requestedPages = pageNumbers?.length
				? pageNumbers
				: Array.from({ length: loadedPdf.document.numPages }, (_, index) => index + 1);
			const normalizedPages = requestedPages
				.filter((pageNumber, index, source) => source.indexOf(pageNumber) === index)
				.filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber >= 1 && pageNumber <= loadedPdf.document.numPages)
				.sort((left, right) => left - right);
			const blankPages: number[] = [];

			for (const pageNumber of normalizedPages) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const snapshot = await extractPdfPageTextSnapshot(page);
					if (snapshot.text.trim()) {
						continue;
					}

					const canvas = document.createElement('canvas');
					await renderPdfPage(page, canvas, PDF_BLANK_PAGE_RENDER_SCALE);
					const inkRatio = measureCanvasInkRatio(canvas);
					if (inkRatio <= PDF_BLANK_PAGE_INK_RATIO_THRESHOLD) {
						blankPages.push(pageNumber);
					}
				} finally {
					page.cleanup();
				}
			}

			return blankPages;
		} finally {
			await loadedPdf.destroy();
		}
	}

	// 🔍 SEARCH: "pdf context analysis" - classifies pages into text, scanned, blank, and empty buckets so the command chips can adapt to the current PDF.
	// CRITICAL for next agent:
	// 1) This analysis is read-only and should never mutate PDF state or trigger actions by itself.
	// 2) Scanned pages are inferred when a page has visible ink but no extractable text; blank pages remain a stricter subset.
	// 3) Do-not-break rule: keep this on a guarded async effect keyed by the current PDF path so stale results never leak across documents.
	async function analyzePdfContext(): Promise<PdfWorkspaceAnalysis> {
		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const nextAnalysis = createEmptyPdfWorkspaceAnalysis();
			const totalPages = loadedPdf.document.numPages;
			for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const snapshot = await extractPdfPageTextSnapshot(page);
					if (snapshot.text.trim()) {
						nextAnalysis.textPages.push(pageNumber);
						continue;
					}

					const canvas = document.createElement('canvas');
					await renderPdfPage(page, canvas, PDF_BLANK_PAGE_RENDER_SCALE);
					const inkRatio = measureCanvasInkRatio(canvas);
					if (inkRatio <= PDF_BLANK_PAGE_INK_RATIO_THRESHOLD) {
						nextAnalysis.blankPages.push(pageNumber);
						nextAnalysis.emptyPages.push(pageNumber);
						continue;
					}

					nextAnalysis.scannedPages.push(pageNumber);
				} finally {
					page.cleanup();
				}
			}
			return nextAnalysis;
		} finally {
			await loadedPdf.destroy();
		}
	}

	$effect(() => {
		const currentPath = path;
		const currentSrcUrl = srcUrl;
		const currentSignature = `${currentPath}::${currentSrcUrl}`;
		if (!currentPath || !currentSrcUrl || analyzedPdfSignature === currentSignature) return;
		let cancelled = false;

		isAnalyzingPdf = true;
		void (async () => {
			try {
				const nextAnalysis = await analyzePdfContext();
				if (cancelled) return;
				pdfAnalysis = nextAnalysis;
				analyzedPdfSignature = currentSignature;
			} catch {
				if (cancelled) return;
				pdfAnalysis = createEmptyPdfWorkspaceAnalysis();
				analyzedPdfSignature = currentSignature;
			} finally {
				if (cancelled) return;
				isAnalyzingPdf = false;
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	function cleanStructuredCell(value: string): string {
		return value.replace(/\s+/g, ' ').trim();
	}

	function looksLikeStructuredFieldLabel(label: string): boolean {
		const normalizedLabel = cleanStructuredCell(label);
		if (normalizedLabel.length < 2 || normalizedLabel.length > 42) return false;
		if (!/[a-z]/i.test(normalizedLabel)) return false;
		const digitCount = (normalizedLabel.match(/\d/g) ?? []).length;
		return digitCount <= Math.max(2, Math.floor(normalizedLabel.length / 4));
	}

	function looksNumericLikeCell(value: string): boolean {
		const normalizedValue = cleanStructuredCell(value);
		if (!normalizedValue) return false;
		return /^[\d\s.,()\-+$€£¥%/:]+$/.test(normalizedValue);
	}

	function looksLikeInvoiceFieldLabel(label: string): boolean {
		return /invoice|bill|customer|vendor|supplier|account|amount|subtotal|total|tax|vat|due|balance|terms|quantity|qty|unit price|description|po\b|purchase\s+order/i.test(
			cleanStructuredCell(label)
		);
	}

	function buildStructuredLineColumns(
		items: Array<{ text: string; x: number; width: number; height: number }>
	): string[] {
		const sortedItems = [...items].sort((left, right) => left.x - right.x);
		const columns: string[] = [];
		let currentColumn = '';
		let previousRight = 0;
		for (const item of sortedItems) {
			const normalizedText = cleanStructuredCell(item.text);
			if (!normalizedText) continue;
			const gap = item.x - previousRight;
			const nextValue = currentColumn ? `${currentColumn} ${normalizedText}` : normalizedText;
			if (currentColumn && gap > Math.max(0.03, item.height * 1.8)) {
				columns.push(cleanStructuredCell(currentColumn));
				currentColumn = normalizedText;
			} else {
				currentColumn = nextValue;
			}
			previousRight = Math.max(previousRight, item.x + item.width);
		}
		if (currentColumn) {
			columns.push(cleanStructuredCell(currentColumn));
		}
		return columns.filter(Boolean);
	}

	function buildStructuredLines(
		pageNumber: number,
		items: Array<{ text: string; x: number; y: number; width: number; height: number }>
	): PdfStructuredLine[] {
		const sortedItems = [...items]
			.filter((item) => cleanStructuredCell(item.text))
			.sort((left, right) => left.y - right.y || left.x - right.x);
		const groupedLines: Array<Array<{ text: string; x: number; y: number; width: number; height: number }>> = [];
		for (const item of sortedItems) {
			const currentLine = groupedLines[groupedLines.length - 1];
			if (!currentLine) {
				groupedLines.push([item]);
				continue;
			}
			const anchorY = currentLine.reduce((sum, entry) => sum + entry.y, 0) / currentLine.length;
			const lineThreshold = Math.max(0.01, item.height * 0.7);
			if (Math.abs(item.y - anchorY) <= lineThreshold) {
				currentLine.push(item);
				continue;
			}
			groupedLines.push([item]);
		}

		return groupedLines
			.map((lineItems) => {
				const columns = buildStructuredLineColumns(lineItems);
				return {
					pageNumber,
					y: lineItems.reduce((sum, item) => sum + item.y, 0) / Math.max(1, lineItems.length),
					text: columns.join('\t'),
					columns
				};
			})
			.filter((line) => line.columns.length > 0);
	}

	function dedupeStructuredFields(fields: PdfStructuredField[]): PdfStructuredField[] {
		const seen = new Set<string>();
		return fields.filter((field) => {
			const key = `${field.pageNumber}:${field.source}:${field.label.toLowerCase()}:${field.value.toLowerCase()}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
	}

	function extractStructuredFieldsFromLines(pageNumber: number, lines: PdfStructuredLine[]): PdfStructuredField[] {
		const extractedFields: PdfStructuredField[] = [];
		for (const line of lines) {
			const rawLine = line.text.replace(/\t+/g, '  ');
			const colonMatch = rawLine.match(/^([^:]{2,42}):\s+(.+)$/);
			if (colonMatch) {
				const label = cleanStructuredCell(colonMatch[1] ?? '');
				const value = cleanStructuredCell(colonMatch[2] ?? '');
				if (looksLikeStructuredFieldLabel(label) && value) {
					extractedFields.push({ pageNumber, label, value, source: 'line' });
					continue;
				}
			}
			if (line.columns.length >= 2) {
				const label = cleanStructuredCell(line.columns[0] ?? '');
				const value = cleanStructuredCell(line.columns.slice(1).join(' '));
				if ((looksLikeStructuredFieldLabel(label) || looksLikeInvoiceFieldLabel(label)) && value) {
					extractedFields.push({ pageNumber, label, value, source: 'line' });
				}
			}
		}
		return dedupeStructuredFields(extractedFields);
	}

	function normalizeStructuredTableHeaders(headers: string[]): string {
		return headers.map((header) => cleanStructuredCell(header).toLowerCase()).join('|');
	}

	function scoreStructuredTable(table: PdfStructuredTable): number {
		return table.rows.length * Math.max(1, table.headers.length);
	}

	function buildStructuredTables(pageNumber: number, lines: PdfStructuredLine[]): PdfStructuredTable[] {
		const tables: PdfStructuredTable[] = [];
		let currentGroup: PdfStructuredLine[] = [];
		for (const line of lines) {
			const currentColumnCount = currentGroup[0]?.columns.length ?? line.columns.length;
			const previousLine = currentGroup[currentGroup.length - 1];
			const closeEnough = !previousLine || Math.abs(line.y - previousLine.y) <= 0.08;
			if (line.columns.length >= 2 && line.columns.length <= 8 && line.columns.length === currentColumnCount && closeEnough) {
				currentGroup.push(line);
				continue;
			}
			if (currentGroup.length >= 2) {
				const firstRow = currentGroup[0]?.columns ?? [];
				const secondRow = currentGroup[1]?.columns ?? [];
				const headerLike =
					firstRow.every((cell) => !looksNumericLikeCell(cell)) && secondRow.some((cell) => looksNumericLikeCell(cell));
				tables.push({
					pageNumber,
					headers: headerLike
						? firstRow
						: Array.from({ length: firstRow.length }, (_, index) => `column_${index + 1}`),
					rows: (headerLike ? currentGroup.slice(1) : currentGroup).map((entry) => entry.columns)
				});
			}
			currentGroup = line.columns.length >= 2 && line.columns.length <= 8 ? [line] : [];
		}
		if (currentGroup.length >= 2) {
			const firstRow = currentGroup[0]?.columns ?? [];
			const secondRow = currentGroup[1]?.columns ?? [];
			const headerLike =
				firstRow.every((cell) => !looksNumericLikeCell(cell)) && secondRow.some((cell) => looksNumericLikeCell(cell));
			tables.push({
				pageNumber,
				headers: headerLike
					? firstRow
					: Array.from({ length: firstRow.length }, (_, index) => `column_${index + 1}`),
				rows: (headerLike ? currentGroup.slice(1) : currentGroup).map((entry) => entry.columns)
			});
		}
		return tables.filter((table) => table.rows.length > 0);
	}

	function getStructuredFormFieldValue(field: PdfPageFormField): string {
		if (field.kind === 'checkbox') {
			return field.checked ? 'true' : '';
		}
		if (Array.isArray(field.value)) {
			return field.value.join('; ');
		}
		return typeof field.value === 'string' ? field.value.trim() : '';
	}

	function detectStructuredInvoiceSignals(fields: PdfStructuredField[]): PdfStructuredInvoiceSignal[] {
		const signalPattern = /invoice|bill|due|subtotal|total|tax|vat|amount|customer|vendor|supplier|purchase\s+order|po\b|account|balance|terms|qty|quantity|unit price|description/i;
		return fields
			.filter((field) => signalPattern.test(field.label))
			.map((field) => ({
				pageNumber: field.pageNumber,
				field: field.label,
				value: field.value
			}));
	}

	// 🔍 SEARCH: "pdf structured extraction" - lightweight JSON/CSV extraction built from existing pdf.js text snapshots and form widgets.
	// CRITICAL for next agent:
	// 1) This stays read-only and reuses the current PDF workspace data model instead of introducing a second parser stack.
	// 2) JSON exports preserve fields, tables, and invoice-like signals; CSV prefers the most table-like rows and falls back to field rows.
	// 3) Do-not-break rule: keep the heuristics conservative and always destroy loaded PDF handles even on partial failures.
	async function collectStructuredPdfData(pageNumbers?: number[]): Promise<PdfStructuredExtractResult> {
		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const requestedPages = pageNumbers?.length
				? normalizePageNumbers(pageNumbers)
				: Array.from({ length: loadedPdf.document.numPages }, (_, index) => index + 1);
			const normalizedPages = requestedPages.length > 0
				? requestedPages
				: Array.from({ length: loadedPdf.document.numPages }, (_, index) => index + 1);
			const pages: PdfStructuredPageData[] = [];
			let formFieldCount = 0;

			for (const pageNumber of normalizedPages) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const snapshot = await extractPdfPageTextSnapshot(page);
					const lines = buildStructuredLines(pageNumber, snapshot.items);
					const lineFields = extractStructuredFieldsFromLines(pageNumber, lines);
					const pageFormFields = await extractPdfPageFormFields(page, pageNumber);
					const formFields = pageFormFields.flatMap((field) => {
						if (field.kind === 'signature') return [];
						const value = getStructuredFormFieldValue(field);
						if (!value) return [];
						return [{
							pageNumber,
							label: field.name,
							value,
							source: 'form' as const
						}];
					});
					formFieldCount += formFields.length;
					pages.push({
						pageNumber,
						textLength: snapshot.text.trim().length,
						preview: snapshot.text.trim().slice(0, 240),
						fields: dedupeStructuredFields([...lineFields, ...formFields]),
						tables: buildStructuredTables(pageNumber, lines)
					});
				} finally {
					page.cleanup();
				}
			}

			const invoiceSignals = detectStructuredInvoiceSignals(pages.flatMap((page) => page.fields));
			return {
				sourcePath: path,
				extractedAt: new Date().toISOString(),
				pageCount: loadedPdf.document.numPages,
				pageNumbers: normalizedPages,
				summary: {
					fieldCount: pages.reduce((sum, page) => sum + page.fields.length, 0),
					tableCount: pages.reduce((sum, page) => sum + page.tables.length, 0),
					formFieldCount,
					invoiceSignalCount: invoiceSignals.length
				},
				pages,
				invoiceSignals
			};
		} finally {
			await loadedPdf.destroy();
		}
	}

	function escapeCsvCell(value: unknown): string {
		const text = String(value ?? '');
		return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
	}

	function toCsv(columns: string[], rows: Array<Array<unknown>>): string {
		const header = columns.map((column) => escapeCsvCell(column)).join(',');
		const body = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')).join('\n');
		return body ? `${header}\n${body}` : header;
	}

	function structuredExtractToCsv(result: PdfStructuredExtractResult): string {
		const allTables = result.pages.flatMap((page) => page.tables);
		const bestTable = [...allTables].sort((left, right) => scoreStructuredTable(right) - scoreStructuredTable(left))[0];
		if (bestTable) {
			const bestTableHeaderKey = normalizeStructuredTableHeaders(bestTable.headers);
			const matchingTables = allTables.filter(
				(table) => normalizeStructuredTableHeaders(table.headers) === bestTableHeaderKey
			);
			return toCsv(
				['pageNumber', ...bestTable.headers],
				matchingTables.flatMap((table) => table.rows.map((row) => [table.pageNumber, ...row]))
			);
		}

		const fields = result.pages.flatMap((page) => page.fields);
		if (fields.length > 0) {
			return toCsv(
				['pageNumber', 'label', 'value', 'source'],
				fields.map((field) => [field.pageNumber, field.label, field.value, field.source])
			);
		}

		return toCsv(
			['pageNumber', 'preview'],
			result.pages.map((page) => [page.pageNumber, page.preview])
		);
	}

	function describeStructuredExtractionScope(pageNumbers?: number[]): string {
		const normalizedPages = normalizePageNumbers(pageNumbers ?? []);
		if (normalizedPages.length === 0 || normalizedPages.length >= Math.max(1, pageCount)) {
			return 'full PDF';
		}
		if (normalizedPages.length === 1) {
			return `page ${normalizedPages[0]}`;
		}
		return describePages(normalizedPages);
	}

	async function exportStructuredPdfJson(pageNumbers?: number[]): Promise<void> {
		const destPath = (
			await pickSaveTextPath(path, defaultDerivedStructuredDataName(path, 'json', pageNumbers)).catch(() => null)
		)?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await collectStructuredPdfData(pageNumbers);
			if (result.summary.fieldCount === 0 && result.summary.tableCount === 0 && result.summary.formFieldCount === 0) {
				throw new Error('No structured data found in this PDF');
			}
			await saveFileText(destPath, JSON.stringify(result, null, 2));
			showMessageToast({ message: `Extracted structured JSON for ${describeStructuredExtractionScope(result.pageNumbers)} → ${destPath}` });
		}, `Extracted structured JSON for ${describeStructuredExtractionScope(pageNumbers)}`);
	}

	async function exportStructuredPdfCsv(pageNumbers?: number[]): Promise<void> {
		const destPath = (
			await pickSaveTextPath(path, defaultDerivedStructuredDataName(path, 'csv', pageNumbers)).catch(() => null)
		)?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await collectStructuredPdfData(pageNumbers);
			if (result.summary.fieldCount === 0 && result.summary.tableCount === 0 && result.summary.formFieldCount === 0) {
				throw new Error('No structured rows found in this PDF');
			}
			await saveFileText(destPath, structuredExtractToCsv(result));
			showMessageToast({ message: `Extracted structured CSV for ${describeStructuredExtractionScope(result.pageNumbers)} → ${destPath}` });
		}, `Extracted structured CSV for ${describeStructuredExtractionScope(pageNumbers)}`);
	}

	// 🔍 SEARCH: "pdf extract text action" - exports extracted text for the current page into a derived .txt file.
	// CRITICAL for next agent:
	// 1) This targets the focused page only so users can pull just the visible page when needed.
	// 2) Empty pages should exit with a friendly toast instead of creating blank exports.
	// 3) Do-not-break rule: picker cancel is a normal no-op and must not change workspace state.
	async function extractSelectedPageText(): Promise<void> {
		const pageToExtract = selectedPage;
		const destPath = (
			await pickSaveTextPath(path, defaultDerivedTextName(path, `page-${pageToExtract}`)).catch(() => null)
		)?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const text = await extractPdfText([pageToExtract]);
			if (!text) {
				throw new Error(`No extractable text found on page ${pageToExtract}`);
			}
			await saveFileText(destPath, text);
			showMessageToast({ message: `Extracted page ${pageToExtract} text → ${destPath}` });
		}, `Extracted page ${pageToExtract} text`);
	}

	// 🔍 SEARCH: "pdf selected pages text export" - writes one derived .txt file for the current organizer page selection.
	// CRITICAL for next agent:
	// 1) This uses organizer selection when present, otherwise the focused page, so the action stays predictable from the organizer panel.
	// 2) Multi-page exports keep page separators so downstream AI/text workflows can preserve page boundaries.
	// 3) Do-not-break rule: single-page selection should reuse the focused-page export path instead of drifting into a different filename/message pattern.
	async function extractSelectedPagesText(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length <= 1) {
			selectedPage = normalizedPages[0] ?? selectedPage;
			await extractSelectedPageText();
			return;
		}

		const destPath = (
			await pickSaveTextPath(path, defaultDerivedTextName(path, `pages-${normalizedPages[0]}-${normalizedPages[normalizedPages.length - 1]}`)).catch(() => null)
		)?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const text = await extractPdfText(normalizedPages);
			if (!text) {
				throw new Error(`No extractable text found in ${describePages(normalizedPages)}`);
			}
			await saveFileText(destPath, text);
			showMessageToast({ message: `Extracted ${describePages(normalizedPages)} text → ${destPath}` });
		}, `Extracted ${describePages(normalizedPages)} text`);
	}

	// 🔍 SEARCH: "pdf extract all text action" - exports extracted text for the full PDF into a derived .txt file.
	// CRITICAL for next agent:
	// 1) This exports text for every page in page order with clear page separators.
	// 2) The output stays read-only and separate from page/image/PDF export flows.
	// 3) Do-not-break rule: empty-text PDFs should fail softly with a user-facing message, not create a misleading blank file.
	async function extractAllPdfText(): Promise<void> {
		const destPath = (await pickSaveTextPath(path, defaultDerivedTextName(path, 'text')).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const text = await extractPdfText();
			if (!text) {
				throw new Error('No extractable text found in this PDF');
			}
			await saveFileText(destPath, text);
			showMessageToast({ message: `Extracted PDF text → ${destPath}` });
		}, 'Extracted PDF text');
	}

	// 🔍 SEARCH: "pdf ocr page action" - runs OCR fallback for the focused page and saves a derived text file.
	// CRITICAL for next agent:
	// 1) If the page already has embedded text, stop early and steer users to plain Extract text instead of duplicating work.
	// 2) OCR output remains a derived .txt export for now; it does not rewrite the PDF.
	// 3) Do-not-break rule: keep picker cancel as a no-op and do not mutate workspace selection state.
	async function ocrSelectedPageText(): Promise<void> {
		const pageToOcr = selectedPage;
		const destPath = (await pickSaveTextPath(path, defaultDerivedTextName(path, `ocr-page-${pageToOcr}`)).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await collectPdfTextWithOcr([pageToOcr]);
			if (result.ocrPages.length === 0 && result.embeddedPages.length > 0) {
				throw new Error(`Page ${pageToOcr} already contains extractable text. Use Extract text instead.`);
			}
			if (!result.text) {
				throw new Error(`OCR found no text on page ${pageToOcr}`);
			}
			await saveFileText(destPath, result.text);
			showMessageToast({ message: `OCR page ${pageToOcr} → ${destPath}` });
		}, `OCR page ${pageToOcr}`);
	}

	// 🔍 SEARCH: "pdf ocr selected pages action" - runs OCR fallback for organizer-selected pages and saves one derived text file.
	// CRITICAL for next agent:
	// 1) Selection comes from organizer when present, otherwise it falls back to the focused page.
	// 2) Pages with embedded text are carried through as-is, while image-only pages get OCR text.
	// 3) Do-not-break rule: if every selected page already has embedded text, stop and point users at Extract text instead.
	async function ocrSelectedPagesText(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length <= 1) {
			selectedPage = normalizedPages[0] ?? selectedPage;
			await ocrSelectedPageText();
			return;
		}

		const destPath = (
			await pickSaveTextPath(path, defaultDerivedTextName(path, `ocr-pages-${normalizedPages[0]}-${normalizedPages[normalizedPages.length - 1]}`)).catch(() => null)
		)?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await collectPdfTextWithOcr(normalizedPages);
			if (result.ocrPages.length === 0 && result.embeddedPages.length > 0) {
				throw new Error(`${describePages(normalizedPages)} already contain extractable text. Use Extract text instead.`);
			}
			if (!result.text) {
				throw new Error(`OCR found no text in ${describePages(normalizedPages)}`);
			}
			await saveFileText(destPath, result.text);
			showMessageToast({ message: `OCR ${describePages(normalizedPages)} → ${destPath}` });
		}, `OCR ${describePages(normalizedPages)}`);
	}

	// 🔍 SEARCH: "pdf ocr all action" - runs OCR fallback across the full PDF and saves one derived text export.
	// CRITICAL for next agent:
	// 1) This is the whole-document OCR path for scanned PDFs.
	// 2) If every page already has embedded text, stop early and steer users to Extract text instead of generating duplicates.
	// 3) Do-not-break rule: OCR stays export-only for now; searchable-PDF rewrite is a later slice.
	async function ocrAllPdfText(): Promise<void> {
		const destPath = (await pickSaveTextPath(path, defaultDerivedTextName(path, 'ocr')).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await collectPdfTextWithOcr();
			if (result.ocrPages.length === 0 && result.embeddedPages.length > 0) {
				throw new Error('This PDF already contains extractable text. Use Extract text instead.');
			}
			if (!result.text) {
				throw new Error('OCR found no text in this PDF');
			}
			await saveFileText(destPath, result.text);
			showMessageToast({ message: `OCR PDF → ${destPath}` });
		}, 'OCR PDF');
	}

	// 🔍 SEARCH: "pdf searchable ocr save" - exports a derived PDF copy with invisible OCR text on scanned pages only.
	// CRITICAL for next agent:
	// 1) This creates a non-destructive derived PDF copy; it never overwrites the source file.
	// 2) Selected-page variants still save a full PDF copy, but only the targeted pages get new OCR text layers.
	// 3) Do-not-break rule: if every targeted page already has extractable text, stop early and point users at Save copy instead.
	async function saveSearchableOcrCopy(pageNumbers?: number[]): Promise<void> {
		const normalizedPages = pageNumbers?.length
			? normalizePageNumbers(pageNumbers)
			: Array.from({ length: Math.max(0, pageCount) }, (_, index) => index + 1);
		if (normalizedPages.length === 0) {
			showMessageToast({ message: 'No pages available for OCR copy' });
			return;
		}

		const destPath = (
			await pickSavePdfPath(path, defaultDerivedSearchableOcrPdfName(path, normalizedPages)).catch(() => null)
		)?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await collectSearchableOcrPages(normalizedPages);
			if (result.pages.length === 0 && result.embeddedPages.length > 0) {
				throw new Error(
					normalizedPages.length === pageCount
						? 'This PDF already contains extractable text. Use Save copy instead.'
						: `${describePages(normalizedPages)} already contain extractable text. Use Save copy instead.`
				);
			}
			if (result.pages.length === 0) {
				throw new Error(
					normalizedPages.length === 1
						? `OCR found no searchable text on page ${normalizedPages[0]}`
						: `OCR found no searchable text in ${describePages(normalizedPages)}`
				);
			}

			const saveResult = await pdfSaveSearchableOcrCopy(path, result.pages, destPath);
			showMessageToast({ message: `Saved OCR copy → ${saveResult.output_path}` });
		}, normalizedPages.length === pageCount ? 'Saved OCR PDF copy' : `Saved OCR copy for ${describePages(normalizedPages)}`);
	}

	async function saveSelectedPagesSearchableOcrCopy(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length <= 1) {
			selectedPage = normalizedPages[0] ?? selectedPage;
			await saveSearchableOcrCopy([selectedPage]);
			return;
		}
		await saveSearchableOcrCopy(normalizedPages);
	}

	async function saveAllSearchableOcrCopy(): Promise<void> {
		await saveSearchableOcrCopy();
	}

	function getRedactionAnnotations(): PdfAnnotation[] {
		return annotations.filter((annotation) => annotation.kind === 'redaction');
	}

	function annotationToNormalizedRect(annotation: PdfAnnotation): PdfNormalizedRectInput {
		return {
			x: annotation.x,
			y: annotation.y,
			width: annotation.width,
			height: annotation.height
		};
	}

	function normalizedRectsIntersect(
		left: PdfNormalizedRectInput,
		right: { x: number; y: number; width: number; height: number }
	): boolean {
		const leftRight = left.x + left.width;
		const leftBottom = left.y + left.height;
		const rightRight = right.x + right.width;
		const rightBottom = right.y + right.height;
		return left.x < rightRight && leftRight > right.x && left.y < rightBottom && leftBottom > right.y;
	}

	// 🔍 SEARCH: "pdf native redaction collector" - builds a text-aware redaction payload by matching redaction boxes against pdf.js text items on each page.
	// CRITICAL for next agent:
	// 1) Text is targeted when it is unique on the page or when every occurrence of that text is fully covered by redaction boxes.
	// 2) This stays additive to the safer raster redaction export; it is the higher-fidelity path for text PDFs, not the universal fallback.
	// 3) Do-not-break rule: always destroy the loaded PDF handle and clean up each page even if payload collection fails midway.
	async function collectNativeRedactionPages(): Promise<PdfNativeRedactionPageInput[]> {
		const redactionAnnotations = getRedactionAnnotations();
		if (redactionAnnotations.length === 0) return [];

		const annotationsByPage = new Map<number, PdfAnnotation[]>();
		for (const annotation of redactionAnnotations) {
			const pageAnnotations = annotationsByPage.get(annotation.pageNumber) ?? [];
			pageAnnotations.push(annotation);
			annotationsByPage.set(annotation.pageNumber, pageAnnotations);
		}

		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const pages: PdfNativeRedactionPageInput[] = [];
			for (const [pageNumber, pageAnnotations] of Array.from(annotationsByPage.entries()).sort((left, right) => left[0] - right[0])) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const snapshot = await extractPdfPageTextSnapshot(page);
					const rects = pageAnnotations.map(annotationToNormalizedRect);
					const textCounts = snapshot.items.reduce((counts, item) => {
						const normalizedText = item.text.trim();
						if (!normalizedText) return counts;
						counts.set(normalizedText, (counts.get(normalizedText) ?? 0) + 1);
						return counts;
					}, new Map<string, number>());
					const coveredTextCounts = snapshot.items.reduce((counts, item) => {
						const normalizedText = item.text.trim();
						if (!normalizedText) return counts;
						if (!rects.some((rect) => normalizedRectsIntersect(rect, item))) return counts;
						counts.set(normalizedText, (counts.get(normalizedText) ?? 0) + 1);
						return counts;
					}, new Map<string, number>());
					const textTargets = snapshot.items.flatMap((item) => {
						const normalizedText = item.text.trim();
						if (!normalizedText) return [];
						if (!rects.some((rect) => normalizedRectsIntersect(rect, item))) return [];
						const totalCount = textCounts.get(normalizedText) ?? 0;
						const coveredCount = coveredTextCounts.get(normalizedText) ?? 0;
						if (totalCount !== 1 && totalCount !== coveredCount) return [];
						return [{ text: normalizedText }];
					});
					pages.push({ pageNumber, rects, textTargets });
				} finally {
					page.cleanup();
				}
			}
			return pages;
		} finally {
			await loadedPdf.destroy();
		}
	}

	function drawRedactionBoxesOnCanvas(
		context: CanvasRenderingContext2D,
		canvasWidth: number,
		canvasHeight: number,
		pageAnnotations: PdfAnnotation[]
	): void {
		context.save();
		context.fillStyle = '#000000';
		for (const annotation of pageAnnotations) {
			const left = Math.max(0, Math.min(canvasWidth, annotation.x * canvasWidth));
			const top = Math.max(0, Math.min(canvasHeight, annotation.y * canvasHeight));
			const width = Math.max(0, Math.min(canvasWidth - left, annotation.width * canvasWidth));
			const height = Math.max(0, Math.min(canvasHeight - top, annotation.height * canvasHeight));
			if (width <= 0 || height <= 0) continue;
			context.fillRect(left, top, width, height);
		}
		context.restore();
	}

	// 🔍 SEARCH: "pdf redacted raster export" - renders every PDF page to an image, burns in staged redaction boxes, and prepares a truly sanitized copy export.
	// CRITICAL for next agent:
	// 1) This intentionally rasterizes the saved redacted copy so hidden text/vector content under redactions cannot be recovered.
	// 2) Redaction rectangles are drawn from normalized workspace annotations onto offscreen canvases, not taken from the visible viewport.
	// 3) Do-not-break rule: export every page in original order or the backend redacted-copy builder will reject the payload.
	async function renderRedactedPdfPages(): Promise<PdfRasterPageInput[]> {
		const redactionAnnotations = getRedactionAnnotations();
		const annotationsByPage = new Map<number, PdfAnnotation[]>();
		for (const annotation of redactionAnnotations) {
			const pageAnnotations = annotationsByPage.get(annotation.pageNumber) ?? [];
			pageAnnotations.push(annotation);
			annotationsByPage.set(annotation.pageNumber, pageAnnotations);
		}

		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const rasterPages: PdfRasterPageInput[] = [];
			for (let pageNumber = 1; pageNumber <= loadedPdf.document.numPages; pageNumber += 1) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const viewport = page.getViewport({ scale: PDF_REDACTION_EXPORT_SCALE });
					const canvas = document.createElement('canvas');
					canvas.width = Math.max(1, Math.round(viewport.width));
					canvas.height = Math.max(1, Math.round(viewport.height));
					const context = canvas.getContext('2d', { alpha: false });
					if (!context) {
						throw new Error('Could not create redaction export canvas context');
					}
					context.clearRect(0, 0, canvas.width, canvas.height);
					await page.render({
						canvasContext: context,
						viewport,
						background: 'rgb(255,255,255)'
					}).promise;

					const pageAnnotations = annotationsByPage.get(pageNumber) ?? [];
					if (pageAnnotations.length > 0) {
						drawRedactionBoxesOnCanvas(context, canvas.width, canvas.height, pageAnnotations);
					}

					rasterPages.push({
						pageNumber,
						imageBase64: canvas.toDataURL('image/png').split(',')[1]?.trim() ?? '',
						dpi: PDF_REDACTION_EXPORT_SCALE * 72
					});
				} finally {
					page.cleanup();
				}
			}
			return rasterPages;
		} finally {
			await loadedPdf.destroy();
		}
	}

	// 🔍 SEARCH: "pdf save redacted copy" - preview-confirmed export that permanently burns staged redaction boxes into a new PDF copy.
	// CRITICAL for next agent:
	// 1) This is the destructive-content version of redaction and must stay a derived-file save, never an in-place overwrite.
	// 2) The pending action description is the user-facing safety check before rasterization removes underlying content.
	// 3) Do-not-break rule: if there are no redaction annotations, exit early with a friendly toast instead of building a needless raster copy.
	function saveRedactedPdfCopy(): void {
		const redactionAnnotations = getRedactionAnnotations();
		if (redactionAnnotations.length === 0) {
			showMessageToast({ message: 'No redactions to apply' });
			return;
		}
		const redactedPages = normalizePageNumbers(redactionAnnotations.map((annotation) => annotation.pageNumber));
		queuePendingPdfAction({
			title: `Save redacted copy with ${redactionAnnotations.length} redaction${redactionAnnotations.length === 1 ? '' : 's'}?`,
			description: `Permanently apply staged redactions on ${describePages(redactedPages)} and save a derived PDF copy.`,
			applyLabel: 'Save redacted copy',
			runner: async () => {
				const destPath = (await pickSavePdfPath(path, defaultDerivedRedactedPdfName(path)).catch(() => null))?.trim();
				if (!destPath) return;

				await runWorkspaceMutation(async () => {
					const pages = await renderRedactedPdfPages();
					const result = await pdfSaveRedactedCopy(path, pages, destPath);
					showMessageToast({ message: `Saved redacted PDF → ${result.output_path}` });
				}, 'Saved redacted PDF copy');
			}
		});
	}

	// 🔍 SEARCH: "pdf save native redacted copy" - higher-fidelity redaction export that removes fully covered text chunks and draws native PDF blackout boxes.
	// CRITICAL for next agent:
	// 1) This preserves native page content when possible, but the raster redacted copy remains the safer fallback for scans or repeated text.
	// 2) Native redaction targets page text only when every occurrence is covered by the current redaction boxes to avoid collateral removal elsewhere on the page.
	// 3) If the backend cannot structurally remove every covered text target, it must fail back to the raster-safe export instead of saving a misleading box-only native copy.
	// 4) Do-not-break rule: if no unique native text targets are found, steer users back to the raster redacted copy instead of pretending the job is fully structural.
	function saveNativeRedactedPdfCopy(): void {
		const redactionAnnotations = getRedactionAnnotations();
		if (redactionAnnotations.length === 0) {
			showMessageToast({ message: 'No redactions to apply' });
			return;
		}
		const redactedPages = normalizePageNumbers(redactionAnnotations.map((annotation) => annotation.pageNumber));
		queuePendingPdfAction({
			title: `Save native redacted copy with ${redactionAnnotations.length} redaction${redactionAnnotations.length === 1 ? '' : 's'}?`,
			description: `Remove fully covered text chunks on ${describePages(redactedPages)} and keep the rest of the PDF native when structural removal succeeds. Use Save redacted copy for the raster-safe export or if native cleanup cannot be guaranteed.`,
			applyLabel: 'Save native copy',
			runner: async () => {
				const destPath = (await pickSavePdfPath(path, defaultDerivedNativeRedactedPdfName(path)).catch(() => null))?.trim();
				if (!destPath) return;

				await runWorkspaceMutation(async () => {
					const pages = await collectNativeRedactionPages();
					const nativeTargetCount = pages.reduce((count, page) => count + page.textTargets.length, 0);
					if (nativeTargetCount === 0) {
						throw new Error('No fully covered native text targets were found inside the current redactions. Use Save redacted copy for the raster-safe export.');
					}
					const result = await pdfSaveNativeRedactedCopy(path, pages, destPath);
					showMessageToast({ message: `Saved native redacted PDF → ${result.output_path}` });
				}, 'Saved native redacted PDF copy');
			}
		});
	}

	// 🔍 SEARCH: "pdf page png render export" - offscreen pdf.js page rendering used for multi-page PNG exports without depending on visible canvas state.
	// CRITICAL for next agent:
	// 1) This uses a dedicated export render path so selected pages can convert even if they are off-screen.
	// 2) Batch export writes deterministic sibling PNG filenames next to the source PDF.
	// 3) Do-not-break rule: always destroy the loaded PDF handle and clean up each page after rendering.
	async function renderPdfPagesToPng(pageNumbers: number[]): Promise<Array<{ pageNumber: number; destPath: string; base64Data: string }>> {
		const loadedPdf = await loadPdfDocument(srcUrl);
		try {
			const normalizedPages = pageNumbers
				.filter((pageNumber, index, source) => source.indexOf(pageNumber) === index)
				.filter((pageNumber) => Number.isFinite(pageNumber) && pageNumber >= 1 && pageNumber <= loadedPdf.document.numPages)
				.sort((left, right) => left - right);
			const exportedPages: Array<{ pageNumber: number; destPath: string; base64Data: string }> = [];

			for (const pageNumber of normalizedPages) {
				const page = await loadedPdf.document.getPage(pageNumber);
				try {
					const canvas = document.createElement('canvas');
					await renderPdfPage(page, canvas, PDF_IMAGE_EXPORT_RENDER_SCALE);
					const base64Data = canvas.toDataURL('image/png').split(',')[1]?.trim() ?? '';
					if (!base64Data) {
						throw new Error(`Could not render page ${pageNumber} as PNG`);
					}
					exportedPages.push({
						pageNumber,
						destPath: defaultDerivedPageImagePath(path, pageNumber),
						base64Data
					});
				} finally {
					page.cleanup();
				}
			}

			return exportedPages;
		} finally {
			await loadedPdf.destroy();
		}
	}

	// 🔍 SEARCH: "pdf selected pages png export" - batch PNG export for organizer-selected pages using derived sibling output names.
	// CRITICAL for next agent:
	// 1) Single-page selection falls back to the existing prompt-based convert flow.
	// 2) Multi-page exports save next to the source PDF with deterministic `page-N.png` names.
	// 3) Do-not-break rule: batch convert stays non-destructive and must not touch annotation/search/form state.
	async function convertSelectedPagesToPng(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length <= 1) {
			selectedPage = normalizedPages[0] ?? selectedPage;
			await convertCurrentPageToPng();
			return;
		}

		await runWorkspaceMutation(async () => {
			const exportedPages = await renderPdfPagesToPng(normalizedPages);
			for (const exportedPage of exportedPages) {
				await saveFileBase64(exportedPage.destPath, exportedPage.base64Data);
			}
			showMessageToast({
				message: `Converted ${describePages(normalizedPages)} → ${exportedPages.length} PNG files`
			});
		}, `Converted ${describePages(normalizedPages)} to PNG`);
	}

	// 🔍 SEARCH: "pdf all pages png export" - full-document PNG export that writes one image file per page next to the source PDF.
	// CRITICAL for next agent:
	// 1) This is the bulk conversion path for exporting an entire PDF as page images.
	// 2) Output naming reuses the same deterministic sibling-page pattern as selected-page export.
	// 3) Do-not-break rule: keep full-document conversion separate from the current single-page picker flow.
	async function convertAllPagesToPng(): Promise<void> {
		const allPages = Array.from({ length: Math.max(0, pageCount) }, (_, index) => index + 1);
		if (allPages.length === 0) {
			showMessageToast({ message: 'No pages available to convert' });
			return;
		}
		await convertSelectedPagesToPng(allPages);
	}

	async function deleteSelectedPage(): Promise<void> {
		if (pageCount <= 1) {
			showMessageToast({ message: 'Cannot delete the last page' });
			return;
		}

		const pageToDelete = selectedPage;
		queuePendingPdfAction({
			title: `Delete page ${pageToDelete}?`,
			description: 'This updates the current PDF in place and removes the selected page.',
			applyLabel: 'Apply',
			runner: async () => {
				await runWorkspaceMutation(async () => {
					const result = await pdfDeletePages(path, [pageToDelete]);
					remapAnnotationsAfterDelete(pageToDelete);
					pageCount = result.page_count;
					selectedPage = Math.min(pageToDelete, Math.max(1, result.page_count));
					onReload();
				}, `Deleted page ${pageToDelete}`);
			}
		});
	}

	async function deleteSelectedPages(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length <= 1) {
			await deleteSelectedPage();
			return;
		}
		if (normalizedPages.length >= pageCount) {
			showMessageToast({ message: 'Cannot delete every page' });
			return;
		}

		const firstDeletedPage = normalizedPages[0] ?? selectedPage;
		queuePendingPdfAction({
			title: `Delete ${describePages(normalizedPages)}?`,
			description: 'This updates the current PDF in place and removes the selected pages.',
			applyLabel: 'Apply',
			runner: async () => {
				await runWorkspaceMutation(async () => {
					const result = await pdfDeletePages(path, normalizedPages);
					remapAnnotationsAfterDeletePages(normalizedPages);
					const nextSelectedPage = Math.min(firstDeletedPage, Math.max(1, result.page_count));
					selectedPage = nextSelectedPage;
					organizerSelectedPages = [nextSelectedPage];
					pageCount = result.page_count;
					onReload();
				}, `Deleted ${describePages(normalizedPages)}`);
			}
		});
	}

	// 🔍 SEARCH: "pdf delete blank pages command" - scans the PDF for blank pages, previews the plan, then removes only those blank pages in place.
	// CRITICAL for next agent:
	// 1) Detection stays read-only until the user applies the pending confirmation strip.
	// 2) Blank-page deletion reuses the existing backend delete command and annotation remap flow.
	// 3) Do-not-break rule: never allow this command to delete every page in the document.
	async function deleteBlankPages(pageNumbers?: number[]): Promise<void> {
		if (pageNumbers && pageNumbers.length === 0) {
			showMessageToast({ message: 'No valid pages provided' });
			return;
		}
		const targetPages = pageNumbers?.length ? normalizePageNumbers(pageNumbers) : undefined;
		const blankPages = await detectBlankPages(targetPages);
		if (blankPages.length === 0) {
			showMessageToast({
				message: targetPages?.length
					? `No blank pages found in ${describePages(targetPages)}`
					: 'No blank pages found'
			});
			return;
		}
		if (blankPages.length >= pageCount) {
			showMessageToast({ message: 'Cannot delete every page' });
			return;
		}

		queuePendingPdfAction({
			title: `Delete ${blankPages.length} blank page${blankPages.length === 1 ? '' : 's'}?`,
			description: `Remove detected blank ${describePages(blankPages)} from the current PDF.`,
			applyLabel: 'Apply',
			runner: async () => {
				await runWorkspaceMutation(async () => {
					const result = await pdfDeletePages(path, blankPages);
					remapAnnotationsAfterDeletePages(blankPages);
					const nextSelectedPage = Math.min(blankPages[0] ?? selectedPage, Math.max(1, result.page_count));
					selectedPage = nextSelectedPage;
					organizerSelectedPages = [nextSelectedPage];
					pageCount = result.page_count;
					onReload();
				}, `Deleted ${blankPages.length} blank page${blankPages.length === 1 ? '' : 's'}`);
			}
		});
	}

	async function moveSelectedPage(delta: -1 | 1): Promise<void> {
		const order = buildSwappedPageOrder(pageCount, selectedPage, delta);
		if (!order) {
			showMessageToast({ message: 'Page cannot move further' });
			return;
		}

		const pageToMove = selectedPage;
		const nextPage = selectedPage + delta;
		queuePendingPdfAction({
			title: `Move page ${pageToMove} ${delta < 0 ? 'up' : 'down'}?`,
			description: `Reorder the current PDF so page ${pageToMove} swaps with page ${nextPage}.`,
			applyLabel: 'Apply',
			runner: async () => {
				await runWorkspaceMutation(async () => {
					await pdfReorderPages(path, order);
					remapAnnotationsAfterSwap(pageToMove, nextPage);
					selectedPage = nextPage;
					onReload();
				}, `Moved page ${pageToMove} ${delta < 0 ? 'up' : 'down'}`);
			}
		});
	}

	// 🔍 SEARCH: "pdf organizer drag reorder" - arbitrary move-to-page flow used by organizer drag-and-drop.
	// CRITICAL for next agent:
	// 1) Drag reorder queues the same lightweight Apply/Cancel confirmation strip as other in-place organizer mutations.
	// 2) Moving a page updates local annotation page numbers through `remapAnnotationsAfterMove` so overlays stay aligned after reload.
	// 3) Do-not-break rule: treat same-page drops as no-ops and never send incomplete orders to the backend.
	async function moveSelectedPageTo(targetPage: number): Promise<void> {
		const pageToMove = selectedPage;
		const order = buildMovedPageOrder(pageCount, pageToMove, targetPage);
		if (!order) {
			showMessageToast({ message: pageToMove === targetPage ? 'Page is already there' : 'Page cannot move there' });
			return;
		}

		queuePendingPdfAction({
			title: `Move page ${pageToMove} to ${targetPage}?`,
			description: `Reorder the current PDF so page ${pageToMove} lands before the current page ${targetPage} slot.`,
			applyLabel: 'Apply',
			runner: async () => {
				await runWorkspaceMutation(async () => {
					await pdfReorderPages(path, order);
					remapAnnotationsAfterMove(pageToMove, targetPage);
					selectedPage = targetPage;
					organizerSelectedPages = [targetPage];
					onReload();
				}, `Moved page ${pageToMove} to ${targetPage}`);
			}
		});
	}

	// 🔍 SEARCH: "pdf rotate command" - organizer page rotation path that keeps PDF mutations in the Rust backend
	// CRITICAL for next agent:
	// 1) Rotation is persisted through the backend command, not simulated in the viewer.
	// 2) Single and batch rotation both flow through the same backend command so organizer actions stay consistent.
	// 3) Do-not-break rule: always reload after rotate so thumbnails/canvas pick up the saved page metadata change.
	async function rotateSelectedPage(): Promise<void> {
		const pageToRotate = selectedPage;
		queuePendingPdfAction({
			title: `Rotate page ${pageToRotate}?`,
			description: 'Rotate the selected page by 90° and save the change into the current PDF.',
			applyLabel: 'Apply',
			runner: async () => {
				await runWorkspaceMutation(async () => {
					await pdfRotatePages(path, [pageToRotate], 90);
					onReload();
				}, `Rotated page ${pageToRotate}`);
			}
		});
	}

	async function rotateSelectedPages(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length <= 1) {
			await rotateSelectedPage();
			return;
		}

		queuePendingPdfAction({
			title: `Rotate ${describePages(normalizedPages)}?`,
			description: 'Rotate the selected pages by 90° and save the change into the current PDF.',
			applyLabel: 'Apply',
			runner: async () => {
				await runWorkspaceMutation(async () => {
					await pdfRotatePages(path, normalizedPages, 90);
					selectedPage = normalizedPages[0] ?? selectedPage;
					onReload();
				}, `Rotated ${describePages(normalizedPages)}`);
			}
		});
	}

	// 🔍 SEARCH: "pdf split command" - organizer split flow that exports selected pages as separate PDF files using the existing Rust backend
	// CRITICAL for next agent:
	// 1) This split action is non-destructive; it produces derived output files and never mutates the current PDF.
	// 2) Selected pages are exported as one-page ranges for now; range grouping can build on the same backend later.
	// 3) Do-not-break rule: keep split independent from annotation/search state because it is an external export action.
	async function splitSelectedPages(pageNumbers: number[]): Promise<void> {
		const normalizedPages = pageNumbers.length > 0 ? normalizePageNumbers(pageNumbers) : getBatchPageSelection();
		if (normalizedPages.length === 0) {
			showMessageToast({ message: 'No pages selected to split' });
			return;
		}

		await runWorkspaceMutation(async () => {
			const result = await pdfSplit(path, normalizedPages.map((pageNumber) => [pageNumber]));
			showMessageToast({
				message: `Split ${describePages(normalizedPages)} → ${result.output_paths.length} files`
			});
		}, `Split ${describePages(normalizedPages)}`);
	}

	// 🔍 SEARCH: "pdf compress command" - command-bar export flow that writes a derived optimized PDF file and leaves the current document untouched
	// CRITICAL for next agent:
	// 1) Compress is intentionally non-destructive and should report the output path back to the user.
	// 2) This currently uses backend optimize/save only; do not oversell it as image downsampling.
	// 3) Do-not-break rule: keep compress independent from organizer selection because it targets the whole current PDF.
	async function compressCurrentPdf(): Promise<void> {
		await runWorkspaceMutation(async () => {
			const result = await pdfCompress(path);
			showMessageToast({ message: `Compressed PDF → ${result.output_path}` });
		}, 'Compressed PDF');
	}

	// 🔍 SEARCH: "pdf save copy flow" - generic non-destructive save-as style export for the current PDF from toolbar, organizer, and command chips.
	// CRITICAL for next agent:
	// 1) This copies the current on-disk PDF exactly and must stay separate from annotation/form export flows.
	// 2) Save copy is always a derived output path chosen by the user.
	// 3) Do-not-break rule: if the picker is cancelled, exit silently without changing workspace state.
	async function saveCurrentPdfCopy(): Promise<void> {
		const destPath = (await pickSavePdfPath(path, defaultDerivedPdfName(path, 'copy')).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await pdfSaveCopy(path, destPath);
			const outputPath = result.output_path?.trim() ?? '';
			const parentIndex = Math.max(outputPath.lastIndexOf('\\'), outputPath.lastIndexOf('/'));
			const outputParent = parentIndex > 0 ? outputPath.slice(0, parentIndex) : '';
			// 🔍 SEARCH: "pdf save copy refresh" | "pdf save copy p2 sync" - save-copy should proactively refresh the destination folder tree.
			// CRITICAL for next agent:
			// 1) Save copy can create a sibling file outside the current tree snapshot, so notify P2/P3 folder panels immediately.
			// 2) The folder refresh event must target the destination parent, not always the source PDF parent.
			// 3) Do-not-break rule: keep this non-blocking; picker success should still toast even if no panel is open on that folder.
			if (outputParent && typeof window !== 'undefined') {
				llog('PW', 'PDF_SAVE_COPY_REFRESH', outputParent, `output=${outputPath}`);
				window.dispatchEvent(
					new CustomEvent('filesup:refresh-folders', {
						detail: {
							folders: [outputParent],
							reason: 'pdf-save-copy',
							source: 'P3'
						}
					})
				);
			}
			showMessageToast({ message: `Saved PDF copy → ${result.output_path}` });
		}, 'Saved PDF copy');
	}

	// 🔍 SEARCH: "pdf protected copy action" - non-destructive save flow that writes a password-protected PDF copy with copy/edit locked by default.
	// CRITICAL for next agent:
	// 1) This remains a derived-file export and must never overwrite the source PDF.
	// 2) Password collection stays in the inline workspace panel, while the backend owns actual PDF encryption.
	// 3) Do-not-break rule: if validation fails or the picker is cancelled, keep the panel open so the user can correct and retry.
	async function saveProtectedPdfCopy(): Promise<void> {
		openProtectedCopyPanel();
	}

	async function applyProtectedPdfCopy(): Promise<void> {
		const protection = buildProtectionOptionsFromDraft();
		if (!protection) return;
		const destPath = (await pickSavePdfPath(path, defaultDerivedProtectedPdfName(path)).catch(() => null))?.trim();
		if (!destPath) return;

		if (isRunningCommand) return;
		isRunningCommand = true;
		try {
			const result = await pdfSaveProtectedCopy(path, protection, destPath);
			const presetLabel = getProtectionPresetLabel(protection.permissionsPreset ?? 'read-only');
			const ownerLabel = protection.ownerPassword?.trim() ? 'custom owner password' : 'auto owner password';
			protectionDraft = null;
			showMessageToast({ message: `Saved protected PDF (${presetLabel} · ${ownerLabel}) → ${result.output_path}` });
		} catch (error) {
			const message = formatProtectedCopyError(error);
			updateProtectionDraft({ errorMessage: message });
			showMessageToast({ message });
		} finally {
			isRunningCommand = false;
		}
	}

	// 🔍 SEARCH: "pdf highlight export action" - saves current local highlight overlays into a derived annotated PDF file
	// CRITICAL for next agent:
	// 1) Export keeps the current workspace annotations intact; it writes a new PDF instead of mutating the open file.
	// 2) The backend owns rectangle conversion and PDF annotation embedding; frontend sends normalized highlight data only.
	// 3) Do-not-break rule: picker cancel is a normal exit path and should not emit failure noise.
	async function exportHighlightsToPdf(): Promise<void> {
		if (annotations.length === 0) {
			showMessageToast({ message: 'No annotations to save' });
			return;
		}

		const destPath = (await pickSavePdfPath(path, defaultDerivedPdfName(path, 'annotated')).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await pdfExportHighlights(path, annotations, destPath);
			showMessageToast({ message: `Saved annotations → ${result.output_path}` });
		}, 'Saved annotations to PDF');
	}

	// 🔍 SEARCH: "pdf fill form export" - saves a derived PDF copy with current form values written into AcroForm fields.
	// CRITICAL for next agent:
	// 1) This is non-destructive and must always export to a derived file path.
	// 2) Only editable text, checkbox, radio, and choice fields are included in this save-filled slice, including multi-select list boxes.
	// 3) Do-not-break rule: if the current PDF has no editable fields, exit with a friendly toast instead of surfacing a backend error.
	async function saveFilledFormCopy(): Promise<void> {
		const filledFields = buildFormFieldInputs();
		if (filledFields.length === 0) {
			showMessageToast({ message: 'No editable PDF form fields found' });
			return;
		}

		const destPath = (await pickSavePdfPath(path, defaultDerivedPdfName(path, 'filled')).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await pdfFillFormFields(path, filledFields, destPath);
			showMessageToast({ message: `Saved filled PDF → ${result.output_path}` });
		}, 'Saved filled PDF');
	}

	// 🔍 SEARCH: "pdf sign export action" - saves a derived PDF with a visible signature stamp on the focused page
	// CRITICAL for next agent:
	// 1) This is a visible sign/export helper, not certificate-based digital signing.
	// 2) Prefer an actual signature widget on the focused page when present; otherwise fall back to the page-corner stamp.
	// 3) Do-not-break rule: keep signing non-destructive and always route through a save destination.
	async function signCurrentPdf(): Promise<void> {
		const pageToSign = selectedPage;
		const destPath = (await pickSavePdfPath(path, defaultDerivedPdfName(path, `signed-p${pageToSign}`)).catch(() => null))?.trim();
		if (!destPath) return;
		const signatureLabel = `Signed with filesUp · ${new Date().toISOString().slice(0, 10)}`;
		const signatureField = getSignableSignatureField(pageToSign);

		await runWorkspaceMutation(async () => {
			const result = await pdfExportSignatureStamp(
				path,
				pageToSign,
				signatureLabel,
				destPath,
				signatureField
					? {
						x: signatureField.x,
						y: signatureField.y,
						width: signatureField.width,
						height: signatureField.height
					}
					: undefined
			);
			showMessageToast({
				message: signatureField
					? `Signed field ${signatureField.name} → ${result.output_path}`
					: `Signed PDF → ${result.output_path}`
			});
		}, signatureField ? `Signed field ${signatureField.name}` : `Signed page ${pageToSign}`);
	}

	// 🔍 SEARCH: "pdf merge picker flow" - native source/destination picker path for combining the current PDF with another PDF file
	// CRITICAL for next agent:
	// 1) Merge remains non-destructive by saving to a user-chosen output path.
	// 2) Keep the current document first in sourcePaths so page order matches user expectation.
	// 3) Do-not-break rule: picker cancel is a normal no-op and must not surface as an error toast.
	async function mergeWithPickedPdf(): Promise<void> {
		const sourcePath = (await pickOpenPdfPath(path).catch(() => null))?.trim();
		if (!sourcePath) return;
		if (sourcePath === path) {
			showMessageToast({ message: 'Pick a different PDF to merge' });
			return;
		}
		const destPath = (await pickSavePdfPath(path, defaultDerivedPdfName(path, 'merged')).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await pdfMerge([path, sourcePath], destPath);
			showMessageToast({ message: `Merged PDF → ${result.output_path}` });
		}, 'Merged PDF');
	}

	// 🔍 SEARCH: "pdf insert picker flow" - native source/destination picker path for inserting another PDF into the current document near the focused page
	// CRITICAL for next agent:
	// 1) Insert is non-destructive here; it exports to a chosen output path instead of overwriting the source PDF.
	// 2) Position uses selectedPage + 1 so the inserted PDF lands after the focused page.
	// 3) Do-not-break rule: keep insert independent from organizer batch selection until true multi-insert UX exists.
	async function insertPickedPdf(): Promise<void> {
		const sourcePath = (await pickOpenPdfPath(path).catch(() => null))?.trim();
		if (!sourcePath) return;
		if (sourcePath === path) {
			showMessageToast({ message: 'Pick a different PDF to insert' });
			return;
		}
		const destPath = (await pickSavePdfPath(path, defaultDerivedPdfName(path, `insert-p${selectedPage}`)).catch(() => null))?.trim();
		if (!destPath) return;

		await runWorkspaceMutation(async () => {
			const result = await pdfInsertPages(path, sourcePath, selectedPage + 1, destPath);
			showMessageToast({ message: `Inserted PDF → ${result.output_path}` });
		}, `Inserted PDF after page ${selectedPage}`);
	}

	// 🔍 SEARCH: "pdf convert page export" - focused-page PNG export that saves the currently rendered canvas to disk through the existing base64 file saver
	// CRITICAL for next agent:
	// 1) Convert currently means PDF page → PNG snapshot, not whole-document format conversion.
	// 2) Workspace keeps the destination path and request id so async canvas export results map to the correct save action.
	// 3) Do-not-break rule: always clear pending export state after success or failure so later exports are not poisoned by stale paths.
	async function convertCurrentPageToPng(): Promise<void> {
		if (isRunningCommand) return;
		const pageToExport = selectedPage;
		const destPath = (await pickSaveImagePath(path, defaultDerivedPageImageName(path, pageToExport)).catch(() => null))?.trim();
		if (!destPath) return;

		pendingPageImageExportDestPath = destPath;
		pageImageExportPage = pageToExport;
		pageImageExportRequestId += 1;
		isRunningCommand = true;
	}

	async function handlePageImageExport(result: {
		requestId: number;
		pageNumber: number;
		base64Data?: string;
		error?: string;
	}): Promise<void> {
		if (result.requestId !== pageImageExportRequestId) return;
		const destPath = pendingPageImageExportDestPath;
		pendingPageImageExportDestPath = '';
		isRunningCommand = false;

		if (!destPath) {
			showMessageToast({ message: 'Missing export destination' });
			return;
		}
		if (result.error || !result.base64Data) {
			showMessageToast({ message: result.error ?? 'Could not export page image' });
			return;
		}

		try {
			await saveFileBase64(destPath, result.base64Data);
			showMessageToast({ message: `Converted page ${result.pageNumber} → ${destPath}` });
		} catch (error) {
			showMessageToast({
				message: error instanceof Error ? error.message : 'Could not save page image'
			});
		}
	}

	async function handleCommand(command: string): Promise<void> {
		const normalizedCommand = command.trim().toLowerCase();
		const smartCommand = parseSmartPdfCommand(normalizedCommand);
		if (smartCommand) {
			if ('pageNumbers' in smartCommand && smartCommand.pageNumbers?.length) {
				selectedPage = smartCommand.pageNumbers[0] ?? selectedPage;
				organizerSelectedPages = smartCommand.pageNumbers;
			}
			switch (smartCommand.kind) {
				case 'compare-pdf':
					await compareCurrentPdf(Boolean(smartCommand.forcePicker));
					return;
				case 'extract-structured-json':
					await exportStructuredPdfJson(smartCommand.pageNumbers);
					return;
				case 'extract-structured-csv':
					await exportStructuredPdfCsv(smartCommand.pageNumbers);
					return;
				case 'compress':
					await compressCurrentPdf();
					return;
				case 'save-copy':
					await saveCurrentPdfCopy();
					return;
				case 'save-native-redacted-copy':
					saveNativeRedactedPdfCopy();
					return;
				case 'save-protected-copy':
					await saveProtectedPdfCopy();
					return;
				case 'save-redacted-copy':
					saveRedactedPdfCopy();
					return;
				case 'delete-pages':
					await deleteSelectedPages(smartCommand.pageNumbers);
					return;
				case 'delete-blank':
					await deleteBlankPages(smartCommand.pageNumbers);
					return;
				case 'extract-pages':
					await extractSelectedPages(smartCommand.pageNumbers);
					return;
				case 'extract-text':
					if (smartCommand.pageNumbers?.length) {
						await extractSelectedPagesText(smartCommand.pageNumbers);
						return;
					}
					await extractAllPdfText();
					return;
				case 'rotate-pages':
					await rotateSelectedPages(smartCommand.pageNumbers);
					return;
				case 'ocr-text':
					if (smartCommand.pageNumbers?.length) {
						await ocrSelectedPagesText(smartCommand.pageNumbers);
						return;
					}
					await ocrAllPdfText();
					return;
				case 'ocr-copy':
					if (smartCommand.pageNumbers?.length) {
						await saveSelectedPagesSearchableOcrCopy(smartCommand.pageNumbers);
						return;
					}
					await saveAllSearchableOcrCopy();
					return;
				case 'convert-png':
					if (smartCommand.pageNumbers?.length) {
						await convertSelectedPagesToPng(smartCommand.pageNumbers);
						return;
					}
					await convertAllPagesToPng();
					return;
				case 'split-pages':
					if (smartCommand.everyPage) {
						await splitSelectedPages(Array.from({ length: Math.max(0, pageCount) }, (_, index) => index + 1));
						return;
					}
					await splitSelectedPages(smartCommand.pageNumbers ?? []);
					return;
			}
		}
		if (normalizedCommand === 'organize') {
			annotationTool = 'none';
			activeMode = activeMode === 'organize' ? 'view' : 'organize';
			return;
		}
		if (
			normalizedCommand === 'select all pages' ||
			normalizedCommand === 'select every page' ||
			normalizedCommand === 'organize all pages'
		) {
			selectAllPagesForOrganize();
			return;
		}
		if (
			normalizedCommand === 'clear selection' ||
			normalizedCommand === 'clear page selection' ||
			normalizedCommand === 'clear organizer selection'
		) {
			clearOrganizerSelectionFromCommand();
			return;
		}

		const selectOrganizerPageMatch = normalizedCommand.match(/^(?:select|organize)\s+page\s+(\d+)$/);
		if (selectOrganizerPageMatch) {
			selectPagesForOrganize(
				parsePageNumbersFromFragment(selectOrganizerPageMatch[1] ?? ''),
				'command bar'
			);
			return;
		}

		const selectOrganizerPagesMatch = normalizedCommand.match(/^(?:select|organize)\s+pages?\s+([\d,\s-]+)$/);
		if (selectOrganizerPagesMatch) {
			selectPagesForOrganize(
				parsePageNumbersFromFragment(selectOrganizerPagesMatch[1] ?? ''),
				'command bar'
			);
			return;
		}
		if (
			normalizedCommand === 'compare' ||
			normalizedCommand === 'compare pdf' ||
			normalizedCommand === 'compare other panel' ||
			normalizedCommand === 'compare with other panel'
		) {
			await compareCurrentPdf();
			return;
		}
		if (
			normalizedCommand === 'compare another pdf' ||
			normalizedCommand === 'compare picked pdf' ||
			normalizedCommand === 'pick compare pdf'
		) {
			await compareCurrentPdf(true);
			return;
		}
		if (
			normalizedCommand === 'jump first compare page' ||
			normalizedCommand === 'jump first compared page' ||
			normalizedCommand === 'review first compare page' ||
			normalizedCommand === 'review first compared page'
		) {
			jumpToFirstComparedPage();
			return;
		}
		// 🔍 SEARCH: "pdf compare page command aliases" - keeps compare-page navigation tolerant of natural review phrasing while routing through one all-changed compare review path.
		// CRITICAL for next agent:
		// 1) Keep these aliases symmetric across compare vs compared wording so the command bar feels forgiving.
		// 2) `final` is intentionally treated like `last` here, matching the existing current-PDF change review phrasing.
		// 3) Do-not-break rule: these commands target all changed compare pages, not only current-PDF change-sequence pages.
		if (
			normalizedCommand === 'jump last compare page' ||
			normalizedCommand === 'jump last compared page' ||
			normalizedCommand === 'review last compare page' ||
			normalizedCommand === 'review last compared page' ||
			normalizedCommand === 'review final compare page' ||
			normalizedCommand === 'review final compared page'
		) {
			jumpToLastComparedPage();
			return;
		}
		if (
			normalizedCommand === 'next compare page' ||
			normalizedCommand === 'next compared page' ||
			normalizedCommand === 'review next compare page' ||
			normalizedCommand === 'review next compared page'
		) {
			jumpToAdjacentComparedPage(1);
			return;
		}
		if (
			normalizedCommand === 'previous compare page' ||
			normalizedCommand === 'prev compare page' ||
			normalizedCommand === 'previous compared page' ||
			normalizedCommand === 'prev compared page' ||
			normalizedCommand === 'review previous compare page' ||
			normalizedCommand === 'review previous compared page' ||
			normalizedCommand === 'review prev compare page' ||
			normalizedCommand === 'review prev compared page'
		) {
			jumpToAdjacentComparedPage(-1);
			return;
		}

		const reviewComparedPageMatch = normalizedCommand.match(/^(?:review|focus|jump\s+to)\s+compared\s+page\s+(\d+)$/);
		if (reviewComparedPageMatch) {
			reviewComparedPage(Number.parseInt(reviewComparedPageMatch[1] ?? '0', 10));
			return;
		}

		const reviewComparePageMatch = normalizedCommand.match(/^(?:review|focus|jump\s+to)\s+compare\s+page\s+(\d+)$/);
		if (reviewComparePageMatch) {
			reviewComparedPage(Number.parseInt(reviewComparePageMatch[1] ?? '0', 10));
			return;
		}
		if (
			normalizedCommand === 'jump first change' ||
			normalizedCommand === 'jump first compared change' ||
			normalizedCommand === 'review first change' ||
			normalizedCommand === 'review first compared change'
		) {
			jumpToFirstComparedChange();
			return;
		}
		// 🔍 SEARCH: "pdf compare change command aliases" - keeps current-PDF change-sequence review commands forgiving while staying separate from broader compare-page review.
		// CRITICAL for next agent:
		// 1) These aliases are only for the current-PDF diff sequence (`change N`), not the all-pages compare-page review path.
		// 2) Keep `final` symmetric with `last`, matching the broader compare-page phrasing and existing command-bar habits.
		// 3) Do-not-break rule: leave numbered `review change N` handling below untouched so sequence-step commands keep routing through the dedicated helpers.
		if (
			normalizedCommand === 'jump last change' ||
			normalizedCommand === 'jump last compared change' ||
			normalizedCommand === 'review last change' ||
			normalizedCommand === 'review last compared change' ||
			normalizedCommand === 'review final change' ||
			normalizedCommand === 'review final compared change'
		) {
			jumpToLastComparedChange();
			return;
		}
		if (
			normalizedCommand === 'next change' ||
			normalizedCommand === 'next compared change' ||
			normalizedCommand === 'review next change' ||
			normalizedCommand === 'review next compared change'
		) {
			jumpToAdjacentComparedReviewPage(1);
			return;
		}
		if (
			normalizedCommand === 'previous change' ||
			normalizedCommand === 'prev change' ||
			normalizedCommand === 'previous compared change' ||
			normalizedCommand === 'prev compared change' ||
			normalizedCommand === 'review previous change' ||
			normalizedCommand === 'review previous compared change' ||
			normalizedCommand === 'review prev change' ||
			normalizedCommand === 'review prev compared change'
		) {
			jumpToAdjacentComparedReviewPage(-1);
			return;
		}
		if (
			normalizedCommand === 'select changed pages' ||
			normalizedCommand === 'select compare changes' ||
			normalizedCommand === 'select compared changes' ||
			normalizedCommand === 'organize changed pages'
		) {
			selectComparedPages();
			return;
		}
		if (
			normalizedCommand === 'select text changed pages' ||
			normalizedCommand === 'select compare text changes' ||
			normalizedCommand === 'organize text changed pages'
		) {
			selectComparedTextPages();
			return;
		}
		if (
			normalizedCommand === 'select structured changed pages' ||
			normalizedCommand === 'select compare structured changes' ||
			normalizedCommand === 'organize structured changed pages'
		) {
			selectComparedStructuredPages();
			return;
		}
		if (
			normalizedCommand === 'select scanned changed pages' ||
			normalizedCommand === 'select compare scanned changes' ||
			normalizedCommand === 'organize scanned changed pages'
		) {
			selectComparedScannedPages();
			return;
		}
		if (normalizedCommand === 'select current page' || normalizedCommand === 'organize current page') {
			selectCurrentPageForOrganize(currentPageIsCompareExtractable() ? 'compare current page' : 'current page');
			return;
		}

		const reviewChangeIndexMatch = normalizedCommand.match(/^(?:review|jump\s+to|jump)\s+change\s+(\d+)$/);
		if (reviewChangeIndexMatch) {
			jumpToComparedReviewIndex(Number.parseInt(reviewChangeIndexMatch[1] ?? '0', 10));
			return;
		}

		const comparedReviewIndexMatch = normalizedCommand.match(/^(?:review|jump\s+to|jump)\s+compared\s+change\s+(\d+)$/);
		if (comparedReviewIndexMatch) {
			jumpToComparedReviewIndex(Number.parseInt(comparedReviewIndexMatch[1] ?? '0', 10));
			return;
		}

		const selectComparedReviewMatch = normalizedCommand.match(/^(?:select|organize)\s+change\s+(\d+)$/);
		if (selectComparedReviewMatch) {
			selectComparedReviewIndex(Number.parseInt(selectComparedReviewMatch[1] ?? '0', 10));
			return;
		}

		const selectComparedReviewAliasMatch = normalizedCommand.match(/^(?:select|organize)\s+compared\s+change\s+(\d+)$/);
		if (selectComparedReviewAliasMatch) {
			selectComparedReviewIndex(Number.parseInt(selectComparedReviewAliasMatch[1] ?? '0', 10));
			return;
		}

		const selectComparedReviewRangeMatch = normalizedCommand.match(/^(?:select|organize)\s+changes?\s+([\d,\s-]+)$/);
		if (selectComparedReviewRangeMatch) {
			const targetPages = getComparedReviewPagesFromFragment(selectComparedReviewRangeMatch[1] ?? '');
			if (targetPages === null || targetPages.length === 0) {
				selectComparedReviewIndices(parsePageNumbersFromFragment(selectComparedReviewRangeMatch[1] ?? ''));
				return;
			}
			selectComparedPages(targetPages);
			return;
		}

		const selectComparedReviewRangeAliasMatch = normalizedCommand.match(/^(?:select|organize)\s+compared\s+changes?\s+([\d,\s-]+)$/);
		if (selectComparedReviewRangeAliasMatch) {
			selectComparedReviewIndices(parsePageNumbersFromFragment(selectComparedReviewRangeAliasMatch[1] ?? ''));
			return;
		}

		const extractComparedReviewMatch = normalizedCommand.match(/^extract\s+change\s+(\d+)$/);
		if (extractComparedReviewMatch) {
			await runComparedReviewAction(Number.parseInt(extractComparedReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await extractSelectedPages([pageNumber]);
			});
			return;
		}

		const extractComparedReviewRangeMatch = normalizedCommand.match(/^extract\s+changes?\s+([\d,\s-]+)$/);
		if (extractComparedReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(extractComparedReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await extractSelectedPages(pageNumbers);
			});
			return;
		}

		const convertComparedReviewMatch = normalizedCommand.match(/^(?:convert|export)\s+change\s+(\d+)(?:\s+(?:to|as)\s+png)?$/);
		if (convertComparedReviewMatch) {
			await runComparedReviewAction(Number.parseInt(convertComparedReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await convertSelectedPagesToPng([pageNumber]);
			});
			return;
		}

		const convertComparedReviewRangeMatch = normalizedCommand.match(/^(?:convert|export)\s+changes?\s+([\d,\s-]+)(?:\s+(?:to|as)\s+png)?$/);
		if (convertComparedReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(convertComparedReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await convertSelectedPagesToPng(pageNumbers);
			});
			return;
		}

		const extractTextComparedReviewMatch = normalizedCommand.match(/^(?:extract|save|export)\s+text\s+change\s+(\d+)$/);
		if (extractTextComparedReviewMatch) {
			await runComparedReviewAction(Number.parseInt(extractTextComparedReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await extractSelectedPagesText([pageNumber]);
			});
			return;
		}

		const extractTextComparedReviewRangeMatch = normalizedCommand.match(/^(?:extract|save|export)\s+text\s+changes?\s+([\d,\s-]+)$/);
		if (extractTextComparedReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(extractTextComparedReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await extractSelectedPagesText(pageNumbers);
			});
			return;
		}

		const extractJsonComparedReviewMatch = normalizedCommand.match(/^(?:extract|export)\s+json\s+change\s+(\d+)$/);
		if (extractJsonComparedReviewMatch) {
			await runComparedReviewAction(Number.parseInt(extractJsonComparedReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await exportStructuredPdfJson([pageNumber]);
			});
			return;
		}

		const extractJsonComparedReviewRangeMatch = normalizedCommand.match(/^(?:extract|export)\s+json\s+changes?\s+([\d,\s-]+)$/);
		if (extractJsonComparedReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(extractJsonComparedReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await exportStructuredPdfJson(pageNumbers);
			});
			return;
		}

		const exportCsvComparedReviewMatch = normalizedCommand.match(/^(?:extract|export)\s+csv\s+change\s+(\d+)$/);
		if (exportCsvComparedReviewMatch) {
			await runComparedReviewAction(Number.parseInt(exportCsvComparedReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await exportStructuredPdfCsv([pageNumber]);
			});
			return;
		}

		const exportCsvComparedReviewRangeMatch = normalizedCommand.match(/^(?:extract|export)\s+csv\s+changes?\s+([\d,\s-]+)$/);
		if (exportCsvComparedReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(exportCsvComparedReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await exportStructuredPdfCsv(pageNumbers);
			});
			return;
		}

		const ocrComparedReviewMatch = normalizedCommand.match(/^ocr\s+change\s+(\d+)$/);
		if (ocrComparedReviewMatch) {
			await runComparedReviewAction(Number.parseInt(ocrComparedReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await ocrSelectedPagesText([pageNumber]);
			});
			return;
		}

		const ocrComparedReviewRangeMatch = normalizedCommand.match(/^ocr\s+changes?\s+([\d,\s-]+)$/);
		if (ocrComparedReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(ocrComparedReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await ocrSelectedPagesText(pageNumbers);
			});
			return;
		}

		const saveOcrCopyComparedReviewMatch = normalizedCommand.match(/^save\s+(?:searchable\s+)?ocr\s+change\s+(\d+)\s+copy$/);
		if (saveOcrCopyComparedReviewMatch) {
			await runComparedReviewAction(Number.parseInt(saveOcrCopyComparedReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await saveSearchableOcrCopy([pageNumber]);
			});
			return;
		}

		const saveOcrCopyComparedReviewRangeMatch = normalizedCommand.match(/^save\s+(?:searchable\s+)?ocr\s+changes?\s+([\d,\s-]+)\s+copy$/);
		if (saveOcrCopyComparedReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(saveOcrCopyComparedReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await saveSearchableOcrCopy(pageNumbers);
			});
			return;
		}

		const saveOcrCopyReviewMatch = normalizedCommand.match(/^save\s+(?:searchable\s+)?ocr\s+copy\s+change\s+(\d+)$/);
		if (saveOcrCopyReviewMatch) {
			await runComparedReviewAction(Number.parseInt(saveOcrCopyReviewMatch[1] ?? '0', 10), async (pageNumber) => {
				await saveSearchableOcrCopy([pageNumber]);
			});
			return;
		}

		const saveOcrCopyReviewRangeMatch = normalizedCommand.match(/^save\s+(?:searchable\s+)?ocr\s+copy\s+changes?\s+([\d,\s-]+)$/);
		if (saveOcrCopyReviewRangeMatch) {
			await runComparedReviewBatchAction(parsePageNumbersFromFragment(saveOcrCopyReviewRangeMatch[1] ?? ''), async (pageNumbers) => {
				await saveSearchableOcrCopy(pageNumbers);
			});
			return;
		}
		if (
			normalizedCommand === 'extract json' ||
			normalizedCommand === 'export json' ||
			normalizedCommand === 'extract structured data' ||
			normalizedCommand === 'extract invoice json' ||
			normalizedCommand === 'extract form json'
		) {
			await exportStructuredPdfJson();
			return;
		}
		if (
			normalizedCommand === 'extract json selected' ||
			normalizedCommand === 'export json selected' ||
			normalizedCommand === 'extract structured data selected'
		) {
			await exportStructuredPdfJson(getBatchPageSelection());
			return;
		}
		if (
			normalizedCommand === 'export csv' ||
			normalizedCommand === 'extract csv' ||
			normalizedCommand === 'extract invoice csv' ||
			normalizedCommand === 'extract tables as csv'
		) {
			await exportStructuredPdfCsv();
			return;
		}
		if (
			normalizedCommand === 'export csv selected' ||
			normalizedCommand === 'extract csv selected' ||
			normalizedCommand === 'extract tables as csv selected'
		) {
			await exportStructuredPdfCsv(getBatchPageSelection());
			return;
		}
		if (normalizedCommand === 'clear compare' || normalizedCommand === 'close compare') {
			clearPdfCompare();
			return;
		}
		if (normalizedCommand === 'undo' || normalizedCommand === 'undo annotation' || normalizedCommand === 'undo annotations') {
			undoAnnotations();
			return;
		}
		if (normalizedCommand === 'redo' || normalizedCommand === 'redo annotation' || normalizedCommand === 'redo annotations') {
			redoAnnotations();
			return;
		}
		if (normalizedCommand === 'highlight' || normalizedCommand === 'annotate') {
			handleToggleAnnotate();
			return;
		}
		if (normalizedCommand === 'box' || normalizedCommand === 'draw box' || normalizedCommand === 'box annotation') {
			handleToggleBoxAnnotate();
			return;
		}
		if (
			normalizedCommand === 'ink' ||
			normalizedCommand === 'draw ink' ||
			normalizedCommand === 'freehand' ||
			normalizedCommand === 'ink annotation'
		) {
			handleToggleInkAnnotate();
			return;
		}
		if (
			normalizedCommand === 'underline' ||
			normalizedCommand === 'add underline' ||
			normalizedCommand === 'underline annotation'
		) {
			handleToggleUnderlineAnnotate();
			return;
		}
		if (
			normalizedCommand === 'strikeout' ||
			normalizedCommand === 'add strikeout' ||
			normalizedCommand === 'strikeout annotation'
		) {
			handleToggleStrikeoutAnnotate();
			return;
		}
		if (
			normalizedCommand === 'redact' ||
			normalizedCommand === 'redaction' ||
			normalizedCommand === 'redact annotation' ||
			normalizedCommand === 'redaction annotation'
		) {
			handleToggleRedactionAnnotate();
			return;
		}
		if (normalizedCommand === 'note' || normalizedCommand === 'add note' || normalizedCommand === 'note annotation') {
			handleToggleNoteAnnotate();
			return;
		}
		if (normalizedCommand === 'stamp' || normalizedCommand === 'add stamp' || normalizedCommand === 'stamp annotation') {
			handleToggleStampAnnotate();
			return;
		}
		if (
			normalizedCommand === 'signature' ||
			normalizedCommand === 'add signature' ||
			normalizedCommand === 'signature annotation'
		) {
			handleToggleSignatureAnnotate();
			return;
		}
		if (
			normalizedCommand === 'clear highlights' ||
			normalizedCommand === 'clear highlight' ||
			normalizedCommand === 'clear boxes' ||
			normalizedCommand === 'clear box' ||
			normalizedCommand === 'clear ink' ||
			normalizedCommand === 'clear inks' ||
			normalizedCommand === 'clear stamp' ||
			normalizedCommand === 'clear stamps' ||
			normalizedCommand === 'clear signature' ||
			normalizedCommand === 'clear signatures' ||
			normalizedCommand === 'clear redaction' ||
			normalizedCommand === 'clear redactions' ||
			normalizedCommand === 'clear underlines' ||
			normalizedCommand === 'clear underline' ||
			normalizedCommand === 'clear strikeouts' ||
			normalizedCommand === 'clear strikeout' ||
			normalizedCommand === 'clear annotations' ||
			normalizedCommand === 'clear annotation'
		) {
			clearAnnotations();
			return;
		}
		if (normalizedCommand === 'extract') {
			await extractSelectedPage();
			return;
		}
		if (
			normalizedCommand === 'extract changed pages' ||
			normalizedCommand === 'extract compare changes' ||
			normalizedCommand === 'extract compared changes'
		) {
			await extractSelectedPages(getPdfCompareExtractablePageNumbers());
			return;
		}
		if (
			normalizedCommand === 'ocr changed pages' ||
			normalizedCommand === 'ocr compare changes' ||
			normalizedCommand === 'ocr compared changes'
		) {
			const changedScannedPages = getPdfCompareScannedPageNumbers();
			if (changedScannedPages.length === 0) {
				showMessageToast({ message: 'No scanned compare-change pages available for OCR text export' });
				return;
			}
			await ocrSelectedPagesText(changedScannedPages);
			return;
		}
		if (
			normalizedCommand === 'save ocr changed copy' ||
			normalizedCommand === 'save searchable ocr changed copy' ||
			normalizedCommand === 'save ocr compare copy'
		) {
			const changedScannedPages = getPdfCompareScannedPageNumbers();
			if (changedScannedPages.length === 0) {
				showMessageToast({ message: 'No scanned compare-change pages available for OCR copy' });
				return;
			}
			await saveSelectedPagesSearchableOcrCopy(changedScannedPages);
			return;
		}
		if (
			normalizedCommand === 'convert changed pages' ||
			normalizedCommand === 'export changed pages as png' ||
			normalizedCommand === 'convert compare changes'
		) {
			const changedPages = getPdfCompareExtractablePageNumbers();
			if (changedPages.length === 0) {
				showMessageToast({ message: 'No current-PDF compare changes available to convert' });
				return;
			}
			await convertSelectedPagesToPng(changedPages);
			return;
		}
		if (normalizedCommand === 'extract selected pages' || normalizedCommand === 'extract current page') {
			await extractSelectedPages([]);
			return;
		}
		if (
			normalizedCommand === 'extract text' ||
			normalizedCommand === 'save text' ||
			normalizedCommand === 'export text' ||
			normalizedCommand === 'extract all text'
		) {
			await extractAllPdfText();
			return;
		}
		if (
			normalizedCommand === 'extract page text' ||
			normalizedCommand === 'save page text' ||
			normalizedCommand === 'export page text'
		) {
			await extractSelectedPageText();
			return;
		}
		if (normalizedCommand === 'ocr' || normalizedCommand === 'ocr selected pages' || normalizedCommand === 'ocr selected') {
			await ocrSelectedPagesText([]);
			return;
		}
		if (normalizedCommand === 'ocr page' || normalizedCommand === 'ocr current page') {
			await ocrSelectedPageText();
			return;
		}
		if (normalizedCommand === 'ocr pdf' || normalizedCommand === 'ocr all' || normalizedCommand === 'ocr all pages') {
			await ocrAllPdfText();
			return;
		}
		if (
			normalizedCommand === 'save ocr copy' ||
			normalizedCommand === 'save searchable ocr copy' ||
			normalizedCommand === 'ocr copy'
		) {
			if (activeMode === 'organize' && organizerSelectedPages.length > 0) {
				await saveSelectedPagesSearchableOcrCopy(organizerSelectedPages);
				return;
			}
			await saveAllSearchableOcrCopy();
			return;
		}
		if (
			normalizedCommand === 'save native redacted copy' ||
			normalizedCommand === 'save object redacted copy' ||
			normalizedCommand === 'save text-aware redacted copy' ||
			normalizedCommand === 'save native redacted pdf' ||
			normalizedCommand === 'object-level redaction'
		) {
			saveNativeRedactedPdfCopy();
			return;
		}
		if (
			normalizedCommand === 'save redacted copy' ||
			normalizedCommand === 'save redacted pdf' ||
			normalizedCommand === 'apply redactions' ||
			normalizedCommand === 'export redacted copy'
		) {
			saveRedactedPdfCopy();
			return;
		}
		if (
			normalizedCommand === 'save ocr selected copy' ||
			normalizedCommand === 'save searchable ocr selected copy'
		) {
			await saveSelectedPagesSearchableOcrCopy([]);
			return;
		}
		if (
			normalizedCommand === 'save ocr pdf copy' ||
			normalizedCommand === 'save searchable ocr pdf copy' ||
			normalizedCommand === 'save ocr all copy'
		) {
			await saveAllSearchableOcrCopy();
			return;
		}
		if (
			normalizedCommand === 'save ocr page copy' ||
			normalizedCommand === 'save searchable ocr page copy'
		) {
			await saveSearchableOcrCopy([selectedPage]);
			return;
		}
		if (normalizedCommand === 'convert selected pages' || normalizedCommand === 'export selected pages as png') {
			await convertSelectedPagesToPng([]);
			return;
		}
		if (normalizedCommand === 'convert all pages' || normalizedCommand === 'export all pages as png') {
			await convertAllPagesToPng();
			return;
		}
		if (normalizedCommand === 'split') {
			await splitSelectedPages([]);
			return;
		}
		if (normalizedCommand === 'merge' || normalizedCommand === 'merge pdf') {
			await mergeWithPickedPdf();
			return;
		}
		if (normalizedCommand === 'insert' || normalizedCommand === 'insert pdf') {
			await insertPickedPdf();
			return;
		}
		if (normalizedCommand === 'delete') {
			await deleteSelectedPage();
			return;
		}
		if (
			normalizedCommand === 'delete blank pages' ||
			normalizedCommand === 'remove blank pages' ||
			normalizedCommand === 'clean blank pages'
		) {
			await deleteBlankPages();
			return;
		}
		if (
			normalizedCommand === 'delete blank selected pages' ||
			normalizedCommand === 'remove blank selected pages'
		) {
			await deleteBlankPages(getBatchPageSelection());
			return;
		}
		if (normalizedCommand === 'delete current page' || normalizedCommand === 'delete selected pages') {
			await deleteSelectedPages([]);
			return;
		}
		if (normalizedCommand === 'move up' || normalizedCommand === 'move page up') {
			await moveSelectedPage(-1);
			return;
		}
		if (normalizedCommand === 'move down' || normalizedCommand === 'move page down') {
			await moveSelectedPage(1);
			return;
		}
		if (normalizedCommand === 'rotate' || normalizedCommand === 'rotate page') {
			await rotateSelectedPage();
			return;
		}
		if (normalizedCommand === 'rotate current page' || normalizedCommand === 'rotate selected pages') {
			await rotateSelectedPages([]);
			return;
		}
		if (normalizedCommand === 'sign' || normalizedCommand === 'sign pdf') {
			await signCurrentPdf();
			return;
		}
		if (normalizedCommand === 'compress' || normalizedCommand === 'compress pdf') {
			await compressCurrentPdf();
			return;
		}
		if (
			normalizedCommand === 'protect' ||
			normalizedCommand === 'protect pdf' ||
			normalizedCommand === 'lock copy' ||
			normalizedCommand === 'locked copy' ||
			normalizedCommand === 'protected copy' ||
			normalizedCommand === 'save protected copy' ||
			normalizedCommand === 'save protected pdf' ||
			normalizedCommand === 'password protect' ||
			normalizedCommand === 'password protect pdf'
		) {
			await saveProtectedPdfCopy();
			return;
		}
		if (
			normalizedCommand === 'save copy' ||
			normalizedCommand === 'save pdf copy' ||
			normalizedCommand === 'save as' ||
			normalizedCommand === 'save pdf as'
		) {
			await saveCurrentPdfCopy();
			return;
		}
		if (
			normalizedCommand === 'convert' ||
			normalizedCommand === 'convert pdf' ||
			normalizedCommand === 'export png' ||
			normalizedCommand === 'save page as png'
		) {
			await convertCurrentPageToPng();
			return;
		}
		if (
			normalizedCommand === 'convert current page' ||
			normalizedCommand === 'convert current page to png' ||
			normalizedCommand === 'export current page as png'
		) {
			await convertCurrentPageToPng();
			return;
		}
		if (
			normalizedCommand === 'save highlights' ||
			normalizedCommand === 'export highlights' ||
			normalizedCommand === 'save annotations' ||
			normalizedCommand === 'export annotations'
		) {
			await exportHighlightsToPdf();
			return;
		}
		if (
			normalizedCommand === 'save filled' ||
			normalizedCommand === 'save filled pdf' ||
			normalizedCommand === 'save filled copy' ||
			normalizedCommand === 'fill forms'
		) {
			await saveFilledFormCopy();
			return;
		}
		if (normalizedCommand === 'split current page' || normalizedCommand === 'split selected pages') {
			await splitSelectedPages([]);
			return;
		}

		const organizerFocusedMatch = normalizedCommand.match(/^organize:(move-up|move-down|insert):(\d+)$/);
		if (organizerFocusedMatch) {
			selectedPage = Number.parseInt(organizerFocusedMatch[2] ?? '1', 10) || 1;
			if (organizerFocusedMatch[1] === 'move-up') {
				await moveSelectedPage(-1);
				return;
			}
			if (organizerFocusedMatch[1] === 'move-down') {
				await moveSelectedPage(1);
				return;
			}
			if (organizerFocusedMatch[1] === 'insert') {
				await insertPickedPdf();
				return;
			}
		}

		const organizerMoveToMatch = normalizedCommand.match(/^organize:move-to:(\d+):(\d+)$/);
		if (organizerMoveToMatch) {
			selectedPage = Number.parseInt(organizerMoveToMatch[1] ?? '1', 10) || 1;
			await moveSelectedPageTo(Number.parseInt(organizerMoveToMatch[2] ?? '1', 10) || selectedPage);
			return;
		}

		const organizerBatchMatch = normalizedCommand.match(/^organize:(rotate|extract|extract-text|ocr|save-ocr-copy|convert|split|delete):([\d,]+)$/);
		if (organizerBatchMatch) {
			const pageNumbers = normalizePageNumbers(
				(organizerBatchMatch[2] ?? '')
					.split(',')
					.map((value) => Number.parseInt(value, 10))
					.filter((value) => Number.isFinite(value))
			);
			selectedPage = pageNumbers[0] ?? selectedPage;
			organizerSelectedPages = pageNumbers;
			if (organizerBatchMatch[1] === 'rotate') {
				await rotateSelectedPages(pageNumbers);
				return;
			}
			if (organizerBatchMatch[1] === 'extract') {
				await extractSelectedPages(pageNumbers);
				return;
			}
			if (organizerBatchMatch[1] === 'extract-text') {
				await extractSelectedPagesText(pageNumbers);
				return;
			}
			if (organizerBatchMatch[1] === 'ocr') {
				await ocrSelectedPagesText(pageNumbers);
				return;
			}
			if (organizerBatchMatch[1] === 'save-ocr-copy') {
				await saveSelectedPagesSearchableOcrCopy(pageNumbers);
				return;
			}
			if (organizerBatchMatch[1] === 'convert') {
				await convertSelectedPagesToPng(pageNumbers);
				return;
			}
			if (organizerBatchMatch[1] === 'split') {
				await splitSelectedPages(pageNumbers);
				return;
			}
			if (organizerBatchMatch[1] === 'delete') {
				await deleteSelectedPages(pageNumbers);
				return;
			}
		}

		const pageCommandMatch = normalizedCommand.match(/^(extract|delete)\s+page\s+(\d+)$/);
		if (pageCommandMatch) {
			selectedPage = Number.parseInt(pageCommandMatch[2] ?? '1', 10) || 1;
			if (pageCommandMatch[1] === 'extract') {
				await extractSelectedPage();
				return;
			}
			await deleteSelectedPage();
			return;
		}

		const textPageCommandMatch = normalizedCommand.match(/^(extract|save|export)\s+text\s+page\s+(\d+)$/);
		if (textPageCommandMatch) {
			selectedPage = Number.parseInt(textPageCommandMatch[2] ?? '1', 10) || 1;
			await extractSelectedPageText();
			return;
		}

		const ocrPageCommandMatch = normalizedCommand.match(/^ocr\s+page\s+(\d+)$/);
		if (ocrPageCommandMatch) {
			selectedPage = Number.parseInt(ocrPageCommandMatch[1] ?? '1', 10) || 1;
			await ocrSelectedPageText();
			return;
		}

		const saveOcrPageCopyCommandMatch = normalizedCommand.match(/^save\s+(?:searchable\s+)?ocr\s+page\s+(\d+)\s+copy$/);
		if (saveOcrPageCopyCommandMatch) {
			selectedPage = Number.parseInt(saveOcrPageCopyCommandMatch[1] ?? '1', 10) || 1;
			await saveSearchableOcrCopy([selectedPage]);
			return;
		}

		const saveOcrCopyPageCommandMatch = normalizedCommand.match(/^save\s+(?:searchable\s+)?ocr\s+copy\s+page\s+(\d+)$/);
		if (saveOcrCopyPageCommandMatch) {
			selectedPage = Number.parseInt(saveOcrCopyPageCommandMatch[1] ?? '1', 10) || 1;
			await saveSearchableOcrCopy([selectedPage]);
			return;
		}

		const structuredPageCommandMatch = normalizedCommand.match(/^(extract|export)\s+(json|csv)\s+page\s+(\d+)$/);
		if (structuredPageCommandMatch) {
			selectedPage = Number.parseInt(structuredPageCommandMatch[3] ?? '1', 10) || 1;
			if (structuredPageCommandMatch[2] === 'json') {
				await exportStructuredPdfJson([selectedPage]);
				return;
			}
			await exportStructuredPdfCsv([selectedPage]);
			return;
		}

		const structuredCurrentPageCommandMatch = normalizedCommand.match(/^(extract|export)\s+(json|csv)\s+(?:for\s+)?current\s+page$/);
		if (structuredCurrentPageCommandMatch) {
			if (structuredCurrentPageCommandMatch[2] === 'json') {
				await exportStructuredPdfJson([selectedPage]);
				return;
			}
			await exportStructuredPdfCsv([selectedPage]);
			return;
		}

		const deleteBlankPageRangeMatch = normalizedCommand.match(/^(?:delete|remove)\s+blank\s+pages?\s+([\d,\s-]+)$/);
		if (deleteBlankPageRangeMatch) {
			const pageNumbers = normalizePageNumbers(
				(deleteBlankPageRangeMatch[1] ?? '')
					.split(',')
					.flatMap((chunk) => {
						const trimmed = chunk.trim();
						if (!trimmed) return [];
						const rangeMatch = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
						if (rangeMatch) {
							const start = Number.parseInt(rangeMatch[1] ?? '0', 10);
							const end = Number.parseInt(rangeMatch[2] ?? '0', 10);
							if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
							const low = Math.min(start, end);
							const high = Math.max(start, end);
							return Array.from({ length: Math.max(0, high - low + 1) }, (_, index) => low + index);
						}
						const value = Number.parseInt(trimmed, 10);
						return Number.isFinite(value) ? [value] : [];
					})
			);
			await deleteBlankPages(pageNumbers);
			return;
		}

		const convertPageCommandMatch = normalizedCommand.match(/^convert\s+page\s+(\d+)$/);
		if (convertPageCommandMatch) {
			selectedPage = Number.parseInt(convertPageCommandMatch[1] ?? '1', 10) || 1;
			await convertCurrentPageToPng();
			return;
		}

		const signPageCommandMatch = normalizedCommand.match(/^sign\s+page\s+(\d+)$/);
		if (signPageCommandMatch) {
			selectedPage = Number.parseInt(signPageCommandMatch[1] ?? '1', 10) || 1;
			await signCurrentPdf();
			return;
		}

		const movePageMatch = normalizedCommand.match(/^move\s+page\s+(\d+)\s+(up|down)$/);
		if (movePageMatch) {
			selectedPage = Number.parseInt(movePageMatch[1] ?? '1', 10) || 1;
			await moveSelectedPage(movePageMatch[2] === 'up' ? -1 : 1);
			return;
		}
		onCommand?.(command);
	}

	function handlePageCountChange(nextPageCount: number): void {
		pageCount = nextPageCount;
	}

	function handleToggleOrganizer(): void {
		annotationTool = 'none';
		if (activeMode !== 'organize') {
			organizerSelectedPages = pageCount > 0 ? [selectedPage] : [];
		}
		activeMode = activeMode === 'organize' ? 'view' : 'organize';
	}

	// 🔍 SEARCH: "pdf search navigation" - exact next/previous navigation over flattened PDF text hits from PdfCanvas
	// CRITICAL for next agent:
	// 1) Navigation order must stay aligned with PdfCanvas hit indexing or the active highlight will drift from the controls.
	// 2) `searchHitPages` is a flattened hit-to-page map, not just unique pages with matches.
	// 3) Do-not-break rule: query changes reset active hit selection so stale indices never point into a different search result set.
	function getMatchedPageNumbers(matches: Record<number, number> = searchMatches): number[] {
		return Object.keys(matches)
			.map((value) => Number.parseInt(value, 10))
			.filter((value) => Number.isFinite(value))
			.sort((left, right) => left - right);
	}

	function getNormalizedActiveSearchHitIndex(hitPages: number[] = searchHitPages): number {
		if (hitPages.length === 0) return 0;
		return Math.max(0, Math.min(activeSearchHitIndex, hitPages.length - 1));
	}

	function getActiveSearchMatchIndex(): number {
		if (searchHitPages.length === 0) return 0;
		return getNormalizedActiveSearchHitIndex() + 1;
	}

	function navigateSearchMatch(direction: -1 | 1): void {
		if (searchHitPages.length === 0) return;
		const currentIndex = getNormalizedActiveSearchHitIndex();
		const nextIndex = (currentIndex + direction + searchHitPages.length) % searchHitPages.length;
		activeSearchHitIndex = nextIndex;
		selectedPage = searchHitPages[nextIndex] ?? selectedPage;
	}

	function handleSearchChange(nextQuery: string): void {
		searchQuery = nextQuery;
		activeSearchHitIndex = 0;
		if (!nextQuery.trim()) {
			searchMatches = {};
			searchHitPages = [];
		}
	}

	function handleSearchStateChange(state: { matches: Record<number, number>; hitPages: number[] }): void {
		searchMatches = state.matches;
		searchHitPages = state.hitPages;
		if (!searchQuery.trim()) {
			activeSearchHitIndex = 0;
			return;
		}
		if (state.hitPages.length === 0) {
			activeSearchHitIndex = 0;
			return;
		}
		const normalizedIndex = getNormalizedActiveSearchHitIndex(state.hitPages);
		if (normalizedIndex !== activeSearchHitIndex) {
			activeSearchHitIndex = normalizedIndex;
		}
		const activeHitPage = state.hitPages[normalizedIndex] ?? state.hitPages[0] ?? selectedPage;
		if (selectedPage !== activeHitPage) {
			selectedPage = activeHitPage;
		}
	}
</script>

<div class="flex h-full min-h-0 flex-col bg-base-100">
	<PdfToolbar
		{path}
		{pdfZoom}
		{showThumbnails}
		isOrganizerActive={activeMode === 'organize'}
		{annotationTool}
		annotationStyleTarget={getAnnotationStyleTarget()}
		annotationColor={getCurrentAnnotationColor()}
		annotationStrokeWidth={getCurrentAnnotationStrokeWidth()}
		annotationCount={annotations.length}
		canUndoAnnotations={annotationUndoStack.length > 0}
		canRedoAnnotations={annotationRedoStack.length > 0}
		onChangeAnnotationColor={handleChangeAnnotationColor}
		onChangeAnnotationStrokeWidth={handleChangeAnnotationStrokeWidth}
		onToggleThumbnails={handleToggleThumbnails}
		onToggleOrganizer={handleToggleOrganizer}
		onToggleAnnotate={handleToggleAnnotate}
		onToggleBoxAnnotate={handleToggleBoxAnnotate}
		onToggleInkAnnotate={handleToggleInkAnnotate}
		onToggleRedactionAnnotate={handleToggleRedactionAnnotate}
		onToggleStrikeoutAnnotate={handleToggleStrikeoutAnnotate}
		onToggleUnderlineAnnotate={handleToggleUnderlineAnnotate}
		onToggleNoteAnnotate={handleToggleNoteAnnotate}
		onToggleStampAnnotate={handleToggleStampAnnotate}
		onToggleSignatureAnnotate={handleToggleSignatureAnnotate}
		onUndoAnnotations={undoAnnotations}
		onRedoAnnotations={redoAnnotations}
		onClearAnnotations={clearAnnotations}
		onSaveCopy={saveCurrentPdfCopy}
		onSaveProtectedCopy={saveProtectedPdfCopy}
		onExportAnnotations={exportHighlightsToPdf}
		{onReveal}
		{onOpenExternally}
		{onOpenNewWindow}
		{onReload}
		{onClose}
	/>

	<PdfCommandBar
		actionChips={getCommandBarActionChips()}
		onCommand={handleCommand}
		pendingActionTitle={pendingPdfAction?.title ?? ''}
		pendingActionDescription={pendingPdfAction?.description ?? ''}
		pendingActionApplyLabel={pendingPdfAction?.applyLabel ?? 'Apply'}
		onApplyPendingAction={applyPendingPdfAction}
		onCancelPendingAction={cancelPendingPdfAction}
		{searchQuery}
		searchMatchCount={searchHitPages.length}
		searchMatchPageCount={getMatchedPageNumbers().length}
		activeSearchMatchIndex={getActiveSearchMatchIndex()}
		onSearchChange={handleSearchChange}
		onSearchPrevious={() => navigateSearchMatch(-1)}
		onSearchNext={() => navigateSearchMatch(1)}
	/>

	{#if protectionDraft}
		<PdfProtectionPanel
			busy={isRunningCommand}
			saveDisabled={getProtectionSaveDisabled()}
			userPassword={protectionDraft.userPassword}
			confirmPassword={protectionDraft.confirmPassword}
			useCustomOwnerPassword={protectionDraft.useCustomOwnerPassword}
			ownerPassword={protectionDraft.ownerPassword}
			permissionsPreset={protectionDraft.permissionsPreset}
			errorMessage={protectionDraft.errorMessage}
			sourceSummary={getProtectionSourceSummary()}
			presetSummary={getProtectionPresetSummary()}
			sourceIsEncrypted={Boolean(protectionSourceInfo?.is_encrypted)}
			onUserPasswordChange={(value) => updateProtectionDraft({ userPassword: value })}
			onConfirmPasswordChange={(value) => updateProtectionDraft({ confirmPassword: value })}
			onToggleCustomOwnerPassword={(value) => updateProtectionDraft({ useCustomOwnerPassword: value, ownerPassword: value ? protectionDraft?.ownerPassword ?? '' : '' })}
			onOwnerPasswordChange={(value) => updateProtectionDraft({ ownerPassword: value })}
			onPermissionsPresetChange={(value) => updateProtectionDraft({ permissionsPreset: value })}
			onCancel={closeProtectedCopyPanel}
			onSave={applyProtectedPdfCopy}
		/>
	{/if}

	{#if isComparingPdf || pdfCompareResult}
		<!-- 🔍 SEARCH: "pdf compare strip" - inline compare summary for current PDF versus the other-panel or picked PDF target. -->
		<!-- CRITICAL for next agent: keep compare results lightweight and jump-focused; this is a summary strip, not a second full viewer. -->
		<div class="border-b border-base-300 bg-base-200/60 px-3 py-2 text-xs">
			<div class="flex flex-wrap items-start justify-between gap-2">
				<div class="min-w-0 flex-1">
					<div class="font-medium text-base-content">
						{#if isComparingPdf}
							Comparing PDF…
						{:else if pdfCompareResult}
							Compared with {pdfCompareResult.source === 'other-panel' ? 'other panel' : 'picked PDF'} · {pdfCompareResult.comparedAtLabel}
						{/if}
					</div>
					{#if pdfCompareResult}
						<div class="truncate opacity-70" title={pdfCompareResult.targetPath}>{pdfCompareResult.targetPath}</div>
					{/if}
				</div>
				<div class="flex shrink-0 items-center gap-1">
					<button class="btn btn-xs btn-ghost" onclick={() => rerunPdfCompare()} disabled={isComparingPdf}>↻</button>
					<button class="btn btn-xs btn-ghost" onclick={() => compareCurrentPdf(true)} disabled={isComparingPdf}>Pick another</button>
					<button class="btn btn-xs btn-ghost" onclick={clearPdfCompare} disabled={isComparingPdf}>✕</button>
				</div>
			</div>

			{#if pdfCompareResult}
				<div class="mt-2 flex flex-wrap items-center gap-1.5">
					<span class="badge badge-sm badge-ghost">Current {pdfCompareResult.currentPageCount}p</span>
					<span class="badge badge-sm badge-ghost">Compared {pdfCompareResult.targetPageCount}p</span>
					<span class="badge badge-sm badge-success badge-outline">Same {pdfCompareResult.samePages}</span>
					{#if pdfCompareResult.differentPages > 0}
						<span class="badge badge-sm badge-warning badge-outline">Changed {pdfCompareResult.differentPages}</span>
					{/if}
					{#if pdfCompareResult.currentOnlyPages > 0}
						<span class="badge badge-sm badge-info badge-outline">Current-only {pdfCompareResult.currentOnlyPages}</span>
					{/if}
					{#if pdfCompareResult.targetOnlyPages > 0}
						<span class="badge badge-sm badge-secondary badge-outline">Compared-only {pdfCompareResult.targetOnlyPages}</span>
					{/if}
				</div>

				<div class="mt-2 rounded border border-base-300/70 bg-base-100/70 px-3 py-2">
					<div class="font-medium text-base-content">{getPdfCompareSummaryHeadline()}</div>
					{#if getPdfCompareSummaryDetails()}
						<div class="mt-1 opacity-70">{getPdfCompareSummaryDetails()}</div>
					{/if}
					{#if getFocusedPdfCompareHeadline()}
						<div class="mt-1 opacity-70">{getFocusedPdfCompareHeadline()}</div>
					{/if}
					{#if getFocusedPdfCompareDetails()}
						<div class="mt-1 opacity-60">{getFocusedPdfCompareDetails()}</div>
					{/if}
					{#if getFocusedPdfCompareReviewPositionText()}
						<div class="mt-1 opacity-60">{getFocusedPdfCompareReviewPositionText()}</div>
					{/if}
					{#if getPdfCompareNextStepText()}
						<div class="mt-1 opacity-70">{getPdfCompareNextStepText()}</div>
					{/if}
					<div class="mt-2 flex flex-wrap items-center gap-1">
						{#if pdfCompareResult.targetOnlyPages > 0 && getPdfCompareChangedPages().length > 1}
							<button class="btn btn-xs btn-ghost" onclick={jumpToFirstComparedPage}>Jump first compare page</button>
							<button class="btn btn-xs btn-ghost" onclick={jumpToLastComparedPage}>Jump last compare page</button>
							<button class="btn btn-xs btn-ghost" onclick={() => jumpToAdjacentComparedPage(-1)}>Previous compare page</button>
							<button class="btn btn-xs btn-ghost" onclick={() => jumpToAdjacentComparedPage(1)}>Next compare page</button>
						{/if}
						{#if getFirstPdfComparePage()}
							<button class="btn btn-xs btn-primary btn-outline" onclick={jumpToFirstComparedChange}>Jump first change</button>
							{#if getPdfCompareExtractablePageNumbers().length > 1}
								<button class="btn btn-xs btn-ghost" onclick={jumpToLastComparedChange}>Jump last change</button>
								<button class="btn btn-xs btn-ghost" onclick={() => jumpToAdjacentComparedReviewPage(-1)}>Previous change</button>
								<button class="btn btn-xs btn-ghost" onclick={() => jumpToAdjacentComparedReviewPage(1)}>Next change</button>
							{/if}
						{/if}
						{#if getPdfCompareExtractablePageNumbers().length > 0}
							<button class="btn btn-xs btn-ghost" onclick={() => selectComparedPages()}>Select changed pages</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('extract changed pages')}>Extract changed pages</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('convert changed pages')}>Convert changed pages</button>
						{/if}
						{#if getPdfCompareTextPageNumbers().length > 0}
							<button class="btn btn-xs btn-ghost" onclick={selectComparedTextPages}>Select text changed pages</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('extract text changed pages')}>Extract text changed pages</button>
						{/if}
						{#if getPdfCompareStructuredPageNumbers().length > 0}
							<button class="btn btn-xs btn-ghost" onclick={selectComparedStructuredPages}>Select structured changed pages</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('extract json changed pages')}>Extract JSON changed pages</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('export csv changed pages')}>Export CSV changed pages</button>
						{/if}
						{#if getPdfCompareScannedPageNumbers().length > 0}
							<button class="btn btn-xs btn-ghost" onclick={selectComparedScannedPages}>Select scanned changed pages</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('ocr changed pages')}>OCR changed pages</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('save ocr changed copy')}>Save OCR changed copy</button>
						{/if}
						{#if currentPageIsCompareExtractable() && currentPageHasExtractableText()}
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('extract text current page')}>Extract text current page</button>
						{/if}
						{#if currentPageIsCompareExtractable()}
							<button class="btn btn-xs btn-ghost" onclick={() => selectCurrentPageForOrganize('compare current page')}>Select current page</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('extract current page')}>Extract current page</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('convert current page')}>Convert current page</button>
						{/if}
						{#if currentPageIsCompareExtractable() && currentPageSupportsStructuredExtraction()}
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('extract json current page')}>Extract JSON current page</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('export csv current page')}>Export CSV current page</button>
						{/if}
						{#if currentPageIsCompareExtractable() && currentPageIsScanned()}
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('ocr current page')}>OCR current page</button>
							<button class="btn btn-xs btn-ghost" onclick={() => void handleCommand('save ocr page copy')}>Save OCR page copy</button>
						{/if}
					</div>
				</div>

				{#if getPdfCompareChangedPages().length > 0}
					<div class="mt-2 flex flex-wrap items-center gap-1">
						{#each getPdfCompareChangedPages().slice(0, 24) as page (page.pageNumber + ':' + page.status)}
							<button
								class={`btn btn-xs ${getPdfComparePageButtonClass(page)}`}
								onclick={() => focusComparedPage(page.pageNumber)}
								title={`${getComparedReviewIndexForPage(page.pageNumber) ? `Change ${getComparedReviewIndexForPage(page.pageNumber)} · ` : ''}${page.reason}${page.currentSizeLabel && page.targetSizeLabel ? ` · ${page.currentSizeLabel} vs ${page.targetSizeLabel}` : ''}`}
							>
								{#if getComparedReviewIndexForPage(page.pageNumber)}
									C{getComparedReviewIndexForPage(page.pageNumber)} ·
								{/if}
								P{page.pageNumber} · {page.reason}
							</button>
						{/each}
						{#if getPdfCompareChangedPages().length > 24}
							<span class="ml-1 opacity-60">+{getPdfCompareChangedPages().length - 24} more</span>
						{/if}
					</div>
				{:else}
					<div class="mt-2 opacity-70">All compared pages match at this slice.</div>
				{/if}
			{/if}
		</div>
	{/if}

	<div class="flex min-h-0 flex-1 overflow-hidden">
		{#if showThumbnails}
			<div role="none" class="relative shrink-0 flex" style="width:{thumbnailWidth}px" onmousedown={(e) => { if ((e.target as HTMLElement).dataset.resize) { const startX = e.clientX; const startW = thumbnailWidth; const onMove = (ev: MouseEvent) => { thumbnailWidth = Math.max(80, Math.min(480, startW + ev.clientX - startX)); }; const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); }; window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp); } }}>
				<PdfThumbnails {srcUrl} {pageCount} {selectedPage} onSelectPage={handleSelectPage} {searchMatches} />
				<div data-resize="1" class="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-primary/40 z-10"></div>
			</div>
		{/if}
		<PdfCanvas
			{srcUrl}
			zoomHash={pdfZoom.hash}
			onPageCountChange={handlePageCountChange}
			{selectedPage}
			onCurrentPageChange={handleCurrentPageChange}
			annotationTool={annotationTool}
			annotationColor={getCurrentAnnotationColor()}
			annotationStrokeWidth={getCurrentAnnotationStrokeWidth()}
			{annotations}
			{formValues}
			{selectedAnnotationId}
			onSelectPage={handleSelectPage}
			onSelectAnnotation={handleSelectAnnotation}
			onAddAnnotation={handleAddAnnotation}
			onUpdateAnnotation={handleUpdateAnnotation}
			onDeleteAnnotation={handleDeleteAnnotation}
			onFormFieldsChange={handleFormFieldsChange}
			onFormValueChange={handleFormValueChange}
			onSignatureFieldRequest={handleSignatureFieldRequest}
			{pageImageExportRequestId}
			pageImageExportPage={pageImageExportPage}
			onPageImageExport={handlePageImageExport}
			{searchQuery}
			{searchMatches}
			activeSearchHitIndex={getNormalizedActiveSearchHitIndex()}
			onSearchStateChange={handleSearchStateChange}
		/>
		{#if activeMode === 'organize'}
			<PdfOrganizer
				{srcUrl}
				{pageCount}
				{selectedPage}
				selectedPages={organizerSelectedPages}
				onClose={handleToggleOrganizer}
				onCommand={handleCommand}
				onSelectPage={handleOrganizerSelectPage}
				onTogglePageSelection={handleOrganizerTogglePageSelection}
				onSelectAllPages={handleOrganizerSelectAllPages}
				onClearSelection={handleOrganizerClearSelection}
				busy={isRunningCommand}
			/>
		{/if}
	</div>
	<!-- 🔍 SEARCH: "pdf page nav bar" - bottom pager: visible only when pageCount > 1 -->
	{#if pageCount > 1}
		<div class="shrink-0 border-t border-base-300 bg-base-200 flex items-center justify-center gap-1 px-3 py-1 text-xs font-mono select-none">
			{#if pageCount > 10}
				<button class="btn btn-xs btn-ghost px-1" onclick={() => handleSelectPage(1)} disabled={selectedPage <= 1} title="First page">⏮</button>
			{/if}
			<button class="btn btn-xs btn-ghost px-1.5" onclick={() => handleSelectPage(selectedPage - 1)} disabled={selectedPage <= 1} title="Previous page">
				<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
			</button>
			<span class="tabular-nums px-1">Page {selectedPage} / {pageCount}</span>
			<button class="btn btn-xs btn-ghost px-1.5" onclick={() => handleSelectPage(selectedPage + 1)} disabled={selectedPage >= pageCount} title="Next page">
				<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
			</button>
			{#if pageCount > 10}
				<button class="btn btn-xs btn-ghost px-1" onclick={() => handleSelectPage(pageCount)} disabled={selectedPage >= pageCount} title="Last page">⏭</button>
			{/if}
		</div>
	{/if}
</div>
