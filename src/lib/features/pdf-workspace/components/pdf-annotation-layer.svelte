<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/features/pdf-workspace/components/pdf-annotation-layer.svelte
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - src/lib/features/pdf-workspace/components/pdf-canvas.svelte

PURPOSE:
  Lightweight PDF annotation overlay for page-local highlights.
  Stores normalized rects so annotations survive zoom changes and rerenders.

TRIGGER:
  - Mounted once per rendered PDF page inside PdfCanvas

CRITICAL:
  - Annotation geometry is normalized to the rendered page box (0..1 ratios)
  - Layer must stay renderer-agnostic and sit above the pdf.js canvas only
  - Keep interactions simple: draw highlight, view highlight, delete highlight
═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import type {
		PdfAnnotation,
		PdfAnnotationKind,
		PdfAnnotationPoint,
		PdfAnnotationTool
	} from '../types/pdf-annotations';

	type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';
	type AnnotationInteractionMode = 'move' | ResizeHandle;

	type AnnotationInteraction = {
		annotationId: string;
		pointerId: number;
		mode: AnnotationInteractionMode;
		kind: PdfAnnotationKind;
		startPointer: { x: number; y: number };
		startRect: { x: number; y: number; width: number; height: number };
		startPoints?: PdfAnnotationPoint[];
	};

	const RESIZE_HANDLES: ResizeHandle[] = ['nw', 'ne', 'sw', 'se'];

	interface Props {
		pageNumber: number;
		tool?: PdfAnnotationTool;
		annotationColor?: string;
		annotationStrokeWidth?: number;
		selectedAnnotationId?: string | null;
		selected?: boolean;
		annotations?: PdfAnnotation[];
		onSelectPage?: (pageNumber: number) => void;
		onSelectAnnotation?: (annotationId: string | null) => void;
		onAddAnnotation?: (annotation: Omit<PdfAnnotation, 'id'>) => void;
		onUpdateAnnotation?: (annotationId: string, updates: Partial<Omit<PdfAnnotation, 'id' | 'pageNumber'>>) => void;
		onDeleteAnnotation?: (annotationId: string) => void;
	}

	let {
		pageNumber,
		tool = 'none',
		annotationColor = '#fde047',
		annotationStrokeWidth = 0.006,
		selectedAnnotationId = null,
		selected = false,
		annotations = [],
		onSelectPage,
		onSelectAnnotation,
		onAddAnnotation,
		onUpdateAnnotation,
		onDeleteAnnotation
	}: Props = $props();

	let overlayEl: HTMLDivElement | null = $state(null);
	let draftStart = $state<{ x: number; y: number; pointerId: number } | null>(null);
	let draftRect = $state<{ x: number; y: number; width: number; height: number } | null>(null);
	let draftInkPoints = $state<PdfAnnotationPoint[] | null>(null);
	let annotationInteraction = $state<AnnotationInteraction | null>(null);
	const NOTE_DEFAULT_WIDTH = 0.24;
	const NOTE_DEFAULT_HEIGHT = 0.12;
	const STAMP_DEFAULT_WIDTH = 0.24;
	const STAMP_DEFAULT_HEIGHT = 0.09;
	const SIGNATURE_DEFAULT_WIDTH = 0.28;
	const SIGNATURE_DEFAULT_HEIGHT = 0.08;
	const INK_DEFAULT_STROKE_WIDTH = 0.006;
	const DEFAULT_MARKUP_STROKE_WIDTH = 0.004;

	function annotationColorForTool(nextTool: PdfAnnotationTool): string {
		if (nextTool === 'box') return '#2563eb';
		if (nextTool === 'ink') return '#0f766e';
		if (nextTool === 'note') return '#fef08a';
		if (nextTool === 'stamp') return '#ef4444';
		if (nextTool === 'signature') return '#1d4ed8';
		if (nextTool === 'redaction') return '#111111';
		if (nextTool === 'underline') return '#f59e0b';
		if (nextTool === 'strikeout') return '#dc2626';
		return '#fde047';
	}

	function annotationStrokeWidthForKind(kind: PdfAnnotationKind): number {
		if (kind === 'ink' || kind === 'highlight') return INK_DEFAULT_STROKE_WIDTH;
		if (kind === 'redaction') return 0.004;
		return DEFAULT_MARKUP_STROKE_WIDTH;
	}

	function resolveDraftColor(nextTool: PdfAnnotationTool): string {
		return nextTool === 'none' ? annotationColorForTool('highlight') : annotationColor || annotationColorForTool(nextTool);
	}

	function resolveAnnotationStrokeWidth(kind: PdfAnnotationKind, strokeWidth?: number): number {
		return typeof strokeWidth === 'number' ? strokeWidth : annotationStrokeWidth || annotationStrokeWidthForKind(kind);
	}

	function strokeWidthPx(kind: PdfAnnotationKind, strokeWidth?: number): number {
		return Math.max(1, resolveAnnotationStrokeWidth(kind, strokeWidth) * 400);
	}

	function parseHexColor(color: string): { r: number; g: number; b: number } | null {
		const normalized = color.trim().replace('#', '');
		if (normalized.length !== 3 && normalized.length !== 6 && normalized.length !== 8) return null;
		const expanded = normalized.length === 3
			? normalized.split('').map((value) => `${value}${value}`).join('')
			: normalized.slice(0, 6);
		const parsed = Number.parseInt(expanded, 16);
		if (!Number.isFinite(parsed)) return null;
		return {
			r: (parsed >> 16) & 255,
			g: (parsed >> 8) & 255,
			b: parsed & 255
		};
	}

	function rgbaColor(color: string, alpha: number): string {
		const rgb = parseHexColor(color);
		if (!rgb) return color;
		return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
	}

	function noteForegroundColor(color: string): string {
		const rgb = parseHexColor(color);
		if (!rgb) return '#111827';
		const luminance = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
		return luminance < 0.58 ? '#f8fafc' : '#111827';
	}

	function dedupeInkPoints(points: PdfAnnotationPoint[]): PdfAnnotationPoint[] {
		return points.filter((point, index, source) => {
			const previous = source[index - 1];
			if (!previous) return true;
			return Math.abs(previous.x - point.x) > 0.001 || Math.abs(previous.y - point.y) > 0.001;
		});
	}

	function getInkBounds(points: PdfAnnotationPoint[]): {
		x: number;
		y: number;
		width: number;
		height: number;
	} | null {
		if (points.length === 0) return null;
		const xs = points.map((point) => point.x);
		const ys = points.map((point) => point.y);
		const minX = Math.min(...xs);
		const maxX = Math.max(...xs);
		const minY = Math.min(...ys);
		const maxY = Math.max(...ys);
		return {
			x: clamp01(minX),
			y: clamp01(minY),
			width: Math.max(0.002, maxX - minX),
			height: Math.max(0.002, maxY - minY)
		};
	}

	function inkSvgPath(points: PdfAnnotationPoint[], annotation: Pick<PdfAnnotation, 'x' | 'y' | 'width' | 'height'>): string {
		if (points.length === 0) return '';
		return points
			.map((point, index) => {
				const x = ((point.x - annotation.x) / Math.max(annotation.width, 0.0001)) * 100;
				const y = ((point.y - annotation.y) / Math.max(annotation.height, 0.0001)) * 100;
				return `${index === 0 ? 'M' : 'L'} ${x} ${y}`;
			})
			.join(' ');
	}

	function createNoteAnnotation(position: { x: number; y: number }): Omit<PdfAnnotation, 'id'> {
		const width = Math.min(NOTE_DEFAULT_WIDTH, 1);
		const height = Math.min(NOTE_DEFAULT_HEIGHT, 1);
		return {
			kind: 'note',
			pageNumber,
			x: clamp01(Math.min(position.x, 1 - width)),
			y: clamp01(Math.min(position.y, 1 - height)),
			width,
			height,
			color: resolveDraftColor('note'),
			strokeWidth: resolveAnnotationStrokeWidth('note'),
			text: 'Note'
		};
	}

	function createStampAnnotation(position: { x: number; y: number }): Omit<PdfAnnotation, 'id'> {
		const width = Math.min(STAMP_DEFAULT_WIDTH, 1);
		const height = Math.min(STAMP_DEFAULT_HEIGHT, 1);
		return {
			kind: 'stamp',
			pageNumber,
			x: clamp01(Math.min(position.x, 1 - width)),
			y: clamp01(Math.min(position.y, 1 - height)),
			width,
			height,
			color: resolveDraftColor('stamp'),
			strokeWidth: resolveAnnotationStrokeWidth('stamp'),
			text: 'APPROVED'
		};
	}

	function createSignatureAnnotation(position: { x: number; y: number }): Omit<PdfAnnotation, 'id'> {
		const width = Math.min(SIGNATURE_DEFAULT_WIDTH, 1);
		const height = Math.min(SIGNATURE_DEFAULT_HEIGHT, 1);
		return {
			kind: 'signature',
			pageNumber,
			x: clamp01(Math.min(position.x, 1 - width)),
			y: clamp01(Math.min(position.y, 1 - height)),
			width,
			height,
			color: resolveDraftColor('signature'),
			strokeWidth: resolveAnnotationStrokeWidth('signature'),
			text: 'Signed'
		};
	}

	function clamp01(value: number): number {
		return Math.max(0, Math.min(1, value));
	}

	function clampRange(value: number, min: number, max: number): number {
		return Math.max(min, Math.min(max, value));
	}

	function minAnnotationSize(kind: PdfAnnotationKind): { width: number; height: number } {
		if (kind === 'ink') {
			return { width: 0.02, height: 0.02 };
		}
		if (kind === 'note') {
			return { width: 0.16, height: 0.08 };
		}
		if (kind === 'stamp') {
			return { width: 0.16, height: 0.06 };
		}
		if (kind === 'signature') {
			return { width: 0.18, height: 0.05 };
		}
		if (kind === 'redaction') {
			return { width: 0.03, height: 0.02 };
		}
		if (kind === 'underline' || kind === 'strikeout') {
			return { width: 0.03, height: 0.012 };
		}
		return { width: 0.02, height: 0.02 };
	}

	function isSelectedAnnotation(annotationId: string): boolean {
		return selectedAnnotationId === annotationId;
	}

	function selectAnnotation(annotationId: string): void {
		onSelectAnnotation?.(annotationId);
		onSelectPage?.(pageNumber);
	}

	function clearSelectedAnnotation(): void {
		onSelectAnnotation?.(null);
	}

	function resolvePointerPosition(event: PointerEvent): { x: number; y: number } | null {
		const rect = overlayEl?.getBoundingClientRect();
		if (!rect || rect.width <= 0 || rect.height <= 0) return null;

		const localX = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
		const localY = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
		return {
			x: clamp01(localX / rect.width),
			y: clamp01(localY / rect.height)
		};
	}

	function beginDraft(event: PointerEvent): void {
		if (event.currentTarget !== event.target) return;
		if (tool === 'none' || event.button !== 0) return;
		const position = resolvePointerPosition(event);
		if (!position) return;
		if (tool === 'ink') {
			onSelectPage?.(pageNumber);
			draftStart = {
				x: position.x,
				y: position.y,
				pointerId: event.pointerId
			};
			draftInkPoints = [position];
			overlayEl?.setPointerCapture(event.pointerId);
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (tool === 'note') {
			onSelectPage?.(pageNumber);
			onAddAnnotation?.(createNoteAnnotation(position));
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (tool === 'stamp') {
			onSelectPage?.(pageNumber);
			onAddAnnotation?.(createStampAnnotation(position));
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		if (tool === 'signature') {
			onSelectPage?.(pageNumber);
			onAddAnnotation?.(createSignatureAnnotation(position));
			event.preventDefault();
			event.stopPropagation();
			return;
		}

		onSelectPage?.(pageNumber);
		draftStart = {
			x: position.x,
			y: position.y,
			pointerId: event.pointerId
		};
		draftRect = {
			x: position.x,
			y: position.y,
			width: 0,
			height: 0
		};
		overlayEl?.setPointerCapture(event.pointerId);
		event.preventDefault();
		event.stopPropagation();
	}

	function startAnnotationInteraction(
		event: PointerEvent,
		annotation: Pick<PdfAnnotation, 'id' | 'kind' | 'x' | 'y' | 'width' | 'height'>,
		mode: AnnotationInteractionMode
	): void {
		if (tool !== 'none' && tool !== annotation.kind) {
			selectAnnotation(annotation.id);
		}
		if (event.button !== 0) return;
		const position = resolvePointerPosition(event);
		if (!position) return;

		selectAnnotation(annotation.id);
		annotationInteraction = {
			annotationId: annotation.id,
			pointerId: event.pointerId,
			mode,
			kind: annotation.kind,
			startPointer: position,
			startRect: {
				x: annotation.x,
				y: annotation.y,
				width: annotation.width,
				height: annotation.height
			},
			startPoints: annotation.points?.map((point) => ({ ...point }))
		};
		overlayEl?.setPointerCapture(event.pointerId);
		event.preventDefault();
		event.stopPropagation();
	}

	function resizeHandleStyle(handle: ResizeHandle): string {
		if (handle === 'nw') return 'left:-0.35rem;top:-0.35rem;cursor:nwse-resize';
		if (handle === 'ne') return 'right:-0.35rem;top:-0.35rem;cursor:nesw-resize';
		if (handle === 'sw') return 'left:-0.35rem;bottom:-0.35rem;cursor:nesw-resize';
		return 'right:-0.35rem;bottom:-0.35rem;cursor:nwse-resize';
	}

	function updateAnnotationInteraction(event: PointerEvent): void {
		const currentInteraction = annotationInteraction;
		if (!currentInteraction) return;
		const position = resolvePointerPosition(event);
		if (!position) return;

		const dx = position.x - currentInteraction.startPointer.x;
		const dy = position.y - currentInteraction.startPointer.y;
		const { width: minWidth, height: minHeight } = minAnnotationSize(currentInteraction.kind);
		const start = currentInteraction.startRect;
		let nextX = start.x;
		let nextY = start.y;
		let nextWidth = start.width;
		let nextHeight = start.height;
		let nextPoints = currentInteraction.startPoints?.map((point) => ({ ...point }));

		// 🔍 SEARCH: "pdf annotation drag resize" - normalized per-page annotation interaction math for move and handle-based resize
		// CRITICAL for next agent:
		// 1) All geometry here must stay normalized (0..1) so zoom changes never affect saved annotation bounds.
		// 2) Move/resize clamps against the page box instead of allowing annotations to drift off-page.
		// 3) Do-not-break rule: handle resize must preserve a minimum size per annotation kind or notes/markup become impossible to reselect.
		if (currentInteraction.mode === 'move') {
			if (currentInteraction.kind === 'ink' && nextPoints) {
				const safeDx = clampRange(dx, -start.x, Math.max(-start.x, 1 - (start.x + start.width)));
				const safeDy = clampRange(dy, -start.y, Math.max(-start.y, 1 - (start.y + start.height)));
				nextX = start.x + safeDx;
				nextY = start.y + safeDy;
				nextPoints = nextPoints.map((point) => ({
					x: clamp01(point.x + safeDx),
					y: clamp01(point.y + safeDy)
				}));
			} else {
				nextX = clampRange(start.x + dx, 0, Math.max(0, 1 - start.width));
				nextY = clampRange(start.y + dy, 0, Math.max(0, 1 - start.height));
			}
		} else if (currentInteraction.mode === 'nw') {
			nextX = clampRange(start.x + dx, 0, start.x + start.width - minWidth);
			nextY = clampRange(start.y + dy, 0, start.y + start.height - minHeight);
			nextWidth = start.x + start.width - nextX;
			nextHeight = start.y + start.height - nextY;
		} else if (currentInteraction.mode === 'ne') {
			const nextRight = clampRange(start.x + start.width + dx, start.x + minWidth, 1);
			nextY = clampRange(start.y + dy, 0, start.y + start.height - minHeight);
			nextWidth = nextRight - start.x;
			nextHeight = start.y + start.height - nextY;
		} else if (currentInteraction.mode === 'sw') {
			nextX = clampRange(start.x + dx, 0, start.x + start.width - minWidth);
			const nextBottom = clampRange(start.y + start.height + dy, start.y + minHeight, 1);
			nextWidth = start.x + start.width - nextX;
			nextHeight = nextBottom - start.y;
		} else {
			const nextRight = clampRange(start.x + start.width + dx, start.x + minWidth, 1);
			const nextBottom = clampRange(start.y + start.height + dy, start.y + minHeight, 1);
			nextWidth = nextRight - start.x;
			nextHeight = nextBottom - start.y;
		}

		onUpdateAnnotation?.(currentInteraction.annotationId, {
			x: nextX,
			y: nextY,
			width: nextWidth,
			height: nextHeight,
			points: nextPoints
		});
		event.preventDefault();
	}

	function updateDraft(event: PointerEvent): void {
		if (draftInkPoints && tool === 'ink') {
			const position = resolvePointerPosition(event);
			if (!position) return;
			draftInkPoints = dedupeInkPoints([...draftInkPoints, position]);
			event.preventDefault();
			return;
		}
		if (!draftStart) return;
		const position = resolvePointerPosition(event);
		if (!position) return;

		const left = Math.min(draftStart.x, position.x);
		const top = Math.min(draftStart.y, position.y);
		const width = Math.abs(position.x - draftStart.x);
		const height = Math.abs(position.y - draftStart.y);
		draftRect = { x: left, y: top, width, height };
		event.preventDefault();
	}

	function finishDraft(event: PointerEvent): void {
		const currentInteraction = annotationInteraction;
		if (currentInteraction) {
			if (overlayEl?.hasPointerCapture(currentInteraction.pointerId)) {
				overlayEl.releasePointerCapture(currentInteraction.pointerId);
			}
			annotationInteraction = null;
			event.preventDefault();
			event.stopPropagation();
			return;
		}

		if (!draftStart) return;
		if (overlayEl?.hasPointerCapture(draftStart.pointerId)) {
			overlayEl.releasePointerCapture(draftStart.pointerId);
		}

		if (draftInkPoints && tool === 'ink') {
			const nextPoints = dedupeInkPoints(draftInkPoints);
			draftStart = null;
			draftInkPoints = null;
			event.preventDefault();
			event.stopPropagation();
			if (nextPoints.length < 2) return;
			const bounds = getInkBounds(nextPoints);
			if (!bounds) return;
			onAddAnnotation?.({
				kind: 'ink',
				pageNumber,
				x: bounds.x,
				y: bounds.y,
				width: bounds.width,
				height: bounds.height,
				color: resolveDraftColor('ink'),
				points: nextPoints,
				strokeWidth: resolveAnnotationStrokeWidth('ink')
			});
			return;
		}

		const nextDraft = draftRect;
		draftStart = null;
		draftRect = null;
		event.preventDefault();
		event.stopPropagation();

		if (!nextDraft) return;
		if (nextDraft.width < 0.01 || nextDraft.height < 0.01) return;

		onAddAnnotation?.({
			kind: tool,
			pageNumber,
			x: nextDraft.x,
			y: nextDraft.y,
			width: nextDraft.width,
			height: nextDraft.height,
			color: resolveDraftColor(tool),
			strokeWidth: tool === 'none' ? undefined : resolveAnnotationStrokeWidth(tool)
		});
	}

	function cancelDraft(): void {
		annotationInteraction = null;
		draftStart = null;
		draftRect = null;
		draftInkPoints = null;
	}

	function annotationStyle(annotation: Pick<PdfAnnotation, 'x' | 'y' | 'width' | 'height' | 'color' | 'kind'>): string {
		return [
			`left:${annotation.x * 100}%`,
			`top:${annotation.y * 100}%`,
			`width:${annotation.width * 100}%`,
			`height:${annotation.height * 100}%`,
			`border-color:${annotation.color}`,
			`background-color:${annotation.kind === 'highlight' ? annotation.color : 'transparent'}`
		].join(';');
	}

	function annotationClasses(annotation: Pick<PdfAnnotation, 'kind'>): string {
		if (annotation.kind === 'ink') {
			return 'opacity-100 shadow-none';
		}
		if (annotation.kind === 'redaction') {
			return 'border opacity-100 shadow-sm overflow-hidden';
		}
		if (annotation.kind === 'note') {
			return 'border opacity-100 shadow-md overflow-hidden';
		}
		if (annotation.kind === 'underline' || annotation.kind === 'strikeout') {
			return 'opacity-100 shadow-none';
		}
		return annotation.kind === 'box'
			? 'border-2 opacity-90 shadow-none'
			: 'border border-amber-300/70 opacity-60 shadow-[0_0_0_1px_rgba(250,204,21,0.20)_inset]';
	}

	$effect(() => {
		if (!selected && annotationInteraction) {
			annotationInteraction = null;
		}
	});

	$effect(() => {
		const ids = new Set(annotations.map((annotation) => annotation.id));
		if (annotationInteraction && !ids.has(annotationInteraction.annotationId)) {
			annotationInteraction = null;
		}
	});
</script>

<!-- 🔍 SEARCH: "pdf annotation overlay" - per-page normalized highlight layer over the pdf.js canvas surface -->
<!-- CRITICAL for next agent: keep annotations page-local and normalized so future save/export logic can serialize them without caring about current zoom. -->
<div
	bind:this={overlayEl}
	class="absolute inset-0 {tool === 'note' ? 'cursor-copy' : tool !== 'none' ? 'cursor-crosshair' : 'cursor-default'}"
	onclick={(event) => {
		if (event.currentTarget !== event.target) return;
		clearSelectedAnnotation();
		onSelectPage?.(pageNumber);
	}}
	onpointerdown={beginDraft}
	onpointermove={(event) => {
		if (annotationInteraction) {
			updateAnnotationInteraction(event);
			return;
		}
		updateDraft(event);
	}}
	onpointerup={finishDraft}
	onpointercancel={cancelDraft}
	onlostpointercapture={cancelDraft}
>
	{#each annotations as annotation (annotation.id)}
		{#if annotation.kind === 'note'}
			<div
				class="group absolute rounded-md {annotationClasses(annotation)} {selected ? 'ring-1 ring-primary/20' : ''}"
				style={annotationStyle(annotation)}
				onclick={(event) => {
					event.stopPropagation();
					selectAnnotation(annotation.id);
				}}
				onpointerdown={(event) => event.stopPropagation()}
			>
				<div
					class="flex h-full flex-col"
					style={`background-color:${rgbaColor(annotation.color, 0.92)};color:${noteForegroundColor(annotation.color)};`}
				>
					<div
						class="flex items-center justify-between gap-1 border-b px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide cursor-move"
						style={`background-color:${rgbaColor(annotation.color, 0.84)};border-color:${rgbaColor(annotation.color, 1)};color:${noteForegroundColor(annotation.color)};`}
						onpointerdown={(event) => startAnnotationInteraction(event, annotation, 'move')}
					>
						<span>Note</span>
						<button
							class="flex h-4 w-4 items-center justify-center rounded-full border text-[10px] shadow-sm opacity-70 transition-opacity hover:opacity-100"
							style={`border-color:${rgbaColor(noteForegroundColor(annotation.color), 0.25)};background-color:${rgbaColor(noteForegroundColor(annotation.color), 0.12)};color:${noteForegroundColor(annotation.color)};`}
							onclick={(event) => {
								event.preventDefault();
								event.stopPropagation();
								onDeleteAnnotation?.(annotation.id);
							}}
							aria-label="Delete note"
							title="Delete note"
						>
							×
						</button>
					</div>
					<!-- 🔍 SEARCH: "pdf note annotation editor" - inline editable page note card stored as normalized annotation state -->
					<!-- CRITICAL for next agent: keep note editing local and lightweight; update parent state directly without introducing modal/editor chrome. -->
					<textarea
						class="min-h-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-[11px] leading-tight outline-none"
						style={`color:${noteForegroundColor(annotation.color)};`}
						value={annotation.text ?? ''}
						onclick={(event) => {
							event.stopPropagation();
							selectAnnotation(annotation.id);
						}}
						onpointerdown={(event) => event.stopPropagation()}
						oninput={(event) =>
							onUpdateAnnotation?.(annotation.id, {
								text: (event.currentTarget as HTMLTextAreaElement).value
							})}
						placeholder="Note"
					></textarea>
				</div>
				{#if selected && isSelectedAnnotation(annotation.id)}
					{#each RESIZE_HANDLES as handle (handle)}
						<button
							class="absolute h-3 w-3 rounded-full border border-primary bg-base-100 shadow-sm"
							style={resizeHandleStyle(handle)}
							onpointerdown={(event) => startAnnotationInteraction(event, annotation, handle)}
							aria-label={`Resize note ${handle}`}
							title="Resize note"
						></button>
					{/each}
				{/if}
			</div>
		{:else if annotation.kind === 'stamp'}
			<div
				class="group absolute rounded-md border-2 shadow-sm {selected ? 'ring-1 ring-primary/20' : ''}"
				style={`${annotationStyle(annotation)};border-width:${strokeWidthPx('stamp', annotation.strokeWidth)}px;background-color:${rgbaColor(annotation.color, 0.08)};`}
				onclick={(event) => {
					event.stopPropagation();
					selectAnnotation(annotation.id);
				}}
				onpointerdown={(event) => startAnnotationInteraction(event, annotation, 'move')}
			>
				<div
					class="flex h-full w-full items-center justify-center px-2 text-center text-[11px] font-black uppercase tracking-[0.18em]"
					style={`color:${annotation.color};`}
				>
					<input
						class="w-full bg-transparent text-center text-[11px] font-black uppercase tracking-[0.18em] outline-none"
						style={`color:${annotation.color};`}
						value={annotation.text ?? 'APPROVED'}
						onclick={(event) => {
							event.stopPropagation();
							selectAnnotation(annotation.id);
						}}
						onpointerdown={(event) => event.stopPropagation()}
						oninput={(event) =>
							onUpdateAnnotation?.(annotation.id, {
								text: (event.currentTarget as HTMLInputElement).value.toUpperCase()
							})}
						placeholder="STAMP"
					/>
				</div>
				<button
					class="absolute -right-2 -top-2 hidden h-4 w-4 items-center justify-center rounded-full border border-base-300 bg-base-100 text-[10px] shadow-sm group-hover:flex"
					onclick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						onDeleteAnnotation?.(annotation.id);
					}}
					aria-label="Delete stamp"
					title="Delete stamp"
				>
					×
				</button>
				{#if selected && isSelectedAnnotation(annotation.id)}
					{#each RESIZE_HANDLES as handle (handle)}
						<button
							class="absolute h-3 w-3 rounded-full border border-primary bg-base-100 shadow-sm"
							style={resizeHandleStyle(handle)}
							onpointerdown={(event) => startAnnotationInteraction(event, annotation, handle)}
							aria-label={`Resize stamp ${handle}`}
							title="Resize stamp"
						></button>
					{/each}
				{/if}
			</div>
		{:else if annotation.kind === 'signature'}
			<div
				class="group absolute rounded-md border shadow-sm {selected ? 'ring-1 ring-primary/20' : ''}"
				style={`${annotationStyle(annotation)};border-width:${strokeWidthPx('signature', annotation.strokeWidth)}px;background-color:${rgbaColor(annotation.color, 0.04)};`}
				onclick={(event) => {
					event.stopPropagation();
					selectAnnotation(annotation.id);
				}}
				onpointerdown={(event) => startAnnotationInteraction(event, annotation, 'move')}
			>
				<div class="flex h-full w-full items-center px-2">
					<input
						class="w-full bg-transparent text-left text-[16px] italic tracking-wide outline-none"
						style={`color:${annotation.color};font-family:Georgia, 'Times New Roman', serif;`}
						value={annotation.text ?? 'Signed'}
						onclick={(event) => {
							event.stopPropagation();
							selectAnnotation(annotation.id);
						}}
						onpointerdown={(event) => event.stopPropagation()}
						oninput={(event) =>
							onUpdateAnnotation?.(annotation.id, {
								text: (event.currentTarget as HTMLInputElement).value
							})}
						placeholder="Signed"
					/>
				</div>
				<button
					class="absolute -right-2 -top-2 hidden h-4 w-4 items-center justify-center rounded-full border border-base-300 bg-base-100 text-[10px] shadow-sm group-hover:flex"
					onclick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						onDeleteAnnotation?.(annotation.id);
					}}
					aria-label="Delete signature"
					title="Delete signature"
				>
					×
				</button>
				{#if selected && isSelectedAnnotation(annotation.id)}
					{#each RESIZE_HANDLES as handle (handle)}
						<button
							class="absolute h-3 w-3 rounded-full border border-primary bg-base-100 shadow-sm"
							style={resizeHandleStyle(handle)}
							onpointerdown={(event) => startAnnotationInteraction(event, annotation, handle)}
							aria-label={`Resize signature ${handle}`}
							title="Resize signature"
						></button>
					{/each}
				{/if}
			</div>
		{:else if annotation.kind === 'ink'}
			<div
				class="group absolute rounded-sm {annotationClasses(annotation)} {selected ? 'ring-1 ring-primary/20' : ''}"
				style={annotationStyle(annotation)}
				onclick={(event) => {
					event.stopPropagation();
					selectAnnotation(annotation.id);
				}}
				onpointerdown={(event) => startAnnotationInteraction(event, annotation, 'move')}
			>
				<svg class="absolute inset-0 overflow-visible pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
					<path
						d={inkSvgPath(annotation.points ?? [], annotation)}
						fill="none"
						stroke={annotation.color}
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width={Math.max(1.2, (resolveAnnotationStrokeWidth('ink', annotation.strokeWidth) / Math.max(annotation.height, 0.0001)) * 100)}
					/>
				</svg>
				<button
					class="absolute -right-2 -top-2 hidden h-4 w-4 items-center justify-center rounded-full border border-base-300 bg-base-100 text-[10px] shadow-sm group-hover:flex"
					onclick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						onDeleteAnnotation?.(annotation.id);
					}}
					aria-label="Delete annotation"
					title="Delete annotation"
				>
					×
				</button>
			</div>
		{:else if annotation.kind === 'redaction'}
			<div
				class="group absolute rounded-sm {annotationClasses(annotation)} {selected ? 'ring-1 ring-primary/20' : ''}"
				style={`${annotationStyle(annotation)};border-width:${strokeWidthPx('redaction', annotation.strokeWidth)}px;background-color:${rgbaColor('#111111', 0.96)};border-color:#111111;`}
				onclick={(event) => {
					event.stopPropagation();
					selectAnnotation(annotation.id);
				}}
				onpointerdown={(event) => startAnnotationInteraction(event, annotation, 'move')}
			>
				<div class="flex h-full w-full items-center justify-center px-1 text-center text-[10px] font-semibold uppercase tracking-[0.2em] text-white/90 pointer-events-none">
					Redacted
				</div>
				<button
					class="absolute -right-2 -top-2 hidden h-4 w-4 items-center justify-center rounded-full border border-base-300 bg-base-100 text-[10px] shadow-sm group-hover:flex"
					onclick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						onDeleteAnnotation?.(annotation.id);
					}}
					aria-label="Delete redaction"
					title="Delete redaction"
				>
					×
				</button>
				{#if selected && isSelectedAnnotation(annotation.id)}
					{#each RESIZE_HANDLES as handle (handle)}
						<button
							class="absolute h-3 w-3 rounded-full border border-primary bg-base-100 shadow-sm"
							style={resizeHandleStyle(handle)}
							onpointerdown={(event) => startAnnotationInteraction(event, annotation, handle)}
							aria-label={`Resize redaction ${handle}`}
							title="Resize redaction"
						></button>
					{/each}
				{/if}
			</div>
		{:else if annotation.kind === 'underline' || annotation.kind === 'strikeout'}
			<div
				class="group absolute rounded-sm {annotationClasses(annotation)} {selected ? 'ring-1 ring-primary/20' : ''}"
				style={annotationStyle(annotation)}
				onclick={(event) => {
					event.stopPropagation();
					selectAnnotation(annotation.id);
				}}
				onpointerdown={(event) => startAnnotationInteraction(event, annotation, 'move')}
			>
				<div
					class={`absolute left-0 right-0 h-[3px] rounded-full ${
						annotation.kind === 'underline' ? 'bottom-0' : 'top-1/2 -translate-y-1/2'
					}`}
					style={`background-color:${annotation.color};height:${strokeWidthPx(annotation.kind, annotation.strokeWidth)}px;`}
				></div>
				<button
					class="absolute -right-2 -top-2 hidden h-4 w-4 items-center justify-center rounded-full border border-base-300 bg-base-100 text-[10px] shadow-sm group-hover:flex"
					onclick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						onDeleteAnnotation?.(annotation.id);
					}}
					aria-label="Delete annotation"
					title="Delete annotation"
				>
					×
				</button>
				{#if selected && isSelectedAnnotation(annotation.id)}
					{#each RESIZE_HANDLES as handle (handle)}
						<button
							class="absolute h-3 w-3 rounded-full border border-primary bg-base-100 shadow-sm"
							style={resizeHandleStyle(handle)}
							onpointerdown={(event) => startAnnotationInteraction(event, annotation, handle)}
							aria-label={`Resize annotation ${handle}`}
							title="Resize annotation"
						></button>
					{/each}
				{/if}
			</div>
		{:else}
			<div
				class="group absolute rounded-sm {annotationClasses(annotation)} {selected ? 'ring-1 ring-primary/20' : ''}"
				style={`${annotationStyle(annotation)};border-width:${strokeWidthPx(annotation.kind, annotation.strokeWidth)}px;`}
				onclick={(event) => {
					event.stopPropagation();
					selectAnnotation(annotation.id);
				}}
				onpointerdown={(event) => startAnnotationInteraction(event, annotation, 'move')}
			>
				<button
					class="absolute -right-2 -top-2 hidden h-4 w-4 items-center justify-center rounded-full border border-base-300 bg-base-100 text-[10px] shadow-sm group-hover:flex"
					onclick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						onDeleteAnnotation?.(annotation.id);
					}}
					aria-label="Delete annotation"
					title="Delete annotation"
				>
					×
				</button>
				{#if selected && isSelectedAnnotation(annotation.id)}
					{#each RESIZE_HANDLES as handle (handle)}
						<button
							class="absolute h-3 w-3 rounded-full border border-primary bg-base-100 shadow-sm"
							style={resizeHandleStyle(handle)}
							onpointerdown={(event) => startAnnotationInteraction(event, annotation, handle)}
							aria-label={`Resize annotation ${handle}`}
							title="Resize annotation"
						></button>
					{/each}
				{/if}
			</div>
		{/if}
	{/each}

	{#if draftInkPoints && tool === 'ink' && getInkBounds(draftInkPoints)}
		{@const inkDraftBounds = getInkBounds(draftInkPoints)}
		{#if inkDraftBounds}
			<!-- 🔍 SEARCH: "pdf ink draft preview" - temporary freehand path preview before an ink annotation is committed -->
			<!-- CRITICAL for next agent: ink preview and saved ink path must use the same normalized points so drawing feels trustworthy. -->
			{@const draftInkColor = resolveDraftColor('ink')}
			<div
				class="absolute rounded-sm pointer-events-none"
				style={annotationStyle({ ...inkDraftBounds, kind: 'ink', color: draftInkColor })}
			>
				<svg class="absolute inset-0 overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
					<path
						d={inkSvgPath(draftInkPoints, inkDraftBounds)}
						fill="none"
						stroke={draftInkColor}
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width={Math.max(1.2, (resolveAnnotationStrokeWidth('ink') / Math.max(inkDraftBounds.height, 0.0001)) * 100)}
					/>
				</svg>
			</div>
		{/if}
	{/if}

	{#if draftRect}
		<!-- 🔍 SEARCH: "pdf underline draft preview" - temporary live preview for box/highlight/underline drawing before the annotation is committed -->
		<!-- CRITICAL for next agent: keep draft visuals aligned with final annotation kind so users can trust what will be saved/exported. -->
		{@const draftKind = tool === 'none' ? 'highlight' : tool}
		{@const draftColor = resolveDraftColor(draftKind)}
		{@const draftStrokeWidth = strokeWidthPx(draftKind, resolveAnnotationStrokeWidth(draftKind))}
		<div
			class="absolute rounded-sm {tool === 'box' || tool === 'stamp' || tool === 'signature' ? 'border-2 border-primary bg-transparent' : tool === 'redaction' ? 'border border-neutral bg-neutral/95' : tool === 'underline' || tool === 'strikeout' ? 'bg-transparent' : 'border border-primary bg-primary/20'}"
			style={`${annotationStyle({ ...draftRect, kind: draftKind, color: draftColor })};border-width:${draftKind === 'box' || draftKind === 'highlight' || draftKind === 'stamp' || draftKind === 'signature' ? draftStrokeWidth : 0}px;`}
		>
			{#if tool === 'redaction'}
				<div class="flex h-full w-full items-center justify-center px-1 text-center text-[10px] font-semibold uppercase tracking-[0.2em] text-white/90">
					Redacted
				</div>
			{/if}
			{#if tool === 'stamp'}
				<div class="flex h-full w-full items-center justify-center px-2 text-center text-[11px] font-black uppercase tracking-[0.18em]" style={`color:${draftColor};background-color:${rgbaColor(draftColor, 0.08)};`}>
					APPROVED
				</div>
			{/if}
			{#if tool === 'signature'}
				<div class="flex h-full w-full items-center px-2 text-left text-[16px] italic tracking-wide" style={`color:${draftColor};background-color:${rgbaColor(draftColor, 0.04)};font-family:Georgia, 'Times New Roman', serif;`}>
					Signed
				</div>
			{/if}
			{#if tool === 'underline' || tool === 'strikeout'}
				<div
					class="absolute left-0 right-0 rounded-full {tool === 'underline' ? 'bottom-0' : 'top-1/2 -translate-y-1/2'}"
					style={`background-color:${draftColor};height:${draftStrokeWidth}px;`}
				></div>
			{/if}
		</div>
	{/if}
</div>
