<!--
FILE: src/lib/P3/Preview/drawing/drawing-canvas.svelte
USED BY: P3-preview.svelte
PURPOSE: SVG overlay renderer + pointer interaction layer for draw mode.
TRIGGER: Mounted over image preview while draw mode is active.
EVENT FLOW: pointer events → controller begin/update/commit → items rendered in SVG.
FUNCTIONS: pointer handlers, render helpers, inline text commit
CRITICAL:
- Overlay is non-destructive and independent from source pixels.
- Pointer actions only active when draw mode is enabled.
- Text editing input must block global shortcuts until committed/cancelled.
- Phase 2 migration: runtime still renders a flat item list, but document state is now layered.
- Keep render iteration isolated so later phases can switch to layer-order rendering without UI churn.
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import type { DrawingController, ItemLayerHit, ObjectSelectHaloStyle } from './drawing-controller.svelte';
	import type { DrawingItem, StrokeItem, PenItem, RectItem, EllipseItem, PolygonItem, PieItem, PointN, BezierItem, LineItem } from './drawing-model';
	import { getItemBounds, getItemSnapBounds, getMultiItemSnapBounds, getSelectionHandleVisualRadii, getSelectionHandles, getSelectionOutlineSvgPath } from './drawing-selection';
	import type { ItemBounds } from './drawing-selection';
	import { buildMeasureLayoutPx, isDimensionMeasureItem } from './tools/tool-measure';
	import { isPointOnItem, resolveEraseRadius } from './tools/tool-eraser';
	import { applyBitmapEraseOpsToContext } from './tools/bitmap-erase';
	import { penToSvgPath } from './tools/tool-pen';
	import { polygonPathD, polygonPoints } from './tools/tool-polygon';
	import { arcToSvgPath, pieToSvgPath } from './tools/tool-arc';
	import { buildJoinedLineRenderGroups, type JoinedLineRenderGroup } from './polyline/polyline-line-join-render';
	import {
		buildExtrudedShapeGeometry as buildExtrudedShapeGeometryShared,
		buildFlatDepthDragHandle,
		extrusionBaseColorForItem,
		projectFlatDepthFromDrag,
		rgbaWithAlpha,
		screenPointsToSvg,
		type ExtrudedShapeGeometry
	} from './drawing-3d-flat-extrusion';
	import Drawing3DViewControl from './drawing-3d-view-control.svelte';
	import SmartGuidesOverlay from './smart-guides-overlay.svelte';
	import LibraryAssetGhostOverlay from './library-asset-ghost-overlay.svelte';
	import { shouldCloseUnderCursorMenu } from '$lib/P3/Preview/drawing/under-cursor-menu-utils';
	import { showMessageToast } from '$lib/features/toast/toast-center-store';
	import { toastCenterStore } from '$lib/features/toast/toast-center-store';
	import { llog } from '$lib/system/logging/llog';
	import { adaptiveClickTiming } from '$lib/system/ux-controller/action-gate';
	import { DEFAULT_DOUBLE_CLICK_THRESHOLD_MS, resolveClickStreak } from '$lib/system/ux-controller/click-controller';

	interface Props {
		controller: DrawingController;
		active: boolean;
		imageEl: HTMLImageElement | null;
		spacePanHeld?: boolean;
		panActive?: boolean;
		onGradientApplied?: () => void;
	}

	let { controller, active, imageEl, spacePanHeld = false, panActive = false, onGradientApplied }: Props = $props();
	let overlayEl: HTMLDivElement | null = $state(null);
	let svgW = $state(0);
	let svgH = $state(0);
	let drawingPointer = $state(false);
	// 🕐 CHANGED: 2026-06-08 00:00 — WYSIWYG text input: widen type to HTMLElement for contenteditable
	// 🔍 SEARCH: "drawing text wysiwyg input el" - contenteditable div replaces <input>
	let textInputEl: HTMLElement | null = $state(null);
	let guideOffsetInputEl: HTMLInputElement | null = $state(null);
	let draftText = $state('');
	let imageResizeObserver: ResizeObserver | null = null;
	let observedImageEl: HTMLImageElement | null = null;
	let hoverPoint = $state<{ x: number; y: number } | null>(null);
	let pickerHoverColor = $state<{ r: number; g: number; b: number; hex: string } | null>(null);
	/** Set to the snapped length (screen px) when a soft length snap fires; 0 = no snap active. */
	let lengthSnapIndicator = $state(0);
	let renderLayers = $derived(controller.renderLayers);
	let renderItems = $derived(renderLayers.flatMap((layer) => layer.items));
	// 🔍 SEARCH: "connected line join render" | "polyline corner step fix" - render-time merge of simple connected line chains
	// CRITICAL for next agent:
	// 1) Render-only grouping; never mutates model geometry.
	// 2) Applies per-layer, style-consistent, non-branching chains/loops only.
	// 3) do-not-break rule: unsupported/ambiguous graphs fall back to per-line rendering.
	const joinedLineRender = $derived.by(() => {
		const byId = new Map<string, JoinedLineRenderGroup>();
		const ownerIds = new Set<string>();
		for (const layer of renderLayers) {
			const lines = layer.items.filter((item): item is LineItem => item.type === 'line' && !lineHasPathPoints(item));
			if (lines.length < 2) continue;
			const groups = buildJoinedLineRenderGroups(lines);
			for (const group of groups) {
				ownerIds.add(group.ownerId);
				for (const memberId of group.memberIds) byId.set(memberId, group);
			}
		}
		return { byId, ownerIds };
	});
	let underCursorMenuOpen = $state(false);
	let underCursorMenuX = $state(0);
	let underCursorMenuY = $state(0);
	let underCursorHits = $state<ItemLayerHit[]>([]);
	let underCursorPoint = $state<PointN | null>(null);
	let underCursorMenuEl: HTMLDivElement | null = $state(null);
	const underCursorLineHit = $derived.by(() => {
		for (const hit of underCursorHits) {
			if (!hit.layerLocked && hit.item.type === 'line') return hit;
		}
		return null;
	});
	const underCursorParallelHit = $derived.by(() => {
		for (const hit of underCursorHits) {
			if (!hit.layerLocked && isParallelSourceHit(hit)) return hit;
		}
		return null;
	});
	let pointerDownStartedOutsideOverlay = $state(false);
	let previewTargetSet = $derived(new Set(controller.bucketPreviewItemIds));
	let smartGuides = $derived(controller.smartGuides.activeGuides);
	let gradientReviewToastId = $state<number | null>(null);
	let isAltDown = $state(false);
	let bitmapPreviewCanvasEl: HTMLCanvasElement | null = $state(null);
	let pointerStrokeStartPoint = $state<PointN | null>(null);
	let pointerStrokeMaxDragPx = $state(0);
	let pointerStrokeStartClientX = $state<number | null>(null);
	let pointerStrokeStartClientY = $state<number | null>(null);
	let pointerStrokeInputType = $state<string>('mouse');
	// 🔍 SEARCH: "pointer manual click count" - mirror click-controller timing logic for PointerEvent multi-click in Tauri
	// CRITICAL: 1) PointerEvent.detail may stay 1, so clickCount must be time+target based. 2) Keep threshold in sync with click-controller DOUBLE_CLICK_THRESHOLD.
	const POINTER_DOUBLE_CLICK_THRESHOLD = DEFAULT_DOUBLE_CLICK_THRESHOLD_MS;
	let lastPointerClickTime = $state(0);
	let lastPointerClickTarget = $state<EventTarget | null>(null);
	let lastPointerClickClientX = $state<number | null>(null);
	let lastPointerClickClientY = $state<number | null>(null);
	let pointerClickStreak = $state(0);
	let lastPointerClickToolFamily = $state<'object-select' | 'line-like' | 'measure-like' | 'other' | null>(null);
	let nav3DPointerActive = $state(false);
	let nav3DPointerId = $state<number | null>(null);
	let nav3DLastClientX = $state(0);
	let nav3DLastClientY = $state(0);
	let nav3DMode = $state<'orbit' | 'pan'>('orbit');
	let depthDragPointerActive = $state(false);
	let depthDragPointerId = $state<number | null>(null);
	let depthDragStartClientX = $state(0);
	let depthDragStartClientY = $state(0);
	let depthDragStartDepth = $state(0);
	let depthDragUnitX = $state(0);
	let depthDragUnitY = $state(-1);
	let depthDragUnitLengthPx = $state(1);
	// 🔍 SEARCH: "selection state" | "hit test order" - derive zoom-aware short side for eraser hit-radius parity
	// CRITICAL for next agent:
	// 1) Object/Segment/Point eraser hit size is display-size based, so pass current short side every frame.
	// 2) Keep fallback chain: svg size → controller display size → image size → 1200.
	// 3) do-not-break rule: preview and erase mutation must use identical displayShortSide input.
	const eraserDisplayShortSide = $derived.by(() => {
		const svgShort = Math.min(svgW, svgH);
		if (svgShort > 0) return svgShort;
		const displayShort = Math.min(controller.displayW, controller.displayH);
		if (displayShort > 0) return displayShort;
		const imageShort = Math.min(controller.imageNatW, controller.imageNatH);
		if (imageShort > 0) return imageShort;
		return 1200;
	});

	// 🔍 SEARCH: "document stroke render scale" | "hit test order" - convert stored document-space width into display-space stroke px
	// CRITICAL for next agent:
	// 1) item.width is image/document-space width and must not be rewritten on zoom changes.
	// 2) Render conversion is width * zoomScale where zoomScale = display/image (per-axis average).
	// 3) Hit-test normalization must divide by image short side, not a fixed 1200 baseline.
	// 4) do-not-break rule: drawing objects scale with zoom; cursor/handles may stay screen-px based.
	const drawingImageWidthRef = $derived.by(() => {
		if (controller.imageNatW > 0) return controller.imageNatW;
		if (svgW > 0) return svgW;
		return 1200;
	});

	const drawingImageHeightRef = $derived.by(() => {
		if (controller.imageNatH > 0) return controller.imageNatH;
		if (svgH > 0) return svgH;
		return 1200;
	});

	const drawingImageShortSideRef = $derived.by(() => {
		return Math.max(1, Math.min(drawingImageWidthRef, drawingImageHeightRef));
	});

	const drawingDocToScreenScale = $derived.by(() => {
		const sx = svgW > 0 ? svgW / Math.max(1, drawingImageWidthRef) : 1;
		const sy = svgH > 0 ? svgH / Math.max(1, drawingImageHeightRef) : 1;
		return Math.max(0.0001, (sx + sy) * 0.5);
	});

	const workspace3DTransformFn = $derived.by(() => {
		if (!controller.is3DViewing) return '';
		const camera = controller.workspaceCamera3D;
		const perspectivePx = camera.projection === 'perspective' ? 1300 : 9000;
		return `perspective(${perspectivePx}px) translate3d(${camera.panX.toFixed(2)}px, ${camera.panY.toFixed(2)}px, 0px) rotateX(${camera.orbitPitchDeg.toFixed(3)}deg) rotateZ(${camera.orbitYawDeg.toFixed(3)}deg) scale(${camera.zoom.toFixed(4)})`;
	});

	const bitmapCanvasTransformStyle = $derived.by(() => {
		if (!workspace3DTransformFn) return '';
		return `transform:${workspace3DTransformFn}; transform-origin:center center; will-change:transform;`;
	});

	const svgRenderTransformStyle = $derived.by(() => {
		const transforms: string[] = [];
		if (workspace3DTransformFn) transforms.push(workspace3DTransformFn);
		if (controller.overlayRotation !== 0) transforms.push(`rotate(${controller.overlayRotation}deg)`);
		if (transforms.length === 0) return '';
		return `transform:${transforms.join(' ')}; transform-origin:center center; will-change:transform;`;
	});


	// 🔍 SEARCH: "flat extrusion shared context" | "3d depth feature split"
	// CRITICAL for next agent:
	// 1) All flat extrusion math is centralized in drawing-3d-flat-extrusion.ts.
	// 2) Keep this context aligned with current camera + document-to-screen scale signals.
	// 3) do-not-break rule: pass normalized depth inputs; never convert persisted depth to px state here.
	const flatExtrusionContext = $derived.by(() => ({
		toPxX,
		toPxY,
		imageAspect: controller.imageNatW > 0 && controller.imageNatH > 0 ? controller.imageNatW / controller.imageNatH : 1,
		projection: {
			orbitYawDeg: controller.workspaceCamera3D.orbitYawDeg,
			orbitPitchDeg: controller.workspaceCamera3D.orbitPitchDeg,
			projection: controller.workspaceCamera3D.projection,
			imageShortSide: drawingImageShortSideRef,
			docToScreenScale: drawingDocToScreenScale
		}
	}));

	function buildExtrudedShapeGeometry(item: DrawingItem | null | undefined): ExtrudedShapeGeometry | null {
		return buildExtrudedShapeGeometryShared(item, flatExtrusionContext);
	}

	const selectedFlatDepthDragHandle = $derived.by(() => {
		if (!active || !controller.is3DViewing || !controller.hasSelectedFlatDepthControl) return null;
		const selectedDepth = controller.selectedFlatDepth;
		if (selectedDepth == null) return null;
		return buildFlatDepthDragHandle(controller.selectedItem, flatExtrusionContext, selectedDepth);
	});

	function strokePx(width: number): number {
		const safe = Number.isFinite(width) ? width : 1;
		return Math.max(0.1, safe * drawingDocToScreenScale);
	}

	// 🔍 SEARCH: "dimension constant 1px stroke" | "dimension render width" - Dimension annotations render at a fixed 1 screen px to match drafting reference appearance.
	// CRITICAL for next agent:
	// 1) Dimension extension lines, main dimension line, and endpoint ticks must stay visually 1px regardless of zoom/session width.
	// 2) Layout helpers for Dimension should receive this same constant so tick/label spacing stays in sync with the rendered stroke.
	// 3) do-not-break rule: plain Measure / Auto Dimensions keep the existing width-scaled preview path.
	function dimensionStrokePx(): number {
		return 1;
	}

	function widthNormFromDoc(width: number): number {
		const safe = Number.isFinite(width) ? width : 1;
		return Math.max(0.0005, Math.max(1, safe) / drawingImageShortSideRef);
	}

	const eraserHitRadiusNorm = $derived.by(() => {
		if (controller.activeTool !== 'eraser') return 0;
		return resolveEraseRadius(controller.strokeWidth, {
			mode: controller.eraserMode,
			hardness: controller.eraserHardness,
			strength: controller.opacity,
			tolerance: controller.eraserTolerance,
			displayShortSide: eraserDisplayShortSide,
			imageShortSide: drawingImageShortSideRef
		});
	});

	const lineContinuationHover = $derived.by(() => {
		if (!active || !hoverPoint || drawingPointer) return null;
		const tool = controller.activeTool;
		const isContinuationTool =
			tool === 'line' ||
			tool === 'dashed-line' ||
			tool === 'arrow' ||
			tool === 'double-arrow' ||
			tool === 'wall' ||
			tool === 'rect';
		if (!isContinuationTool) return null;
		const result = controller.getLineContinuationEndpointAtPoint(hoverPoint, controller.getLineEndpointToleranceNorm());
		if (!result) return null;
		// 🔍 SEARCH: "lineContinuationHover suppress selected endpoint" - T:LC1
		// CRITICAL: suppress blue hover ring entirely when any selected item has visible endpoint handles
		// (orange selection handles already mark those endpoints; showing both is visual noise regardless of position).
		for (const item of controller.selectedItems) {
			if ('x1' in item && 'x2' in item) return null;
		}
		return result;
	});

	// 🔍 SEARCH: "canvas library placement preview" - hover-time preview data for armed reusable asset placement
	// CRITICAL: 1) preview follows hoverPoint only while placement mode is armed 2) do-not-break rule: preview must disappear during active pointer drags and when placement is cancelled
	const drawingLibraryPlacementPreview = $derived.by(() => {
		if (!active || !hoverPoint || drawingPointer || !controller.hasPendingLibraryAssetPlacement) return null;
		return controller.getDrawingLibraryPlacementPreview(hoverPoint);
	});
	let lastSyncedHoveredEndpoint: PointN | null = null;

	// 🔍 SEARCH: "line endpoint hover state sync" | "line loop close preview hint" - canvas hover drives controller endpoint + close-loop helper state
	// CRITICAL for next agent:
	// 1) hoveredEndpoint in controller must mirror current endpoint hover candidate (or null when none).
	// 2) Keep loop-close visual hint tied to controller.closeLoopPreview for line-chain closure feedback.
	// 3) do-not-break rule: never mutate item geometry from this sync block.
	$effect(() => {
		const hoverEndpoint = lineContinuationHover?.point ?? null;
		// 🔍 SEARCH: "effect update depth" | "hover endpoint sync loop" - effect must not read state it writes
		// CRITICAL for next agent:
		// 1) Avoid reading controller.hoveredEndpoint in this effect (self-dependency loop risk).
		// 2) Compare against local mirror to suppress redundant writes.
		// 3) do-not-break rule: keep hover endpoint visuals identical.
		const same =
			(hoverEndpoint === null && lastSyncedHoveredEndpoint === null) ||
			(!!hoverEndpoint && !!lastSyncedHoveredEndpoint && hoverEndpoint.x === lastSyncedHoveredEndpoint.x && hoverEndpoint.y === lastSyncedHoveredEndpoint.y);
		if (same) return;
		lastSyncedHoveredEndpoint = hoverEndpoint ? { x: hoverEndpoint.x, y: hoverEndpoint.y } : null;
		controller.hoveredEndpoint = hoverEndpoint;
	});

	const activeEndpointEdit = $derived(controller.activeEndpointEdit);
	const activeShapeContinuationPoint = $derived(controller.activeShapeContinuationPoint);

	type LiveMeasurementKind = 'canvas' | 'guide' | 'object';
	type LiveMeasurementAxis = 'x' | 'y';

	interface LiveMeasurement {
		id: string;
		kind: LiveMeasurementKind;
		axis: LiveMeasurementAxis;
		from: number;
		to: number;
		anchor: number;
		gapPx: number;
		label: string;
		snapped: boolean;
	}

	function closeGradientReviewToast(): void {
		if (gradientReviewToastId !== null) {
			toastCenterStore.close(gradientReviewToastId);
			gradientReviewToastId = null;
		}
	}

	function openGradientReviewToast(): void {
		closeGradientReviewToast();
		gradientReviewToastId = showMessageToast({
			message: 'Gradient preview',
			timeoutMs: 0,
			scale: 0.7,
			maxWidthPx: 242,
			dismissible: true,
			onDismiss: () => {
				if (controller.draftItem?.type === 'gradient') controller.cancelDraw();
			},
			actions: [
				{
					label: 'Apply',
					intent: 'primary',
					onClick: () => {
						if (controller.draftItem?.type === 'gradient') {
							controller.commitDraw();
							onGradientApplied?.();
						}
						gradientReviewToastId = null;
					}
				},
				{
					label: 'Cancel',
					intent: 'neutral',
					onClick: () => {
						if (controller.draftItem?.type === 'gradient') controller.cancelDraw();
						gradientReviewToastId = null;
					}
				}
			]
		});
	}

	/**
	 * Apply soft length snap to a candidate endpoint.
	 * Returns the (possibly adjusted) point and updates `lengthSnapIndicator`.
	 * Bypassed when altKey is true.
	 */
	function applyLengthSnap(point: { x: number; y: number }, altKey: boolean): { x: number; y: number } {
		const step = controller.lengthSnapStep;
		if (!step || altKey) { lengthSnapIndicator = 0; return point; }
		const draft = controller.draftItem;
		if (!draft || (draft.type !== 'line' && draft.type !== 'arrow')) { lengthSnapIndicator = 0; return point; }
		const x1 = draft.x1, y1 = draft.y1;
		const dx = point.x - x1;
		const dy = point.y - y1;
		const screenLen = Math.hypot(dx * svgW, dy * svgH);
		if (screenLen < 1) { lengthSnapIndicator = 0; return point; }
		const TOLERANCE = 6; // screen px
		const lower = Math.floor(screenLen / step) * step;
		const upper = lower + step;
		let target = 0;
		if (lower > 0 && Math.abs(screenLen - lower) <= TOLERANCE) target = lower;
		else if (Math.abs(screenLen - upper) <= TOLERANCE) target = upper;
		if (!target) { lengthSnapIndicator = 0; return point; }
		// Scale the direction vector so the endpoint is exactly `target` screen px from origin
		const ratio = target / screenLen;
		lengthSnapIndicator = target;
		return {
			x: Math.max(0, Math.min(1, x1 + dx * ratio)),
			y: Math.max(0, Math.min(1, y1 + dy * ratio))
		};
	}

	// Cached canvas for pixel sampling — rebuilt when imageEl.src changes.
	// Uses fetch→blob→createImageBitmap to avoid tainted-canvas from Tauri asset:// origin.
	let _pickerCanvas: HTMLCanvasElement | null = null;
	let _pickerCtx: CanvasRenderingContext2D | null = null;
	let _pickerImageSrc: string | null = null;
	let _pickerReady = false;
	let _pickerLoading = false;
	let _bitmapPreviewRenderToken = 0;

	function clearBitmapPreviewCanvas(): void {
		if (!bitmapPreviewCanvasEl) return;
		const ctx = bitmapPreviewCanvasEl.getContext('2d');
		if (!ctx) return;
		ctx.clearRect(0, 0, bitmapPreviewCanvasEl.width || 0, bitmapPreviewCanvasEl.height || 0);
	}

	async function refreshBitmapPreviewCanvas(): Promise<void> {
		const canvasEl = bitmapPreviewCanvasEl;
		const baseImage = imageEl;
		if (!canvasEl || !baseImage || !controller.hasBitmapEdits) {
			clearBitmapPreviewCanvas();
			return;
		}

		const natW = Math.max(1, baseImage.naturalWidth || controller.imageNatW || 0);
		const natH = Math.max(1, baseImage.naturalHeight || controller.imageNatH || 0);
		if (natW <= 0 || natH <= 0) {
			clearBitmapPreviewCanvas();
			return;
		}

		const token = ++_bitmapPreviewRenderToken;
		await ensurePickerCanvas();
		if (token !== _bitmapPreviewRenderToken) return;
		if (!bitmapPreviewCanvasEl || !controller.hasBitmapEdits) return;

		if (bitmapPreviewCanvasEl.width !== natW) bitmapPreviewCanvasEl.width = natW;
		if (bitmapPreviewCanvasEl.height !== natH) bitmapPreviewCanvasEl.height = natH;

		const ctx = bitmapPreviewCanvasEl.getContext('2d', { willReadFrequently: true });
		if (!ctx) return;

		try {
			ctx.clearRect(0, 0, natW, natH);
			const source = (_pickerReady && _pickerCanvas) ? _pickerCanvas : baseImage;
			ctx.drawImage(source, 0, 0, natW, natH);
			// 🔍 SEARCH: "selection state" | "history commit" - live eraser preview must mirror non-alpha save behavior
			// CRITICAL for next agent:
			// 1) Keep preview+save parity by passing transparency capability + fallback color.
			// 2) Do not bypass bitmapEraseOpsSnapshot (history/export consistency).
			// 3) do-not-break rule: options are additive; existing op rendering stays deterministic.
			applyBitmapEraseOpsToContext(ctx, natW, natH, controller.bitmapEraseOpsSnapshot, {
				supportsTransparency: controller.bitmapTargetSupportsTransparency,
				backgroundColor: controller.bitmapEraserFallbackColor
			});
		} catch {
			// Keep current/base frame if a render op fails (e.g. security constraints on readback paths).
		}
	}

	async function ensurePickerCanvas(): Promise<boolean> {
		if (!imageEl) return false;
		if (imageEl.src === _pickerImageSrc && _pickerReady) return true;
		if (_pickerLoading) return false;
		_pickerLoading = true;
		_pickerReady = false;
		try {
			const resp = await fetch(imageEl.src);
			const blob = await resp.blob();
			const bmp = await createImageBitmap(blob);
			_pickerCanvas = document.createElement('canvas');
			_pickerCanvas.width = bmp.width;
			_pickerCanvas.height = bmp.height;
			_pickerCtx = _pickerCanvas.getContext('2d', { willReadFrequently: true });
			if (!_pickerCtx) { _pickerLoading = false; return false; }
			_pickerCtx.drawImage(bmp, 0, 0);
			bmp.close();
			_pickerImageSrc = imageEl.src;
			_pickerReady = true;
		} catch {
			_pickerReady = false;
		}
		_pickerLoading = false;
		return _pickerReady;
	}

	function sampleImagePixel(normX: number, normY: number): { r: number; g: number; b: number; hex: string } | null {
		if (!_pickerReady || !_pickerCanvas || !_pickerCtx) return null;
		const pw = _pickerCanvas.width;
		const ph = _pickerCanvas.height;
		const px = Math.max(0, Math.min(pw - 1, Math.round(normX * pw)));
		const py = Math.max(0, Math.min(ph - 1, Math.round(normY * ph)));
		try {
			const d = _pickerCtx.getImageData(px, py, 1, 1).data;
			const r = d[0], g = d[1], b = d[2];
			const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
			return { r, g, b, hex };
		} catch {
			return null;
		}
	}

	function parseColorToRgb(color: string | null | undefined): { r: number; g: number; b: number } | null {
		if (!color) return null;
		const c = color.trim().toLowerCase();
		if (c.startsWith('#')) {
			let hex = c.slice(1);
			if (hex.length === 3 || hex.length === 4) hex = hex.slice(0, 3).split('').map((ch) => ch + ch).join('');
			else if (hex.length === 8) hex = hex.slice(0, 6);
			if (hex.length !== 6) return null;
			const r = Number.parseInt(hex.slice(0, 2), 16);
			const g = Number.parseInt(hex.slice(2, 4), 16);
			const b = Number.parseInt(hex.slice(4, 6), 16);
			if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
			return { r, g, b };
		}
		const m = c.match(/rgba?\(([^)]+)\)/);
		if (!m) return null;
		const parts = m[1].split(',').map((v) => Number.parseFloat(v.trim()));
		const [r, g, b] = parts;
		if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
		return { r, g, b };
	}

	function colorDistance(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): number {
		const dr = a.r - b.r;
		const dg = a.g - b.g;
		const db = a.b - b.b;
		return Math.sqrt(dr * dr + dg * dg + db * db);
	}

	async function maybeWarnLowContrastRect(item: RectItem): Promise<void> {
		if (!imageEl) return;
		const strokeRgb = parseColorToRgb(item.color);
		if (!strokeRgb) return;
		await ensurePickerCanvas();
		const cx = Math.max(0, Math.min(1, item.x + item.w / 2));
		const cy = Math.max(0, Math.min(1, item.y + item.h / 2));
		const bg = sampleImagePixel(cx, cy);
		if (!bg) return;
		// Euclidean RGB distance in [0..441]; below ~52 is usually hard to perceive as a stroke.
		if (colorDistance(strokeRgb, bg) >= 52) return;

		controller.selectItemById(item.id);
		showMessageToast({
			message: 'Rectangle created, but it may be hard to see on this canvas. Stroke color is too close to the background.',
			timeoutMs: 6500,
			actions: [
				{
					label: 'Change color stroke to gray',
					intent: 'primary',
					onClick: () => {
						controller.selectItemById(item.id);
						controller.setStrokeColor('#808080');
					}
				},
				{ label: 'Keep as is', intent: 'neutral' }
			]
		});
	}

	// Pre-build picker canvas when picker tool becomes active
	$effect(() => {
		if (controller.activeTool === 'picker') {
			ensurePickerCanvas();
		}
	});

	$effect(() => {
		const hasBitmapEdits = controller.hasBitmapEdits;
		const bitmapVersion = controller.bitmapEditVersion;
		const imageSrc = imageEl?.src ?? '';
		const imageW = imageEl?.naturalWidth ?? 0;
		const imageH = imageEl?.naturalHeight ?? 0;
		void bitmapVersion;
		void imageSrc;
		void imageW;
		void imageH;
		if (!hasBitmapEdits) {
			_bitmapPreviewRenderToken += 1;
			clearBitmapPreviewCanvas();
			return;
		}
		// 🔍 SEARCH: "selection state" | "history commit" - isolate bitmap preview refresh from effect dependency capture
		// CRITICAL for next agent:
		// 1) Effect dependencies must stay explicit (bitmap edit/image signals only).
		// 2) Refresh internals must not implicitly subscribe this effect to mutable controller state.
		// 3) do-not-break rule: keep live bitmap preview updates when bitmapVersion/image src changes.
		void untrack(() => refreshBitmapPreviewCanvas());
	});

	$effect(() => {
		const canvasNode = bitmapPreviewCanvasEl;
		const hasBitmapEdits = controller.hasBitmapEdits;
		if (!canvasNode || !hasBitmapEdits) return;
		// 🔍 SEARCH: "selection state" | "history commit" - keep canvas-mount refresh side effect free from hidden subscriptions
		// CRITICAL for next agent:
		// 1) Trigger only on canvas mount + bitmap edits availability.
		// 2) Prevent indirect reactive loops from deep refresh reads.
		// 3) do-not-break rule: initial preview frame still renders as soon as canvas exists.
		void untrack(() => refreshBitmapPreviewCanvas());
	});

	function refreshBounds(): void {
		const rect = imageEl?.getBoundingClientRect();
		svgW = rect?.width ?? 0;
		svgH = rect?.height ?? 0;
		controller.displayW = svgW;
		controller.displayH = svgH;
	}

	// 🕐 CHANGED: 2026-06-08 00:00 — WYSIWYG: focus contenteditable + seed innerText for edit-existing flow
	// 🔍 SEARCH: "drawing text wysiwyg focus effect" - Range API cursor to end; seed existing text
	$effect(() => {
		if (active && controller.isTextEditing) {
			draftText = controller.textValue;
			const t = setTimeout(() => {
				const el = textInputEl;
				if (!el) return;
				if (draftText && el.innerText !== draftText) el.innerText = draftText;
				el.focus();
				const range = document.createRange();
				const sel = window.getSelection();
				range.selectNodeContents(el);
				range.collapse(false);
				sel?.removeAllRanges();
				sel?.addRange(range);
			}, 32);
			return () => clearTimeout(t);
		}
	});

	$effect(() => {
		const shouldFocusGuideOffsetInput = active
			&& controller.activeTool === 'tape-measure'
			&& controller.activeMeasureSubtool === 'guide-lines'
			&& controller.measurePreviewArmed
			&& controller.draftItem?.type === 'measure';
		if (!shouldFocusGuideOffsetInput) return;
		// 🔍 SEARCH: "guide offset input focus" | "guide-lines exact offset"
		// CRITICAL for next agent:
		// 1) Guide Lines exact-entry input should auto-focus when the live preview is armed so users can drag then type immediately.
		// 2) While the offset is still drag-driven (`measureNumericInput` empty), keep the whole value selected so typing replaces it immediately.
		// 3) do-not-break rule: keep text tool focus behavior above isolated and unchanged.
		const t = setTimeout(() => {
			if (!guideOffsetInputEl) return;
			if (document.activeElement !== guideOffsetInputEl) {
				guideOffsetInputEl.focus();
				guideOffsetInputEl.select();
				return;
			}
			if (controller.measureNumericInput.trim().length === 0) guideOffsetInputEl.select();
		}, 32);
		return () => clearTimeout(t);
	});

	function dashArray(dash: string | undefined, w: number): string | undefined {
		if (!dash || dash === 'solid' || dash === 'revision') return undefined;
		if (dash === 'dashed')   return `${w*4} ${w*2}`;
		if (dash === 'dotted')   return `${w} ${w*2}`;
		if (dash === 'dash-dot') return `${w*4} ${w*2} ${w} ${w*2}`;
		if (dash === 'center')   return `${w*8} ${w*2} ${w} ${w*2}`;
		if (dash === 'phantom')  return `${w*8} ${w*2} ${w} ${w*2} ${w} ${w*2}`;
		if (dash === 'hidden')   return `${w*2} ${w*2}`;
		if (dash === 'break')    return `${w*6} ${w*2} ${w*6}`;
		return undefined;
	}

	// 🔍 SEARCH: "guide lines preview axis" | "parallel guide preview from edge"
	// CRITICAL for next agent:
	// 1) Guide Lines preview must use the same source-aware axis rule as commit so the drag preview matches the final workspace guide.
	// 2) controller.getGuideAxisForMeasureItem() prefers stored source-edge metadata when present, then falls back to the live measure segment.
	// 3) do-not-break rule: Guide Point and plain Measure preview paths stay unchanged.
	function measureGuideAxis(item: {
		x1: number;
		y1: number;
		x2: number;
		y2: number;
		dimensionSourceItemId?: string;
		dimensionSourceEdgeKey?: string;
	}): 'x' | 'y' {
		return controller.getGuideAxisForMeasureItem(item);
	}

	function measureDistanceLabel(item: { x1: number; y1: number; x2: number; y2: number }): string {
		return `${Math.round(Math.hypot((item.x2 - item.x1) * svgW, (item.y2 - item.y1) * svgH))}px`;
	}

	/** Generate SVG path d-string for a revision-cloud (bumpy arcs) line in pixel space. */
	function revisionPath(x1: number, y1: number, x2: number, y2: number, w: number): string {
		const len = Math.hypot(x2 - x1, y2 - y1);
		if (len < 1) return `M ${x1} ${y1} L ${x2} ${y2}`;
		const bumpR = Math.max(w * 2.5, 4);
		const n = Math.max(1, Math.round(len / (bumpR * 2)));
		const chord = len / n;
		const r = chord / 2;
		const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
		let d = `M ${x1.toFixed(2)} ${y1.toFixed(2)}`;
		for (let i = 0; i < n; i++) {
			const ex = x1 + ux * chord * (i + 1);
			const ey = y1 + uy * chord * (i + 1);
			d += ` A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
		}
		return d;
	}

	function toPxX(x: number): number {
		return Math.max(0, Math.min(svgW, x * svgW));
	}
	function toPxY(y: number): number {
		return Math.max(0, Math.min(svgH, y * svgH));
	}

	type SegmentEraserPreview =
		| { kind: 'line'; x1: number; y1: number; x2: number; y2: number; halo: PointN; dist: number }
		| { kind: 'path'; d: string; halo: PointN; dist: number };

	interface PointEraserPreview {
		node: PointN;
		dist: number;
	}

	function nearestPointOnSegmentNorm(point: PointN, a: PointN, b: PointN): { point: PointN; dist: number } {
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		if (dx === 0 && dy === 0) {
			return { point: { x: a.x, y: a.y }, dist: Math.hypot(point.x - a.x, point.y - a.y) };
		}
		const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
		const closest = { x: a.x + t * dx, y: a.y + t * dy };
		return { point: closest, dist: Math.hypot(point.x - closest.x, point.y - closest.y) };
	}

	function bezierPointAt(item: BezierItem, t: number): PointN {
		const mt = 1 - t;
		return {
			x: mt * mt * mt * item.x1 + 3 * mt * mt * t * item.cp1x + 3 * mt * t * t * item.cp2x + t * t * t * item.x2,
			y: mt * mt * mt * item.y1 + 3 * mt * mt * t * item.cp1y + 3 * mt * t * t * item.cp2y + t * t * t * item.y2
		};
	}

	function nearestPointOnBezier(item: BezierItem, point: PointN): { point: PointN; dist: number } {
		let best = { point: { x: item.x1, y: item.y1 }, dist: Number.POSITIVE_INFINITY };
		let prev = bezierPointAt(item, 0);
		for (let i = 1; i <= 32; i++) {
			const next = bezierPointAt(item, i / 32);
			const hit = nearestPointOnSegmentNorm(point, prev, next);
			if (hit.dist < best.dist) best = hit;
			prev = next;
		}
		return best;
	}

	function nearestSegmentFromPoints(points: PointN[], point: PointN): { a: PointN; b: PointN; hit: { point: PointN; dist: number } } | null {
		if (!Array.isArray(points) || points.length < 2) return null;
		let best: { a: PointN; b: PointN; hit: { point: PointN; dist: number } } | null = null;
		for (let i = 1; i < points.length; i++) {
			const a = points[i - 1];
			const b = points[i];
			const hit = nearestPointOnSegmentNorm(point, a, b);
			if (!best || hit.dist < best.hit.dist) best = { a, b, hit };
		}
		return best;
	}

	function isSegmentPreviewCandidate(item: DrawingItem): boolean {
		return (
			item.type === 'rect' ||
			item.type === 'line' ||
			item.type === 'arrow' ||
			item.type === 'bezier' ||
			item.type === 'wall' ||
			item.type === 'ruler' ||
			item.type === 'measure' ||
			item.type === 'stroke' ||
			item.type === 'pen' ||
			item.type === 'mask' ||
			item.type === 'smudge-stroke'
		);
	}

	function segmentPreviewForItem(item: DrawingItem, point: PointN): SegmentEraserPreview | null {
		if (item.type === 'rect') {
			const minX = item.x;
			const minY = item.y;
			const maxX = item.x + item.w;
			const maxY = item.y + item.h;
			const edges: Array<{ a: PointN; b: PointN }> = [
				{ a: { x: minX, y: minY }, b: { x: maxX, y: minY } },
				{ a: { x: maxX, y: minY }, b: { x: maxX, y: maxY } },
				{ a: { x: maxX, y: maxY }, b: { x: minX, y: maxY } },
				{ a: { x: minX, y: maxY }, b: { x: minX, y: minY } }
			];
			let best: { edge: { a: PointN; b: PointN }; hit: { point: PointN; dist: number } } | null = null;
			for (const edge of edges) {
				const hit = nearestPointOnSegmentNorm(point, edge.a, edge.b);
				if (!best || hit.dist < best.hit.dist) best = { edge, hit };
			}
			if (!best) return null;
			return {
				kind: 'line',
				x1: best.edge.a.x,
				y1: best.edge.a.y,
				x2: best.edge.b.x,
				y2: best.edge.b.y,
				halo: best.hit.point,
				dist: best.hit.dist
			};
		}
		if (item.type === 'line' || item.type === 'arrow' || item.type === 'wall' || item.type === 'ruler' || item.type === 'measure') {
			const hit = nearestPointOnSegmentNorm(point, { x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 });
			return { kind: 'line', x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2, halo: hit.point, dist: hit.dist };
		}
		if (item.type === 'bezier') {
			const hit = nearestPointOnBezier(item, point);
			const d = `M ${item.x1} ${item.y1} C ${item.cp1x} ${item.cp1y} ${item.cp2x} ${item.cp2y} ${item.x2} ${item.y2}`;
			return { kind: 'path', d, halo: hit.point, dist: hit.dist };
		}
		if (item.type === 'stroke' || item.type === 'pen' || item.type === 'mask' || item.type === 'smudge-stroke') {
			const seg = nearestSegmentFromPoints(item.points, point);
			if (!seg) return null;
			return { kind: 'line', x1: seg.a.x, y1: seg.a.y, x2: seg.b.x, y2: seg.b.y, halo: seg.hit.point, dist: seg.hit.dist };
		}
		return null;
	}

	function isPointPreviewCandidate(item: DrawingItem): boolean {
		return (
			item.type === 'stroke' ||
			item.type === 'pen' ||
			item.type === 'mask' ||
			item.type === 'smudge-stroke' ||
			item.type === 'polygon' ||
			item.type === 'bezier'
		);
	}

	function regularPolygonNodes(item: Extract<DrawingItem, { type: 'polygon' }>): PointN[] {
		const sides = Math.max(3, Math.round(Number.isFinite(item.sides) ? item.sides : 3));
		const aspect = controller.imageNatW > 0 && controller.imageNatH > 0 ? controller.imageNatW / controller.imageNatH : 1;
		const rx = item.r / Math.max(1e-6, aspect);
		const ry = item.r;
		const startAngle = ((item.rotation ?? 0) * Math.PI) / 180 - Math.PI / 2;
		const pts: PointN[] = [];
		for (let i = 0; i < sides; i++) {
			const a = startAngle + (Math.PI * 2 * i) / sides;
			pts.push({ x: item.cx + Math.cos(a) * rx, y: item.cy + Math.sin(a) * ry });
		}
		return pts;
	}

	function pointNodesForItem(item: DrawingItem): PointN[] {
		if (item.type === 'stroke' || item.type === 'pen' || item.type === 'mask' || item.type === 'smudge-stroke') return item.points;
		if (item.type === 'bezier') {
			return [
				{ x: item.x1, y: item.y1 },
				{ x: item.cp1x, y: item.cp1y },
				{ x: item.cp2x, y: item.cp2y },
				{ x: item.x2, y: item.y2 }
			];
		}
		if (item.type === 'polygon') {
			if (Array.isArray(item.points) && item.points.length > 0) return item.points;
			return regularPolygonNodes(item);
		}
		return [];
	}

	// 🔍 SEARCH: "segment eraser hover preview" | "point eraser node highlight" - hovered geometry preview for eraser submodes
	// CRITICAL for next agent:
	// 1) Preview must use the same hit radius as eraseAtPointWithMode (resolveEraseRadius parity).
	// 2) Segment mode highlights nearest edge/path piece + soft halo at nearest hit point.
	// 3) Point mode highlights nearest node only when within hit radius window.
	// 4) do-not-break rule: preview obeys controller preview toggles and never mutates controller state.
	const segmentEraserPreview = $derived.by<SegmentEraserPreview | null>(() => {
		if (!active || !hoverPoint) return null;
		if (controller.activeTool !== 'eraser' || controller.eraserMode !== 'segment' || !controller.eraserSegmentPreviewHighlight) return null;
		if (eraserHitRadiusNorm <= 0) return null;
		const hits = controller.getItemsUnderPoint(hoverPoint, eraserHitRadiusNorm, false);
		let best: SegmentEraserPreview | null = null;
		for (const hit of hits) {
			if (!isSegmentPreviewCandidate(hit.item)) continue;
			const preview = segmentPreviewForItem(hit.item, hoverPoint);
			if (!preview) continue;
			if (!best || preview.dist < best.dist) best = preview;
		}
		if (!best) return null;
		const threshold = Math.max(eraserHitRadiusNorm * 1.25, 0.006);
		return best.dist <= threshold ? best : null;
	});

	const pointEraserPreview = $derived.by<PointEraserPreview | null>(() => {
		if (!active || !hoverPoint) return null;
		if (controller.activeTool !== 'eraser' || controller.eraserMode !== 'point' || !controller.eraserPointPreviewHighlight) return null;
		if (eraserHitRadiusNorm <= 0) return null;
		const hits = controller.getItemsUnderPoint(hoverPoint, eraserHitRadiusNorm, false);
		let best: PointEraserPreview | null = null;
		for (const hit of hits) {
			if (!isPointPreviewCandidate(hit.item)) continue;
			for (const node of pointNodesForItem(hit.item)) {
				const dist = Math.hypot(node.x - hoverPoint.x, node.y - hoverPoint.y);
				if (!best || dist < best.dist) best = { node, dist };
			}
		}
		if (!best) return null;
		const threshold = Math.max(eraserHitRadiusNorm * 1.35, 0.008);
		return best.dist <= threshold ? best : null;
	});

	// 🔍 SEARCH: "rect shadow render" - maps 3x3 shadow cell to SVG drop-shadow filter style
	// Intent: One shadow cell setting renders consistently for selected and newly drawn rectangle items.
	function rectShadowStyle(item: RectItem): string | undefined {
		const cell = typeof item.shadowCell === 'number' ? item.shadowCell : 4;
		if (cell === 4) return undefined;
		const col = cell % 3;
		const row = Math.floor(cell / 3);
		const dirX = col - 1;
		const dirY = row - 1;
		if (dirX === 0 && dirY === 0) return undefined;
		const offset = Math.max(2, Math.round(strokePx(item.width) * 0.9));
		const dx = dirX * offset;
		const dy = dirY * offset;
		return `filter: drop-shadow(${dx}px ${dy}px 1px rgba(15, 23, 42, 0.45));`;
	}

	function lineShadowStyle(item: { shadowCell?: number; width: number }): string | undefined {
		const cell = typeof item.shadowCell === 'number' ? item.shadowCell : 4;
		if (cell === 4) return undefined;
		const col = cell % 3;
		const row = Math.floor(cell / 3);
		const dirX = col - 1;
		const dirY = row - 1;
		if (dirX === 0 && dirY === 0) return undefined;
		const offset = Math.max(1, Math.round(strokePx(item.width) * 0.8));
		const dx = dirX * offset;
		const dy = dirY * offset;
		return `filter: drop-shadow(${dx}px ${dy}px 1px rgba(15, 23, 42, 0.55));`;
	}

	function lineCap(shape?: 'flat' | 'round'): 'butt' | 'round' {
		return shape === 'round' ? 'round' : 'butt';
	}

	function lineJoin(shape?: 'flat' | 'round'): 'miter' | 'round' {
		return shape === 'round' ? 'round' : 'miter';
	}

	function lineHasPathPoints(item: LineItem): boolean {
		return Array.isArray(item.points) && item.points.length >= 2;
	}

	function linePathPoints(item: LineItem): PointN[] {
		if (lineHasPathPoints(item) && item.points) return item.points;
		return [
			{ x: item.x1, y: item.y1 },
			{ x: item.x2, y: item.y2 }
		];
	}

	function linePathFromPoints(points: PointN[], closed: boolean): string {
		if (!Array.isArray(points) || points.length < 2) return '';
		const [first, ...rest] = points;
		let d = `M ${toPxX(first.x)} ${toPxY(first.y)}`;
		for (const point of rest) d += ` L ${toPxX(point.x)} ${toPxY(point.y)}`;
		if (closed) d += ' Z';
		return d;
	}

	function rectCornerRadiusPx(item: RectItem, rw: number, rh: number): number {
		const raw = Math.max(0, Math.min(0.5, item.cornerRadius ?? 0));
		if (raw <= 0) return 0;
		return Math.max(0, Math.min(Math.min(rw, rh) * 0.5, Math.min(rw, rh) * raw));
	}

	function polygonCornerPath(item: Extract<DrawingItem, { type: 'polygon' }>): string {
		return polygonPathD(item.cx, item.cy, item.r, item.sides, item.rotation, svgW, svgH, item.cornerRadius ?? 0);
	}

	function polygonRenderPath(item: Extract<DrawingItem, { type: 'polygon' }>): string {
		if (Array.isArray(item.points) && item.points.length >= 2) {
			return pointsPath(item.points, item.cornerRadius ?? 0);
		}
		return pointsPath(regularPolygonNodes(item), item.cornerRadius ?? 0);
	}

	function pointsPath(points: Array<{ x: number; y: number }>, cornerRadius = 0): string {
		if (points.length < 2) return '';
		const px = points.map((p) => ({ x: toPxX(p.x), y: toPxY(p.y) }));
		if (px.length < 3) {
			const first = px[0];
			let d = `M ${first.x} ${first.y}`;
			for (let i = 1; i < px.length; i++) d += ` L ${px[i].x} ${px[i].y}`;
			return d;
		}

		const cr = Math.max(0, Math.min(0.5, cornerRadius || 0));
		if (cr <= 0) {
			const first = px[0];
			let d = `M ${first.x} ${first.y}`;
			for (let i = 1; i < px.length; i++) d += ` L ${px[i].x} ${px[i].y}`;
			d += ' Z';
			return d;
		}

		const edgeLens = px.map((p, i) => {
			const n = px[(i + 1) % px.length];
			return Math.hypot(n.x - p.x, n.y - p.y);
		});
		const minEdge = Math.max(1, Math.min(...edgeLens));
		const radiusPx = Math.max(0, Math.min(minEdge * 0.45, minEdge * cr));
		if (radiusPx <= 0.25) {
			const first = px[0];
			let d = `M ${first.x} ${first.y}`;
			for (let i = 1; i < px.length; i++) d += ` L ${px[i].x} ${px[i].y}`;
			d += ' Z';
			return d;
		}

		const starts: Array<{ x: number; y: number }> = [];
		const ends: Array<{ x: number; y: number }> = [];
		for (let i = 0; i < px.length; i++) {
			const prev = px[(i - 1 + px.length) % px.length];
			const curr = px[i];
			const next = px[(i + 1) % px.length];
			const vPrevX = prev.x - curr.x;
			const vPrevY = prev.y - curr.y;
			const vNextX = next.x - curr.x;
			const vNextY = next.y - curr.y;
			const lenPrev = Math.hypot(vPrevX, vPrevY);
			const lenNext = Math.hypot(vNextX, vNextY);
			const off = Math.max(0, Math.min(radiusPx, lenPrev * 0.45, lenNext * 0.45));
			starts.push({
				x: curr.x + (vPrevX / Math.max(1e-6, lenPrev)) * off,
				y: curr.y + (vPrevY / Math.max(1e-6, lenPrev)) * off
			});
			ends.push({
				x: curr.x + (vNextX / Math.max(1e-6, lenNext)) * off,
				y: curr.y + (vNextY / Math.max(1e-6, lenNext)) * off
			});
		}

		let d = `M ${ends[0].x.toFixed(2)} ${ends[0].y.toFixed(2)}`;
		for (let i = 1; i < px.length; i++) {
			d += ` L ${starts[i].x.toFixed(2)} ${starts[i].y.toFixed(2)}`;
			d += ` Q ${px[i].x.toFixed(2)} ${px[i].y.toFixed(2)} ${ends[i].x.toFixed(2)} ${ends[i].y.toFixed(2)}`;
		}
		d += ` L ${starts[0].x.toFixed(2)} ${starts[0].y.toFixed(2)}`;
		d += ` Q ${px[0].x.toFixed(2)} ${px[0].y.toFixed(2)} ${ends[0].x.toFixed(2)} ${ends[0].y.toFixed(2)} Z`;
		return d;
	}

	function areaPolygonPath(bounds: ItemBounds): string {
		const cx = (bounds.minX + bounds.maxX) * 0.5;
		const cy = (bounds.minY + bounds.maxY) * 0.5;
		const rx = (bounds.maxX - bounds.minX) * 0.5;
		const ry = (bounds.maxY - bounds.minY) * 0.5;
		const pts = [0, 60, 120, 180, 240, 300].map((deg) => {
			const a = (deg * Math.PI) / 180;
			return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry };
		});
		return pointsPath(pts, 0);
	}

	function currentAreaSelection(): { mode: 'rect' | 'ellipse' | 'lasso' | 'polygon' | 'wand'; bounds: ItemBounds; parts: ItemBounds[] } | null {
		if (controller.activeAreaSelection) return controller.activeAreaSelection;
		if (controller.selectionArea) return { mode: controller.areaSelectionMode, bounds: controller.selectionArea, parts: [controller.selectionArea] };
		return null;
	}

	function toPath(stroke: StrokeItem): string {
		if (!stroke.points.length) return '';
		const [first, ...rest] = stroke.points;
		let d = `M ${toPxX(first.x)} ${toPxY(first.y)}`;
		for (const p of rest) d += ` L ${toPxX(p.x)} ${toPxY(p.y)}`;
		if (stroke.closed) d += ' Z';
		return d;
	}

	function wallLines(item: { x1: number; y1: number; x2: number; y2: number; thickness: number }) {
		const dx = item.x2 - item.x1;
		const dy = item.y2 - item.y1;
		const len = Math.hypot(dx, dy);
		if (len < 0.000001) return null;
		const nx = -dy / len;
		const ny = dx / len;
		const half = Math.max(0.0005, item.thickness * 0.5);
		return {
			a1x: toPxX(item.x1 + nx * half),
			a1y: toPxY(item.y1 + ny * half),
			a2x: toPxX(item.x2 + nx * half),
			a2y: toPxY(item.y2 + ny * half),
			b1x: toPxX(item.x1 - nx * half),
			b1y: toPxY(item.y1 - ny * half),
			b2x: toPxX(item.x2 - nx * half),
			b2y: toPxY(item.y2 - ny * half),
			c1x: toPxX(item.x1),
			c1y: toPxY(item.y1),
			c2x: toPxX(item.x2),
			c2y: toPxY(item.y2),
			midX: toPxX((item.x1 + item.x2) * 0.5),
			midY: toPxY((item.y1 + item.y2) * 0.5),
			lenPx: Math.hypot(dx * svgW, dy * svgH)
		};
	}

	function selectionSizeLabel(bounds: ItemBounds): string {
		const natW = controller.imageNatW > 0 ? controller.imageNatW : svgW;
		const natH = controller.imageNatH > 0 ? controller.imageNatH : svgH;
		const w = Math.max(1, Math.round((bounds.maxX - bounds.minX) * natW));
		const h = Math.max(1, Math.round((bounds.maxY - bounds.minY) * natH));
		return `Selection: ${w}×${h}`;
	}

	const DEFAULT_SELECTION_HALO_COLOR = '#005FCC';

	function itemHasColorOpacity(item: DrawingItem | null | undefined): item is DrawingItem & { color: string; opacity: number } {
		if (!item) return false;
		return 'color' in item && 'opacity' in item;
	}

	function selectionHaloColorForItem(item: DrawingItem | null | undefined): string {
		if (itemHasColorOpacity(item)) {
			const color = `${item.color ?? ''}`.trim();
			if (color) return color;
		}
		const fallback = `${controller.strokeColor ?? ''}`.trim();
		return fallback || DEFAULT_SELECTION_HALO_COLOR;
	}

	function selectionHaloOpacityForItem(item: DrawingItem | null | undefined): number {
		if (itemHasColorOpacity(item) && Number.isFinite(item.opacity)) {
			return Math.max(0, Math.min(1, item.opacity));
		}
		return 1;
	}

	function currentSelectionHaloColor(): string {
		const explicit = controller.getObjectSelectHaloColor();
		if (explicit) return explicit;
		if (controller.selectedItem) return selectionHaloColorForItem(controller.selectedItem);
		if (controller.selectedItems.length > 0) return selectionHaloColorForItem(controller.selectedItems[controller.selectedItems.length - 1]);
		return selectionHaloColorForItem(null);
	}

	function currentSelectionHaloOpacity(): number {
		return controller.getObjectSelectHaloOpacity();
	}

	function currentSelectionHaloWidthPx(): number {
		return controller.getObjectSelectHaloWidthPx();
	}

	function currentSelectionHaloStyle(): ObjectSelectHaloStyle {
		const style = controller.getObjectSelectHaloStyle();
		return style === 'solid' || style === 'dashed' || style === 'doted' || style === 'moving-outline' || style === 'animated-dashed' || style === 'glow-pulse' ? style : 'solid';
	}

	function selectionHaloDashArray(style: ObjectSelectHaloStyle): string | undefined {
		if (style === 'dashed') return '8 5';
		if (style === 'animated-dashed') return '6 3';
		if (style === 'doted') return '1 5';
		// 🔍 SEARCH: "moving outline visible motion" | "object select moving-outline dash pattern" - use a high-contrast dash sequence so the outline visibly travels instead of reading as a near-solid stroke.
		// CRITICAL for next agent:
		// 1) Moving Outline must stay visually distinct from Animated Dashed.
		// 2) Keep enough gap space that motion is readable on small selection boxes.
		// 3) do-not-break rule: line/rect/arrow selections all use this same halo renderer.
		if (style === 'moving-outline') return '14 8 3 8';
		return undefined;
	}

	function selectionHaloLineCap(style: ObjectSelectHaloStyle): 'butt' | 'round' {
		return style === 'doted' || style === 'glow-pulse' ? 'round' : 'butt';
	}

	function selectionHaloClass(style: ObjectSelectHaloStyle): string | undefined {
		if (style === 'animated-dashed') return 'selection-halo-animated-dashed';
		if (style === 'moving-outline') return 'selection-halo-moving-outline';
		return style === 'glow-pulse' ? 'selection-halo-glow-pulse' : undefined;
	}

	function selectionBoundsForItem(item: DrawingItem): ItemBounds {
		return snapBoundsForItem(item);
	}

	function selectionBoundsForItems(items: DrawingItem[]): ItemBounds {
		return snapBoundsForItems(items);
	}

	function snapBoundsForItem(item: DrawingItem): ItemBounds {
		return getItemSnapBounds(item, drawingImageWidthRef, drawingImageHeightRef);
	}

	function snapBoundsForItems(items: DrawingItem[]): ItemBounds {
		return getMultiItemSnapBounds(items, drawingImageWidthRef, drawingImageHeightRef);
	}

	function selectionOutlinePathForItem(item: DrawingItem): string | null {
		return getSelectionOutlineSvgPath(item, Math.max(1, svgW), Math.max(1, svgH));
	}

	function isGeometryHandleForItem(item: DrawingItem, key: string): boolean {
		if (item.type === 'line') {
			if (lineHasPathPoints(item)) return key.startsWith('vertex-');
			return key === 'start' || key === 'end';
		}
		if (item.type === 'arrow' || item.type === 'wall' || item.type === 'ruler' || item.type === 'measure') {
			return key === 'start' || key === 'end' || (item.type === 'measure' && key === 'offset' && isDimensionMeasureItem(item));
		}
		if (item.type === 'bezier') return key === 'start' || key === 'cp1' || key === 'cp2' || key === 'end';
		if (item.type === 'arc') return key === 'start' || key === 'control' || key === 'end';
		if (item.type === 'rect' || item.type === 'blur' || item.type === 'heal-region') {
			return key === 'nw' || key === 'ne' || key === 'sw' || key === 'se';
		}
		if (item.type === 'ellipse') return key === 'left' || key === 'right' || key === 'top' || key === 'bottom';
		if (item.type === 'polygon') {
			if (key.startsWith('vertex-')) return true;
			return key === 'nw' || key === 'ne' || key === 'sw' || key === 'se';
		}
		if (item.type === 'clone' || item.type === 'gradient') return key === 'start' || key === 'end';
		if (item.type === 'text') return key === 'anchor';
		return false;
	}

	function isVisibleSelectionHandleKey(item: DrawingItem, key: string, geometryOnly: boolean): boolean {
		if (geometryOnly) {
			if (item.type === 'bezier') return false;
			if (item.type === 'arc') return key === 'start' || key === 'control' || key === 'end';
			return isGeometryHandleForItem(item, key);
		}

		if (item.type === 'bezier') return key === 'start' || key === 'cp1' || key === 'cp2' || key === 'end';
		if (item.type === 'arc') return key === 'start' || key === 'control' || key === 'end';
		if (item.type === 'line' && lineHasPathPoints(item)) return key.startsWith('vertex-');

		// 🔍 SEARCH: "rectangle standard transform handles" | "best practice rectangle select handles" - selected rectangles expose the standard 8 resize handles plus rotate in normal select mode.
		// CRITICAL for next agent:
		// 1) Keep rectangle select-mode handles aligned with common design-tool UX: corners + edge midpoints + rotate.
		// 2) Radius stays out of the default set so standard selection remains the primary affordance.
		// 3) do-not-break rule: preserve the existing geometry-only handle split for other shapes/tools.
		if (item.type === 'rect') return key !== 'radius';

		if (key === 'radius' || key.startsWith('vertex-')) return false;
		const isLineLike = item.type === 'line' || item.type === 'arrow' || item.type === 'wall' || item.type === 'ruler' || item.type === 'measure';
		if (isGeometryHandleForItem(item, key) && !isLineLike) return false;
		return true;
	}

	function visibleSelectionHandles(item: DrawingItem, geometryOnly: boolean) {
		const safeW = svgW > 0 ? svgW : 1200;
		const safeH = svgH > 0 ? svgH : 1200;
		return getSelectionHandles(item, safeW, safeH).filter((h) => isVisibleSelectionHandleKey(item, String(h.key), geometryOnly));
	}

	function hitVisibleSelectionHandle(item: DrawingItem, point: PointN, radius: number, geometryOnly: boolean) {
		const handles = visibleSelectionHandles(item, geometryOnly);
		let best: (typeof handles)[number] | null = null;
		let bestDist = Number.POSITIVE_INFINITY;
		for (const h of handles) {
			const dist = Math.hypot(point.x - h.x, point.y - h.y);
			if (dist <= radius && dist < bestDist) {
				best = h;
				bestDist = dist;
			}
		}
		return best;
	}

	function resolveMeasurementTargetBounds(): ItemBounds | null {
		if (controller.draftItem) return snapBoundsForItem(controller.draftItem);
		if (controller.selectedItemIds.length === 1 && controller.selectedItem) return snapBoundsForItem(controller.selectedItem);
		if (controller.selectedItemIds.length > 1) return snapBoundsForItems(controller.selectedItems);
		const area = currentAreaSelection();
		if (area) return area.bounds;
		return null;
	}

	function toImagePxX(deltaNorm: number): number {
		const natW = controller.imageNatW > 0 ? controller.imageNatW : svgW;
		return Math.max(0, Math.round(Math.abs(deltaNorm) * Math.max(1, natW)));
	}

	function toImagePxY(deltaNorm: number): number {
		const natH = controller.imageNatH > 0 ? controller.imageNatH : svgH;
		return Math.max(0, Math.round(Math.abs(deltaNorm) * Math.max(1, natH)));
	}

	function formatMeasureValue(px: number): string {
		const safePx = Math.max(0, px);
		if (!controller.measureScaleByReference) return `${Math.round(safePx)} px`;
		const factor = Number.isFinite(controller.rulerScaleFactor) && controller.rulerScaleFactor > 0 ? controller.rulerScaleFactor : 1;
		const scaled = safePx * factor;
		const rounded = scaled >= 100 ? scaled.toFixed(1) : scaled.toFixed(2);
		return `${rounded.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} ref`;
	}

	interface MeasureReadoutOverlay {
		primary: string;
		secondary: string | null;
		anchorX: number;
		anchorY: number;
		kind: 'live' | 'final';
		subtool: 'measure' | 'dimension' | 'auto-dimensions' | 'guide-lines' | 'guide-point';
		guideOffsetEditable: boolean;
		guideOffsetAxis: 'x' | 'y' | null;
		guideOffsetInputValue: string | null;
		guideOffsetUnitLabel: string | null;
	}

	function buildMeasureReadout(item: { x1: number; y1: number; x2: number; y2: number; dimensionSourceItemId?: string; dimensionSourceEdgeKey?: string }, subtool: 'measure' | 'dimension' | 'auto-dimensions' | 'guide-lines' | 'guide-point', kind: 'live' | 'final'): MeasureReadoutOverlay | null {
		if (svgW <= 0 || svgH <= 0) return null;
		const dxPx = toImagePxX(item.x2 - item.x1);
		const dyPx = toImagePxY(item.y2 - item.y1);
		const distPx = Math.round(Math.hypot((item.x2 - item.x1) * Math.max(1, controller.imageNatW || svgW), (item.y2 - item.y1) * Math.max(1, controller.imageNatH || svgH)));
		const guideOffsetEditable = subtool === 'guide-lines' && kind === 'live' && controller.draftItem?.type === 'measure';
		const guideOffsetAxis = subtool === 'guide-lines' ? controller.getGuideAxisForMeasureItem(item) : null;
		const guideOffsetPrimary = subtool === 'guide-lines' && guideOffsetAxis
			? `${guideOffsetAxis === 'x' ? 'ΔX' : 'ΔY'} ${formatMeasureValue(controller.getGuideOffsetImagePxForMeasureItem(item))}`
			: formatMeasureValue(distPx);
		// 🔍 SEARCH: "dimension readout no deltas" | "dimension chip secondary" - Dimension chip shows only the primary distance readout, not ΔX/ΔY details.
		// CRITICAL for next agent:
		// 1) Dimension readouts must suppress the secondary delta row in both near-cursor and status-bar chip variants.
		// 2) Plain Measure / Guide variants keep honoring measureShowDeltas.
		// 3) do-not-break rule: primary distance formatting stays shared across all Tape Measure family subtools.
		const secondary = subtool === 'dimension'
			? null
			: guideOffsetEditable
				? null
			: (controller.measureShowDeltas ? `ΔX ${formatMeasureValue(dxPx)} · ΔY ${formatMeasureValue(dyPx)}` : null);
		return {
			primary: guideOffsetPrimary,
			secondary,
			anchorX: toPxX(item.x2),
			anchorY: toPxY(item.y2),
			kind,
			subtool,
			guideOffsetEditable,
			guideOffsetAxis,
			guideOffsetInputValue: guideOffsetEditable && controller.draftItem?.type === 'measure'
				? (controller.measureNumericInput.trim().length > 0 ? controller.measureNumericInput : controller.getGuideOffsetInputDisplayValueForMeasureItem(controller.draftItem))
				: null,
			guideOffsetUnitLabel: guideOffsetEditable ? controller.getMeasurePreviewInputUnitLabel() : null
		};
	}

	function guideOffsetInput(e: Event): void {
		const target = e.currentTarget as HTMLInputElement;
		controller.setMeasurePreviewNumericInput(target.value);
	}

	function guideOffsetInputKeydown(e: KeyboardEvent): void {
		e.stopPropagation();
		if (e.key === 'Enter') {
			e.preventDefault();
			controller.commitMeasurePreviewFromInput();
			return;
		}
		if (e.key === 'Escape') {
			e.stopImmediatePropagation();
		}
	}

	// 🔍 SEARCH: "measure readout overlay" | "guide point live readout" - near-cursor/status-bar readouts for live + final Tape Measure family feedback.
	// CRITICAL for next agent:
	// 1) Live overlay honors measureContinuous; final overlay uses controller.lastMeasureReadout.
	// 2) Manual Dimension intentionally suppresses the chip/readout overlay; the drafting label on the dimension line is the only visible readout.
	// 3) Near-cursor and status-bar visibility are independently controlled by measureReadoutPosition for the remaining Measure/Guide variants.
	// 4) do-not-break rule: leave existing Alt/layer measurement overlays untouched.
	const measureReadoutOverlay = $derived.by<MeasureReadoutOverlay | null>(() => {
		if (!active || controller.activeTool !== 'tape-measure') return null;
		if (controller.activeMeasureSubtool === 'dimension') return null;
		if (controller.draftItem?.type === 'measure') {
			if (!controller.measureContinuous && controller.activeMeasureSubtool !== 'guide-lines') return null;
			return buildMeasureReadout(controller.draftItem, controller.activeMeasureSubtool, 'live');
		}
		if (!controller.lastMeasureReadout) return null;
		if (controller.lastMeasureReadout.subtool === 'dimension') return null;
		return buildMeasureReadout(controller.lastMeasureReadout, controller.lastMeasureReadout.subtool, 'final');
	});

	// 🔍 SEARCH: "dimension reticle overlay" | "dimension snap hint" - precision cursor + hinting for the snap-only Dimension workflow.
	// CRITICAL for next agent:
	// 1) Dimension hides the native cursor and renders a custom reticle centered on the snapped anchor when available.
	// 2) The warning hint appears only when Dimension is waiting for a snap point; offset stage shows a separate placement hint.
	// 3) do-not-break rule: brush/pen/eraser custom cursor overlays below must remain unchanged.
	const dimensionSnapPreview = $derived.by<{ point: PointN; kind: string } | null>(() => {
		if (!active || controller.activeTool !== 'tape-measure' || controller.activeMeasureSubtool !== 'dimension' || !hoverPoint) return null;
		return controller.getDimensionSnapPreview(hoverPoint);
	});
	const dimensionReticlePoint = $derived.by<PointN | null>(() => {
		if (!hoverPoint) return null;
		return dimensionSnapPreview?.point ?? hoverPoint;
	});
	const dimensionCursorHint = $derived.by<string | null>(() => {
		if (!active || controller.activeTool !== 'tape-measure' || controller.activeMeasureSubtool !== 'dimension' || !hoverPoint) return null;
		if (controller.isDrawing || controller.dimensionPlacementMode !== null) return null;
		return controller.dimensionStartHintVisible ? 'Move closer to an endpoint, corner, or node.' : null;
	});
	// 🔍 SEARCH: "auto dimension hover preview" | "eligible room closed shape highlight" - hover highlight for the Auto Dimensions tool.
	// CRITICAL for next agent:
	// 1) Preview must resolve the semantic target object/room, not an already-generated auto-dimension member.
	// 2) Highlight is hover-only; actual set creation still happens on pointer-down.
	// 3) do-not-break rule: manual Dimension snap preview above stays separate.
	const autoDimensionHoverTarget = $derived.by(() => {
		if (!active || !hoverPoint || drawingPointer) return null;
		if (controller.activeTool !== 'tape-measure' || controller.activeMeasureSubtool !== 'auto-dimensions') return null;
		return controller.getAutoDimensionTargetAtPoint(hoverPoint);
	});
	// 🔍 SEARCH: "auto dimension status hint" | "auto dimension active message"
	// CRITICAL for next agent:
	// 1) This hint is the visible activation layer for Auto Dimensions so toolbar clicks do not feel silent.
	// 2) Eligible hover = creation hint, unsupported hover = corrective hint, empty hover = onboarding hint.
	// 3) do-not-break rule: keep manual Dimension messaging separate from Auto Dimensions.
	const autoDimensionStatusHint = $derived.by<string | null>(() => {
		if (!active || controller.activeTool !== 'tape-measure' || controller.activeMeasureSubtool !== 'auto-dimensions') return null;
		if (drawingPointer) return null;
		if (!hoverPoint) return 'Click a room or closed shape to create dimensions.';
		const intent = controller.getAutoDimensionPointerIntentAtPoint(hoverPoint);
		if (intent === 'eligible') return 'Click to create dimensions.';
		if (intent === 'unsupported') return 'Select a closed shape or room.';
		return 'Click a room or closed shape to create dimensions.';
	});

	function showAutoDimensionTargetHint(): void {
		showMessageToast({
			message: 'Click a room or closed shape to create dimensions.'
		});
	}

	function showAutoDimensionUnsupportedHint(): void {
		showMessageToast({
			message: 'Auto Dimension works on rooms and closed shapes.'
		});
	}

	function resolveGuidePositionsNorm(axis: 'x' | 'y'): number[] {
		const natW = Math.max(1, controller.imageNatW || svgW || 1);
		const natH = Math.max(1, controller.imageNatH || svgH || 1);
		const clampNorm = (v: number): number => Math.max(0, Math.min(1, v));
		return controller.guides
			.filter((g) => g.axis === axis)
			.map((g) => axis === 'x' ? clampNorm(g.pos / natW) : clampNorm(g.pos / natH));
	}

	function resolveOtherItemBounds(targetId: string | null): ItemBounds[] {
		const selected = new Set(controller.selectedItemIds);
		return renderItems
			.filter((it) => !selected.has(it.id) && it.id !== targetId)
			.map((it) => snapBoundsForItem(it));
	}

	function nearestEdgeGap(
		axis: 'x' | 'y',
		targetMin: number,
		targetMax: number,
		candidates: number[],
		anchor: number,
		kind: LiveMeasurementKind,
		id: string,
		snapPx: number
	): LiveMeasurement | null {
		let best: { from: number; to: number; gap: number } | null = null;
		for (const from of [targetMin, targetMax]) {
			for (const to of candidates) {
				const gap = Math.abs(from - to);
				if (!best || gap < best.gap) best = { from, to, gap };
			}
		}
		if (!best || best.gap < 0.0001) return null;
		const gapPx = axis === 'x' ? toImagePxX(best.gap) : toImagePxY(best.gap);
		if (gapPx <= 0) return null;
		const snapped = snapPx > 0 && gapPx <= snapPx;
		return {
			id,
			kind,
			axis,
			from: best.from,
			to: best.to,
			anchor,
			gapPx,
			label: `${gapPx} px`,
			snapped
		};
	}

	const liveMeasurements = $derived.by<LiveMeasurement[]>(() => {
		if (!active || svgW <= 0 || svgH <= 0) return [];
		if (!(isAltDown || controller.layerDrawEnabled)) return [];

		const target = resolveMeasurementTargetBounds();
		if (!target) return [];

		const centerX = (target.minX + target.maxX) / 2;
		const centerY = (target.minY + target.maxY) / 2;
		const snapPx = Math.max(0, Math.round(controller.gridSnapDistance || 0));
		const out: LiveMeasurement[] = [];

		const leftGap = toImagePxX(target.minX);
		if (leftGap > 0) {
			out.push({
				id: 'canvas-left',
				kind: 'canvas',
				axis: 'x',
				from: target.minX,
				to: 0,
				anchor: centerY,
				gapPx: leftGap,
				label: `${leftGap} px`,
				snapped: snapPx > 0 && leftGap <= snapPx
			});
		}

		const rightGap = toImagePxX(1 - target.maxX);
		if (rightGap > 0) {
			out.push({
				id: 'canvas-right',
				kind: 'canvas',
				axis: 'x',
				from: target.maxX,
				to: 1,
				anchor: centerY,
				gapPx: rightGap,
				label: `${rightGap} px`,
				snapped: snapPx > 0 && rightGap <= snapPx
			});
		}

		const topGap = toImagePxY(target.minY);
		if (topGap > 0) {
			out.push({
				id: 'canvas-top',
				kind: 'canvas',
				axis: 'y',
				from: target.minY,
				to: 0,
				anchor: centerX,
				gapPx: topGap,
				label: `${topGap} px`,
				snapped: snapPx > 0 && topGap <= snapPx
			});
		}

		const bottomGap = toImagePxY(1 - target.maxY);
		if (bottomGap > 0) {
			out.push({
				id: 'canvas-bottom',
				kind: 'canvas',
				axis: 'y',
				from: target.maxY,
				to: 1,
				anchor: centerX,
				gapPx: bottomGap,
				label: `${bottomGap} px`,
				snapped: snapPx > 0 && bottomGap <= snapPx
			});
		}

		const guideX = resolveGuidePositionsNorm('x');
		const nearGuideX = nearestEdgeGap('x', target.minX, target.maxX, guideX, centerY, 'guide', 'guide-x', snapPx);
		if (nearGuideX) out.push(nearGuideX);

		const guideY = resolveGuidePositionsNorm('y');
		const nearGuideY = nearestEdgeGap('y', target.minY, target.maxY, guideY, centerX, 'guide', 'guide-y', snapPx);
		if (nearGuideY) out.push(nearGuideY);

		const otherBounds = resolveOtherItemBounds(controller.draftItem?.id ?? null);
		if (otherBounds.length > 0) {
			const objectXEdges = otherBounds.flatMap((b) => [b.minX, b.maxX]);
			const nearObjX = nearestEdgeGap('x', target.minX, target.maxX, objectXEdges, centerY, 'object', 'object-x', snapPx);
			if (nearObjX) out.push(nearObjX);

			const objectYEdges = otherBounds.flatMap((b) => [b.minY, b.maxY]);
			const nearObjY = nearestEdgeGap('y', target.minY, target.maxY, objectYEdges, centerX, 'object', 'object-y', snapPx);
			if (nearObjY) out.push(nearObjY);
		}

		return out;
	});

	function isTinyGradientDrag(gradient: { x1: number; y1: number; x2: number; y2: number }): boolean {
		const GRADIENT_COMMIT_MIN_DISTANCE_PX = 8;
		const dx = (gradient.x2 - gradient.x1) * svgW;
		const dy = (gradient.y2 - gradient.y1) * svgH;
		return Math.hypot(dx, dy) < GRADIENT_COMMIT_MIN_DISTANCE_PX;
	}

	function isNearWhiteStroke(color: string | null | undefined): boolean {
		if (!color) return false;
		const c = color.trim().toLowerCase();
		if (c.startsWith('#')) {
			let hex = c.slice(1);
			if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
			if (hex.length === 6) {
				const r = Number.parseInt(hex.slice(0, 2), 16);
				const g = Number.parseInt(hex.slice(2, 4), 16);
				const b = Number.parseInt(hex.slice(4, 6), 16);
				return r >= 240 && g >= 240 && b >= 240;
			}
			return false;
		}
		const rgbMatch = c.match(/rgba?\(([^)]+)\)/);
		if (rgbMatch) {
			const parts = rgbMatch[1].split(',').map((v) => Number.parseFloat(v.trim()));
			const [r, g, b] = parts;
			return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) && r >= 240 && g >= 240 && b >= 240;
		}
		return c === 'white';
	}

	function contrastAwareStyle(baseStyle: string | undefined, color: string | null | undefined): string | undefined {
		const needsContrast = isNearWhiteStroke(color);
		const filter = needsContrast
			? 'filter:drop-shadow(0 0 0.6px rgba(0,0,0,0.95)) drop-shadow(0 0 1.2px rgba(0,0,0,0.75));'
			: '';
		const base = (baseStyle ?? '').trim();
		if (!base && !filter) return undefined;
		if (!base) return filter;
		if (!filter) return base;
		return `${base}${base.endsWith(';') ? '' : ';'}${filter}`;
	}

	function isClickChainLineTool(tool: DrawingController['activeTool']): boolean {
		return tool === 'line' || tool === 'dashed-line' || tool === 'arrow' || tool === 'double-arrow';
	}

	function pointerClickToolFamily(tool: DrawingController['activeTool']): 'object-select' | 'line-like' | 'measure-like' | 'other' {
		if (tool === 'select') return 'object-select';
		if (isClickChainLineTool(tool)) return 'line-like';
		// 🔍 SEARCH: "measure click streak family" | "tape measure double click family"
		// CRITICAL for next agent:
		// 1) Tape Measure gets its own click-family so the first measurement click cannot inherit a stale streak from other draw tools.
		// 2) This keeps the controller's double-click-to-select rule deterministic after switching tools.
		// 3) do-not-break rule: only the click-family changes here; actual selection/draw behavior stays in drawing-controller.beginDraw().
		if (tool === 'tape-measure') return 'measure-like';
		return 'other';
	}

	// 🔍 SEARCH: "pointer manual click count" - resolve clickCount for controller.beginDraw from pointer stream
	// CRITICAL: 1) Pointer target can vary between SVG children, so use time+proximity as primary signal. 2) Keep click-controller timing parity (30..400ms, cap streak to 3).
	function resolvePointerClickCount(e: PointerEvent): number {
		const now = Date.now();
		const currentToolFamily = pointerClickToolFamily(controller.activeTool);
		const sameToolFamily = lastPointerClickToolFamily === currentToolFamily;
		const isObjectSelectFamily = currentToolFamily === 'object-select';
		const sinceLast = now - lastPointerClickTime;
		const sameTarget = sameToolFamily && lastPointerClickTarget === e.target;
		const prevX = lastPointerClickClientX;
		const prevY = lastPointerClickClientY;
		const distPx = prevX === null || prevY === null ? Number.POSITIVE_INFINITY : Math.hypot(e.clientX - prevX, e.clientY - prevY);
		const objectSelectTolPx = controller.getObjectSelectClickTolerancePx();
		const proximityTolPx = isObjectSelectFamily
			? (e.pointerType === 'touch' ? objectSelectTolPx * 3 : objectSelectTolPx)
			: (e.pointerType === 'touch' ? 28 : 14);
		const isNearPreviousClick = sameToolFamily && distPx <= proximityTolPx;
		// 🔍 SEARCH: "object select false double click guard" - require same rendered target + local proximity for multi-click streak
		// CRITICAL: 1) Prevents stale/neighbor clicks from being misread as d-click (piece -> part bug). 2) Keeps intentional d-click on same edge/face.
		// 3) For object-select: proximity alone can continue streak because DOM target may change after SPLT split or halo overlay.
		const canContinueClickStreak = sameTarget && isNearPreviousClick;
		const nearStreakFallback = isObjectSelectFamily && isNearPreviousClick;
		const previousStreak = pointerClickStreak;
		
		pointerClickStreak = resolveClickStreak({
			previousStreak: pointerClickStreak,
			intervalMs: sinceLast,
			isSameTarget: canContinueClickStreak,
			isNearTarget: nearStreakFallback,
			maxIntervalMs: POINTER_DOUBLE_CLICK_THRESHOLD,
			maxStreak: 3
		});
		if (pointerClickStreak > 1) {
			adaptiveClickTiming.learnInterval(sinceLast);
		} else {
			adaptiveClickTiming.recordFirstClick();
		}
		lastPointerClickTime = now;
		lastPointerClickTarget = e.target;
		lastPointerClickClientX = e.clientX;
		lastPointerClickClientY = e.clientY;
		lastPointerClickToolFamily = currentToolFamily;
		
		return pointerClickStreak;
	}

	function lineDragStartThresholdPx(pointerType: string | null | undefined): number {
		return pointerType === 'touch' ? 6 : 4;
	}

	function lineKeepMinThresholdPx(pointerType: string | null | undefined): number {
		return pointerType === 'touch' ? 8 : 6;
	}

	function lineDraftLengthPx(draft: DrawingItem | null | undefined): number {
		if (!draft || (draft.type !== 'line' && draft.type !== 'arrow')) return 0;
		return Math.hypot(
			(draft.x2 - draft.x1) * Math.max(1, svgW),
			(draft.y2 - draft.y1) * Math.max(1, svgH)
		);
	}

	function is3DNavigationEventTarget(target: EventTarget | null): boolean {
		if (!(target instanceof Element)) return false;
		return !!target.closest('[data-3d-ui]');
	}

	function begin3DNavigation(e: PointerEvent): boolean {
		if (!active || !controller.is3DViewing || !overlayEl) return false;
		if (is3DNavigationEventTarget(e.target)) return false;
		if (e.button !== 0 && e.button !== 1 && e.button !== 2) return false;
		e.preventDefault();
		e.stopPropagation();
		refreshBounds();
		nav3DPointerActive = true;
		nav3DPointerId = e.pointerId;
		nav3DLastClientX = e.clientX;
		nav3DLastClientY = e.clientY;
		nav3DMode = (e.button !== 0 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) ? 'pan' : 'orbit';
		overlayEl.setPointerCapture(e.pointerId);
		return true;
	}

	function beginDepthDrag(e: PointerEvent): boolean {
		if (!active || !controller.is3DViewing || !overlayEl || e.button !== 0) return false;
		if (!(e.target instanceof Element)) return false;
		if (!e.target.closest('[data-3d-depth-handle]')) return false;
		const handle = selectedFlatDepthDragHandle;
		if (!handle) return false;
		e.preventDefault();
		e.stopPropagation();
		depthDragPointerActive = true;
		depthDragPointerId = e.pointerId;
		depthDragStartClientX = e.clientX;
		depthDragStartClientY = e.clientY;
		depthDragStartDepth = controller.selectedFlatDepth ?? 0;
		depthDragUnitX = handle.unitX;
		depthDragUnitY = handle.unitY;
		depthDragUnitLengthPx = handle.unitLengthPx;
		overlayEl.setPointerCapture(e.pointerId);
		return true;
	}

	function updateDepthDrag(e: PointerEvent): boolean {
		if (!depthDragPointerActive) return false;
		if (depthDragPointerId !== null && e.pointerId !== depthDragPointerId) return true;
		e.preventDefault();
		e.stopPropagation();
		const deltaX = e.clientX - depthDragStartClientX;
		const deltaY = e.clientY - depthDragStartClientY;
		controller.setSelectedFlatDepth(
			projectFlatDepthFromDrag({
				startDepth: depthDragStartDepth,
				deltaX,
				deltaY,
				unitX: depthDragUnitX,
				unitY: depthDragUnitY,
				unitLengthPx: depthDragUnitLengthPx,
				depthMax: controller.selectedFlatDepthMax
			})
		);
		return true;
	}

	function endDepthDrag(pointerId?: number): boolean {
		if (!depthDragPointerActive) return false;
		if (pointerId != null && depthDragPointerId != null && pointerId !== depthDragPointerId) return true;
		depthDragPointerActive = false;
		const capturedPointerId = depthDragPointerId;
		depthDragPointerId = null;
		if (overlayEl && capturedPointerId != null) {
			try {
				overlayEl.releasePointerCapture(capturedPointerId);
			} catch {
				// ignore lost capture race
			}
		}
		return true;
	}

	function end3DNavigation(pointerId?: number): void {
		if (!nav3DPointerActive) return;
		if (pointerId != null && nav3DPointerId != null && pointerId !== nav3DPointerId) return;
		nav3DPointerActive = false;
		nav3DPointerId = null;
		if (overlayEl && pointerId != null) {
			try {
				overlayEl.releasePointerCapture(pointerId);
			} catch {
				// ignore lost capture race
			}
		}
	}

	function handle3DPointerMove(e: PointerEvent): boolean {
		if (!active || !controller.is3DViewing) return false;
		if (!nav3DPointerActive) return true;
		if (nav3DPointerId != null && e.pointerId !== nav3DPointerId) return true;
		e.preventDefault();
		e.stopPropagation();
		const dx = e.clientX - nav3DLastClientX;
		const dy = e.clientY - nav3DLastClientY;
		nav3DLastClientX = e.clientX;
		nav3DLastClientY = e.clientY;
		const dragMode = (e.buttons & 4) !== 0 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey ? 'pan' : nav3DMode;
		if (dragMode === 'pan') {
			controller.pan3DCameraBy(dx, dy);
		} else {
			controller.orbit3DCameraBy(dx * 0.38, -dy * 0.32);
		}
		return true;
	}

	function onWheel(e: WheelEvent): void {
		if (!active || !controller.is3DViewing) return;
		if (is3DNavigationEventTarget(e.target)) return;
		e.preventDefault();
		e.stopPropagation();
		const delta = Number.isFinite(e.deltaY) ? e.deltaY : 0;
		const scaleDelta = Math.max(-0.45, Math.min(0.45, -delta * 0.0015));
		if (scaleDelta === 0) return;
		controller.zoom3DCameraBy(scaleDelta);
	}

	function onPointerDown(e: PointerEvent): void {
		if (beginDepthDrag(e)) return;
		if (begin3DNavigation(e)) return;
		if (!active || !overlayEl || !imageEl || e.button !== 0) return;
		if (spacePanHeld) return;
		isAltDown = !!e.altKey;
		const clickCount = resolvePointerClickCount(e);
		if (controller.activeTool === 'wall') {
			const point = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
			controller.commitWallPoint(point, { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, clickCount });
			return;
		}
		if (controller.draftItem?.type === 'gradient') {
			controller.commitDraw();
		}
		underCursorMenuOpen = false;
		// Ensure svgW/svgH are current so text input + SVG items position correctly
		refreshBounds();
		// 🔍 SEARCH: "integer geometry policy" | "pointer local mapping"
		// CRITICAL for next agent:
		// 1) mapClientToLocal returns normalized float coordinates by design.
		// 2) Integer-image-px enforcement must be done in controller draw/update pipeline (single source of truth), not ad-hoc in canvas handlers.
		// 3) do-not-break rule: preserve picker/selection hit precision in normalized space.
		const point = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
		// 🔍 SEARCH: "canvas library asset placement" - placement mode intercept that commits the armed library asset before normal tool routing
		// CRITICAL: 1) placement mode must win before tool-specific beginDraw logic 2) do-not-break rule: keep normal tools blocked while placement remains armed, even after a miss
		if (controller.hasPendingLibraryAssetPlacement) {
			const committedPlacement = controller.commitDrawingLibraryAssetPlacement(point);
			e.preventDefault();
			if (committedPlacement || controller.hasPendingLibraryAssetPlacement) return;
		}
		if (controller.activeTool === 'tape-measure' && controller.activeMeasureSubtool === 'auto-dimensions') {
			const autoDimensionTarget = controller.getAutoDimensionTargetAtPoint(point);
			if (!autoDimensionTarget) {
				e.preventDefault();
				const pointerIntent = controller.getAutoDimensionPointerIntentAtPoint(point);
				if (pointerIntent === 'unsupported') showAutoDimensionUnsupportedHint();
				else showAutoDimensionTargetHint();
				return;
			}
		}
		// Picker: sample image pixel and set FG color (items override in beginDraw if hit).
		if (controller.activeTool === 'picker') {
			const px = sampleImagePixel(point.x, point.y);
			if (px) {
				controller.setStrokeColor(px.hex);
				pickerHoverColor = px;
			}
		}
		const isSelectionIntentTool =
			controller.activeTool === 'select' ||
			controller.activeTool === 'text' ||
			controller.activeTool === 'vector-annotations' ||
			controller.activeTool === 'node-edit';
		if (isSelectionIntentTool) {
			const unlockedHits = controller.getItemsUnderPoint(point, undefined, false);
			if (unlockedHits.length === 0) {
				const lockedHit = controller.getTopLockedHit(point);
				if (lockedHit) {
					e.preventDefault();
					showLockedLayerToast(lockedHit);
					return;
				}
			}
		}

		
		controller.beginDraw(point, { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, clickCount });
		drawingPointer = controller.isDrawing;
		if (drawingPointer) {
			pointerStrokeStartPoint = point;
			pointerStrokeMaxDragPx = 0;
			pointerStrokeStartClientX = e.clientX;
			pointerStrokeStartClientY = e.clientY;
			pointerStrokeInputType = e.pointerType || 'mouse';
		}
		if (drawingPointer) overlayEl.setPointerCapture(e.pointerId);
	}

	function showLockedLayerToast(hit: ItemLayerHit): void {
		showMessageToast({
			message: `Can’t select — layer "${hit.layerName}" is locked.`,
			actions: [
				{
					label: 'Unlock',
					intent: 'primary',
					onClick: () => {
						controller.setLayerLockMode(hit.layerId, false);
						controller.selectItemById(hit.itemId);
					}
				},
				{ label: 'OK', intent: 'neutral' }
			]
		});
	}

	function onContextMenu(e: MouseEvent): void {
		if (controller.is3DViewing) {
			e.preventDefault();
			e.stopPropagation();
			return;
		}
		if (!active || !imageEl) return;
		e.preventDefault();
		e.stopPropagation();
		// 🔍 SEARCH: "right-click cancel chain" - right-click cancels pending click-chain line draw
		// CRITICAL: 1) Cancel before context menu when chain draft is active. 2) Return early to suppress context menu popup.
		if (isClickChainLineTool(controller.activeTool) && controller.hasActiveLineChain()) {
			controller.finishActiveLineChain();
			drawingPointer = controller.isDrawing;
			return;
		}
		const point = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
		const hits = controller.getItemsUnderPoint(point, undefined, true);
		if (hits.length === 0) {
			underCursorMenuOpen = false;
			underCursorPoint = null;
			return;
		}
		underCursorHits = hits;
		underCursorPoint = point;
		const overlayRect = overlayEl?.getBoundingClientRect();
		const localX = overlayRect ? e.clientX - overlayRect.left : e.clientX;
		const localY = overlayRect ? e.clientY - overlayRect.top : e.clientY;
		const menuWidth = 220;
		const menuHeight = 240;
		const maxX = overlayRect ? Math.max(0, overlayRect.width - menuWidth - 8) : localX;
		const maxY = overlayRect ? Math.max(0, overlayRect.height - menuHeight - 8) : localY;
		underCursorMenuOpen = true;
		underCursorMenuX = Math.max(0, Math.min(localX, maxX));
		underCursorMenuY = Math.max(0, Math.min(localY, maxY));
	}

	function selectUnderCursorHit(hit: ItemLayerHit): void {
		underCursorMenuOpen = false;
		if (hit.layerLocked) {
			showLockedLayerToast(hit);
			return;
		}
		controller.selectItemById(hit.itemId);
	}

	function hitLabel(hit: ItemLayerHit): string {
		const itemType = hit.item.type.charAt(0).toUpperCase() + hit.item.type.slice(1).replace(/-/g, ' ');
		return `${itemType} — ${hit.layerName}`;
	}

	function isParallelSourceHit(hit: ItemLayerHit): boolean {
		if (hit.item.type === 'line' && lineHasPathPoints(hit.item)) return false;
		return (
			hit.item.type === 'line' ||
			hit.item.type === 'arrow' ||
			hit.item.type === 'wall' ||
			hit.item.type === 'ruler' ||
			hit.item.type === 'measure'
		);
	}

	function createParallelFromHit(hit: ItemLayerHit): void {
		underCursorMenuOpen = false;
		if (hit.layerLocked) {
			showLockedLayerToast(hit);
			return;
		}
		controller.armOffsetFromItem(hit.itemId);
	}

	function addAnchorFromMenu(hit: ItemLayerHit): void {
		underCursorMenuOpen = false;
		if (hit.layerLocked) {
			showLockedLayerToast(hit);
			return;
		}
		if (!underCursorPoint) return;
		controller.insertAnchorOnItemAtPoint(hit.itemId, underCursorPoint);
	}

	function deleteLineFromMenu(hit: ItemLayerHit): void {
		underCursorMenuOpen = false;
		if (hit.layerLocked) {
			showLockedLayerToast(hit);
			return;
		}
		controller.deleteItemById(hit.itemId);
	}

	// 🔍 SEARCH: "canvas library asset save action" - context-menu bridge for saving current selection into the drawing library system
	// CRITICAL: 1) save action should not mutate under-cursor hits 2) do-not-break rule: menu must close before async save begins
	function saveSelectionAsLibraryAssetFromMenu(category: 'custom' | 'door' | 'window' = 'custom'): void {
		underCursorMenuOpen = false;
		void controller.saveSelectionAsLibraryAsset({ category });
	}

	function onPointerMove(e: PointerEvent): void {
		isAltDown = !!e.altKey;
		if (updateDepthDrag(e)) return;
		if (handle3DPointerMove(e)) return;
		if (
			active &&
			!spacePanHeld &&
			!drawingPointer &&
			pointerDownStartedOutsideOverlay &&
			(e.buttons & 1) !== 0 &&
			imageEl &&
			(
				controller.activeTool === 'brush' ||
				controller.activeTool === 'pen' ||
				controller.activeTool === 'offset' ||
				controller.activeTool === 'line' ||
				controller.activeTool === 'dashed-line' ||
				controller.activeTool === 'arrow' ||
				controller.activeTool === 'double-arrow' ||
				controller.activeTool === 'rect' ||
				controller.activeTool === 'rotated-rect' ||
				controller.activeTool === 'ellipse' ||
				controller.activeTool === 'polygon' ||
				controller.activeTool === 'arc' ||
				controller.activeTool === 'pie' ||
				controller.activeTool === 'ruler' ||
				controller.activeTool === 'tape-measure' ||
				controller.activeTool === 'blur' ||
				controller.activeTool === 'bezier' ||
				controller.activeTool === 'selection-mask' ||
				controller.activeTool === 'heal' ||
				controller.activeTool === 'clone' ||
				controller.activeTool === 'smudge' ||
				(controller.activeTool === 'fill-bucket' && controller.fillMode === 'gradient')
			)
		) {
			const startPoint = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
			controller.beginDraw(startPoint, { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, clickCount: e.detail });
			drawingPointer = controller.isDrawing;
			if (drawingPointer) {
				overlayEl?.setPointerCapture(e.pointerId);
				pointerDownStartedOutsideOverlay = false;
			}
		}
		if (active && imageEl) {
			hoverPoint = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
			if (controller.activeTool === 'fill-bucket' && controller.fillMode !== 'gradient' && !drawingPointer) {
				controller.previewFillAt(hoverPoint);
			}
			if (controller.activeTool === 'picker') {
				pickerHoverColor = sampleImagePixel(hoverPoint.x, hoverPoint.y);
			} else if (pickerHoverColor !== null) {
				pickerHoverColor = null;
			}
			if (controller.activeTool === 'wall' && controller.wallChainStartPoint) {
				controller.updateDraw(hoverPoint, { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey });
				return;
			}
		}
		if (!active || !drawingPointer || !imageEl) return;
		let point = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
		let pointerDragPx = 0;
		if (pointerStrokeStartClientX !== null && pointerStrokeStartClientY !== null) {
			pointerDragPx = Math.hypot(
				e.clientX - pointerStrokeStartClientX,
				e.clientY - pointerStrokeStartClientY
			);
			if (pointerDragPx > pointerStrokeMaxDragPx) pointerStrokeMaxDragPx = pointerDragPx;
		} else if (pointerStrokeStartPoint) {
			pointerDragPx = Math.hypot(
				(point.x - pointerStrokeStartPoint.x) * Math.max(1, svgW),
				(point.y - pointerStrokeStartPoint.y) * Math.max(1, svgH)
			);
			if (pointerDragPx > pointerStrokeMaxDragPx) pointerStrokeMaxDragPx = pointerDragPx;
		}
		// 🔍 SEARCH: "line create threshold" | "selection state" - suppress micro-jitter from becoming active line growth
		// CRITICAL for next agent:
		// 1) Keep pure click/select intent stable by ignoring tiny move jitter.
		// 2) Apply only to click-chain line/arrow drafts.
		// 3) do-not-break rule: once threshold is crossed, normal updateDraw flow must be unchanged.
		if (
			isClickChainLineTool(controller.activeTool) &&
			controller.draftItem &&
			(controller.draftItem.type === 'line' || controller.draftItem.type === 'arrow') &&
			pointerStrokeStartPoint &&
			pointerDragPx > 0 &&
			pointerDragPx < lineDragStartThresholdPx(pointerStrokeInputType)
		) {
			return;
		}
		point = applyLengthSnap(point, e.altKey);
		controller.updateDraw(point, { shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey });
	}

	function onPointerUp(e: PointerEvent): void {
		isAltDown = !!e.altKey;
		controller.releaseTemporaryLineAltSnapOverride();
		if (endDepthDrag(e.pointerId)) return;
		if (controller.is3DViewing) {
			end3DNavigation(e.pointerId);
			return;
		}
		if (controller.activeTool === 'wall') return;
		if (!active || !drawingPointer) return;
		if (isClickChainLineTool(controller.activeTool) && controller.draftItem && (controller.draftItem.type === 'line' || controller.draftItem.type === 'arrow')) {
			const dragStartPx = lineDragStartThresholdPx(pointerStrokeInputType);
			const keepMinPx = lineKeepMinThresholdPx(pointerStrokeInputType);
			const lenPx = lineDraftLengthPx(controller.draftItem);
			const isTinyDrag = pointerStrokeMaxDragPx <= keepMinPx;
			// 🔍 SEARCH: "tiny drag no object" | "click chain anchor" - keep click-to-chain without letting tiny drags create latent commits
			// CRITICAL for next agent:
			// 1) Pure clicks and micro-drags discard the preview and return the tool to idle intent routing.
			// 2) Tiny drag uses fixed SCREEN px thresholds (zoom-stable UX), then converts internally via point mapping.
			// 3) do-not-break rule: never commit an item when length is below tiny threshold.
			if (isTinyDrag) {
				overlayEl?.releasePointerCapture(e.pointerId);
				if (!controller.discardActiveLineDraft()) controller.cancelDraw();
				drawingPointer = false;
				pointerStrokeStartPoint = null;
				pointerStrokeMaxDragPx = 0;
				pointerStrokeStartClientX = null;
				pointerStrokeStartClientY = null;
				return;
			}
		}
		if (controller.activeTool === 'polygon' && controller.polygonMode === 'free') {
			controller.commitDraw();
			drawingPointer = false;
			overlayEl?.releasePointerCapture(e.pointerId);
			return;
		}
		if (controller.draftItem?.type === 'gradient') {
			if (isTinyGradientDrag(controller.draftItem)) {
				controller.cancelDraw();
				drawingPointer = false;
				overlayEl?.releasePointerCapture(e.pointerId);
				return;
			}
			drawingPointer = false;
			overlayEl?.releasePointerCapture(e.pointerId);
			if (gradientReviewToastId === null) openGradientReviewToast();
			return;
		}
		controller.commitDraw();
		const committed = controller.selectedItem;
		if (committed?.type === 'rect') {
			void maybeWarnLowContrastRect(committed);
		}
		drawingPointer = controller.isDrawing;
		pointerStrokeStartPoint = null;
		pointerStrokeMaxDragPx = 0;
		pointerStrokeStartClientX = null;
		pointerStrokeStartClientY = null;
		overlayEl?.releasePointerCapture(e.pointerId);
	}

	function onPointerCancel(): void {
		controller.releaseTemporaryLineAltSnapOverride();
		if (endDepthDrag()) return;
		if (controller.is3DViewing) {
			end3DNavigation();
			return;
		}
		if (!drawingPointer) return;
		if (isClickChainLineTool(controller.activeTool) && controller.draftItem && (controller.draftItem.type === 'line' || controller.draftItem.type === 'arrow')) {
			const keepMinPx = lineKeepMinThresholdPx(pointerStrokeInputType);
			const lenPx = lineDraftLengthPx(controller.draftItem);
			if (lenPx <= keepMinPx) {
				if (!controller.discardActiveLineDraft()) controller.cancelDraw();
				drawingPointer = false;
				pointerStrokeStartPoint = null;
				pointerStrokeMaxDragPx = 0;
				pointerStrokeStartClientX = null;
				pointerStrokeStartClientY = null;
				return;
			}
		}
		controller.commitDraw();
		drawingPointer = false;
		pointerStrokeStartPoint = null;
		pointerStrokeMaxDragPx = 0;
		pointerStrokeStartClientX = null;
		pointerStrokeStartClientY = null;
	}

	/** Double-click: enter text edit mode if text tool is active and a text item is hit. */
	function onDblClick(e: MouseEvent): void {
		e.preventDefault();
		window.getSelection()?.removeAllRanges();
		if (!active || !imageEl) return;
		if (controller.is3DViewing) {
			if (is3DNavigationEventTarget(e.target)) return;
			const point = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
			controller.focus3DCameraAt(point);
			return;
		}
		// 🔍 SEARCH: "double-click cancel chain" - double-click cancels pending click-chain line draw
		// CRITICAL: 1) Only when chain is active (draftItem=line/arrow). 2) Do not fall through to normal dblclick logic.
		if (isClickChainLineTool(controller.activeTool) && controller.hasActiveLineChain()) {
			controller.finishActiveLineChain();
			drawingPointer = controller.isDrawing;
			return;
		}
		if (controller.activeTool === 'wall') {
			controller.commitDraw();
			return;
		}
		if (controller.activeTool === 'polygon' && controller.polygonMode === 'free' && controller.draftItem?.type === 'polygon') {
			controller.finishFreePolygon();
			return;
		}
		if (controller.activeTool !== 'text' && controller.activeTool !== 'vector-annotations') return;
		if (controller.isTextEditing) return;
		const point = controller.mapClientToLocal(e.clientX, e.clientY, imageEl.getBoundingClientRect());
		const CLICK_R = 0.015;
		const hitText = [...renderItems].reverse().find(
			(it) => it.type === 'text' && isPointOnItem(it, point, CLICK_R, drawingImageShortSideRef)
		);
		if (hitText && hitText.type === 'text') {
			controller.beginTextEdit(hitText.id);
		}
	}

	function commitText(): void {
		controller.commitText(draftText);
		draftText = '';
		// clear contenteditable
		if (textInputEl) textInputEl.innerText = '';
	}

	function cancelText(): void {
		controller.cancelText();
		draftText = '';
		if (textInputEl) textInputEl.innerText = '';
	}

	// 🕐 CHANGED: 2026-06-08 00:00 — sync contenteditable innerText to draftText
	// 🔍 SEARCH: "drawing text wysiwyg oninput" - bind:value doesn't work on contenteditable
	function onTextInput(e: Event): void {
		draftText = (e.target as HTMLElement).innerText ?? '';
	}

	// 🕐 CHANGED: 2026-06-08 00:00 — paste guard: strip HTML
	// 🔍 SEARCH: "drawing text wysiwyg paste guard" - prevent pasted HTML in contenteditable
	function onTextPaste(e: ClipboardEvent): void {
		e.preventDefault();
		const plain = e.clipboardData?.getData('text/plain') ?? '';
		document.execCommand('insertText', false, plain);
	}

	function textKeydown(e: KeyboardEvent): void {
		if (e.key === 'Enter') {
			e.preventDefault();
			commitText();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancelText();
		}
	}

	function arrowMarkerId(item: DrawingItem): string {
		return `arrow-${item.id}`;
	}

	function overlayCursor(): string {
		if (!active) return '';
		if (controller.activeTool === 'text' || controller.activeTool === 'vector-annotations') return 'text';
		if (controller.activeTool === 'picker') return 'copy';
		if (controller.activeTool === 'fill-bucket') return 'cell';
		if (controller.activeTool === 'select-area') return 'crosshair';
		if (controller.activeTool === 'straighten') return 'crosshair';
		// Brush/pen/eraser: hide native cursor, show custom ring instead
		if (controller.activeTool === 'brush' || controller.activeTool === 'pen' || controller.activeTool === 'eraser') return 'none';
		if (controller.activeTool === 'tape-measure' && controller.activeMeasureSubtool === 'auto-dimensions') return 'copy';
		if (controller.activeTool === 'tape-measure' && controller.activeMeasureSubtool === 'dimension') return 'none';
		// 🔍 SEARCH: "object select arrow cursor" | "select tool base cursor" - keep Object Select on arrow cursor when not hovering a concrete handle/item affordance
		// CRITICAL for next agent:
		// 1) Base cursor for controller.activeTool === 'select' must stay 'default' (arrow), not crosshair.
		// 2) Hover/handle-specific move/resize cursors are resolved later in selectionCursor().
		// 3) do-not-break rule: only change the fallback select-tool cursor here.
		if (controller.activeTool === 'select') return 'default';
		// Drawing tools: crosshair by default
		return 'crosshair';
	}

	function selectionCursor(): string {
		if (!active) return overlayCursor();
		if (panActive) return 'grabbing';
		if (spacePanHeld) return 'grab';
		if (controller.is3DViewing) return nav3DPointerActive ? 'grabbing' : 'grab';
		const selected = controller.selectedItem;
		const geometryOnly = controller.isGeometryEditMode;

		if (!selected && controller.selectedItemIds.length === 0 && controller.selectionAreaSelected && hoverPoint) {
			const h = controller.hitAreaHandleAtPoint(hoverPoint);
			if (h === 'left' || h === 'right') return 'ew-resize';
			if (h === 'top' || h === 'bottom') return 'ns-resize';
			if (h === 'nw' || h === 'se') return 'nwse-resize';
			if (h === 'ne' || h === 'sw') return 'nesw-resize';
			const area = currentAreaSelection();
			if (area) {
				const p = hoverPoint;
				const b = area.bounds;
				if (p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY) return 'move';
			}
		}

		if (!selected && controller.selectedItemIds.length === 0) return overlayCursor();

		// Handle cursor for single selection
		if (selected && hoverPoint) {
			const handle = hitVisibleSelectionHandle(selected, hoverPoint, 0.012, geometryOnly);
			if (handle) return handle.cursor;
		}

		// Move cursor when hovering any selected item
		if (!geometryOnly && hoverPoint && controller.selectedItemIds.length > 0) {
			for (const id of controller.selectedItemIds) {
				const it = controller.getItemById(id);
				if (!it) continue;
				// 🔍 SEARCH: "endpoint zone cursor" - reserve 15% of line length near each endpoint for resize cursor, block move cursor there
				// CRITICAL for next agent:
				// 1) Check endpoint zone BEFORE isPointOnItem so endpoint area always shows resize not move.
				// 2) 15% of normalized line length from start or end endpoint.
				// 3) do-not-break rule: only applies to line/arrow/wall, not rect/ellipse.
				if ((it.type === 'line' || it.type === 'arrow' || it.type === 'wall') && hoverPoint) {
					const _lx1 = it.x1, _ly1 = it.y1, _lx2 = it.x2, _ly2 = it.y2;
					const _lineLen = Math.hypot(_lx2 - _lx1, _ly2 - _ly1);
					const _zone = _lineLen * 0.15;
					const _dStart = Math.hypot(hoverPoint.x - _lx1, hoverPoint.y - _ly1);
					const _dEnd = Math.hypot(hoverPoint.x - _lx2, hoverPoint.y - _ly2);
					if (_dStart <= _zone || _dEnd <= _zone) return 'nwse-resize';
				}
				const w = it.type === 'group' ? controller.strokeWidth : it.width;
				if (isPointOnItem(it, hoverPoint, Math.max(0.006, widthNormFromDoc(w)), drawingImageShortSideRef)) return 'move';
			}
		}

		const inter = controller.selectionInteraction;
		if (inter.mode === 'handle' && selected) {
			const handle = visibleSelectionHandles(selected, geometryOnly).find((h) => h.key === inter.handle);
			return handle?.cursor ?? 'move';
		}
		if (inter.mode === 'move') return 'move';
		if (inter.mode === 'marquee') return 'crosshair';

		return overlayCursor();
	}

	function isCardinalAngle(angleDeg: number): boolean {
		const normalized = ((angleDeg % 360) + 360) % 360;
		return normalized % 90 === 0;
	}

	// 🔍 SEARCH: "drawing overlay resize observer" - keep SVG overlay bounds synced to image scaling/zoom
	// Intent: Prevent drawing coordinate drift when image size changes without window resize.
	$effect(() => {
		if (!imageEl) return;
		if (observedImageEl === imageEl) return;
		observedImageEl = imageEl;
		refreshBounds();
		imageResizeObserver?.disconnect();
		imageResizeObserver = new ResizeObserver(() => refreshBounds());
		imageResizeObserver.observe(imageEl);
		return () => {
			imageResizeObserver?.disconnect();
			imageResizeObserver = null;
			if (observedImageEl === imageEl) observedImageEl = null;
		};
	});

	onMount(() => {
		refreshBounds();
		window.addEventListener('resize', refreshBounds);
		return () => window.removeEventListener('resize', refreshBounds);
	});

	onDestroy(() => {
		drawingPointer = false;
		nav3DPointerActive = false;
		nav3DPointerId = null;
		closeGradientReviewToast();
		imageResizeObserver?.disconnect();
		imageResizeObserver = null;
		observedImageEl = null;
	});

	onMount(() => {
		// 🔍 SEARCH: "under cursor menu capture close" | "right click line actions" - close the pick menu only when the pointer-down starts outside the live menu surface.
		// CRITICAL for next agent:
		// 1) Listener stays capture-phase so outside clicks dismiss the menu reliably.
		// 2) Menu action clicks must survive this listener, otherwise Add Anchor/Delete Line never reach their button handlers.
		// 3) do-not-break rule: still clear the stored under-cursor point whenever the menu truly closes.
		const closeUnderCursorMenu = (event: PointerEvent) => {
			if (!shouldCloseUnderCursorMenu(event.target, underCursorMenuEl)) return;
			underCursorMenuOpen = false;
			underCursorPoint = null;
		};
		window.addEventListener('pointerdown', closeUnderCursorMenu, true);
		return () => window.removeEventListener('pointerdown', closeUnderCursorMenu, true);
	});

	onMount(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Alt') isAltDown = true;
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.key === 'Alt') isAltDown = false;
		};
		const onBlur = () => { isAltDown = false; };
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', onKeyUp);
		window.addEventListener('blur', onBlur);
		return () => {
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			window.removeEventListener('blur', onBlur);
		};
	});

	onMount(() => {
		const onWindowPointerDown = (e: PointerEvent) => {
			if (!active) return;
			if (e.button !== 0) return;
			const target = e.target as Node | null;
			pointerDownStartedOutsideOverlay = !!overlayEl && target ? !overlayEl.contains(target) : false;
		};
		const onWindowPointerUp = () => {
			pointerDownStartedOutsideOverlay = false;
		};
		window.addEventListener('pointerdown', onWindowPointerDown, true);
		window.addEventListener('pointerup', onWindowPointerUp, true);
		window.addEventListener('pointercancel', onWindowPointerUp, true);
		return () => {
			window.removeEventListener('pointerdown', onWindowPointerDown, true);
			window.removeEventListener('pointerup', onWindowPointerUp, true);
			window.removeEventListener('pointercancel', onWindowPointerUp, true);
		};
	});

</script>

<div
	bind:this={overlayEl}
	class={`absolute inset-0 z-30 select-none ${active ? 'pointer-events-auto' : 'pointer-events-none'}`}
	style={`cursor:${selectionCursor()};`}
	role="application"
	aria-label="Drawing interaction layer"
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerCancel}
	ondblclick={onDblClick}
	oncontextmenu={onContextMenu}
	onwheel={onWheel}
>
	{#if svgW > 0 && svgH > 0 && controller.hasBitmapEdits}
		<!-- 🔍 SEARCH: "bitmap preview layering" | "selection state" -->
		<!-- CRITICAL for next agent:
		1) Bitmap preview canvas must stay BELOW SVG overlay items.
		2) If canvas stacks above SVG, vector objects appear "deleted" during pixel erase.
		3) do-not-break rule: keep pointer events on parent overlay, not on canvas/svg. -->
		<canvas
			bind:this={bitmapPreviewCanvasEl}
			class="absolute inset-0 z-0 w-full h-full pointer-events-none"
			style={bitmapCanvasTransformStyle}
			aria-hidden="true"
		></canvas>
	{/if}

	{#if svgW > 0 && svgH > 0 && (active || renderItems.length > 0)}
		<svg class="relative z-[1] w-full h-full" viewBox={`0 0 ${svgW} ${svgH}`} aria-label="Drawing overlay"
			style={svgRenderTransformStyle}
		>
			<defs>
				<filter id="smudge-blur" x="-5%" y="-5%" width="110%" height="110%">
					<feGaussianBlur stdDeviation="2" />
				</filter>
				<filter id="grad-dither" x="-20%" y="-20%" width="140%" height="140%">
					<feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" stitchTiles="stitch" result="noise"/>
					<feColorMatrix type="saturate" values="0"/>
					<feComponentTransfer>
						<feFuncA type="table" tableValues="0 0.06"/>
					</feComponentTransfer>
					<feBlend mode="overlay" in2="SourceGraphic"/>
				</filter>
			</defs>
			{#snippet renderExtrudedFlatGeometry(extruded: ExtrudedShapeGeometry, baseColor: string, strokeColor: string, opacity: number)}
				{#each extruded.sideFaces as face, idx (`extrude-face-${idx}`)}
					<polygon
						points={screenPointsToSvg(face)}
						fill={rgbaWithAlpha(baseColor, Math.max(0.14, opacity * 0.22))}
						stroke={rgbaWithAlpha(strokeColor, Math.max(0.2, opacity * 0.38))}
						stroke-width="1"
						stroke-linejoin="round"
					/>
				{/each}
				<polygon
					points={screenPointsToSvg(extruded.backPoints)}
					fill={rgbaWithAlpha(baseColor, Math.max(0.08, opacity * 0.12))}
					stroke={rgbaWithAlpha(strokeColor, Math.max(0.16, opacity * 0.3))}
					stroke-width="1"
					stroke-dasharray="5 4"
					stroke-linejoin="round"
				/>
			{/snippet}
			{#snippet renderItem(item: DrawingItem)}
				{#if item.type === 'group'}
					<g>
						{#each item.children as child (child.id)}
							{@render renderItem(child)}
						{/each}
					</g>
				{:else if item.type === 'stroke'}
					<path d={toPath(item)} fill="none" stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" stroke-linejoin="round" opacity={item.opacity} style={item.hardness != null && item.hardness < 0.99 ? `filter:blur(${((1 - item.hardness) * strokePx(item.width) * 0.5).toFixed(2)}px)` : undefined} />
				{:else if item.type === 'pen'}
					<path d={penToSvgPath(item.points, svgW, svgH)} fill="none" stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" stroke-linejoin="round" opacity={item.opacity} />
				{:else if item.type === 'line'}
					{#if lineHasPathPoints(item)}
						{@const pathD = linePathFromPoints(linePathPoints(item), false)}
						{#if pathD}
							<path
								d={pathD}
								stroke={item.color}
								stroke-width={strokePx(item.width)}
								stroke-linecap={lineCap(item.endShape)}
								stroke-linejoin={lineJoin(item.endShape)}
								stroke-miterlimit="8"
								fill="none"
								opacity={item.opacity}
								stroke-dasharray={dashArray(item.dash, strokePx(item.width))}
								style={lineShadowStyle(item)}
							/>
						{/if}
					{:else}
						{@const joinedGroup = joinedLineRender.byId.get(item.id)}
						{#if joinedGroup}
						{#if joinedLineRender.ownerIds.has(item.id)}
							{@const pathD = linePathFromPoints(joinedGroup.points, joinedGroup.closed)}
							{#if pathD}
								<path
									d={pathD}
									stroke={joinedGroup.color}
									stroke-width={strokePx(joinedGroup.width)}
									stroke-linecap={lineCap(joinedGroup.endShape)}
									stroke-linejoin={lineJoin(joinedGroup.endShape)}
									stroke-miterlimit="8"
									fill="none"
									opacity={joinedGroup.opacity}
									stroke-dasharray={dashArray(joinedGroup.dash, strokePx(joinedGroup.width))}
									style={lineShadowStyle(joinedGroup)}
								/>
							{/if}
						{/if}
						{:else if item.dash === 'revision'}
							<path d={revisionPath(toPxX(item.x1), toPxY(item.y1), toPxX(item.x2), toPxY(item.y2), strokePx(item.width))} stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap={lineCap(item.endShape)} stroke-linejoin="round" fill="none" opacity={item.opacity} style={lineShadowStyle(item)} />
						{:else}
							<line x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap={lineCap(item.endShape)} opacity={item.opacity} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} style={lineShadowStyle(item)} />
						{/if}
					{/if}
				{:else if item.type === 'wall'}
					{@const wl = wallLines(item)}
					{#if wl}
						<!-- 🔍 SEARCH: "wall fill band" | "double line wall render" - wall-backed Double Line renders a filled band between the two edge strokes. -->
						<!-- CRITICAL for next agent:
						1) Keep the fill polygon under the two edge lines so stroke stays crisp.
						2) Use the stored wall fillColor/filled flags; do not infer fill from stroke at render time.
						3) do-not-break rule: draft wall preview below must mirror this same fill + edge order. -->
						<polygon points={`${wl.a1x},${wl.a1y} ${wl.a2x},${wl.a2y} ${wl.b2x},${wl.b2y} ${wl.b1x},${wl.b1y}`} fill={item.filled ? item.fillColor || item.color : 'transparent'} opacity={item.opacity} />
						<line x1={wl.a1x} y1={wl.a1y} x2={wl.a2x} y2={wl.a2y} stroke={item.color} stroke-width={Math.max(1.6, strokePx(item.width) * 0.55)} stroke-linecap="round" opacity={item.opacity} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
						<line x1={wl.b1x} y1={wl.b1y} x2={wl.b2x} y2={wl.b2y} stroke={item.color} stroke-width={Math.max(1.6, strokePx(item.width) * 0.55)} stroke-linecap="round" opacity={item.opacity} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
						{#if item.showCenterline}
							<line x1={wl.c1x} y1={wl.c1y} x2={wl.c2x} y2={wl.c2y} stroke={item.color} stroke-width="1" stroke-dasharray="5 3" opacity={Math.max(0.25, item.opacity * 0.55)} />
						{/if}
						{#if item.lengthLabel}
							<text x={wl.midX} y={wl.midY - 8} text-anchor="middle" dominant-baseline="middle" fill={item.color} font-size="10" font-family="monospace" opacity={Math.max(0.75, item.opacity)}>{Math.round(wl.lenPx)}px</text>
						{/if}
					{/if}
				{:else if item.type === 'arrow'}
					<defs>
						<marker id={arrowMarkerId(item)} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
							<path d="M 0 0 L 10 5 L 0 10 z" fill={item.color}></path>
						</marker>
					</defs>
					<line x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" opacity={item.opacity} marker-end={item.arrowHead ? `url(#${arrowMarkerId(item)})` : undefined} marker-start={item.startHead ? `url(#${arrowMarkerId(item)})` : undefined} style={lineShadowStyle(item)} />
				{:else if item.type === 'rect'}
					{@const rectExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(item) : null}
					{@const rectExtrudeBaseColor = extrusionBaseColorForItem(item)}
					{#if rectExtruded}
						{@render renderExtrudedFlatGeometry(rectExtruded, rectExtrudeBaseColor, item.color, item.opacity)}
					{/if}
					{@const rx = toPxX(item.x)}
					{@const ry = toPxY(item.y)}
					{@const rw = item.w * svgW}
					{@const rh = item.h * svgH}
					{@const rr = rectCornerRadiusPx(item, rw, rh)}
					{@const rfill = item.filled ? item.fillColor || 'transparent' : 'transparent'}
					{@const rt = item.rotation ? `rotate(${item.rotation},${toPxX(item.x + item.w / 2)},${toPxY(item.y + item.h / 2)})` : undefined}
					{@const rdash = dashArray(item.dash, strokePx(item.width))}
					<g style={contrastAwareStyle(rectShadowStyle(item), item.color)}>
						{#if item.strokeAlign === 'inside'}
							<defs><clipPath id="sc-{item.id}"><rect x={rx} y={ry} width={rw} height={rh} rx={rr} ry={rr} transform={rt} /></clipPath></defs>
							<rect x={rx} y={ry} width={rw} height={rh} rx={rr} ry={rr} fill={rfill} stroke={item.color} stroke-width={strokePx(item.width) * 2} opacity={item.opacity} clip-path="url(#sc-{item.id})" transform={rt} stroke-dasharray={rdash} />
						{:else if item.strokeAlign === 'outside'}
							<rect x={rx} y={ry} width={rw} height={rh} rx={rr} ry={rr} fill="none" stroke={item.color} stroke-width={strokePx(item.width) * 2} opacity={item.opacity} transform={rt} stroke-dasharray={rdash} />
							<rect x={rx} y={ry} width={rw} height={rh} rx={rr} ry={rr} fill={rfill} stroke="none" opacity={item.opacity} transform={rt} />
						{:else}
							<rect x={rx} y={ry} width={rw} height={rh} rx={rr} ry={rr} fill={rfill} stroke={item.color} stroke-width={strokePx(item.width)} opacity={item.opacity} transform={rt} stroke-dasharray={rdash} />
						{/if}
					</g>
				{:else if item.type === 'polygon'}
					{@const polygonExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(item) : null}
					{@const polygonExtrudeBaseColor = extrusionBaseColorForItem(item)}
					{#if polygonExtruded}
						{@render renderExtrudedFlatGeometry(polygonExtruded, polygonExtrudeBaseColor, item.color, item.opacity)}
					{/if}
					{@const pfill = item.filled ? item.fillColor || 'transparent' : 'transparent'}
					{@const pdash = dashArray(item.dash, strokePx(item.width))}
					{@const ppath = polygonRenderPath(item)}
					{@const pShadow = rectShadowStyle(item as never)}
					{#if item.strokeAlign === 'inside'}
						<defs><clipPath id="sc-{item.id}"><path d={ppath} /></clipPath></defs>
						<path d={ppath} fill={pfill} stroke={item.color} stroke-width={strokePx(item.width) * 2} opacity={item.opacity} stroke-dasharray={pdash} clip-path="url(#sc-{item.id})" style={pShadow} />
					{:else if item.strokeAlign === 'outside'}
						<path d={ppath} fill="none" stroke={item.color} stroke-width={strokePx(item.width) * 2} opacity={item.opacity} stroke-dasharray={pdash} style={pShadow} />
						<path d={ppath} fill={pfill} stroke="none" opacity={item.opacity} />
					{:else}
						<path d={ppath} fill={pfill} stroke={item.color} stroke-width={strokePx(item.width)} opacity={item.opacity} stroke-dasharray={pdash} style={pShadow} />
					{/if}
				{:else if item.type === 'arc'}
					<path d={arcToSvgPath(item, svgW, svgH)} fill="none" stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" opacity={item.opacity} />
				{:else if item.type === 'pie'}
					{@const pieExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(item) : null}
					{@const pieExtrudeBaseColor = extrusionBaseColorForItem(item)}
					{#if pieExtruded}
						{@render renderExtrudedFlatGeometry(pieExtruded, pieExtrudeBaseColor, item.color, item.opacity)}
					{/if}
					<path d={pieToSvgPath(item, svgW, svgH)} fill={item.filled ? item.fillColor || item.color : 'transparent'} fill-opacity={item.filled ? 0.35 : 0} stroke={item.color} stroke-width={strokePx(item.width)} opacity={item.opacity} />
				{:else if item.type === 'ruler'}
					{@const rx1 = toPxX(item.x1)}
					{@const ry1 = toPxY(item.y1)}
					{@const rx2 = toPxX(item.x2)}
					{@const ry2 = toPxY(item.y2)}
					{@const rmx = (rx1 + rx2) / 2}
					{@const rmy = (ry1 + ry2) / 2}
					{@const rang = Math.atan2(ry2 - ry1, rx2 - rx1)}
					{@const rpCos = Math.cos(rang + Math.PI / 2)}
					{@const rpSin = Math.sin(rang + Math.PI / 2)}
					{@const rtick = Math.max(6, strokePx(item.width) * 3)}
					{@const rdist = Math.round(Math.hypot((item.x2 - item.x1) * svgW, (item.y2 - item.y1) * svgH))}
					<line x1={rx1} y1={ry1} x2={rx2} y2={ry2} stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" opacity={item.opacity} />
					<line x1={rx1 - rpCos * rtick} y1={ry1 - rpSin * rtick} x2={rx1 + rpCos * rtick} y2={ry1 + rpSin * rtick} stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" opacity={item.opacity} />
					<line x1={rx2 - rpCos * rtick} y1={ry2 - rpSin * rtick} x2={rx2 + rpCos * rtick} y2={ry2 + rpSin * rtick} stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" opacity={item.opacity} />
					<text x={rmx + rpCos * (rtick + 4)} y={rmy + rpSin * (rtick + 4)} text-anchor="middle" dominant-baseline="middle" fill={item.color} font-size="11" font-family="monospace" opacity={item.opacity}>{rdist}px</text>
				{:else if item.type === 'measure'}
					{#if isDimensionMeasureItem(item)}
						<!-- 🔍 SEARCH: "dimension slash tick render" | "dimension label above line" - drafting-style Dimension renderer -->
						<!-- CRITICAL for next agent:
						1) Dimension uses one diagonal slash tick per end, never arrowheads.
						2) Keep the center label offset away from the dimension line while the middle handle stays at layout.dimensionMidPx.
						3) do-not-break rule: draft and committed Dimension render paths below must stay visually identical. -->
						{@const dimensionStroke = dimensionStrokePx()}
						{@const layout = buildMeasureLayoutPx(item, Math.max(1, svgW || 1200), Math.max(1, svgH || 1200), dimensionStroke)}
						{@const tickDx = layout.tickDirPx.x * layout.tickHalfPx}
						{@const tickDy = layout.tickDirPx.y * layout.tickHalfPx}
						<line x1={layout.anchorStartPx.x} y1={layout.anchorStartPx.y} x2={layout.extensionStartOuterPx.x} y2={layout.extensionStartOuterPx.y} stroke={item.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={item.opacity} />
						<line x1={layout.anchorEndPx.x} y1={layout.anchorEndPx.y} x2={layout.extensionEndOuterPx.x} y2={layout.extensionEndOuterPx.y} stroke={item.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={item.opacity} />
						<line x1={layout.dimensionStartPx.x} y1={layout.dimensionStartPx.y} x2={layout.dimensionEndPx.x} y2={layout.dimensionEndPx.y} stroke={item.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={item.opacity} />
						<line x1={layout.dimensionStartPx.x - tickDx} y1={layout.dimensionStartPx.y - tickDy} x2={layout.dimensionStartPx.x + tickDx} y2={layout.dimensionStartPx.y + tickDy} stroke={item.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={item.opacity} />
						<line x1={layout.dimensionEndPx.x - tickDx} y1={layout.dimensionEndPx.y - tickDy} x2={layout.dimensionEndPx.x + tickDx} y2={layout.dimensionEndPx.y + tickDy} stroke={item.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={item.opacity} />
						<text x={layout.labelPx.x} y={layout.labelPx.y} text-anchor="middle" dominant-baseline={layout.offsetPx < 0 ? 'auto' : 'hanging'} fill={item.color} font-size="11" font-family="monospace" opacity={item.opacity}>{measureDistanceLabel(item)}</text>
					{:else}
						{@const mx1 = toPxX(item.x1)}
						{@const my1 = toPxY(item.y1)}
						{@const mx2 = toPxX(item.x2)}
						{@const my2 = toPxY(item.y2)}
						{@const mmx = (mx1 + mx2) / 2}
						{@const mmy = (my1 + my2) / 2}
						{@const mdist = Math.round(Math.hypot((item.x2 - item.x1) * svgW, (item.y2 - item.y1) * svgH))}
						{@const mang = Math.atan2(my2 - my1, mx2 - mx1)}
						{@const mpCos = Math.cos(mang + Math.PI / 2)}
						{@const mpSin = Math.sin(mang + Math.PI / 2)}
						{@const mr = Math.max(3, strokePx(item.width) * 2)}
						{@const mdash = `${strokePx(item.width) * 5} ${strokePx(item.width) * 2}`}
						<line x1={mx1} y1={my1} x2={mx2} y2={my2} stroke={item.color} stroke-width={strokePx(item.width)} stroke-dasharray={mdash} stroke-linecap="round" opacity={item.opacity} />
						<circle cx={mx1} cy={my1} r={mr} fill={item.color} opacity={item.opacity} />
						<circle cx={mx2} cy={my2} r={mr} fill={item.color} opacity={item.opacity} />
						<text x={mmx + mpCos * (mr + 5)} y={mmy + mpSin * (mr + 5)} text-anchor="middle" dominant-baseline="middle" fill={item.color} font-size="11" font-family="monospace" opacity={item.opacity}>{mdist}px</text>
					{/if}
				{:else if item.type === 'ellipse'}
					{@const ellipseExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(item) : null}
					{@const ellipseExtrudeBaseColor = extrusionBaseColorForItem(item)}
					{#if ellipseExtruded}
						{@render renderExtrudedFlatGeometry(ellipseExtruded, ellipseExtrudeBaseColor, item.color, item.opacity)}
					{/if}
					{@const efill = item.filled ? item.fillColor || 'transparent' : 'transparent'}
					{@const ecx = toPxX(item.cx)}
					{@const ecy = toPxY(item.cy)}
					{@const erx = item.rx * svgW}
					{@const ery = item.ry * svgH}
					{@const edash = dashArray(item.dash, strokePx(item.width))}
					{@const eShadow = rectShadowStyle(item as never)}
					{#if item.strokeAlign === 'inside'}
						<defs><clipPath id="sc-{item.id}"><ellipse cx={ecx} cy={ecy} rx={erx} ry={ery} /></clipPath></defs>
						<ellipse cx={ecx} cy={ecy} rx={erx} ry={ery} fill={efill} stroke={item.color} stroke-width={strokePx(item.width) * 2} opacity={item.opacity} clip-path="url(#sc-{item.id})" stroke-dasharray={edash} style={eShadow} />
					{:else if item.strokeAlign === 'outside'}
						<ellipse cx={ecx} cy={ecy} rx={erx} ry={ery} fill="none" stroke={item.color} stroke-width={strokePx(item.width) * 2} opacity={item.opacity} stroke-dasharray={edash} style={eShadow} />
						<ellipse cx={ecx} cy={ecy} rx={erx} ry={ery} fill={efill} stroke="none" opacity={item.opacity} />
					{:else}
						<ellipse cx={ecx} cy={ecy} rx={erx} ry={ery} fill={efill} stroke={item.color} stroke-width={strokePx(item.width)} opacity={item.opacity} stroke-dasharray={edash} style={eShadow} />
					{/if}
				{:else if item.type === 'text'}
					{#if item.background}
						{@const tw = Math.max(20, (item.text?.length ?? 1) * item.fontSize * 0.55 + 12)}
						{@const th = item.fontSize * (item.lineHeight ?? 1.4) + 8}
						<rect x={toPxX(item.x) - 4} y={toPxY(item.y) - 3} width={tw} height={th} rx="3" fill={item.bgColor || 'rgba(255,255,255,0.75)'} stroke={item.color} stroke-width="1" opacity={item.opacity} />
					{/if}
					<!-- 🕐 CHANGED: 2026-06-08 00:10 — apply rich text style: font-family, weight, style, decoration, align, lineHeight, letterSpacing -->
					<!-- 🔍 SEARCH: "drawing text svg rich render" - SVG text element reads all controller style fields stored on item -->
					<text
						x={toPxX(item.x)}
						y={toPxY(item.y)}
						fill={item.color}
						font-size={item.fontSize}
						font-family={item.fontFamily ?? 'sans-serif'}
						font-weight={item.fontBold ? 700 : 400}
						font-style={item.fontItalic ? 'italic' : 'normal'}
						text-decoration={[item.fontUnderline ? 'underline' : '', item.fontStrikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || 'none'}
						text-anchor={item.textAlign === 'center' ? 'middle' : item.textAlign === 'right' ? 'end' : 'start'}
						letter-spacing={item.letterSpacing ?? 0}
						opacity={item.opacity}
						dominant-baseline="hanging"
					>{item.text}</text>
				{:else if item.type === 'blur'}
					{@const bfx = toPxX(item.x)}
					{@const bfy = toPxY(item.y)}
					{@const bfw = item.w * svgW}
					{@const bfh = item.h * svgH}
					<defs>
						<filter id="blur-{item.id}" x="-10%" y="-10%" width="120%" height="120%">
							<feGaussianBlur stdDeviation={item.blurAmount} />
						</filter>
					</defs>
					<rect x={bfx} y={bfy} width={bfw} height={bfh} fill="rgba(100,116,139,0.45)" filter="url(#blur-{item.id})" opacity={item.opacity} />
					<rect x={bfx} y={bfy} width={bfw} height={bfh} fill="none" stroke="#64748b" stroke-width="1.5" stroke-dasharray="6 3" opacity={item.opacity} />
					<text x={bfx + bfw / 2} y={bfy + bfh / 2} text-anchor="middle" dominant-baseline="middle" fill="#475569" font-size="11" font-family="monospace" opacity={item.opacity}>Blur ×{item.blurAmount}</text>
				{:else if item.type === 'bezier'}
					{@const bd = `M ${toPxX(item.x1)} ${toPxY(item.y1)} C ${toPxX(item.cp1x)} ${toPxY(item.cp1y)} ${toPxX(item.cp2x)} ${toPxY(item.cp2y)} ${toPxX(item.x2)} ${toPxY(item.y2)}`}
					<path d={bd} fill="none" stroke={item.color} stroke-width={strokePx(item.width)} stroke-linecap="round" opacity={item.opacity} />
				{:else if item.type === 'mask'}
					{@const mpts = item.points.map((p) => `${toPxX(p.x)},${toPxY(p.y)}`).join(' ')}
					<polygon points={mpts} fill="rgba(168,85,247,0.22)" stroke="#a855f7" stroke-width="1.5" stroke-dasharray="5 3" opacity={item.opacity} />
				{:else if item.type === 'heal-region'}
					{@const hrx = toPxX(item.x)}
					{@const hry = toPxY(item.y)}
					{@const hrw = item.w * svgW}
					{@const hrh = item.h * svgH}
					<rect x={hrx} y={hry} width={hrw} height={hrh} fill="rgba(34,197,94,0.20)" opacity={item.opacity} />
					<rect x={hrx} y={hry} width={hrw} height={hrh} fill="none" stroke="#22c55e" stroke-width="1.5" stroke-dasharray="6 3" opacity={item.opacity} />
					<text x={hrx + hrw / 2} y={hry + hrh / 2} text-anchor="middle" dominant-baseline="middle" fill="#16a34a" font-size="11" font-family="monospace" opacity={item.opacity}>Heal</text>
				{:else if item.type === 'clone'}
					{@const sx = toPxX(item.srcX)}
					{@const sy = toPxY(item.srcY)}
					{@const dx = toPxX(item.dstX)}
					{@const dy = toPxY(item.dstY)}
					{@const cr = item.radius * svgW}
					<circle cx={sx} cy={sy} r={cr} fill="rgba(245,158,11,0.18)" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="5 3" opacity={item.opacity} />
					<circle cx={dx} cy={dy} r={cr} fill="rgba(245,158,11,0.30)" stroke="#f59e0b" stroke-width="1.5" opacity={item.opacity} />
					<line x1={sx} y1={sy} x2={dx} y2={dy} stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 3" opacity={item.opacity} />
					<text x={sx} y={sy - cr - 4} text-anchor="middle" dominant-baseline="auto" fill="#b45309" font-size="10" font-family="monospace" opacity={item.opacity}>src</text>
					<text x={dx} y={dy - cr - 4} text-anchor="middle" dominant-baseline="auto" fill="#b45309" font-size="10" font-family="monospace" opacity={item.opacity}>dst</text>
				{:else if item.type === 'smudge-stroke'}
					{@const smudgePath = item.points.length > 1 ? 'M ' + item.points.map((p) => `${toPxX(p.x)} ${toPxY(p.y)}`).join(' L ') : ''}
					{#if smudgePath}
						<path d={smudgePath} fill="none" stroke="rgba(236,72,153,0.55)" stroke-width={strokePx(item.width) * 1.5} stroke-linecap="round" stroke-linejoin="round" opacity={item.opacity} filter="url(#smudge-blur)" />
					{/if}
				{:else if item.type === 'gradient'}
					{@const gid = `grad-${item.id}`}
					{@const gclipId = `grad-clip-${item.id}`}
					{@const cf = item.reverse ? item.colorTo : item.colorFrom}
					{@const ct = item.reverse ? item.colorFrom : item.colorTo}
					{@const gMid = `${Math.max(0.01, Math.min(0.99, item.midpoint ?? 0.5)) * 100}%`}
					{#if item.clip}
						<defs>
							<clipPath id={gclipId}>
								<rect
									x={toPxX(item.clip.x)}
									y={toPxY(item.clip.y)}
									width={Math.max(1, item.clip.w * svgW)}
									height={Math.max(1, item.clip.h * svgH)}
								/>
							</clipPath>
						</defs>
					{/if}
					{#if item.gradientType === 'linear'}
						<defs>
							<linearGradient id={gid} x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} gradientUnits="userSpaceOnUse">
								<stop offset="0%" stop-color={cf} stop-opacity={item.opacity}/>
								<stop offset="100%" stop-color={ct} stop-opacity={item.opacity}/>
							</linearGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill={`url(#${gid})`} clip-path={item.clip ? `url(#${gclipId})` : undefined}/>
					{:else if item.gradientType === 'reflected'}
						<defs>
							<linearGradient id={gid} x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} gradientUnits="userSpaceOnUse">
								<stop offset="0%" stop-color={cf} stop-opacity={item.opacity}/>
								<stop offset="50%" stop-color={ct} stop-opacity={item.opacity}/>
								<stop offset="100%" stop-color={cf} stop-opacity={item.opacity}/>
							</linearGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill={`url(#${gid})`} clip-path={item.clip ? `url(#${gclipId})` : undefined}/>
					{:else if item.gradientType === 'diamond'}
						{@const rr = Math.hypot((item.x2 - item.x1) * svgW, (item.y2 - item.y1) * svgH)}
						<defs>
							<radialGradient id={gid} cx={toPxX(item.x1)} cy={toPxY(item.y1)} r={rr} fx={toPxX(item.x1)} fy={toPxY(item.y1)} gradientUnits="userSpaceOnUse" gradientTransform={`rotate(45 ${toPxX(item.x1)} ${toPxY(item.y1)}) scale(1 0.72)`}>
								<stop offset="0%" stop-color={cf} stop-opacity={item.opacity}/>
								<stop offset={gMid} stop-color={ct} stop-opacity={item.opacity}/>
								<stop offset="100%" stop-color={ct} stop-opacity={item.opacity}/>
							</radialGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill={`url(#${gid})`} clip-path={item.clip ? `url(#${gclipId})` : undefined}/>
					{:else if item.gradientType === 'angle'}
						<defs>
							<linearGradient id={gid} x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} gradientUnits="userSpaceOnUse" spreadMethod="repeat">
								<stop offset="0%" stop-color={cf} stop-opacity={item.opacity}/>
								<stop offset={gMid} stop-color={ct} stop-opacity={item.opacity}/>
								<stop offset="100%" stop-color={ct} stop-opacity={item.opacity}/>
							</linearGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill={`url(#${gid})`} clip-path={item.clip ? `url(#${gclipId})` : undefined}/>
					{:else}
						{@const rr = Math.hypot((item.x2 - item.x1) * svgW, (item.y2 - item.y1) * svgH)}
						<defs>
							<radialGradient id={gid} cx={toPxX(item.x1)} cy={toPxY(item.y1)} r={rr} fx={toPxX(item.x1)} fy={toPxY(item.y1)} gradientUnits="userSpaceOnUse">
								<stop offset="0%" stop-color={cf} stop-opacity={item.opacity}/>
								<stop offset={gMid} stop-color={ct} stop-opacity={item.opacity}/>
								<stop offset="100%" stop-color={ct} stop-opacity={item.opacity}/>
							</radialGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill={`url(#${gid})`} clip-path={item.clip ? `url(#${gclipId})` : undefined}/>
					{/if}
				{/if}
			{/snippet}

			{#each renderLayers as layer (layer.id)}
				<g data-layer-id={layer.id} data-layer-name={layer.name}>
					{#each layer.items as item (item.id)}
						{@render renderItem(item)}
					{/each}
				</g>
			{/each}

			{#if controller.bucketPreviewItemIds.length > 0}
				{#each renderItems.filter((it) => previewTargetSet.has(it.id)) as pit (pit.id)}
					{@const pb = getItemBounds(pit)}
					<rect
						x={toPxX(pb.minX)}
						y={toPxY(pb.minY)}
						width={Math.max(1, (pb.maxX - pb.minX) * svgW)}
						height={Math.max(1, (pb.maxY - pb.minY) * svgH)}
						fill={controller.bucketPreviewColor || '#3b82f6'}
						fill-opacity="0.18"
						stroke={controller.bucketPreviewColor || '#3b82f6'}
						stroke-opacity="0.9"
						stroke-width="1.2"
						stroke-dasharray="4 3"
					/>
				{/each}
			{/if}

			{#if drawingLibraryPlacementPreview?.valid && drawingLibraryPlacementPreview.items.length > 0}
				{@const previewBounds = selectionBoundsForItems(drawingLibraryPlacementPreview.items)}
				{#if drawingLibraryPlacementPreview.edgeStart && drawingLibraryPlacementPreview.edgeEnd}
					<line
						x1={toPxX(drawingLibraryPlacementPreview.edgeStart.x)}
						y1={toPxY(drawingLibraryPlacementPreview.edgeStart.y)}
						x2={toPxX(drawingLibraryPlacementPreview.edgeEnd.x)}
						y2={toPxY(drawingLibraryPlacementPreview.edgeEnd.y)}
						stroke="rgba(59,130,246,0.92)"
						stroke-width="2"
						stroke-linecap="round"
						stroke-dasharray="5 4"
					/>
				{/if}
				<!-- 🔍 SEARCH: "canvas library preview ghost geometry" - render actual reusable asset shapes during armed placement instead of per-item bounds -->
				<!-- CRITICAL: 1) overlay stays visual-only and must never participate in hit-testing 2) keep the outer overall preview bounds as the fallback guide if some item types are not yet mirrored here -->
				<LibraryAssetGhostOverlay
					items={drawingLibraryPlacementPreview.items}
					svgW={svgW}
					svgH={svgH}
					docToScreenScale={drawingDocToScreenScale}
					previewColor="#3b82f6"
				/>
				<rect
					x={toPxX(previewBounds.minX)}
					y={toPxY(previewBounds.minY)}
					width={Math.max(1, (previewBounds.maxX - previewBounds.minX) * svgW)}
					height={Math.max(1, (previewBounds.maxY - previewBounds.minY) * svgH)}
					fill="rgba(59,130,246,0.10)"
					stroke="rgba(59,130,246,0.95)"
					stroke-width="1.2"
					stroke-dasharray="6 4"
				/>
				<circle
					cx={toPxX(drawingLibraryPlacementPreview.anchorPoint.x)}
					cy={toPxY(drawingLibraryPlacementPreview.anchorPoint.y)}
					r="4"
					fill="rgba(59,130,246,0.95)"
					stroke="white"
					stroke-width="1"
				/>
			{/if}

			{#if controller.draftItem}
				{#if controller.draftItem.type === 'stroke'}
					<path d={toPath(controller.draftItem)} fill="none" stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} stroke-linecap="round" stroke-linejoin="round" opacity={controller.draftItem.opacity} />
				{:else if controller.draftItem.type === 'pen'}
					<path d={penToSvgPath(controller.draftItem.points, svgW, svgH)} fill="none" stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} stroke-linecap="round" stroke-linejoin="round" opacity={controller.draftItem.opacity} />
				{:else if controller.draftItem.type === 'line'}
					<line x1={toPxX(controller.draftItem.x1)} y1={toPxY(controller.draftItem.y1)} x2={toPxX(controller.draftItem.x2)} y2={toPxY(controller.draftItem.y2)} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} stroke-linecap={lineCap(controller.draftItem.endShape)} opacity={controller.draftItem.opacity} stroke-dasharray={dashArray(controller.draftItem.dash, strokePx(controller.draftItem.width))} style={lineShadowStyle(controller.draftItem)} />
				{:else if controller.draftItem.type === 'wall'}
					{@const wl = wallLines(controller.draftItem)}
					{#if wl}
						<polygon points={`${wl.a1x},${wl.a1y} ${wl.a2x},${wl.a2y} ${wl.b2x},${wl.b2y} ${wl.b1x},${wl.b1y}`} fill={controller.draftItem.filled ? controller.draftItem.fillColor || controller.draftItem.color : 'transparent'} opacity={controller.draftItem.opacity} />
						<line x1={wl.a1x} y1={wl.a1y} x2={wl.a2x} y2={wl.a2y} stroke={controller.draftItem.color} stroke-width={Math.max(1.6, strokePx(controller.draftItem.width) * 0.55)} stroke-linecap="round" opacity={controller.draftItem.opacity} stroke-dasharray={dashArray(controller.draftItem.dash, strokePx(controller.draftItem.width))} />
						<line x1={wl.b1x} y1={wl.b1y} x2={wl.b2x} y2={wl.b2y} stroke={controller.draftItem.color} stroke-width={Math.max(1.6, strokePx(controller.draftItem.width) * 0.55)} stroke-linecap="round" opacity={controller.draftItem.opacity} stroke-dasharray={dashArray(controller.draftItem.dash, strokePx(controller.draftItem.width))} />
						{#if controller.draftItem.showCenterline}
							<line x1={wl.c1x} y1={wl.c1y} x2={wl.c2x} y2={wl.c2y} stroke={controller.draftItem.color} stroke-width="1" stroke-dasharray="5 3" opacity={Math.max(0.25, controller.draftItem.opacity * 0.55)} />
						{/if}
					{/if}
				{:else if controller.draftItem.type === 'arrow'}
					<defs>
						<marker id={arrowMarkerId(controller.draftItem)} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
							<path d="M 0 0 L 10 5 L 0 10 z" fill={controller.draftItem.color}></path>
						</marker>
					</defs>
					<line x1={toPxX(controller.draftItem.x1)} y1={toPxY(controller.draftItem.y1)} x2={toPxX(controller.draftItem.x2)} y2={toPxY(controller.draftItem.y2)} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} stroke-linecap="round" opacity={controller.draftItem.opacity} marker-end={controller.draftItem.arrowHead ? `url(#${arrowMarkerId(controller.draftItem)})` : undefined} marker-start={controller.draftItem.startHead ? `url(#${arrowMarkerId(controller.draftItem)})` : undefined} />
				{:else if controller.draftItem.type === 'rect'}
					{@const draftRectExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(controller.draftItem) : null}
					{@const draftRectExtrudeBaseColor = extrusionBaseColorForItem(controller.draftItem)}
					{#if draftRectExtruded}
						{@render renderExtrudedFlatGeometry(draftRectExtruded, draftRectExtrudeBaseColor, controller.draftItem.color, controller.draftItem.opacity)}
					{/if}
					{@const drr = rectCornerRadiusPx(controller.draftItem, controller.draftItem.w * svgW, controller.draftItem.h * svgH)}
					{@const drx = toPxX(controller.draftItem.x)}
					{@const dry = toPxY(controller.draftItem.y)}
					{@const drw = controller.draftItem.w * svgW}
					{@const drh = controller.draftItem.h * svgH}
					{@const drfill = controller.draftItem.filled ? controller.draftItem.fillColor || 'transparent' : 'transparent'}
					{@const drt = controller.draftItem.rotation ? `rotate(${controller.draftItem.rotation},${toPxX(controller.draftItem.x + controller.draftItem.w / 2)},${toPxY(controller.draftItem.y + controller.draftItem.h / 2)})` : undefined}
					{@const drdash = dashArray(controller.draftItem.dash, strokePx(controller.draftItem.width))}
					<g style={contrastAwareStyle(rectShadowStyle(controller.draftItem), controller.draftItem.color)}>
						{#if controller.draftItem.strokeAlign === 'inside'}
							<defs><clipPath id="draft-sc-{controller.draftItem.id}"><rect x={drx} y={dry} width={drw} height={drh} rx={drr} ry={drr} transform={drt} /></clipPath></defs>
							<rect x={drx} y={dry} width={drw} height={drh} rx={drr} ry={drr} fill={drfill} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width) * 2} opacity={controller.draftItem.opacity} transform={drt} stroke-dasharray={drdash} clip-path="url(#draft-sc-{controller.draftItem.id})" />
						{:else if controller.draftItem.strokeAlign === 'outside'}
							<rect x={drx} y={dry} width={drw} height={drh} rx={drr} ry={drr} fill="none" stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width) * 2} opacity={controller.draftItem.opacity} transform={drt} stroke-dasharray={drdash} />
							<rect x={drx} y={dry} width={drw} height={drh} rx={drr} ry={drr} fill={drfill} stroke="none" opacity={controller.draftItem.opacity} transform={drt} />
						{:else}
							<rect x={drx} y={dry} width={drw} height={drh} rx={drr} ry={drr} fill={drfill} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} opacity={controller.draftItem.opacity} transform={drt} stroke-dasharray={drdash} />
						{/if}
					</g>
				{:else if controller.draftItem.type === 'polygon'}
					{@const draftPolygonExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(controller.draftItem) : null}
					{@const draftPolygonExtrudeBaseColor = extrusionBaseColorForItem(controller.draftItem)}
					{#if draftPolygonExtruded}
						{@render renderExtrudedFlatGeometry(draftPolygonExtruded, draftPolygonExtrudeBaseColor, controller.draftItem.color, controller.draftItem.opacity)}
					{/if}
					{#if Array.isArray(controller.draftItem.points) && controller.draftItem.points.length >= 2 && controller.draftItem.points.length < 3}
						<path d={pointsPath(controller.draftItem.points, controller.draftItem.cornerRadius ?? 0)} fill="rgba(59,130,246,0.10)" stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} opacity={controller.draftItem.opacity} stroke-dasharray="5 3" />
					{:else}
						{@const dppath = polygonRenderPath(controller.draftItem)}
						{@const dpfill = controller.draftItem.filled ? controller.draftItem.fillColor || 'transparent' : 'transparent'}
						{@const dpdash = dashArray(controller.draftItem.dash, strokePx(controller.draftItem.width))}
						{#if controller.draftItem.strokeAlign === 'inside'}
							<defs><clipPath id="draft-polygon-sc-{controller.draftItem.id}"><path d={dppath} /></clipPath></defs>
							<path d={dppath} fill={dpfill} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width) * 2} opacity={controller.draftItem.opacity} stroke-dasharray={dpdash} clip-path="url(#draft-polygon-sc-{controller.draftItem.id})" />
						{:else if controller.draftItem.strokeAlign === 'outside'}
							<path d={dppath} fill="none" stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width) * 2} opacity={controller.draftItem.opacity} stroke-dasharray={dpdash} />
							<path d={dppath} fill={dpfill} stroke="none" opacity={controller.draftItem.opacity} />
						{:else}
							<path d={dppath} fill={dpfill} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} opacity={controller.draftItem.opacity} stroke-dasharray={dpdash} />
						{/if}
					{/if}
				{:else if controller.draftItem.type === 'arc'}
					<path d={arcToSvgPath(controller.draftItem, svgW, svgH)} fill="none" stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} stroke-linecap="round" opacity={controller.draftItem.opacity} />
				{:else if controller.draftItem.type === 'pie'}
					{@const draftPieExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(controller.draftItem) : null}
					{@const draftPieExtrudeBaseColor = extrusionBaseColorForItem(controller.draftItem)}
					{#if draftPieExtruded}
						{@render renderExtrudedFlatGeometry(draftPieExtruded, draftPieExtrudeBaseColor, controller.draftItem.color, controller.draftItem.opacity)}
					{/if}
					<path d={pieToSvgPath(controller.draftItem, svgW, svgH)} fill={controller.draftItem.filled ? controller.draftItem.fillColor || controller.draftItem.color : 'transparent'} fill-opacity={controller.draftItem.filled ? 0.35 : 0} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} opacity={controller.draftItem.opacity} />
				{:else if controller.draftItem.type === 'ruler'}
					{@const d = controller.draftItem}
					{@const rx1 = toPxX(d.x1)}
					{@const ry1 = toPxY(d.y1)}
					{@const rx2 = toPxX(d.x2)}
					{@const ry2 = toPxY(d.y2)}
					{@const rmx = (rx1 + rx2) / 2}
					{@const rmy = (ry1 + ry2) / 2}
					{@const rang = Math.atan2(ry2 - ry1, rx2 - rx1)}
					{@const rpCos = Math.cos(rang + Math.PI / 2)}
					{@const rpSin = Math.sin(rang + Math.PI / 2)}
					{@const rtick = Math.max(6, strokePx(d.width) * 3)}
					{@const rdist = Math.round(Math.hypot((d.x2 - d.x1) * svgW, (d.y2 - d.y1) * svgH))}
					<line x1={rx1} y1={ry1} x2={rx2} y2={ry2} stroke={d.color} stroke-width={strokePx(d.width)} stroke-linecap="round" opacity={d.opacity} />
					<line x1={rx1 - rpCos * rtick} y1={ry1 - rpSin * rtick} x2={rx1 + rpCos * rtick} y2={ry1 + rpSin * rtick} stroke={d.color} stroke-width={strokePx(d.width)} stroke-linecap="round" opacity={d.opacity} />
					<line x1={rx2 - rpCos * rtick} y1={ry2 - rpSin * rtick} x2={rx2 + rpCos * rtick} y2={ry2 + rpSin * rtick} stroke={d.color} stroke-width={strokePx(d.width)} stroke-linecap="round" opacity={d.opacity} />
					<text x={rmx + rpCos * (rtick + 4)} y={rmy + rpSin * (rtick + 4)} text-anchor="middle" dominant-baseline="middle" fill={d.color} font-size="11" font-family="monospace" opacity={d.opacity}>{rdist}px</text>
				{:else if controller.draftItem.type === 'measure'}
					{@const d = controller.draftItem}
					{@const mx1 = toPxX(d.x1)}
					{@const my1 = toPxY(d.y1)}
					{@const mx2 = toPxX(d.x2)}
					{@const my2 = toPxY(d.y2)}
					{@const mmx = (mx1 + mx2) / 2}
					{@const mmy = (my1 + my2) / 2}
					{@const mdist = Math.round(Math.hypot((d.x2 - d.x1) * svgW, (d.y2 - d.y1) * svgH))}
					{@const mang = Math.atan2(my2 - my1, mx2 - mx1)}
					{@const mpCos = Math.cos(mang + Math.PI / 2)}
					{@const mpSin = Math.sin(mang + Math.PI / 2)}
					{@const mr = Math.max(3, strokePx(d.width) * 2)}
					{@const mdash = `${strokePx(d.width) * 5} ${strokePx(d.width) * 2}`}
					{#if controller.activeMeasureSubtool === 'guide-lines'}
						{@const axis = measureGuideAxis(d)}
						{#if axis === 'x'}
							<line x1={mx2} y1="0" x2={mx2} y2={svgH} stroke={controller.guidesLineColor} stroke-width={Math.max(1, controller.guidesLineWidth)} stroke-dasharray={dashArray(controller.guidesLineType, Math.max(1, controller.guidesLineWidth)) ?? '6 4'} stroke-linecap="round" opacity={controller.guidesLineOpacity} />
						{:else}
							<line x1="0" y1={my2} x2={svgW} y2={my2} stroke={controller.guidesLineColor} stroke-width={Math.max(1, controller.guidesLineWidth)} stroke-dasharray={dashArray(controller.guidesLineType, Math.max(1, controller.guidesLineWidth)) ?? '6 4'} stroke-linecap="round" opacity={controller.guidesLineOpacity} />
						{/if}
						<circle cx={mx2} cy={my2} r={Math.max(3, controller.guidesLineWidth + 1)} fill={controller.guidesLineColor} opacity={controller.guidesLineOpacity} />
					{:else if controller.activeMeasureSubtool === 'guide-point'}
						<line x1={mx2} y1="0" x2={mx2} y2={svgH} stroke={controller.guidesLineColor} stroke-width={Math.max(1, controller.guidesLineWidth)} stroke-dasharray={dashArray(controller.guidesLineType, Math.max(1, controller.guidesLineWidth)) ?? '6 4'} stroke-linecap="round" opacity={controller.guidesLineOpacity} />
						<line x1="0" y1={my2} x2={svgW} y2={my2} stroke={controller.guidesLineColor} stroke-width={Math.max(1, controller.guidesLineWidth)} stroke-dasharray={dashArray(controller.guidesLineType, Math.max(1, controller.guidesLineWidth)) ?? '6 4'} stroke-linecap="round" opacity={controller.guidesLineOpacity} />
						<circle cx={mx2} cy={my2} r={Math.max(4, controller.guidesLineWidth + 2)} fill={controller.guidesLineColor} opacity={controller.guidesLineOpacity} />
					{:else if isDimensionMeasureItem(d)}
						{@const dimensionStroke = dimensionStrokePx()}
						{@const layout = buildMeasureLayoutPx(d, Math.max(1, svgW || 1200), Math.max(1, svgH || 1200), dimensionStroke)}
						{@const tickDx = layout.tickDirPx.x * layout.tickHalfPx}
						{@const tickDy = layout.tickDirPx.y * layout.tickHalfPx}
						<line x1={layout.anchorStartPx.x} y1={layout.anchorStartPx.y} x2={layout.extensionStartOuterPx.x} y2={layout.extensionStartOuterPx.y} stroke={d.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={d.opacity} />
						<line x1={layout.anchorEndPx.x} y1={layout.anchorEndPx.y} x2={layout.extensionEndOuterPx.x} y2={layout.extensionEndOuterPx.y} stroke={d.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={d.opacity} />
						<line x1={layout.dimensionStartPx.x} y1={layout.dimensionStartPx.y} x2={layout.dimensionEndPx.x} y2={layout.dimensionEndPx.y} stroke={d.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={d.opacity} />
						<line x1={layout.dimensionStartPx.x - tickDx} y1={layout.dimensionStartPx.y - tickDy} x2={layout.dimensionStartPx.x + tickDx} y2={layout.dimensionStartPx.y + tickDy} stroke={d.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={d.opacity} />
						<line x1={layout.dimensionEndPx.x - tickDx} y1={layout.dimensionEndPx.y - tickDy} x2={layout.dimensionEndPx.x + tickDx} y2={layout.dimensionEndPx.y + tickDy} stroke={d.color} stroke-width={dimensionStroke} stroke-linecap="butt" opacity={d.opacity} />
						<text x={layout.labelPx.x} y={layout.labelPx.y} text-anchor="middle" dominant-baseline={layout.offsetPx < 0 ? 'auto' : 'hanging'} fill={d.color} font-size="11" font-family="monospace" opacity={d.opacity}>{measureDistanceLabel(d)}</text>
					{:else}
						<line x1={mx1} y1={my1} x2={mx2} y2={my2} stroke={d.color} stroke-width={strokePx(d.width)} stroke-dasharray={mdash} stroke-linecap="round" opacity={d.opacity} />
						<circle cx={mx1} cy={my1} r={mr} fill={d.color} opacity={d.opacity} />
						<circle cx={mx2} cy={my2} r={mr} fill={d.color} opacity={d.opacity} />
						<text x={mmx + mpCos * (mr + 5)} y={mmy + mpSin * (mr + 5)} text-anchor="middle" dominant-baseline="middle" fill={d.color} font-size="11" font-family="monospace" opacity={d.opacity}>{mdist}px</text>
					{/if}
				{:else if controller.draftItem.type === 'blur'}
					{@const d = controller.draftItem}
					{@const bfx = toPxX(d.x)}
					{@const bfy = toPxY(d.y)}
					{@const bfw = d.w * svgW}
					{@const bfh = d.h * svgH}
					<rect x={bfx} y={bfy} width={bfw} height={bfh} fill="rgba(100,116,139,0.35)" opacity={d.opacity} />
					<rect x={bfx} y={bfy} width={bfw} height={bfh} fill="none" stroke="#64748b" stroke-width="1.5" stroke-dasharray="6 3" opacity={d.opacity} />
				{:else if controller.draftItem.type === 'bezier'}
					{@const d = controller.draftItem}
					<path d={`M ${toPxX(d.x1)} ${toPxY(d.y1)} C ${toPxX(d.cp1x)} ${toPxY(d.cp1y)} ${toPxX(d.cp2x)} ${toPxY(d.cp2y)} ${toPxX(d.x2)} ${toPxY(d.y2)}`} fill="none" stroke={d.color} stroke-width={strokePx(d.width)} stroke-linecap="round" opacity={d.opacity} />
					<line x1={toPxX(d.x1)} y1={toPxY(d.y1)} x2={toPxX(d.cp1x)} y2={toPxY(d.cp1y)} stroke="#22d3ee" stroke-width="1" stroke-dasharray="4 2" opacity="0.7" />
					<line x1={toPxX(d.x2)} y1={toPxY(d.y2)} x2={toPxX(d.cp2x)} y2={toPxY(d.cp2y)} stroke="#22d3ee" stroke-width="1" stroke-dasharray="4 2" opacity="0.7" />
					<circle cx={toPxX(d.cp1x)} cy={toPxY(d.cp1y)} r="3" fill="#22d3ee" opacity="0.85" />
					<circle cx={toPxX(d.cp2x)} cy={toPxY(d.cp2y)} r="3" fill="#22d3ee" opacity="0.85" />
				{:else if controller.draftItem.type === 'mask'}
					{@const d = controller.draftItem}
					{@const mpts = d.points.map((p) => `${toPxX(p.x)},${toPxY(p.y)}`).join(' ')}
					<polygon points={mpts} fill="rgba(168,85,247,0.18)" stroke="#a855f7" stroke-width="1.5" stroke-dasharray="5 3" opacity={d.opacity} />
				{:else if controller.draftItem.type === 'heal-region'}
					{@const d = controller.draftItem}
					{@const hrx = toPxX(d.x)}
					{@const hry = toPxY(d.y)}
					{@const hrw = d.w * svgW}
					{@const hrh = d.h * svgH}
					<rect x={hrx} y={hry} width={hrw} height={hrh} fill="rgba(34,197,94,0.18)" opacity={d.opacity} />
					<rect x={hrx} y={hry} width={hrw} height={hrh} fill="none" stroke="#22c55e" stroke-width="1.5" stroke-dasharray="6 3" opacity={d.opacity} />
				{:else if controller.draftItem.type === 'clone'}
					{@const d = controller.draftItem}
					{@const csx = toPxX(d.srcX)}
					{@const csy = toPxY(d.srcY)}
					{@const cdx = toPxX(d.dstX)}
					{@const cdy = toPxY(d.dstY)}
					{@const cr = d.radius * svgW}
					<circle cx={csx} cy={csy} r={cr} fill="rgba(245,158,11,0.18)" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="5 3" opacity={d.opacity} />
					<circle cx={cdx} cy={cdy} r={cr} fill="rgba(245,158,11,0.30)" stroke="#f59e0b" stroke-width="1.5" opacity={d.opacity} />
					<line x1={csx} y1={csy} x2={cdx} y2={cdy} stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 3" opacity={d.opacity} />
				{:else if controller.draftItem.type === 'smudge-stroke'}
					{@const d = controller.draftItem}
					{@const sp = d.points.length > 1 ? 'M ' + d.points.map((p) => `${toPxX(p.x)} ${toPxY(p.y)}`).join(' L ') : ''}
					{#if sp}
						<path d={sp} fill="none" stroke="rgba(236,72,153,0.55)" stroke-width={strokePx(d.width) * 1.5} stroke-linecap="round" stroke-linejoin="round" opacity={d.opacity} />
					{/if}
				{:else if controller.draftItem.type === 'gradient'}
					{@const gd = controller.draftItem}
					{@const gDraftClipId = 'draft-grad-clip'}
					{@const gcf = gd.reverse ? gd.colorTo : gd.colorFrom}
					{@const gct = gd.reverse ? gd.colorFrom : gd.colorTo}
					{@const gx1 = toPxX(gd.x1)}
					{@const gy1 = toPxY(gd.y1)}
					{@const gx2 = toPxX(gd.x2)}
					{@const gy2 = toPxY(gd.y2)}
					{@const gMid = `${Math.max(0.01, Math.min(0.99, gd.midpoint ?? 0.5)) * 100}%`}
					{#if gd.clip}
						<defs>
							<clipPath id={gDraftClipId}>
								<rect
									x={toPxX(gd.clip.x)}
									y={toPxY(gd.clip.y)}
									width={Math.max(1, gd.clip.w * svgW)}
									height={Math.max(1, gd.clip.h * svgH)}
								/>
							</clipPath>
						</defs>
					{/if}
					{#if gd.gradientType === 'linear'}
						<defs>
							<linearGradient id="draft-grad" x1={gx1} y1={gy1} x2={gx2} y2={gy2} gradientUnits="userSpaceOnUse">
								<stop offset="0%" stop-color={gcf} stop-opacity={gd.opacity * 0.8}/>
								<stop offset="100%" stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
							</linearGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill="url(#draft-grad)" clip-path={gd.clip ? `url(#${gDraftClipId})` : undefined}/>
					{:else if gd.gradientType === 'reflected'}
						<defs>
							<linearGradient id="draft-grad" x1={gx1} y1={gy1} x2={gx2} y2={gy2} gradientUnits="userSpaceOnUse">
								<stop offset="0%" stop-color={gcf} stop-opacity={gd.opacity * 0.8}/>
								<stop offset="50%" stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
								<stop offset="100%" stop-color={gcf} stop-opacity={gd.opacity * 0.8}/>
							</linearGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill="url(#draft-grad)" clip-path={gd.clip ? `url(#${gDraftClipId})` : undefined}/>
					{:else if gd.gradientType === 'diamond'}
						{@const rr = Math.hypot(gx2 - gx1, gy2 - gy1)}
						<defs>
							<radialGradient id="draft-grad" cx={gx1} cy={gy1} r={rr} fx={gx1} fy={gy1} gradientUnits="userSpaceOnUse" gradientTransform={`rotate(45 ${gx1} ${gy1}) scale(1 0.72)`}>
								<stop offset="0%" stop-color={gcf} stop-opacity={gd.opacity * 0.8}/>
								<stop offset={gMid} stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
								<stop offset="100%" stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
							</radialGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill="url(#draft-grad)" clip-path={gd.clip ? `url(#${gDraftClipId})` : undefined}/>
					{:else if gd.gradientType === 'angle'}
						<defs>
							<linearGradient id="draft-grad" x1={gx1} y1={gy1} x2={gx2} y2={gy2} gradientUnits="userSpaceOnUse" spreadMethod="repeat">
								<stop offset="0%" stop-color={gcf} stop-opacity={gd.opacity * 0.8}/>
								<stop offset={gMid} stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
								<stop offset="100%" stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
							</linearGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill="url(#draft-grad)" clip-path={gd.clip ? `url(#${gDraftClipId})` : undefined}/>
					{:else}
						{@const rr = Math.hypot(gx2 - gx1, gy2 - gy1)}
						<defs>
							<radialGradient id="draft-grad" cx={gx1} cy={gy1} r={rr} fx={gx1} fy={gy1} gradientUnits="userSpaceOnUse">
								<stop offset="0%" stop-color={gcf} stop-opacity={gd.opacity * 0.8}/>
								<stop offset={gMid} stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
								<stop offset="100%" stop-color={gct} stop-opacity={gd.opacity * 0.8}/>
							</radialGradient>
						</defs>
						<rect x="0" y="0" width={svgW} height={svgH} fill="url(#draft-grad)" clip-path={gd.clip ? `url(#${gDraftClipId})` : undefined}/>
					{/if}
					<line x1={gx1} y1={gy1} x2={gx2} y2={gy2} stroke="white" stroke-width="1.5" stroke-dasharray="5 3" opacity="0.7"/>
					<circle cx={gx1} cy={gy1} r="5" fill={gcf} stroke="white" stroke-width="1.5" opacity="0.9"/>
					<circle cx={gx2} cy={gy2} r="5" fill={gct} stroke="white" stroke-width="1.5" opacity="0.9"/>
				{:else if controller.draftItem.type === 'ellipse'}
					{@const draftEllipseExtruded = controller.is3DViewing ? buildExtrudedShapeGeometry(controller.draftItem) : null}
					{@const draftEllipseExtrudeBaseColor = extrusionBaseColorForItem(controller.draftItem)}
					{#if draftEllipseExtruded}
						{@render renderExtrudedFlatGeometry(draftEllipseExtruded, draftEllipseExtrudeBaseColor, controller.draftItem.color, controller.draftItem.opacity)}
					{/if}
					{@const decx = toPxX(controller.draftItem.cx)}
					{@const decy = toPxY(controller.draftItem.cy)}
					{@const derx = controller.draftItem.rx * svgW}
					{@const dery = controller.draftItem.ry * svgH}
					{@const defill = controller.draftItem.filled ? controller.draftItem.fillColor || 'transparent' : 'transparent'}
					{@const dedash = dashArray(controller.draftItem.dash, strokePx(controller.draftItem.width))}
					{#if controller.draftItem.strokeAlign === 'inside'}
						<defs><clipPath id="draft-ellipse-sc-{controller.draftItem.id}"><ellipse cx={decx} cy={decy} rx={derx} ry={dery} /></clipPath></defs>
						<ellipse cx={decx} cy={decy} rx={derx} ry={dery} fill={defill} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width) * 2} opacity={controller.draftItem.opacity} stroke-dasharray={dedash} clip-path="url(#draft-ellipse-sc-{controller.draftItem.id})" />
					{:else if controller.draftItem.strokeAlign === 'outside'}
						<ellipse cx={decx} cy={decy} rx={derx} ry={dery} fill="none" stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width) * 2} opacity={controller.draftItem.opacity} stroke-dasharray={dedash} />
						<ellipse cx={decx} cy={decy} rx={derx} ry={dery} fill={defill} stroke="none" opacity={controller.draftItem.opacity} />
					{:else}
						<ellipse cx={decx} cy={decy} rx={derx} ry={dery} fill={defill} stroke={controller.draftItem.color} stroke-width={strokePx(controller.draftItem.width)} opacity={controller.draftItem.opacity} stroke-dasharray={dedash} />
					{/if}
				{/if}
			{/if}

			<SmartGuidesOverlay guides={smartGuides} {svgW} {svgH} />

			{#if segmentEraserPreview}
				{@const seg = segmentEraserPreview}
				{@const segHaloR = Math.max(6, (eraserHitRadiusNorm * Math.min(svgW, svgH)) * 0.7)}
				<circle
					cx={toPxX(seg.halo.x)}
					cy={toPxY(seg.halo.y)}
					r={segHaloR}
					fill="rgba(34,211,238,0.12)"
					stroke="rgba(34,211,238,0.55)"
					stroke-width="1.2"
				/>
				{#if seg.kind === 'line'}
					<line x1={toPxX(seg.x1)} y1={toPxY(seg.y1)} x2={toPxX(seg.x2)} y2={toPxY(seg.y2)} stroke="rgba(255,255,255,0.9)" stroke-width="3.2" stroke-linecap="round" opacity="0.78" />
					<line x1={toPxX(seg.x1)} y1={toPxY(seg.y1)} x2={toPxX(seg.x2)} y2={toPxY(seg.y2)} stroke="#22d3ee" stroke-width="1.35" stroke-linecap="round" opacity="0.98" />
				{:else}
					<path d={seg.d} fill="none" stroke="rgba(255,255,255,0.9)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.78" />
					<path d={seg.d} fill="none" stroke="#22d3ee" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" opacity="0.98" />
				{/if}
			{/if}

			{#if pointEraserPreview}
				{@const node = pointEraserPreview.node}
				<circle cx={toPxX(node.x)} cy={toPxY(node.y)} r="9" fill="rgba(239,68,68,0.16)" stroke="rgba(239,68,68,0.85)" stroke-width="1.6" />
				<circle cx={toPxX(node.x)} cy={toPxY(node.y)} r="4" fill="#ffffff" stroke="#ef4444" stroke-width="1.6" />
			{/if}

			{#if controller.chainStartPoint && controller.draftItem && (controller.draftItem.type === 'line' || controller.draftItem.type === 'arrow')}
				{@const snapping = controller.isChainSnapping}
				<line x1={toPxX(controller.draftItem.x2)} y1={toPxY(controller.draftItem.y2)} x2={toPxX(controller.chainStartPoint.x)} y2={toPxY(controller.chainStartPoint.y)} stroke={snapping ? '#f97316' : '#22d3ee'} stroke-width={snapping ? 2 : 1} stroke-dasharray="6 4" opacity={snapping ? 0.9 : 0.6} />
				<circle cx={toPxX(controller.chainStartPoint.x)} cy={toPxY(controller.chainStartPoint.y)} r={snapping ? 6 : 5} fill={snapping ? 'rgba(249,115,22,0.15)' : 'none'} stroke={snapping ? '#f97316' : '#22d3ee'} stroke-width={snapping ? 2 : 1.2} opacity={snapping ? 1 : 0.7} />
			{/if}

			{#if lineContinuationHover}
				{@const hoverEndpoint = lineContinuationHover.point}
				<circle
					cx={toPxX(hoverEndpoint.x)}
					cy={toPxY(hoverEndpoint.y)}
					r="10"
					fill="rgba(34,211,238,0.18)"
					stroke="rgba(8,145,178,0.95)"
					stroke-width="1.8"
				/>
				<circle
					cx={toPxX(hoverEndpoint.x)}
					cy={toPxY(hoverEndpoint.y)}
					r="4"
					fill="#06b6d4"
					stroke="#ffffff"
					stroke-width="1.1"
				/>
			{/if}

			{#if activeShapeContinuationPoint}
				<circle
					cx={toPxX(activeShapeContinuationPoint.x)}
					cy={toPxY(activeShapeContinuationPoint.y)}
					r="12"
					fill="rgba(16,185,129,0.16)"
					stroke="rgba(5,150,105,0.95)"
					stroke-width="2"
				/>
				<circle
					cx={toPxX(activeShapeContinuationPoint.x)}
					cy={toPxY(activeShapeContinuationPoint.y)}
					r="4.5"
					fill="#10b981"
					stroke="#ffffff"
					stroke-width="1.2"
				/>
			{/if}

			{#if activeEndpointEdit}
				{@const activeEndpoint = activeEndpointEdit.point}
				<circle
					cx={toPxX(activeEndpoint.x)}
					cy={toPxY(activeEndpoint.y)}
					r="12"
					fill="rgba(245,158,11,0.20)"
					stroke="rgba(217,119,6,0.96)"
					stroke-width="2.2"
				/>
				<circle
					cx={toPxX(activeEndpoint.x)}
					cy={toPxY(activeEndpoint.y)}
					r="4.5"
					fill="#f59e0b"
					stroke="#111827"
					stroke-width="1.2"
				/>
			{/if}

			{#if controller.activeTool === 'lasso' && controller.isDrawing && controller.lassoPoints.length > 1}
				{@const lasPts = controller.lassoPoints.map((p) => `${toPxX(p.x)},${toPxY(p.y)}`).join(' ')}
				<polygon points={lasPts} fill="rgba(34,211,238,0.08)" stroke="#22d3ee" stroke-width="1.5" stroke-dasharray="5 3" opacity="0.85" />
			{/if}

			{#if autoDimensionHoverTarget}
				{@const autoDimOutlinePath = selectionOutlinePathForItem(autoDimensionHoverTarget.item)}
				{#if autoDimOutlinePath}
					<path
						d={autoDimOutlinePath}
						fill="none"
						stroke="#22d3ee"
						stroke-width="1.8"
						stroke-dasharray="6 4"
						opacity="0.78"
						vector-effect="non-scaling-stroke"
					/>
				{:else}
					<rect
						x={toPxX(autoDimensionHoverTarget.outerBounds.minX)}
						y={toPxY(autoDimensionHoverTarget.outerBounds.minY)}
						width={Math.max(1, (autoDimensionHoverTarget.outerBounds.maxX - autoDimensionHoverTarget.outerBounds.minX) * svgW)}
						height={Math.max(1, (autoDimensionHoverTarget.outerBounds.maxY - autoDimensionHoverTarget.outerBounds.minY) * svgH)}
						fill="rgba(34,211,238,0.06)"
						stroke="#22d3ee"
						stroke-width="1.8"
						stroke-dasharray="6 4"
						opacity="0.78"
						vector-effect="non-scaling-stroke"
					/>
				{/if}
			{/if}

			{#if controller.selectedItemIds.length === 1 && controller.selectedItem}
				{@const b = selectionBoundsForItem(controller.selectedItem)}
				{@const isEditMode = controller.isGeometryEditMode}
				{@const haloStyle = currentSelectionHaloStyle()}
				{@const selectionHandles = visibleSelectionHandles(controller.selectedItem, isEditMode)}
				{@const hoveredSelectionHandle = hoverPoint ? hitVisibleSelectionHandle(controller.selectedItem, hoverPoint, 0.016, isEditMode) : null}
				{@const selectionOutlinePath = selectionOutlinePathForItem(controller.selectedItem)}
				{#if !isEditMode}
					{#if selectionOutlinePath}
						<path
							d={selectionOutlinePath}
							fill="none"
							stroke={currentSelectionHaloColor()}
							stroke-width={currentSelectionHaloWidthPx()}
							stroke-dasharray={selectionHaloDashArray(haloStyle)}
							stroke-linecap={selectionHaloLineCap(haloStyle)}
							opacity={currentSelectionHaloOpacity()}
							class={selectionHaloClass(haloStyle)}
							vector-effect="non-scaling-stroke"
						/>
					{:else}
						<rect
							x={toPxX(b.minX)}
							y={toPxY(b.minY)}
							width={Math.max(1, (b.maxX - b.minX) * svgW)}
							height={Math.max(1, (b.maxY - b.minY) * svgH)}
							fill="none"
							stroke={currentSelectionHaloColor()}
							stroke-width={currentSelectionHaloWidthPx()}
							stroke-dasharray={selectionHaloDashArray(haloStyle)}
							stroke-linecap={selectionHaloLineCap(haloStyle)}
							opacity={currentSelectionHaloOpacity()}
							class={selectionHaloClass(haloStyle)}
							vector-effect="non-scaling-stroke"
						/>
					{/if}
				{/if}
				{#if !isEditMode && controller.selectedItem.type === 'bezier'}
					<line x1={toPxX(controller.selectedItem.x1)} y1={toPxY(controller.selectedItem.y1)} x2={toPxX(controller.selectedItem.cp1x)} y2={toPxY(controller.selectedItem.cp1y)} stroke="#22d3ee" stroke-width="1" stroke-dasharray="4 2" opacity="0.72" vector-effect="non-scaling-stroke" />
					<line x1={toPxX(controller.selectedItem.x2)} y1={toPxY(controller.selectedItem.y2)} x2={toPxX(controller.selectedItem.cp2x)} y2={toPxY(controller.selectedItem.cp2y)} stroke="#22d3ee" stroke-width="1" stroke-dasharray="4 2" opacity="0.72" vector-effect="non-scaling-stroke" />
				{:else if !isEditMode && controller.selectedItem.type === 'arc'}
					{@const arcHandles = getSelectionHandles(controller.selectedItem, svgW || 1200, svgH || 1200)}
					{@const arcStart = arcHandles.find((handle) => handle.key === 'start')}
					{@const arcControl = arcHandles.find((handle) => handle.key === 'control')}
					{@const arcEnd = arcHandles.find((handle) => handle.key === 'end')}
					{#if arcStart && arcControl && arcEnd}
						<polyline
							points={`${toPxX(arcStart.x)},${toPxY(arcStart.y)} ${toPxX(arcControl.x)},${toPxY(arcControl.y)} ${toPxX(arcEnd.x)},${toPxY(arcEnd.y)}`}
							fill="none"
							stroke="#22d3ee"
							stroke-width="1"
							stroke-dasharray="4 2"
							opacity="0.68"
							vector-effect="non-scaling-stroke"
						/>
					{/if}
				{/if}
				{#each selectionHandles as h}
					{#if h.key === 'rotate'}
						<line class="selection-rotate-handle" x1={toPxX((b.minX + b.maxX) / 2)} y1={toPxY(b.minY)} x2={toPxX(h.x)} y2={toPxY(h.y)} stroke="rgba(15,23,42,0.85)" stroke-width="1.1" vector-effect="non-scaling-stroke" />
						<circle class="selection-rotate-handle" cx={toPxX(h.x)} cy={toPxY(h.y)} r="5.2" fill="rgba(22,163,74,0.95)" stroke="#052e16" stroke-width="1.2" vector-effect="non-scaling-stroke" />
						<circle class="selection-rotate-handle" cx={toPxX(h.x)} cy={toPxY(h.y)} r="1.6" fill="#dcfce7" stroke="#14532d" stroke-width="0.9" vector-effect="non-scaling-stroke" />
					{:else if h.key === 'radius'}
						{#if controller.selectedItem.type === 'rect' && ((controller.selectedItem.cornerRadius ?? 0) > 0 || controller.activeShapeSubtool === 'rounded-rect')}
							<polygon
								points={`${toPxX(h.x)},${toPxY(h.y) - 5} ${toPxX(h.x) + 5},${toPxY(h.y)} ${toPxX(h.x)},${toPxY(h.y) + 5} ${toPxX(h.x) - 5},${toPxY(h.y)}`}
								fill="#fde047"
								stroke="#713f12"
								stroke-width="1.2"
							/>
						{/if}
					{:else if String(h.key).startsWith('vertex-')}
						<polygon
							points={`${toPxX(h.x)},${toPxY(h.y) - 6} ${toPxX(h.x) + 6},${toPxY(h.y)} ${toPxX(h.x)},${toPxY(h.y) + 6} ${toPxX(h.x) - 6},${toPxY(h.y)}`}
							fill="#fde047"
							stroke="#0f172a"
							stroke-width="1.2"
						/>
					{:else if h.key === 'control' || h.key === 'cp1' || h.key === 'cp2'}
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r="6.2" fill="rgba(8,47,73,0.75)" vector-effect="non-scaling-stroke" />
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r="4.1" fill="#22d3ee" stroke="#ecfeff" stroke-width="1.2" vector-effect="non-scaling-stroke" />
					{:else if h.key === 'offset'}
						{@const _offsetHovered = hoveredSelectionHandle?.key === 'offset'}
						{@const _offsetActive = controller.selectionInteraction.mode === 'handle' && controller.selectionInteraction.itemId === controller.selectedItem.id && controller.selectionInteraction.handle === 'offset'}
						// 🔍 SEARCH: "dimension center drag handle size" | "offset handle visual size" - selected Dimension midpoint grip stays visible without overpowering the line detail.
						// CRITICAL for next agent:
						// 1) The Dimension offset handle should remain smaller than default line handles so the crossed endpoint detail stays readable.
						// 2) Hover/active states still need a visible size bump for discoverability.
						// 3) do-not-break rule: only the visual radii shrink here; existing hit-testing/drag behavior stays unchanged.
						{@const _isDimensionOffset = controller.selectedItem.type === 'measure' && isDimensionMeasureItem(controller.selectedItem)}
						{@const _offsetOuter = _isDimensionOffset ? (_offsetActive ? 6.4 : (_offsetHovered ? 5.8 : 5.1)) : (_offsetActive ? 9 : (_offsetHovered ? 8 : 7))}
						{@const _offsetInner = _isDimensionOffset ? (_offsetActive ? 3.4 : (_offsetHovered ? 3.1 : 2.7)) : (_offsetActive ? 5.2 : (_offsetHovered ? 4.8 : 4.2))}
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r={_offsetOuter} fill={_offsetActive ? 'rgba(14,116,144,0.92)' : (_offsetHovered ? 'rgba(8,145,178,0.82)' : 'rgba(15,23,42,0.78)')} stroke={_offsetActive ? '#cffafe' : '#082f49'} stroke-width={_offsetActive ? '1.7' : '1.3'} vector-effect="non-scaling-stroke" />
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r={_offsetInner} fill={_offsetActive ? '#67e8f9' : (_offsetHovered ? '#22d3ee' : '#e0f2fe')} stroke="#083344" stroke-width="1.1" vector-effect="non-scaling-stroke" />
					{:else}
						<!-- 🔍 SEARCH: "dimension endpoint handle zoom independence" | "selected dimension anchor radius" - manual Dimension endpoint grips must stay screen-fixed at high zoom. -->
						<!-- CRITICAL for next agent:
						1) Manual Dimension start/end handles are visual-only screen-space grips, so never derive their radii from zoom-scaled strokePx().
						2) Keep offset-handle sizing separate; only endpoint anchor circles are forced to constant screen radii here.
						3) do-not-break rule: hit-testing still uses existing normalized selection-handle math in the controller/selection helpers. -->
						{@const _itemW = ('width' in controller.selectedItem) ? (controller.selectedItem as {width:number}).width : 1}
						{@const _handleRadii = getSelectionHandleVisualRadii(controller.selectedItem, h.key, strokePx(_itemW), isEditMode)}
						{@const _epOuter = _handleRadii.outer}
						{@const _epInner = _handleRadii.inner}
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r={_epOuter} fill="rgba(0,0,0,0.72)" vector-effect="non-scaling-stroke" />
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r={_epInner} fill={isEditMode ? '#f59e0b' : '#ffffff'} stroke="#0f172a" stroke-width={isEditMode ? '1.6' : '1.2'} vector-effect="non-scaling-stroke" />
					{/if}
				{/each}
			{:else if controller.selectedItemIds.length > 1}
				{@const items = controller.selectedItems}
				{@const mb = selectionBoundsForItems(items)}
				{@const haloStyle = currentSelectionHaloStyle()}
				<!-- 🔍 SEARCH: "multi select per item outline" | "no combined bounding box" - per-item outlines for multi-select clarity
				CRITICAL for next agent:
				1) No combined bounding box rect — only per-item outlines so user sees exactly which items are selected.
				2) Combined bounds (mb) still used for resize handles only.
				3) do-not-break rule: keep handle circles on combined bounds for move/resize interaction. -->
				{#each items as si (si.id)}
					{@const ib = selectionBoundsForItem(si)}
					{@const selectionOutlinePath = selectionOutlinePathForItem(si)}
					{#if selectionOutlinePath}
						<path
							d={selectionOutlinePath}
							fill="none"
							stroke={currentSelectionHaloColor()}
							stroke-width={currentSelectionHaloWidthPx()}
							stroke-dasharray={selectionHaloDashArray(haloStyle)}
							stroke-linecap={selectionHaloLineCap(haloStyle)}
							opacity={currentSelectionHaloOpacity()}
							class={selectionHaloClass(haloStyle)}
							vector-effect="non-scaling-stroke"
						/>
					{:else}
						<rect
							x={toPxX(ib.minX)}
							y={toPxY(ib.minY)}
							width={Math.max(1, (ib.maxX - ib.minX) * svgW)}
							height={Math.max(1, (ib.maxY - ib.minY) * svgH)}
							fill="none"
							stroke={currentSelectionHaloColor()}
							stroke-width={currentSelectionHaloWidthPx()}
							stroke-dasharray={selectionHaloDashArray(haloStyle)}
							stroke-linecap={selectionHaloLineCap(haloStyle)}
							opacity={currentSelectionHaloOpacity()}
							class={selectionHaloClass(haloStyle)}
							vector-effect="non-scaling-stroke"
						/>
					{/if}
				{/each}
				{@const mh = [
					{ x: mb.minX, y: mb.minY },
					{ x: (mb.minX + mb.maxX) / 2, y: mb.minY },
					{ x: mb.maxX, y: mb.minY },
					{ x: mb.maxX, y: (mb.minY + mb.maxY) / 2 },
					{ x: mb.maxX, y: mb.maxY },
					{ x: (mb.minX + mb.maxX) / 2, y: mb.maxY },
					{ x: mb.minX, y: mb.maxY },
					{ x: mb.minX, y: (mb.minY + mb.maxY) / 2 }
				]}
				{#each mh as h, idx (`mh-${idx}`)}
					<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r="4.8" fill="rgba(0,0,0,0.65)" vector-effect="non-scaling-stroke" />
					<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r="3.1" fill="#ffffff" stroke="#0f172a" stroke-width="1.1" vector-effect="non-scaling-stroke" />
				{/each}
			{/if}

			<!-- 🔍 SEARCH: "3d depth drag handle" | "flat extrusion pull push" -->
			<!-- CRITICAL for next agent:
			1) This handle is the only on-canvas pull/push affordance for flat-shape depth in 3D mode.
			2) Keep `data-3d-depth-handle` on the rendered group so pointer hit-testing survives CSS 3D transforms.
			3) do-not-break rule: visual handle + beginDepthDrag/updateDepthDrag/endDepthDrag must stay in sync. -->
			{#if controller.is3DViewing && selectedFlatDepthDragHandle}
				{@const depthHandle = selectedFlatDepthDragHandle}
				<g data-3d-depth-handle>
					<line
						x1={depthHandle.frontCenter.x}
						y1={depthHandle.frontCenter.y}
						x2={depthHandle.backCenter.x}
						y2={depthHandle.backCenter.y}
						stroke="rgba(250,204,21,0.95)"
						stroke-width="2"
						stroke-dasharray="6 4"
					/>
					<circle cx={depthHandle.backCenter.x} cy={depthHandle.backCenter.y} r="10" fill="rgba(250,204,21,0.18)" stroke="rgba(250,204,21,0.85)" stroke-width="2" />
					<circle cx={depthHandle.backCenter.x} cy={depthHandle.backCenter.y} r="4" fill="#fde047" stroke="#422006" stroke-width="1.4" />
					<text
						x={depthHandle.backCenter.x + 12}
						y={depthHandle.backCenter.y - 12}
						fill="#fef3c7"
						font-size="10"
						font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
						class="selection-label"
					>
						Depth {depthHandle.depthLabelPx}px
					</text>
				</g>
			{/if}

			<!-- Marquee rubber-band overlay -->
			{#if controller.marqueeRect}
				{@const mq = controller.marqueeRect}
				{@const mqMode = controller.selectionInteraction.mode === 'marquee' && controller.selectionInteraction.target === 'area' ? controller.areaSelectionMode : 'rect'}
				{#if mqMode === 'ellipse'}
					<ellipse
						cx={toPxX((mq.minX + mq.maxX) / 2)}
						cy={toPxY((mq.minY + mq.maxY) / 2)}
						rx={Math.max(0.5, (mq.maxX - mq.minX) * svgW * 0.5)}
						ry={Math.max(0.5, (mq.maxY - mq.minY) * svgH * 0.5)}
						fill="rgba(148,163,184,0.12)"
						class="selection-overlay"
					/>
					<ellipse
						cx={toPxX((mq.minX + mq.maxX) / 2)}
						cy={toPxY((mq.minY + mq.maxY) / 2)}
						rx={Math.max(0.5, (mq.maxX - mq.minX) * svgW * 0.5)}
						ry={Math.max(0.5, (mq.maxY - mq.minY) * svgH * 0.5)}
						fill="none"
						stroke="white"
						stroke-width="1.6"
						stroke-dasharray="6 4"
						class="marching-ants-light"
					/>
					<ellipse
						cx={toPxX((mq.minX + mq.maxX) / 2)}
						cy={toPxY((mq.minY + mq.maxY) / 2)}
						rx={Math.max(0.5, (mq.maxX - mq.minX) * svgW * 0.5)}
						ry={Math.max(0.5, (mq.maxY - mq.minY) * svgH * 0.5)}
						fill="none"
						stroke="rgba(2,6,23,0.92)"
						stroke-width="1.8"
						stroke-dasharray="6 4"
						class="marching-ants-dark"
					/>
				{:else if mqMode === 'polygon'}
					<path d={areaPolygonPath(mq)} fill="rgba(148,163,184,0.12)" class="selection-overlay"/>
					<path d={areaPolygonPath(mq)} fill="none" stroke="white" stroke-width="1.6" stroke-dasharray="6 4" class="marching-ants-light"/>
					<path d={areaPolygonPath(mq)} fill="none" stroke="rgba(2,6,23,0.92)" stroke-width="1.8" stroke-dasharray="6 4" class="marching-ants-dark"/>
				{:else}
					<rect
						x={toPxX(mq.minX)}
						y={toPxY(mq.minY)}
						width={Math.max(1, (mq.maxX - mq.minX) * svgW)}
						height={Math.max(1, (mq.maxY - mq.minY) * svgH)}
						fill={mqMode === 'wand' ? 'rgba(34,211,238,0.10)' : 'rgba(148,163,184,0.12)'}
						class="selection-overlay"
					/>
					<rect
						x={toPxX(mq.minX)}
						y={toPxY(mq.minY)}
						width={Math.max(1, (mq.maxX - mq.minX) * svgW)}
						height={Math.max(1, (mq.maxY - mq.minY) * svgH)}
						fill="none"
						stroke={mqMode === 'wand' ? '#22d3ee' : 'white'}
						stroke-width="1.6"
						stroke-dasharray={mqMode === 'wand' ? '2 3' : '6 4'}
						class="marching-ants-light"
					/>
					<rect
						x={toPxX(mq.minX)}
						y={toPxY(mq.minY)}
						width={Math.max(1, (mq.maxX - mq.minX) * svgW)}
						height={Math.max(1, (mq.maxY - mq.minY) * svgH)}
						fill="none"
						stroke={mqMode === 'wand' ? 'rgba(8,47,73,0.95)' : 'rgba(2,6,23,0.92)'}
						stroke-width="1.8"
						stroke-dasharray={mqMode === 'wand' ? '2 3' : '6 4'}
						class="marching-ants-dark"
					/>
				{/if}
				<text
					x={toPxX(mq.minX) + 8}
					y={Math.max(12, toPxY(mq.minY) - 6)}
					fill="white"
					font-size="10"
					font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
					class="selection-label"
				>{selectionSizeLabel(mq)}</text>
			{/if}

			{#if currentAreaSelection() && !controller.marqueeRect}
				{@const activeArea = currentAreaSelection()}
				{@const sa = activeArea!.bounds}
				{@const areaParts = (activeArea!.parts && activeArea!.parts.length > 0) ? activeArea!.parts : [sa]}
				{@const areaMode = activeArea!.mode}
				{@const areaActive = controller.selectionAreaSelected}
				{#if areaMode === 'ellipse'}
					{#each areaParts as part, idx (`area-part-ellipse-${idx}`)}
						<ellipse cx={toPxX((part.minX + part.maxX) / 2)} cy={toPxY((part.minY + part.maxY) / 2)} rx={Math.max(0.5, (part.maxX - part.minX) * svgW * 0.5)} ry={Math.max(0.5, (part.maxY - part.minY) * svgH * 0.5)} fill="rgba(148,163,184,0.11)" class="selection-overlay"/>
						<ellipse cx={toPxX((part.minX + part.maxX) / 2)} cy={toPxY((part.minY + part.maxY) / 2)} rx={Math.max(0.5, (part.maxX - part.minX) * svgW * 0.5)} ry={Math.max(0.5, (part.maxY - part.minY) * svgH * 0.5)} fill="none" stroke={areaActive ? '#22d3ee' : 'white'} stroke-width="1.6" stroke-dasharray="6 4" class="marching-ants-light"/>
						<ellipse cx={toPxX((part.minX + part.maxX) / 2)} cy={toPxY((part.minY + part.maxY) / 2)} rx={Math.max(0.5, (part.maxX - part.minX) * svgW * 0.5)} ry={Math.max(0.5, (part.maxY - part.minY) * svgH * 0.5)} fill="none" stroke={areaActive ? 'rgba(8,47,73,0.95)' : 'rgba(2,6,23,0.92)'} stroke-width="1.8" stroke-dasharray="6 4" class="marching-ants-dark"/>
					{/each}
				{:else if areaMode === 'polygon'}
					{#each areaParts as part, idx (`area-part-poly-${idx}`)}
						<path d={areaPolygonPath(part)} fill="rgba(148,163,184,0.11)" class="selection-overlay"/>
						<path d={areaPolygonPath(part)} fill="none" stroke={areaActive ? '#22d3ee' : 'white'} stroke-width="1.6" stroke-dasharray="6 4" class="marching-ants-light"/>
						<path d={areaPolygonPath(part)} fill="none" stroke={areaActive ? 'rgba(8,47,73,0.95)' : 'rgba(2,6,23,0.92)'} stroke-width="1.8" stroke-dasharray="6 4" class="marching-ants-dark"/>
					{/each}
				{:else}
					{#each areaParts as part, idx (`area-part-rect-${idx}`)}
						<rect
							x={toPxX(part.minX)}
							y={toPxY(part.minY)}
							width={Math.max(1, (part.maxX - part.minX) * svgW)}
							height={Math.max(1, (part.maxY - part.minY) * svgH)}
							fill={areaMode === 'wand' ? 'rgba(34,211,238,0.09)' : 'rgba(148,163,184,0.11)'}
							class="selection-overlay"
						/>
						<rect
							x={toPxX(part.minX)}
							y={toPxY(part.minY)}
							width={Math.max(1, (part.maxX - part.minX) * svgW)}
							height={Math.max(1, (part.maxY - part.minY) * svgH)}
							fill="none"
							stroke={areaActive ? '#22d3ee' : (areaMode === 'wand' ? '#22d3ee' : 'white')}
							stroke-width="1.6"
							stroke-dasharray={areaMode === 'wand' ? '2 3' : '6 4'}
							class="marching-ants-light"
						/>
						<rect
							x={toPxX(part.minX)}
							y={toPxY(part.minY)}
							width={Math.max(1, (part.maxX - part.minX) * svgW)}
							height={Math.max(1, (part.maxY - part.minY) * svgH)}
							fill="none"
							stroke={areaActive ? 'rgba(8,47,73,0.95)' : (areaMode === 'wand' ? 'rgba(8,47,73,0.95)' : 'rgba(2,6,23,0.92)')}
							stroke-width="1.8"
							stroke-dasharray={areaMode === 'wand' ? '2 3' : '6 4'}
							class="marching-ants-dark"
						/>
					{/each}
				{/if}
				<text
					x={toPxX(sa.minX) + 8}
					y={Math.max(12, toPxY(sa.minY) - 6)}
					fill="white"
					font-size="10"
					font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
					class="selection-label"
				>{selectionSizeLabel(sa)}</text>
				{#if areaActive}
					{@const ah = [
						{ x: sa.minX, y: sa.minY },
						{ x: (sa.minX + sa.maxX) / 2, y: sa.minY },
						{ x: sa.maxX, y: sa.minY },
						{ x: sa.maxX, y: (sa.minY + sa.maxY) / 2 },
						{ x: sa.maxX, y: sa.maxY },
						{ x: (sa.minX + sa.maxX) / 2, y: sa.maxY },
						{ x: sa.minX, y: sa.maxY },
						{ x: sa.minX, y: (sa.minY + sa.maxY) / 2 }
					]}
					{#each ah as h, idx (`ah-${idx}`)}
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r="4.8" fill="rgba(0,0,0,0.65)" vector-effect="non-scaling-stroke" />
						<circle cx={toPxX(h.x)} cy={toPxY(h.y)} r="3.1" fill="#ffffff" stroke="#0f172a" stroke-width="1.1" vector-effect="non-scaling-stroke" />
					{/each}
				{/if}
			{/if}

			<!-- Node-edit control handles: visible when node-edit tool + single BezierItem selected -->
			{#if controller.activeTool === 'node-edit' && controller.selectedItem?.type === 'bezier'}
				{@const nb = controller.selectedItem}
				<line x1={toPxX(nb.x1)} y1={toPxY(nb.y1)} x2={toPxX(nb.cp1x)} y2={toPxY(nb.cp1y)} stroke="#22d3ee" stroke-width="1" stroke-dasharray="4 2" opacity="0.75" />
				<line x1={toPxX(nb.x2)} y1={toPxY(nb.y2)} x2={toPxX(nb.cp2x)} y2={toPxY(nb.cp2y)} stroke="#22d3ee" stroke-width="1" stroke-dasharray="4 2" opacity="0.75" />
				<circle cx={toPxX(nb.x1)}   cy={toPxY(nb.y1)}   r="5" fill="none" stroke={nb.color} stroke-width="1.5" />
				<circle cx={toPxX(nb.x2)}   cy={toPxY(nb.y2)}   r="5" fill="none" stroke={nb.color} stroke-width="1.5" />
				<circle cx={toPxX(nb.cp1x)} cy={toPxY(nb.cp1y)} r="4" fill="#22d3ee" stroke="white" stroke-width="1" opacity="0.9" />
				<circle cx={toPxX(nb.cp2x)} cy={toPxY(nb.cp2y)} r="4" fill="#22d3ee" stroke="white" stroke-width="1" opacity="0.9" />
			{/if}

			{#if liveMeasurements.length > 0}
				<g pointer-events="none">
					{#each liveMeasurements as m (m.id)}
						{@const strokeColor = m.snapped ? '#f59e0b' : (m.kind === 'canvas' ? '#94a3b8' : (m.kind === 'guide' ? '#22d3ee' : '#a78bfa'))}
						{#if m.axis === 'x'}
							<line
								x1={toPxX(m.from)}
								y1={toPxY(m.anchor)}
								x2={toPxX(m.to)}
								y2={toPxY(m.anchor)}
								stroke={strokeColor}
								stroke-width={m.snapped ? '1.6' : '1.0'}
								stroke-dasharray={m.kind === 'canvas' ? '2 2' : '3 2'}
								opacity={m.kind === 'canvas' ? '0.45' : '0.78'}
							/>
						{:else}
							<line
								x1={toPxX(m.anchor)}
								y1={toPxY(m.from)}
								x2={toPxX(m.anchor)}
								y2={toPxY(m.to)}
								stroke={strokeColor}
								stroke-width={m.snapped ? '1.6' : '1.0'}
								stroke-dasharray={m.kind === 'canvas' ? '2 2' : '3 2'}
								opacity={m.kind === 'canvas' ? '0.45' : '0.78'}
							/>
						{/if}
					{/each}
				</g>
			{/if}
		</svg>
	{/if}

	{#if active && controller.is3DViewing}
		<!-- 🔍 SEARCH: "3d view control component mount" | "front center layout host" -->
		<!-- CRITICAL for next agent:
		1) Keep 3D popover markup isolated in drawing-3d-view-control.svelte for feature growth.
		2) Canvas must mount exactly one control instance in 3D mode.
		3) do-not-break rule: keep data-3d-ui ownership in child root so navigation guard still works. -->
		<Drawing3DViewControl {controller} />
	{/if}

	{#if liveMeasurements.length > 0}
		{#each liveMeasurements as m (`label-${m.id}`)}
			{@const lx = m.axis === 'x' ? (toPxX(m.from) + toPxX(m.to)) / 2 : toPxX(m.anchor)}
			{@const ly = m.axis === 'x' ? toPxY(m.anchor) : (toPxY(m.from) + toPxY(m.to)) / 2}
			<div
				class={`absolute pointer-events-none z-50 rounded px-1.5 py-0.5 text-[10px] font-mono shadow-sm ring-1 select-none whitespace-nowrap ${m.snapped ? 'bg-warning/95 text-warning-content ring-warning/60' : 'bg-base-300/90 text-base-content ring-base-content/15'}`}
				style={`left:${lx + 6}px; top:${ly - 10}px;`}
			>
				{m.label}
			</div>
		{/each}
	{/if}

	{#if measureReadoutOverlay && !measureReadoutOverlay.guideOffsetEditable && (controller.measureReadoutPosition === 'near-cursor' || controller.measureReadoutPosition === 'both')}
		<div
			class={`absolute pointer-events-none z-50 rounded px-2 py-1 text-[10px] font-mono shadow-sm ring-1 select-none whitespace-nowrap ${measureReadoutOverlay.kind === 'live' ? 'bg-info/92 text-info-content ring-info/60' : 'bg-success/92 text-success-content ring-success/55'}`}
			style={`left:${measureReadoutOverlay.anchorX + 10}px; top:${measureReadoutOverlay.anchorY - 14}px;`}
		>
			<div>{measureReadoutOverlay.primary}</div>
			{#if measureReadoutOverlay.secondary}
				<div class="opacity-85">{measureReadoutOverlay.secondary}</div>
			{/if}
		</div>
	{/if}

	{#if measureReadoutOverlay && !measureReadoutOverlay.guideOffsetEditable && (controller.measureReadoutPosition === 'status-bar' || controller.measureReadoutPosition === 'both')}
		<div class="absolute left-2 bottom-2 pointer-events-none z-50 rounded px-2 py-1 text-[10px] font-mono shadow-sm ring-1 select-none bg-base-300/92 text-base-content ring-base-content/15">
			<div class="flex items-center gap-2">
				<span class="font-semibold">{measureReadoutOverlay.subtool === 'guide-point' ? 'Guide Point' : measureReadoutOverlay.subtool === 'guide-lines' ? 'Guide Lines' : measureReadoutOverlay.subtool === 'auto-dimensions' ? 'Auto Dimensions' : measureReadoutOverlay.subtool === 'dimension' ? 'Dimension' : 'Measure'}</span>
				<span>{measureReadoutOverlay.primary}</span>
			</div>
			{#if measureReadoutOverlay.secondary}
				<div class="opacity-80">{measureReadoutOverlay.secondary}</div>
			{/if}
		</div>
	{/if}

	{#if measureReadoutOverlay?.guideOffsetEditable}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="absolute z-50 rounded px-2 py-1 text-[10px] font-mono shadow-sm ring-1 select-none bg-base-300/94 text-base-content ring-base-content/15"
			style={`left:${measureReadoutOverlay.anchorX + 10}px; top:${measureReadoutOverlay.anchorY - 14}px;`}
			onpointerdown={(e) => e.stopPropagation()}
			role="group"
		>
			<!-- 🔍 SEARCH: "guide-lines exact input chip" | "guide offset number field" -->
			<!-- CRITICAL for next agent:
			1) Live Guide Lines exact-entry field stays near the live cursor anchor so drag + type feels like one interaction.
			2) The field edits the perpendicular offset value (ΔX for vertical guides, ΔY for horizontal guides) and Enter commits the guide.
			3) do-not-break rule: non-guide Measure/Guide Point chips stay read-only and continue honoring readoutPosition. -->
			<div class="flex items-center gap-2">
				<span class="font-semibold">Guide Lines</span>
				<span>{measureReadoutOverlay.primary}</span>
			</div>
			<div class="mt-1 flex items-center gap-1.5">
				<span class="opacity-80">{measureReadoutOverlay.guideOffsetAxis === 'x' ? 'ΔX' : 'ΔY'}</span>
				<input
					bind:this={guideOffsetInputEl}
					class="h-6 w-20 rounded border border-base-content/15 bg-base-100 px-1.5 text-[10px] font-mono outline-none focus:border-info focus:ring-1 focus:ring-info/50"
					value={measureReadoutOverlay.guideOffsetInputValue ?? ''}
					inputmode="decimal"
					spellcheck="false"
					autocomplete="off"
					oninput={guideOffsetInput}
					onkeydown={guideOffsetInputKeydown}
					onfocus={(e) => (e.currentTarget as HTMLInputElement).select()}
				/>
				<span class="opacity-70">{measureReadoutOverlay.guideOffsetUnitLabel}</span>
				<span class="opacity-60">Enter ↵</span>
			</div>
		</div>
	{/if}

	{#if controller.activeTool === 'offset' && controller.isDrawing && controller.offsetPreviewDistancePx !== null}
		<div
			class="absolute pointer-events-none z-50 rounded px-1.5 py-0.5 text-[10px] font-mono shadow-sm ring-1 select-none whitespace-nowrap bg-info/90 text-info-content ring-info/60"
			style="left:10px; top:10px;"
		>
			Offset: {controller.offsetPreviewDistancePx}px
		</div>
	{/if}

	{#if underCursorMenuOpen && underCursorHits.length > 0}
		<div
			bind:this={underCursorMenuEl}
			class="absolute z-[70] min-w-[220px] rounded border border-base-300 bg-base-100 shadow-lg py-1"
			style={`left:${underCursorMenuX}px; top:${underCursorMenuY}px;`}
			onpointerdown={(e) => e.stopPropagation()}
			role="menu"
			tabindex="-1"
		>
			<div class="px-2 py-1 text-[10px] font-semibold opacity-70 border-b border-base-300/60">Select under cursor</div>
			{#if underCursorLineHit}
				<div class="border-b border-base-300/40 py-0.5">
					<button
						class="w-full text-left px-2 py-1 text-[10px] hover:bg-base-200 flex items-center justify-between gap-2"
						onclick={() => addAnchorFromMenu(underCursorLineHit)}
						title="Add a point to this line without splitting it into separate objects"
					>
						<span>Add anchor</span>
						<span class="opacity-60">+</span>
					</button>
					<button
						class="w-full text-left px-2 py-1 text-[10px] hover:bg-base-200 flex items-center justify-between gap-2"
						onclick={() => deleteLineFromMenu(underCursorLineHit)}
						title="Delete this line"
					>
						<span>Delete line</span>
						<span class="opacity-60">⌫</span>
					</button>
				</div>
			{/if}
			{#if controller.canSaveSelectionAsLibraryAsset}
				<!-- 🔍 SEARCH: "canvas library save categories" - right-click save actions for generic, door, and window library assets -->
				<!-- CRITICAL: 1) menu save buttons must share the controller category-aware save path 2) do-not-break rule: generic save stays first/default in the menu -->
				<div class="border-b border-base-300/40 py-0.5">
					<button
						class="w-full text-left px-2 py-1 text-[10px] hover:bg-base-200 flex items-center justify-between gap-2"
						onclick={() => saveSelectionAsLibraryAssetFromMenu('custom')}
						title="Save the current selection into My Library"
					>
						<span>Save selected as library asset</span>
						<span class="opacity-60">★</span>
					</button>
					<button
						class="w-full text-left px-2 py-1 text-[10px] hover:bg-base-200 flex items-center justify-between gap-2"
						onclick={() => saveSelectionAsLibraryAssetFromMenu('door')}
						title="Save the current selection into the Door Library"
					>
						<span>Save selected as Door</span>
						<span class="opacity-60">D</span>
					</button>
					<button
						class="w-full text-left px-2 py-1 text-[10px] hover:bg-base-200 flex items-center justify-between gap-2"
						onclick={() => saveSelectionAsLibraryAssetFromMenu('window')}
						title="Save the current selection into the Window Library"
					>
						<span>Save selected as Window</span>
						<span class="opacity-60">W</span>
					</button>
				</div>
			{/if}
			{#if underCursorParallelHit}
				<button
					class="w-full text-left px-2 py-1 text-[10px] hover:bg-base-200 flex items-center justify-between gap-2 border-b border-base-300/40"
					onclick={() => createParallelFromHit(underCursorParallelHit)}
					title="Create a parallel copy from this line-like item"
				>
					<span>Create Parallel Line</span>
					<span class="opacity-60">F</span>
				</button>
			{/if}
			{#each underCursorHits as hit (hit.itemId)}
				<button
					class="w-full text-left px-2 py-1 text-[10px] hover:bg-base-200 flex items-center justify-between gap-2"
					onclick={() => selectUnderCursorHit(hit)}
					title={hit.layerLocked ? 'Layer is locked' : 'Select object'}
				>
					<span class="truncate">{hitLabel(hit)}</span>
					{#if hit.layerLocked}
						<span class="text-[10px] opacity-70">🔒</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}

	{#if controller.placingDrawingLibraryAsset}
		<div
			class={`absolute pointer-events-none z-50 rounded px-1.5 py-0.5 text-[10px] font-medium shadow-sm ring-1 select-none whitespace-nowrap ${drawingLibraryPlacementPreview && !drawingLibraryPlacementPreview.valid && controller.placingDrawingLibraryAsset.placement.mode === 'edge-attach' ? 'bg-error/90 text-error-content ring-error/60' : 'bg-primary/90 text-primary-content ring-primary/60'}`}
			style="left:10px; top:10px;"
		>
			Placing {controller.placingDrawingLibraryAsset.preview.label} · {controller.placingDrawingLibraryAsset.placement.mode === 'edge-attach' ? (drawingLibraryPlacementPreview && !drawingLibraryPlacementPreview.valid ? 'move to wall/edge' : 'click edge to insert') : 'click to insert'}{controller.drawingLibraryPlacementSession?.previewSize.width?.display ? ` · W${controller.drawingLibraryPlacementSession.previewSize.width.display}` : ''}{controller.drawingLibraryPlacementSession?.previewSize.height?.display ? ` · H${controller.drawingLibraryPlacementSession.previewSize.height.display}` : ''} · Esc cancel
		</div>
	{/if}

	{#if active && controller.isTextEditing && controller.textAnchor}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<!-- 🕐 CHANGED: 2026-06-08 00:00 — WYSIWYG contenteditable replaces <input> for drawing text tool -->
		<!-- 🔍 SEARCH: "drawing text wysiwyg editor" - transparent div matches final font; placeholder via ::before -->
		<div class="absolute z-50" style={`left:${toPxX(controller.textAnchor.x)}px; top:${toPxY(controller.textAnchor.y)}px; transform: translateY(-2px);`}
			onpointerdown={(e) => e.stopPropagation()}
		>
			<div
				bind:this={textInputEl}
				contenteditable="plaintext-only"
				role="textbox"
				aria-multiline="true"
				data-placeholder="Type text and press Enter"
				class="drawing-text-wysiwyg"
				style={`font-size:${Math.max(8, controller.fontSize)}px; font-family:${controller.textFontFamily}; font-weight:${controller.textBold ? 700 : 400}; font-style:${controller.textItalic ? 'italic' : 'normal'}; text-decoration:${[controller.textUnderline ? 'underline' : '', controller.textStrikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || 'none'}; text-align:${controller.textAlign}; line-height:${controller.textLineHeight}; letter-spacing:${controller.textLetterSpacing}px; color:${controller.strokeColor}; outline:none; border:1.5px dashed #8888; border-radius:2px; padding:4px 6px; min-width:80px; background:transparent; white-space:pre-wrap; word-break:break-word; cursor:text; caret-color:currentColor;`}
				oninput={onTextInput}
				onpaste={onTextPaste}
				onkeydown={textKeydown}
				onblur={commitText}
			></div>
		</div>
	{/if}

	{#if active && controller.chainStartPoint && controller.isDrawing && !controller.chainClosePrompt && controller.chainLineIds.length >= 1}
		{@const sp = controller.chainStartPoint}
		{@const snapping = controller.isChainSnapping || controller.isChainAxisSnap}
		<!-- Chain origin target dot: dim hint normally, bright when any snap (axis or full) fires -->
		<div
			class="absolute pointer-events-none z-40"
			style={`left:${toPxX(sp.x)}px; top:${toPxY(sp.y)}px; transform: translate(-50%, -50%);`}
		>
			{#if snapping}
				<svg width="18" height="18" viewBox="0 0 18 18" overflow="visible">
					<circle cx="9" cy="9" r="7" fill="none" stroke="white" stroke-width="2.5" opacity="0.7"/>
					<circle cx="9" cy="9" r="7" fill="none" stroke="#f97316" stroke-width="1.5"/>
					<circle cx="9" cy="9" r="2.5" fill="#f97316"/>
				</svg>
			{:else}
				<svg width="12" height="12" viewBox="0 0 12 12" overflow="visible">
					<circle cx="6" cy="6" r="5" fill="none" stroke="#f97316" stroke-width="1" opacity="0.45"/>
					<circle cx="6" cy="6" r="1.5" fill="#f97316" opacity="0.45"/>
				</svg>
			{/if}
		</div>
	{/if}

	{#if active && lineContinuationHover && !drawingPointer}
		{@const hp = lineContinuationHover.point}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/92 px-2 py-0.5 text-[10px] font-medium shadow-sm ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style={`left:${toPxX(hp.x) + 14}px; top:${toPxY(hp.y) - 24}px;`}
		>
			Click endpoint to continue
		</div>
	{/if}

	{#if active && controller.closeLoopPreview && controller.isDrawing}
		{@const lp = controller.closeLoopPreview}
		<div
			class="absolute pointer-events-none z-50 rounded bg-warning/90 text-warning-content px-2 py-0.5 text-[10px] font-medium shadow-sm ring-1 ring-warning/60 select-none whitespace-nowrap"
			style={`left:${toPxX(lp.x) + 14}px; top:${toPxY(lp.y) - 24}px;`}
		>
			Loop will close
		</div>
	{/if}

	{#if active && controller.activeTool === 'tape-measure' && controller.activeMeasureSubtool === 'dimension' && dimensionReticlePoint && dimensionCursorHint}
		<div
			class={`absolute pointer-events-none z-50 rounded px-2 py-0.5 text-[10px] font-medium shadow-sm ring-1 select-none whitespace-nowrap ${controller.dimensionPlacementMode === 'place-offset' ? 'bg-info/90 text-info-content ring-info/60' : 'bg-warning/90 text-warning-content ring-warning/60'}`}
			style={`left:${toPxX(dimensionReticlePoint.x) + 14}px; top:${toPxY(dimensionReticlePoint.y) - 24}px;`}
		>
			{dimensionCursorHint}
		</div>
	{/if}

	{#if autoDimensionStatusHint}
		<div class="absolute left-2 bottom-2 pointer-events-none z-50 rounded px-2 py-0.5 text-[10px] font-medium shadow-sm ring-1 select-none whitespace-nowrap bg-info/90 text-info-content ring-info/60">
			{autoDimensionStatusHint}
		</div>
	{/if}

	{#if active && controller.temporaryEditBanner}
		<div class="absolute top-2 left-1/2 -translate-x-1/2 pointer-events-none z-50 rounded-md bg-base-300/94 px-3 py-1.5 text-center shadow-md ring-1 ring-base-content/10 select-none">
			<div class="text-[11px] font-semibold leading-tight">{controller.temporaryEditBanner.title}</div>
			<div class="text-[10px] opacity-75 leading-tight">{controller.temporaryEditBanner.hint}</div>
		</div>
	{/if}

	{#if active && controller.activeTool === 'picker' && hoverPoint && pickerHoverColor}
		<!-- Picker hover tooltip: shows sampled RGB value near the cursor -->
		<div
			class="absolute pointer-events-none z-50 flex items-center gap-1.5 rounded bg-base-300/95 px-2 py-1 text-xs font-mono shadow-lg ring-1 ring-base-content/10 select-none"
			style={`left:${toPxX(hoverPoint.x) + 16}px; top:${toPxY(hoverPoint.y) - 28}px;`}
		>
			<span class="w-3 h-3 rounded-sm ring-1 ring-base-content/20 flex-shrink-0" style={`background:${pickerHoverColor.hex};`}></span>
			<span>RGB({pickerHoverColor.r}, {pickerHoverColor.g}, {pickerHoverColor.b})&nbsp; {pickerHoverColor.hex}</span>
		</div>
	{/if}

	{#if active && (controller.activeTool === 'brush' || controller.activeTool === 'pen') && hoverPoint}
		{@const natW = controller.imageNatW > 0 ? controller.imageNatW : svgW}
		{@const screenR = Math.max(3, (controller.strokeWidth / 2) * (svgW / natW))}
		{@const ringSize = screenR + 3}
		<!-- Brush cursor ring: white+dark double circle sized to stroke width -->
		<svg
			class="absolute pointer-events-none z-50"
			style={`left:${toPxX(hoverPoint.x)}px; top:${toPxY(hoverPoint.y)}px; width:${ringSize * 2}px; height:${ringSize * 2}px; transform:translate(-50%,-50%); overflow:visible;`}
			viewBox={`${-ringSize} ${-ringSize} ${ringSize * 2} ${ringSize * 2}`}
		>
			<circle cx="0" cy="0" r={screenR} fill="none" stroke="white" stroke-width="1.5" opacity="0.8"/>
			<circle cx="0" cy="0" r={screenR} fill="none" stroke="black" stroke-width="1" stroke-dasharray="3 2" opacity="0.6"/>
		</svg>
	{:else if active && controller.activeTool === 'eraser' && hoverPoint}
		{@const natW = controller.imageNatW > 0 ? controller.imageNatW : svgW}
		{@const eraserR = Math.max(3, (controller.strokeWidth / 2) * (svgW / natW))}
		{@const ringSize = eraserR + 10}
		<!-- 🔍 SEARCH: "segment eraser cursor" | "point eraser minus-node badge" - mode-aware eraser cursor visuals -->
		<!-- CRITICAL for next agent:
		1) Keep native cursor hidden for eraser and render cursor in overlay for stable cross-platform size.
		2) Segment cursor keeps eraser glyph; edge highlight is rendered in-SVG by segmentEraserPreview.
		3) Point cursor adds a minus-node badge to signal node deletion mode.
		4) do-not-break rule: brush/pen cursor ring behavior must remain unchanged. -->
		<svg
			class="absolute pointer-events-none z-50"
			style={`left:${toPxX(hoverPoint.x)}px; top:${toPxY(hoverPoint.y)}px; width:${ringSize * 2}px; height:${ringSize * 2}px; transform:translate(-50%,-50%); overflow:visible;`}
			viewBox={`${-ringSize} ${-ringSize} ${ringSize * 2} ${ringSize * 2}`}
		>
			<circle cx="0" cy="0" r={eraserR} fill="none" stroke="white" stroke-width="1.5" opacity="0.85"/>
			<circle cx="0" cy="0" r={eraserR} fill="none" stroke="black" stroke-width="1" stroke-dasharray="3 2" opacity="0.62"/>
			<g transform={`translate(${Math.max(6, eraserR * 0.62)} ${-Math.max(6, eraserR * 0.62)}) rotate(-24)`}>
				<rect x="-4.5" y="-2.8" width="9" height="5.6" rx="1" fill="#f8fafc" stroke="#0f172a" stroke-width="0.9"/>
				<rect x="-4.5" y="-2.8" width="3.6" height="5.6" rx="0.8" fill="#f59e0b" stroke="#7c2d12" stroke-width="0.55"/>
			</g>
			{#if controller.eraserMode === 'point'}
				<g transform={`translate(${Math.max(6, eraserR * 0.72)} ${Math.max(6, eraserR * 0.72)})`}>
					<circle cx="0" cy="0" r="5.2" fill="#ef4444" stroke="#7f1d1d" stroke-width="0.9"/>
					<circle cx="0" cy="0" r="2" fill="rgba(255,255,255,0.95)" stroke="#7f1d1d" stroke-width="0.65"/>
					<line x1="-2.7" y1="0" x2="2.7" y2="0" stroke="white" stroke-width="1.1" stroke-linecap="round"/>
				</g>
			{/if}
		</svg>
	{:else if active && controller.activeTool === 'tape-measure' && controller.activeMeasureSubtool === 'dimension' && dimensionReticlePoint}
		{@const reticleRadius = dimensionSnapPreview ? 12 : 11}
		{@const reticleStroke = dimensionSnapPreview ? '#38bdf8' : 'rgba(226,232,240,0.86)'}
		{@const reticleFill = dimensionSnapPreview ? 'rgba(56,189,248,0.10)' : 'rgba(15,23,42,0.06)'}
		<svg
			class="absolute pointer-events-none z-50"
			style={`left:${toPxX(dimensionReticlePoint.x)}px; top:${toPxY(dimensionReticlePoint.y)}px; width:${reticleRadius * 2}px; height:${reticleRadius * 2}px; transform:translate(-50%,-50%); overflow:visible;`}
			viewBox={`${-reticleRadius} ${-reticleRadius} ${reticleRadius * 2} ${reticleRadius * 2}`}
		>
			<circle cx="0" cy="0" r={dimensionSnapPreview ? 7.4 : 6.8} fill={reticleFill} stroke={reticleStroke} stroke-width="1.2"/>
			<circle cx="0" cy="0" r="2" fill={dimensionSnapPreview ? '#38bdf8' : '#ffffff'} stroke="rgba(15,23,42,0.82)" stroke-width="0.9"/>
			<line x1="-11" y1="0" x2="-5" y2="0" stroke={reticleStroke} stroke-width="1.1" stroke-linecap="round" opacity="0.95"/>
			<line x1="5" y1="0" x2="11" y2="0" stroke={reticleStroke} stroke-width="1.1" stroke-linecap="round" opacity="0.95"/>
			<line x1="0" y1="-11" x2="0" y2="-5" stroke={reticleStroke} stroke-width="1.1" stroke-linecap="round" opacity="0.95"/>
			<line x1="0" y1="5" x2="0" y2="11" stroke={reticleStroke} stroke-width="1.1" stroke-linecap="round" opacity="0.95"/>
		</svg>
	{/if}

	{#if active && controller.selectionInteraction.mode === 'handle' && controller.selectionInteraction.handle !== 'rotate' && controller.selectedItem?.type === 'rect' && controller.selectedRectSizePx}
		{@const rb = selectionBoundsForItem(controller.selectedItem)}
		{@const rs = controller.selectedRectSizePx}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style={`left:${toPxX(rb.maxX) + 14}px; top:${toPxY(rb.maxY) - 24}px;`}
		>
			{rs.w}&nbsp;×&nbsp;{rs.h}&nbsp;px
		</div>
	{/if}

	{#if active && controller.selectionInteraction.mode === 'handle' && controller.selectionInteraction.handle === 'rotate' && controller.selectedItem && (controller.selectedItem.type === 'rect' || controller.selectedItem.type === 'ellipse' || controller.selectedItem.type === 'polygon')}
		{@const rb = selectionBoundsForItem(controller.selectedItem)}
		{@const rh = getSelectionHandles(controller.selectedItem, svgW, svgH).find((h) => h.key === 'rotate')}
		{@const rawAngle = Number((controller.selectedItem as any).rotation ?? 0)}
		{@const rotAngle = Math.round(((rawAngle % 360) + 360) % 360)}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style={`left:${rh ? toPxX(rh.x) + 14 : toPxX(rb.maxX) + 14}px; top:${rh ? toPxY(rh.y) - 24 : toPxY(rb.minY) - 24}px;`}
		>
			{rotAngle}°
		</div>
	{/if}

	<!-- Live W×H size label: shown while actively drawing a rect draft -->
	{#if active && drawingPointer && controller.draftItem && controller.draftItem.type === 'rect'}
		{@const rd = controller.draftItem}
		{@const rNatW = controller.imageNatW > 0 ? controller.imageNatW : svgW}
		{@const rNatH = controller.imageNatH > 0 ? controller.imageNatH : svgH}
		{@const rUseScale = controller.rulerMode !== 'pixel'}
		{@const rWpx = Math.round(rd.w * svgW)}
		{@const rHpx = Math.round(rd.h * svgH)}
		{@const rWReal = rd.w * rNatW * controller.rulerScaleFactor}
		{@const rHReal = rd.h * rNatH * controller.rulerScaleFactor}
		{@const rWStr = rUseScale ? (rWReal < 10 ? rWReal.toFixed(2) : rWReal < 100 ? rWReal.toFixed(1) : Math.round(rWReal).toString()) : rWpx.toString()}
		{@const rHStr = rUseScale ? (rHReal < 10 ? rHReal.toFixed(2) : rHReal < 100 ? rHReal.toFixed(1) : Math.round(rHReal).toString()) : rHpx.toString()}
		{@const rUnit = rUseScale ? controller.rulerUnit : 'px'}
		{@const rEx = hoverPoint ? toPxX(hoverPoint.x) : toPxX(rd.x + rd.w)}
		{@const rEy = hoverPoint ? toPxY(hoverPoint.y) : toPxY(rd.y + rd.h)}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style={`left:${rEx + 14}px; top:${rEy - 26}px;`}
		>
			{rWStr}&nbsp;×&nbsp;{rHStr}&nbsp;{rUnit}
		</div>
	{/if}

	<!-- Live length + angle label: shown while actively drawing a line or arrow draft -->
	{#if active && controller.draftItem && (controller.draftItem.type === 'line' || controller.draftItem.type === 'arrow' || controller.draftItem.type === 'wall')}
		{@const ld = controller.draftItem}
		{@const ldx = ld.x2 - ld.x1}
		{@const ldy = ld.y2 - ld.y1}
		{@const lNatW = controller.imageNatW > 0 ? controller.imageNatW : svgW}
		{@const lNatH = controller.imageNatH > 0 ? controller.imageNatH : svgH}
		{@const lScreenPx = Math.hypot(ldx * svgW, ldy * svgH)}
		{@const lUseScale = controller.rulerMode !== 'pixel'}
		{@const lRealDist = Math.hypot(ldx * lNatW, ldy * lNatH) * controller.rulerScaleFactor}
		{@const lRealStr = lRealDist < 10 ? lRealDist.toFixed(2) : lRealDist < 100 ? lRealDist.toFixed(1) : Math.round(lRealDist).toString()}
		{@const lLenStr = lUseScale ? lRealStr + '\u00a0' + controller.rulerUnit : Math.round(lScreenPx) + '\u00a0px'}
		{@const lAngRaw = Math.atan2(ldy * svgH, ldx * svgW) * (180 / Math.PI)}
		{@const lAngDeg = Math.round(((lAngRaw % 360) + 360) % 360)}
		{@const lShowAngle = !isCardinalAngle(lAngDeg)}
		{@const lEx = toPxX(ld.x2)}
		{@const lEy = toPxY(ld.y2)}
		{#if lScreenPx > 0}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style={`left:${lEx + 14}px; top:${lEy - 26}px;`}
		>
			{lLenStr}{#if lShowAngle}&nbsp;•&nbsp;{lAngDeg}°{/if}{#if lengthSnapIndicator}&nbsp;•&nbsp;<span class="text-warning">&#x2741;&nbsp;{lengthSnapIndicator}&nbsp;px</span>{/if}
		</div>
		{/if}
	{/if}

	<!-- Live length chip while dragging endpoints of an existing selected line -->
	{#if active && controller.selectionInteraction.mode === 'handle' && controller.selectedItem?.type === 'line' && (controller.selectionInteraction.handle === 'start' || controller.selectionInteraction.handle === 'end')}
		{@const sl = controller.selectedItem}
		{@const sdx = sl.x2 - sl.x1}
		{@const sdy = sl.y2 - sl.y1}
		{@const sNatW = controller.imageNatW > 0 ? controller.imageNatW : svgW}
		{@const sNatH = controller.imageNatH > 0 ? controller.imageNatH : svgH}
		{@const sScreenPx = Math.hypot(sdx * svgW, sdy * svgH)}
		{@const sUseScale = controller.rulerMode !== 'pixel'}
		{@const sRealDist = Math.hypot(sdx * sNatW, sdy * sNatH) * controller.rulerScaleFactor}
		{@const sRealStr = sRealDist < 10 ? sRealDist.toFixed(2) : sRealDist < 100 ? sRealDist.toFixed(1) : Math.round(sRealDist).toString()}
		{@const sLenStr = sUseScale ? sRealStr + '\u00a0' + controller.rulerUnit : Math.round(sScreenPx) + '\u00a0px'}
		{@const sAngRaw = Math.atan2(sdy * svgH, sdx * svgW) * (180 / Math.PI)}
		{@const sAngDeg = Math.round(((sAngRaw % 360) + 360) % 360)}
		{@const sShowAngle = !isCardinalAngle(sAngDeg)}
		{@const sEx = controller.selectionInteraction.handle === 'start' ? toPxX(sl.x1) : toPxX(sl.x2)}
		{@const sEy = controller.selectionInteraction.handle === 'start' ? toPxY(sl.y1) : toPxY(sl.y2)}
		{#if sScreenPx > 0}
		<div
			class="absolute pointer-events-none z-50 rounded bg-base-300/90 px-2 py-0.5 text-xs font-mono shadow-md ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style={`left:${sEx + 14}px; top:${sEy - 26}px;`}
		>
			{sLenStr}{#if sShowAngle}&nbsp;•&nbsp;{sAngDeg}°{/if}
		</div>
		{/if}
	{/if}
</div>

<style>
	/* 🕐 CHANGED: 2026-06-08 00:00 — WYSIWYG text input placeholder via ::before */
	/* 🔍 SEARCH: "drawing text wysiwyg placeholder" - same font as editor, semi-transparent */
	:global(.drawing-text-wysiwyg:empty::before) {
		content: attr(data-placeholder);
		color: currentColor;
		opacity: 0.38;
		pointer-events: none;
	}

	.marching-ants-light {
		animation: none;
		filter: drop-shadow(0 0 1px rgba(255, 255, 255, 0.55));
	}

	.marching-ants-dark {
		animation: none;
	}

	.selection-overlay {
		pointer-events: none;
	}

	.selection-rotate-handle {
		cursor: ew-resize;
	}

	.selection-label {
		paint-order: stroke;
		stroke: rgba(0, 0, 0, 0.7);
		stroke-width: 2px;
		stroke-linejoin: round;
	}

	.selection-halo-moving-outline {
		stroke-dashoffset: 0;
		will-change: stroke-dashoffset, filter, opacity;
		animation:
			selection-halo-moving-outline 900ms linear infinite,
			selection-halo-moving-outline-glow 1600ms ease-in-out infinite;
		filter: drop-shadow(0 0 1.5px rgba(255, 255, 255, 0.28));
	}

	.selection-halo-animated-dashed {
		animation: selection-halo-animated-dashed 650ms linear infinite;
	}

	.selection-halo-glow-pulse {
		animation: selection-halo-glow-pulse 1400ms ease-in-out infinite;
		filter: drop-shadow(0 0 0 rgba(255, 255, 255, 0));
	}

	@keyframes selection-halo-animated-dashed {
		from {
			stroke-dashoffset: 0;
		}
		to {
			stroke-dashoffset: -18;
		}
	}

	@keyframes selection-halo-moving-outline {
		from {
			stroke-dashoffset: 0;
		}
		to {
			stroke-dashoffset: -33;
		}
	}

	@keyframes selection-halo-moving-outline-glow {
		0%,
		100% {
			opacity: 1;
			filter: drop-shadow(0 0 1px rgba(255, 255, 255, 0.22));
		}
		50% {
			opacity: 0.86;
			filter: drop-shadow(0 0 4px rgba(255, 255, 255, 0.5));
		}
	}

	@keyframes selection-halo-glow-pulse {
		0%,
		100% {
			opacity: 0.72;
			filter: drop-shadow(0 0 0 rgba(255, 255, 255, 0));
		}
		50% {
			opacity: 1;
			filter: drop-shadow(0 0 5px rgba(255, 255, 255, 0.58));
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.marching-ants-light,
		.marching-ants-dark,
		.selection-halo-glow-pulse {
			animation: none;
		}
	}
</style>

