<!--
  FILE: src/lib/P3/Preview/preview-toolbar.svelte
  Action bar extracted from P3-preview.svelte.
  Owns the filename display, nav arrows, zoom block, crop toggle, RotateMenu,
  save-status badge, delete, open/reveal/reload/close buttons, and ℹ️ tooltip.
	Trigger callbacks for file navigation/close are delegated to parent guard logic.

  USED BY: P3-preview.svelte
-->
<script lang="ts">
	import type { ZoomController }     from './use-zoom.svelte.ts';
	import type { TransformController } from './use-transform.svelte.ts';
	import RotateMenu from './rotate-menu.svelte';
	import ResizePopover from './resize.svelte';
	import ColorMiniPalette from './drawing/color-mini-palette.svelte';

import type { DrawingController } from './drawing/drawing-controller.svelte';

	interface Props {
		path:          string;
		kind:          string;
		url:           string | null;
		isProjectPreview?: boolean;
		projectDirty?: boolean;
		zoomCtl:       ZoomController;
		tfmCtl:        TransformController;
		canShowImageViewport: boolean;
		canDraw:       boolean;
		canSaveDrawingImage?: boolean;
		canSaveDrawingProject?: boolean;
		canUseNavigator: boolean;
		navPinned:     boolean;
		cropMode:      boolean;
		drawMode:      boolean;
		cropApplied:   boolean;
		isDeleting:    boolean;
		undoEnabled?:  boolean;
		redoEnabled?:  boolean;
		onUndoAction?: () => void;
		onRedoAction?: () => void;
		srcWidth?:     number;
		srcHeight?:    number;
		srcFilesize?:  number;
		srcDpi?:       number;
		showResize?:   boolean;
		onNavPin:      () => void;
		onCropToggle:  () => void;
		onDrawToggle:  () => void;
		onSaveDrawingImage?: () => void | Promise<void>;
		onSaveDrawingProject?: () => void | Promise<void>;
		onEnhanceOpen: () => void;
		onDelete:      () => void;
		onOpenExternally: () => void;
		onOpenNewWindow:  () => void;
		onReveal:      () => void;
		onPrev:        () => void;
		onNext:        () => void;
		onOpenNewDialog?: () => void;
		onReload:      () => void;
		onClose:       () => void;
		/** Drawing controller for ruler/grid state */
		drawingController?: DrawingController;
		/** Bounding element for the rotate-menu drag (should be the full preview panel). */
		boundsEl?:     HTMLElement | null;
		/** Called by rotate trigger to deactivate crop mode before opening the rotate menu. */
		onCloseCrop?:  () => void;
	}

	let {
		path, kind, url,
		zoomCtl, tfmCtl,
		canShowImageViewport, canDraw,
		isProjectPreview = false,
		projectDirty = false,
		canSaveDrawingImage = false,
		canSaveDrawingProject = false,
		canUseNavigator, navPinned,
		cropMode, drawMode, cropApplied, isDeleting,
		undoEnabled,
		redoEnabled,
		onUndoAction,
		onRedoAction,
		srcWidth = 0, srcHeight = 0,
		srcFilesize = 0,
		srcDpi = 300,
		showResize = $bindable(false),
		onNavPin, onCropToggle, onDrawToggle, onSaveDrawingImage, onSaveDrawingProject, onDelete,
		onEnhanceOpen,
		onOpenExternally, onOpenNewWindow,
		onReveal, onPrev, onNext, onOpenNewDialog, onReload, onClose,
		boundsEl, onCloseCrop,
		drawingController,
	}: Props = $props();

	// ── Resize popover state ─────────────────────────────────────────────
	let resizeBtnEl: HTMLButtonElement | null = $state(null);
	let gridMenuOpen = $state(false);
	let gridAdvancedOpen = $state(false);
	let fileMenuOpen = $state(false);
	let isGridMenuDragging = $state(false);
	let gridMenuOffsetX = $state(-250);
	let gridMenuOffsetY = $state(0);
	let gridDragStartClientX = $state(0);
	let gridDragStartClientY = $state(0);
	let gridDragStartOffsetX = $state(0);
	let gridDragStartOffsetY = $state(0);
	let gridColorPaletteOpen = $state(false);
	let gridColorAnchorRect = $state<{ left: number; bottom: number } | null>(null);
	let gridColorTarget = $state<'minor' | 'major' | 'center' | 'guides'>('minor');
	let gridMenuAnchorRect = $state<{ left: number; top: number } | null>(null);
	let gridMenuAnchorEl: HTMLDivElement | null = $state(null);
	let gridMinorColorBtnEl: HTMLButtonElement | null = $state(null);
	let gridMajorColorBtnEl: HTMLButtonElement | null = $state(null);
	let gridCenterColorBtnEl: HTMLButtonElement | null = $state(null);
	let gridGuidesColorBtnEl: HTMLButtonElement | null = $state(null);
	let gridMenuEl: HTMLDivElement | null = $state(null);
	let gridFirstControlEl: HTMLInputElement | null = $state(null);
	let rulesMenuOpen = $state(false);
	let isRulesMenuDragging = $state(false);
	let rulesMenuOffsetX = $state(-250);
	let rulesMenuOffsetY = $state(0);
	let rulesDragStartClientX = $state(0);
	let rulesDragStartClientY = $state(0);
	let rulesDragStartOffsetX = $state(0);
	let rulesDragStartOffsetY = $state(0);
	let rulesColorPaletteOpen = $state(false);
	let rulesColorAnchorRect = $state<{ left: number; bottom: number } | null>(null);
	let rulesColorTarget = $state<'bg' | 'guides'>('bg');
	let rulesBgColorBtnEl: HTMLButtonElement | null = $state(null);
	let rulesGuidesColorBtnEl: HTMLButtonElement | null = $state(null);
	let rulesMenuEl: HTMLDivElement | null = $state(null);
	let rulesFirstControlEl: HTMLInputElement | null = $state(null);
	let lastRulesPopupOpenRequestId = $state(0);
	let prevGridMenuOpen = $state(false);
	let prevRulesMenuOpen = $state(false);

	function closeGridMenu(): void {
		gridMenuOpen = false;
		isGridMenuDragging = false;
		gridAdvancedOpen = false;
		gridColorPaletteOpen = false;
	}

	function toggleGridMenu(): void {
		if (!gridMenuOpen) {
			const rect = gridMenuAnchorEl?.getBoundingClientRect();
			if (rect) gridMenuAnchorRect = { left: rect.left, top: rect.bottom + 4 };
		}
		gridMenuOpen = !gridMenuOpen;
	}

	function closeRulesMenu(): void {
		rulesMenuOpen = false;
		isRulesMenuDragging = false;
		rulesColorPaletteOpen = false;
	}

	function openGridColorPalette(target: 'minor' | 'major' | 'center' | 'guides'): void {
		const anchorBtn = target === 'minor'
			? gridMinorColorBtnEl
			: target === 'major'
				? gridMajorColorBtnEl
				: target === 'center'
					? gridCenterColorBtnEl
					: gridGuidesColorBtnEl;
		if (!anchorBtn) return;
		if (gridColorPaletteOpen && gridColorTarget === target) { gridColorPaletteOpen = false; return; }
		gridColorTarget = target;
		const rect = anchorBtn.getBoundingClientRect();
		gridColorAnchorRect = { left: rect.left, bottom: rect.bottom + 4 };
		gridColorPaletteOpen = true;
	}

	function onGridMenuHeaderPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const targetEl = e.target as HTMLElement | null;
		if (targetEl?.closest('[data-grid-header-control="1"]')) return;
		isGridMenuDragging = true;
		gridDragStartClientX = e.clientX;
		gridDragStartClientY = e.clientY;
		gridDragStartOffsetX = gridMenuOffsetX;
		gridDragStartOffsetY = gridMenuOffsetY;
		e.preventDefault();
	}

	function onRulesMenuHeaderPointerDown(e: PointerEvent): void {
		if (e.button !== 0) return;
		const targetEl = e.target as HTMLElement | null;
		if (targetEl?.closest('[data-rules-header-control="1"]')) return;
		isRulesMenuDragging = true;
		rulesDragStartClientX = e.clientX;
		rulesDragStartClientY = e.clientY;
		rulesDragStartOffsetX = rulesMenuOffsetX;
		rulesDragStartOffsetY = rulesMenuOffsetY;
		e.preventDefault();
	}

	function openRulesColorPalette(target: 'bg' | 'guides'): void {
		const anchorBtn = target === 'bg' ? rulesBgColorBtnEl : rulesGuidesColorBtnEl;
		if (!anchorBtn) return;
		if (rulesColorPaletteOpen && rulesColorTarget === target) { rulesColorPaletteOpen = false; return; }
		rulesColorTarget = target;
		const rect = anchorBtn.getBoundingClientRect();
		rulesColorAnchorRect = { left: rect.left, bottom: rect.bottom + 4 };
		rulesColorPaletteOpen = true;
	}

	function selectedScalePresetValue(): string {
		const factor = drawingController?.rulerScaleFactor ?? 1;
		if (Math.abs(factor - 1) < 0.0001) return '1';
		if (Math.abs(factor - 25) < 0.0001) return '25';
		if (Math.abs(factor - 50) < 0.0001) return '50';
		if (Math.abs(factor - 100) < 0.0001) return '100';
		if (Math.abs(factor - 200) < 0.0001) return '200';
		return 'custom';
	}

	function onScalePresetChange(value: string): void {
		if (!drawingController) return;
		drawingController.setRulerMode('scale');
		if (value === 'custom') return;
		const factor = Number(value);
		if (Number.isFinite(factor) && factor > 0) drawingController.setRulerScaleFactor(factor);
	}

	function displayPathLabel(inputPath: string): string {
		const fileName = inputPath.split(/[/\\]/).pop() || inputPath;
		return inputPath.startsWith('untitled:/')
			? fileName.replace(/\.flsup$/i, '')
			: fileName;
	}

	function onGlobalPointerMove(e: PointerEvent): void {
		if (isGridMenuDragging && gridMenuOpen) {
			gridMenuOffsetX = gridDragStartOffsetX + (e.clientX - gridDragStartClientX);
			gridMenuOffsetY = gridDragStartOffsetY + (e.clientY - gridDragStartClientY);
		}
		if (isRulesMenuDragging && rulesMenuOpen) {
			rulesMenuOffsetX = rulesDragStartOffsetX + (e.clientX - rulesDragStartClientX);
			rulesMenuOffsetY = rulesDragStartOffsetY + (e.clientY - rulesDragStartClientY);
		}
	}

	function onGlobalPointerUp(): void {
		if (isGridMenuDragging) isGridMenuDragging = false;
		if (isRulesMenuDragging) isRulesMenuDragging = false;
	}

	function onGlobalKeydown(e: KeyboardEvent): void {
		if (!gridMenuOpen && !rulesMenuOpen) return;

		const activePopup = rulesMenuOpen ? rulesMenuEl : (gridMenuOpen ? gridMenuEl : null);
		if (activePopup) {
			const target = e.target as HTMLElement | null;
			if (target instanceof HTMLInputElement && target.type === 'number' && activePopup.contains(target)) {
				if (target.disabled || target.readOnly) return;
				if (e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
					e.preventDefault();
					const stepRaw = target.step && target.step !== 'any' ? Number(target.step) : 1;
					const step = Number.isFinite(stepRaw) && stepRaw > 0 ? stepRaw : 1;
					const min = target.min !== '' ? Number(target.min) : -Infinity;
					const max = target.max !== '' ? Number(target.max) : Infinity;
					const cur = Number.isFinite(target.valueAsNumber) ? target.valueAsNumber : Number(target.value || 0);
					const dir = (e.key === 'ArrowUp' || e.key === 'ArrowRight') ? 1 : -1;
					const next = Math.max(min, Math.min(max, cur + dir * step));
					target.value = `${next}`;
					target.dispatchEvent(new Event('input', { bubbles: true }));
					return;
				}
			}

			if (e.key === 'Tab') {
				const focusable = Array.from(
					activePopup.querySelectorAll<HTMLElement>(
						'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
					)
				).filter((el) => el.offsetParent !== null || el === document.activeElement);
				if (focusable.length > 0) {
					const first = focusable[0];
					const last = focusable[focusable.length - 1];
					const active = document.activeElement as HTMLElement | null;
					const inPopup = !!active && activePopup.contains(active);
					if (!inPopup) {
						e.preventDefault();
						(e.shiftKey ? last : first).focus();
						return;
					}
					if (!e.shiftKey && active === last) {
						e.preventDefault();
						first.focus();
						return;
					}
					if (e.shiftKey && active === first) {
						e.preventDefault();
						last.focus();
						return;
					}
				}
			}
		}

		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			closeGridMenu();
			closeRulesMenu();
		}
	}

	// Crop icon visual-state memoization to avoid redundant no-op updates
	let cropBtnBg = $state<'btn-warning' | 'btn-ghost'>('btn-ghost');
	let _lastCropIconTuple = '';
	$effect(() => {
		const bg: 'btn-warning' | 'btn-ghost' = cropMode ? 'btn-warning' : 'btn-ghost';
		const tuple = `${cropMode ? 1 : 0}|${cropApplied ? 1 : 0}|${bg}`;
		if (tuple === _lastCropIconTuple) return;
		_lastCropIconTuple = tuple;
		cropBtnBg = bg;
	});

	$effect(() => {
		if (!drawingController) return;
		const req = drawingController.rulesPopupOpenRequestId;
		if (req === lastRulesPopupOpenRequestId) return;
		lastRulesPopupOpenRequestId = req;
		if (req > 0) rulesMenuOpen = true;
	});

	$effect(() => {
		if (gridMenuOpen && !prevGridMenuOpen) {
			setTimeout(() => gridFirstControlEl?.focus(), 0);
		}
		prevGridMenuOpen = gridMenuOpen;
	});

	$effect(() => {
		if (rulesMenuOpen && !prevRulesMenuOpen) {
			setTimeout(() => rulesFirstControlEl?.focus(), 0);
		}
		prevRulesMenuOpen = rulesMenuOpen;
	});

	$effect(() => {
		const handler = (e: KeyboardEvent) => onGlobalKeydown(e);
		window.addEventListener('keydown', handler, true);
		return () => window.removeEventListener('keydown', handler, true);
	});
</script>

<svelte:window onpointermove={onGlobalPointerMove} onpointerup={onGlobalPointerUp} />

<div class="flex items-center justify-between px-3 py-2 border-b bg-base-200 shrink-0 min-w-0">
	<!-- Left: File menu + filename + nav arrows -->
	<div class="flex items-center gap-1">
		<!-- ─── File dropdown menu ────────────────────────────────────── -->
		<div class="relative">
			<button
				class="btn btn-xs btn-ghost rounded-sm px-2 gap-1"
				onclick={() => { fileMenuOpen = !fileMenuOpen; }}
				aria-label="File menu"
			>
				<span class="text-xs">File</span>
				<svg class="w-2.5 h-2.5 opacity-60" viewBox="0 0 8 8"><polygon points="1,2 7,2 4,6" fill="currentColor"/></svg>
			</button>

			{#if fileMenuOpen}
				<!-- Backdrop to close on outside click -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div class="fixed inset-0 z-[54]" onclick={() => { fileMenuOpen = false; }} oncontextmenu={(e) => { e.preventDefault(); fileMenuOpen = false; }}></div>

				<ul class="absolute top-full left-0 mt-1 z-[55] menu menu-xs p-1 shadow-lg bg-base-100 rounded-box w-52 border border-base-300">
					<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; onOpenNewDialog?.(); }} title="Create a new image">New</button></li>
					<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; }} title="Open an image file">Open</button></li>
					<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; onOpenNewWindow(); }}>Open in new MDI</button></li>
					<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; onOpenExternally(); }}>Open with default app</button></li>
					<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; onReveal(); }}>Reveal in File Explorer</button></li>
					<li class="menu-title p-0"><div class="divider my-0"></div></li>
					{#if canSaveDrawingImage}
						<li><button class="w-full text-left {projectDirty ? 'font-bold' : ''}" onclick={() => { fileMenuOpen = false; onSaveDrawingImage?.(); }}>💾 Save{projectDirty ? '*' : ''}</button></li>
					{/if}
					{#if canSaveDrawingProject}
						<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; onSaveDrawingProject?.(); }}>💾 Save Copy</button></li>
					{/if}
					{#if canSaveDrawingImage || canSaveDrawingProject}
						<li class="menu-title p-0"><div class="divider my-0"></div></li>
					{/if}
					<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; onReload(); }}>🔄 Reload</button></li>
					<li><button class="w-full text-left" onclick={() => { fileMenuOpen = false; onClose(); }}>Close</button></li>
				</ul>
			{/if}
		</div>

		<div class="relative group">
			<span class="text-sm truncate block w-[20ch] overflow-hidden cursor-default">
				{displayPathLabel(path)}
			</span>
			<div class="absolute top-full left-0 mt-1 z-50 hidden group-hover:block bg-base-100 border border-base-300 rounded shadow-md px-2.5 py-1.5 text-xs min-w-max max-w-xs break-all">
				{path.startsWith('untitled:/') ? displayPathLabel(path) : path}
			</div>
		</div>
		<div class="flex items-center gap-0 ml-3">
			<button
				class="btn btn-xs btn-ghost rounded-sm px-1.5"
				onclick={onPrev}
				title="Previous file (←)"
				aria-label="Previous file"
			>
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>
			</button>
			<button
				class="btn btn-xs btn-ghost rounded-sm px-1.5"
				onclick={onNext}
				title="Next file (→)"
				aria-label="Next file"
			>
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
			</button>
		</div>
	</div>

	<!-- Right: all controls -->
	<div class="flex items-center gap-2 shrink-0">
		{#if kind === 'image'}
			{@const canUndo = undoEnabled ?? tfmCtl.canUndo}
			{@const canRedo = redoEnabled ?? tfmCtl.canRedo}
			<!-- 🔍 SEARCH: "preview undo redo" - inline transform history controls for quick revert/reapply -->
			<!-- Intent: Let user undo/redo current transform edits directly from toolbar before save. -->
			<span title="Undo transform (Ctrl+Z) — enabled after rotate, flip, or crop">
			<button
				class="btn btn-xs btn-ghost rounded-sm px-1.5 disabled:bg-transparent disabled:border-transparent disabled:shadow-none"
				aria-label="Undo transform"
				onclick={() => (onUndoAction ? onUndoAction() : tfmCtl.undo())}
				disabled={!canUndo}
			>
				<svg class="w-3.5 h-3.5 {!canUndo ? 'opacity-70' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path d="M9 14l-4-4 4-4"/>
					<path d="M5 10h8a6 6 0 1 1 0 12h-1"/>
				</svg>
			</button>
			</span>
			<span title="Redo transform (Ctrl+Y) — enabled after undo">
			<button
				class="btn btn-xs btn-ghost rounded-sm px-1.5 disabled:bg-transparent disabled:border-transparent disabled:shadow-none"
				aria-label="Redo transform"
				onclick={() => (onRedoAction ? onRedoAction() : tfmCtl.redo())}
				disabled={!canRedo}
			>
				<svg class="w-3.5 h-3.5 {!canRedo ? 'opacity-70' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path d="M15 14l4-4-4-4"/>
					<path d="M19 10h-8a6 6 0 1 0 0 12h1"/>
				</svg>
			</button>
			</span>

			<!-- ─── Crop ────────────────────────────────────────────────── -->
			<button
				class="btn btn-xs rounded-sm px-1.5 select-none {cropBtnBg}"
				onclick={(e: MouseEvent) => {
					if (e.detail > 1) {
						e.preventDefault();
						e.stopPropagation();
						return;
					}
					onCropToggle();
				}}
				ondblclick={(e: MouseEvent) => {
					e.preventDefault();
					e.stopPropagation();
				}}
				title="Crop image (C) or double-click"
				aria-label="Crop"
			>
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<polyline points="6 2 6 18 22 18"/>
					<polyline points="2 6 18 6 18 22"/>
				</svg>
			</button>

			<!-- ─── Rotate / Flip dropdown ─────────────────────────────── -->
			<RotateMenu
				{boundsEl}
				hasUndo={tfmCtl.hasUndo}
				{onCloseCrop}
				onRotateRight={() => tfmCtl.rotateRight()}
				onRotateLeft={() => tfmCtl.rotateLeft()}
				onRotate180={() => tfmCtl.rotate180()}
				onFlipH={() => tfmCtl.flipHorizontal()}
				onFlipV={() => tfmCtl.flipVertical()}
				onStraighten={() => tfmCtl.toggleStraighten()}
				onRevert={() => tfmCtl.revertToOriginal()}
			/>

			<!-- ─── Enhance ───────────────────────────────────────────────── -->
			<!-- 🔍 SEARCH: "enhance closes crop" - force crop toolbar teardown before opening enhance -->
			<!-- Intent: Prevent overlapping edit tools by exiting crop mode before entering enhance workflow. -->
			<button
				class="btn btn-xs btn-ghost rounded-sm px-1.5"
				title="Quickly enhance the image using the most popular tools."
				aria-label="Enhance"
				onclick={() => {
					onCloseCrop?.();
					onEnhanceOpen();
				}}
			>✨</button>

			<!-- ─── Resize ───────────────────────────────────────────────── -->
			<!-- 🔍 SEARCH: "resize closes crop" - force crop toolbar teardown before opening resize -->
			<!-- Intent: Keep only one active edit mode; crop must close before resize popover appears. -->
			<button
				bind:this={resizeBtnEl}
				class="btn btn-xs rounded-sm px-2 {showResize ? 'btn-primary' : 'btn-ghost'}"
				title="Change image size (pixels) and export a copy."
				aria-label="Resize"
				onclick={() => { onCloseCrop?.(); showResize = !showResize; }}
				oncontextmenu={(e) => { e.preventDefault(); onCloseCrop?.(); showResize = true; }}
			>
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
			</button>
		{/if}

			{#if drawingController && canDraw}
				<div class="relative grid">
					<!-- Rulers toggle: ring shows when rulers are visible (auto or explicit) -->
					<button
						class="btn btn-xs rounded-sm px-1.5 {drawingController.isShowRules ? 'btn-ghost ring-1 ring-info text-info' : 'btn-ghost'}"
						onclick={() => drawingController.toggleRulers()}
						oncontextmenu={(e) => { e.preventDefault(); rulesMenuOpen = !rulesMenuOpen; }}
						title="Toggle rulers (Ctrl+R / Cmd+R). Right-click for ruler settings."
						aria-label="Rulers"
					>
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h18v4H3zM3 3v18h4V3"/><path d="M7 7h1M7 11h1M7 15h1M7 19h1"/><path d="M11 7v-1M15 7v-1M19 7v-1"/></svg>
					</button>

					<!-- small triangle to open settings -->
					<div
						role="button"
						tabindex="0"
						class="absolute -right-0.5 bottom-0 w-4 h-4 flex items-center justify-center cursor-pointer outline-none focus:outline-none"
						onclick={(e: MouseEvent) => { e.stopPropagation(); rulesMenuOpen = !rulesMenuOpen; }}
						onkeydown={(e) => { if (e.key === 'Enter') { rulesMenuOpen = !rulesMenuOpen; } }}
					>
						<svg class="w-2 h-2 opacity-60" viewBox="0 0 8 8"><polygon points="1,2 7,2 4,6" fill="currentColor"/></svg>
					</div>

					{#if rulesMenuOpen}
						<!-- Backdrop to close on outside click -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<div class="fixed inset-0 z-[54]" onclick={() => closeRulesMenu()} oncontextmenu={(e) => { e.preventDefault(); closeRulesMenu(); }}></div>

						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div
							bind:this={rulesMenuEl}
							class="absolute top-full left-0 mt-1 z-[55] bg-base-200/95 backdrop-blur rounded-lg shadow-xl p-3 min-w-[300px] text-xs"
							style={`transform: translate(${rulesMenuOffsetX}px, ${rulesMenuOffsetY}px);`}
							onpointerdown={(e: PointerEvent) => e.stopPropagation()}
						>
							<div
								class="flex items-center justify-between mb-2 text-base-content/80 cursor-move select-none"
								onpointerdown={onRulesMenuHeaderPointerDown}
							>
								<div class="flex items-center gap-3">
									<div class="font-semibold">Rules</div>
									<label class="flex items-center gap-2 cursor-pointer" data-rules-header-control="1">
										<input
											bind:this={rulesFirstControlEl}
											type="checkbox"
											class="toggle toggle-xs toggle-info"
											data-rules-header-control="1"
											checked={drawingController.isShowRules}
											onchange={() => drawingController.toggleRulers()}
										/>
									</label>
								</div>
								<button
									class="btn btn-ghost btn-xs btn-circle"
									data-rules-header-control="1"
									title="Close"
									aria-label="Close rules settings"
									onclick={(e: MouseEvent) => { e.stopPropagation(); closeRulesMenu(); }}
								>✕</button>
							</div>

							<label class="flex items-center gap-1 mb-2">
								<span class="text-[11px] opacity-80 w-28 shrink-0">Font size</span>
								<input
									type="range"
									class="flex-1 min-w-0 rules-popup-slider"
									style={`--pct:${Math.max(0, Math.min(100, ((drawingController.rulerFontSize - 7) / 7) * 100))}%`}
									min="7"
									max="14"
									step="1"
									value={drawingController.rulerFontSize}
									oninput={(e) => drawingController.setRulerFontSize(+(e.target as HTMLInputElement).value)}
								/>
								<input
									type="number"
									min="7"
									max="14"
									step="1"
									class="input input-xs grid-popup-number w-16 text-right"
									value={drawingController.rulerFontSize}
									oninput={(e) => drawingController.setRulerFontSize(+(e.target as HTMLInputElement).value)}
								/>
							</label>

							<label class="flex items-center gap-1 mb-2">
								<span class="text-[11px] opacity-80 w-28 shrink-0">Cursor label font size</span>
								<input
									type="range"
									class="flex-1 min-w-0 rules-popup-slider"
									style={`--pct:${Math.max(0, Math.min(100, ((drawingController.rulerCursorFontSize - 10) / 26) * 100))}%`}
									min="10"
									max="36"
									step="1"
									value={drawingController.rulerCursorFontSize}
									oninput={(e) => drawingController.setRulerCursorFontSize(+(e.target as HTMLInputElement).value)}
								/>
								<input
									type="number"
									min="10"
									max="36"
									step="1"
									class="input input-xs grid-popup-number w-16 text-right"
									value={drawingController.rulerCursorFontSize}
									oninput={(e) => drawingController.setRulerCursorFontSize(+(e.target as HTMLInputElement).value)}
								/>
							</label>

							<label class="flex items-center justify-between mb-2">
								<span>Background color</span>
								<button
									bind:this={rulesBgColorBtnEl}
									type="button"
									class="w-6 h-6 rounded-full border border-base-content/25"
									style={`background:${drawingController.rulerBgColor};`}
									title="Pick ruler background color"
									onclick={() => openRulesColorPalette('bg')}
								></button>
							</label>

							<div class="mb-2 rounded border border-base-content/10 p-2 space-y-2">
								<div class="flex items-center justify-between">
									<span>Show cursor guides</span>
									<input
										type="checkbox"
										class="toggle toggle-xs toggle-info"
										checked={drawingController.rulerCursorGuidesVisible}
										onchange={() => drawingController.toggleRulerCursorGuides()}
									/>
								</div>
								<label class="flex items-center justify-between gap-2">
									<span class="w-5 shrink-0">W</span>
									<div class="flex items-center gap-1">
										<input
											type="number"
											min="0"
											max="1"
											step="1"
											class="input input-xs grid-popup-number w-[2.75rem] text-right"
											value={drawingController.rulerCursorGuideWidth}
											oninput={(e) => drawingController.setRulerCursorGuideWidth(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
										<select
											class="select select-xs grid-popup-select w-20 font-mono"
											value={drawingController.rulerCursorGuideType}
											onchange={(e) => drawingController.setRulerCursorGuideType((e.target as HTMLSelectElement).value as 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom')}
										>
											<option value="solid">──────</option>
											<option value="dashed">— — —</option>
											<option value="dash-dot">— · — ·</option>
											<option value="dotted">······</option>
											<option value="center">—— · ——</option>
											<option value="phantom">—— · · ——</option>
										</select>
										<button
											bind:this={rulesGuidesColorBtnEl}
											type="button"
											class="w-6 h-6 rounded-full border border-base-content/25"
											style={`background:${drawingController.rulerCursorGuideColor};`}
											title="Pick cursor guides color"
											onclick={() => openRulesColorPalette('guides')}
										></button>
										<span class="opacity-70" title="Opacity">Op:</span>
										<input
											type="number"
											min="0"
											max="100"
											step="1"
											class="input input-xs grid-popup-number w-[3rem] text-right"
											value={drawingController.rulerCursorGuideOpacity}
											oninput={(e) => drawingController.setRulerCursorGuideOpacity(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">%</span>
									</div>
								</label>

								<div class="flex items-center justify-between gap-2">
									<span class="w-16 shrink-0">Guide V</span>
									<div class="flex items-center gap-2">
										<span class="text-[11px] opacity-75">Toggle Guides visibility</span>
										<input
											type="checkbox"
											class="toggle toggle-xs toggle-info"
											disabled={drawingController.guides.length === 0}
											checked={drawingController.guidesVisible}
											onchange={() => drawingController.toggleGuidesVisibility()}
											title="Toggle guides visibility only (Ctrl/Cmd+;). Guides are kept, not deleted."
										/>
										<span class="text-[11px] opacity-70 min-w-[2.2rem] text-right">{drawingController.guidesVisible ? 'on' : 'off'}</span>
									</div>
								</div>
							</div>

							<label class="flex items-center justify-between mb-2 gap-2">
								<span>Scale</span>
								<select
									class="select select-xs grid-popup-select w-28"
									value={selectedScalePresetValue()}
									onchange={(e) => onScalePresetChange((e.target as HTMLSelectElement).value)}
								>
									<option value="1">1:1</option>
									<option value="25">1:25</option>
									<option value="50">1:50</option>
									<option value="100">1:100</option>
									<option value="200">1:200</option>
									<option value="custom">Custom</option>
								</select>
							</label>

							{#if selectedScalePresetValue() === 'custom'}
								<label class="flex items-center justify-between mb-2 gap-2">
									<span>1 px =</span>
									<input
										type="number"
										min="0.001"
										step="0.1"
										class="input input-xs grid-popup-number w-20 text-right"
										value={drawingController.rulerScaleFactor}
										oninput={(e) => {
											const v = +(e.target as HTMLInputElement).value;
											if (v > 0) {
												drawingController.setRulerMode('scale');
												drawingController.setRulerScaleFactor(v);
											}
										}}
									/>
								</label>
							{/if}

							<label class="flex items-center justify-between mb-2 gap-2">
								<span>Units</span>
								<select
									class="select select-xs grid-popup-select w-28"
									value={drawingController.rulerUnit}
									onchange={(e) => drawingController.setRulerUnit((e.target as HTMLSelectElement).value as 'px' | 'in' | 'mm' | 'ft' | 'cm' | 'yard' | 'm')}
								>
									<option value="px">px</option>
									<option value="in">inch</option>
									<option value="mm">mm</option>
									<option value="ft">ft</option>
									<option value="cm">cm</option>
									<option value="yard">yard</option>
									<option value="m">m</option>
								</select>
							</label>

							<div class="text-[10px] opacity-65 mt-2 border-t border-base-content/10 pt-2 leading-tight">
								Photos/images: use <span class="font-semibold">1:1</span>.<br />
								Floor plan/CAD: use <span class="font-semibold">1:25</span>, <span class="font-semibold">1:50</span>, <span class="font-semibold">1:100</span>, or <span class="font-semibold">1:200</span>.
							</div>
						</div>
					{/if}
				</div>

				<!-- Grid toggle + settings -->
				<div class="relative grid" bind:this={gridMenuAnchorEl}>
					<button
						class="btn btn-xs rounded-sm px-1.5 {drawingController.isUserGridOn ? 'btn-ghost ring-1 ring-info text-info' : 'btn-ghost'}"
						onclick={() => drawingController.toggleGrid()}
						oncontextmenu={(e) => { e.preventDefault(); toggleGridMenu(); }}
						title="Grid + (G). Right-click for grid settings."
						aria-label="Grid"
					>
						<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="1"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/></svg>
					</button>
					<!-- small triangle to open settings -->
					<div
						role="button"
						tabindex="0"
						class="absolute -right-0.5 bottom-0 w-4 h-4 flex items-center justify-center cursor-pointer outline-none focus:outline-none"
						onclick={(e: MouseEvent) => { e.stopPropagation(); toggleGridMenu(); }}
						onkeydown={(e) => { if (e.key === 'Enter') { toggleGridMenu(); } }}
					>
						<svg class="w-2 h-2 opacity-60" viewBox="0 0 8 8"><polygon points="1,2 7,2 4,6" fill="currentColor"/></svg>
					</div>

					{#if gridMenuOpen}
						<!-- Backdrop to close on outside click -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<div class="fixed inset-0 z-[54]" onclick={() => closeGridMenu()} oncontextmenu={(e) => { e.preventDefault(); closeGridMenu(); }}></div>

						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div
							bind:this={gridMenuEl}
							class="fixed z-[55] bg-base-200/95 backdrop-blur rounded-lg shadow-xl p-3 min-w-[200px] text-xs"
							style={`left:${gridMenuAnchorRect?.left ?? 0}px; top:${gridMenuAnchorRect?.top ?? 0}px; transform: translate(${gridMenuOffsetX}px, ${gridMenuOffsetY}px);`}
							onpointerdown={(e: PointerEvent) => e.stopPropagation()}
						>
							<div
								class="flex items-center justify-between mb-2 text-base-content/80 cursor-move select-none"
								onpointerdown={onGridMenuHeaderPointerDown}
							>
								<div class="flex items-center justify-between w-44">
									<div class="flex items-center gap-2" data-grid-header-control="1">
										<div class="font-semibold">Grid Settings</div>
										<span class="whitespace-nowrap text-left">Show Grid</span>
									</div>
									<div class="flex justify-start" data-grid-header-control="1">
										<input
											bind:this={gridFirstControlEl}
											type="checkbox"
											class="toggle toggle-xs toggle-info"
											data-grid-header-control="1"
											checked={drawingController.isUserGridOn}
											onchange={() => drawingController.toggleGrid()}
										/>
									</div>
								</div>
								<button
									class="btn btn-ghost btn-xs btn-circle"
									data-grid-header-control="1"
									title="Close"
									aria-label="Close grid settings"
									onclick={(e: MouseEvent) => { e.stopPropagation(); closeGridMenu(); }}
								>✕</button>
							</div>

							<div class="flex items-center justify-between mb-2 gap-3">
								<div class="flex items-center justify-between w-44">
									<div class="whitespace-nowrap text-left">Show minor grid</div>
									<div class="flex justify-start">
										<input
											type="checkbox"
											class="toggle toggle-xs toggle-info"
											checked={drawingController.gridShowMinor}
											onchange={() => drawingController.toggleGridMinor()}
										/>
									</div>
								</div>
								<div class="flex items-center gap-1 justify-end flex-1">
									<span>Grid cell size (px)</span>
									<input
										type="number"
										min="5"
										max="500"
										step="5"
										class="input input-xs grid-popup-number w-16 text-right"
										value={drawingController.gridSize}
										oninput={(e) => drawingController.setGridSize(+(e.target as HTMLInputElement).value)}
									/>
								</div>
							</div>

							<label class="flex items-center justify-between mb-2">
								<span>Major lines every minor cells</span>
								<input type="number" min="1" max="20" step="1"
									class="input input-xs grid-popup-number w-16 text-right"
									value={drawingController.gridMajorEvery}
									oninput={(e) => drawingController.setGridMajorEvery(+(e.target as HTMLInputElement).value)}
								/>
							</label>

							<div class="mb-2 rounded border border-base-content/10 p-2 space-y-2">
								<label class="flex items-center justify-between gap-2">
									<span class="w-16 shrink-0">Minor line</span>
									<div class="flex items-center gap-1">
										<span class="opacity-70" title="Width">W:</span>
										<input
											type="number"
											min="0"
											max="10"
											step="1"
											class="input input-xs grid-popup-number w-[2.75rem] text-right"
											value={drawingController.gridMinorLineWidth}
											oninput={(e) => drawingController.setGridMinorLineWidth(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
										<select
											class="select select-xs grid-popup-select w-20 font-mono"
											value={drawingController.gridMinorLineType}
											onchange={(e) => drawingController.setGridMinorLineType((e.target as HTMLSelectElement).value as 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom')}
										>
											<option value="solid">──────</option>
											<option value="dashed">— — —</option>
											<option value="dash-dot">— · — ·</option>
											<option value="dotted">······</option>
											<option value="center">—— · ——</option>
											<option value="phantom">—— · · ——</option>
										</select>
										<button
											bind:this={gridMinorColorBtnEl}
											type="button"
											class="w-6 h-6 rounded-full border border-base-content/25"
											style={`background:${drawingController.gridMinorColor};`}
											title="Pick minor line color"
											onclick={() => openGridColorPalette('minor')}
										></button>
										<span class="opacity-70" title="Opacity">Op:</span>
										<input
											type="number"
											min="0"
											max="100"
											step="1"
											class="input input-xs grid-popup-number w-[3rem] text-right"
											value={drawingController.gridMinorOpacity}
											oninput={(e) => drawingController.setGridMinorOpacity(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">%</span>
									</div>
								</label>

								<label class="flex items-center justify-between gap-2">
									<span class="w-16 shrink-0">Major line</span>
									<div class="flex items-center gap-1">
										<span class="opacity-70" title="Width">W:</span>
										<input
											type="number"
											min="0"
											max="10"
											step="1"
											class="input input-xs grid-popup-number w-[2.75rem] text-right"
											value={drawingController.gridMajorLineWidth}
											oninput={(e) => drawingController.setGridMajorLineWidth(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
										<select
											class="select select-xs grid-popup-select w-20 font-mono"
											value={drawingController.gridMajorLineType}
											onchange={(e) => drawingController.setGridMajorLineType((e.target as HTMLSelectElement).value as 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom')}
										>
											<option value="solid">──────</option>
											<option value="dashed">— — —</option>
											<option value="dash-dot">— · — ·</option>
											<option value="dotted">······</option>
											<option value="center">—— · ——</option>
											<option value="phantom">—— · · ——</option>
										</select>
										<button
											bind:this={gridMajorColorBtnEl}
											type="button"
											class="w-6 h-6 rounded-full border border-base-content/25"
											style={`background:${drawingController.gridMajorColor};`}
											title="Pick major line color"
											onclick={() => openGridColorPalette('major')}
										></button>
										<span class="opacity-70" title="Opacity">Op:</span>
										<input
											type="number"
											min="0"
											max="100"
											step="1"
											class="input input-xs grid-popup-number w-[3rem] text-right"
											value={drawingController.gridMajorOpacity}
											oninput={(e) => drawingController.setGridMajorOpacity(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">%</span>
									</div>
								</label>

								<label class="flex items-center justify-between gap-2">
									<span class="w-16 shrink-0">Central lines</span>
									<div class="flex items-center gap-1">
										<span class="opacity-70" title="Width">W:</span>
										<input
											type="number"
											min="0"
											max="10"
											step="1"
											class="input input-xs grid-popup-number w-[2.75rem] text-right"
											value={drawingController.gridCenterLineWidth}
											oninput={(e) => drawingController.setGridCenterLineWidth(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
										<select
											class="select select-xs grid-popup-select w-20 font-mono"
											value={drawingController.gridCenterLineType}
											onchange={(e) => drawingController.setGridCenterLineType((e.target as HTMLSelectElement).value as 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom')}
										>
											<option value="solid">──────</option>
											<option value="dashed">— — —</option>
											<option value="dash-dot">— · — ·</option>
											<option value="dotted">······</option>
											<option value="center">—— · ——</option>
											<option value="phantom">—— · · ——</option>
										</select>
										<button
											bind:this={gridCenterColorBtnEl}
											type="button"
											class="w-6 h-6 rounded-full border border-base-content/25"
											style={`background:${drawingController.gridCenterLineColor};`}
											title="Pick central lines color"
											onclick={() => openGridColorPalette('center')}
										></button>
										<span class="opacity-70" title="Opacity">Op:</span>
										<input
											type="number"
											min="0"
											max="100"
											step="1"
											class="input input-xs grid-popup-number w-[3rem] text-right"
											value={drawingController.gridCenterLineOpacity}
											oninput={(e) => drawingController.setGridCenterLineOpacity(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">%</span>
									</div>
								</label>

								<label class="flex items-center justify-between gap-2">
									<span class="w-16 shrink-0">Guides</span>
									<div class="flex items-center gap-1">
										<span class="opacity-70" title="Width">W:</span>
										<input
											type="number"
											min="0"
											max="10"
											step="1"
											class="input input-xs grid-popup-number w-[2.75rem] text-right"
											value={drawingController.guidesLineWidth}
											oninput={(e) => drawingController.setGuidesLineWidth(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
										<select
											class="select select-xs grid-popup-select w-20 font-mono"
											value={drawingController.guidesLineType}
											onchange={(e) => drawingController.setGuidesLineType((e.target as HTMLSelectElement).value as 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom')}
										>
											<option value="solid">──────</option>
											<option value="dashed">— — —</option>
											<option value="dash-dot">— · — ·</option>
											<option value="dotted">······</option>
											<option value="center">—— · ——</option>
											<option value="phantom">—— · · ——</option>
										</select>
										<button
											bind:this={gridGuidesColorBtnEl}
											type="button"
											class="w-6 h-6 rounded-full border border-base-content/25"
											style={`background:${drawingController.guidesLineColor};`}
											title="Pick guides color"
											onclick={() => openGridColorPalette('guides')}
										></button>
										<span class="opacity-70" title="Opacity">Op:</span>
										<input
											type="number"
											min="0"
											max="100"
											step="1"
											class="input input-xs grid-popup-number w-[3rem] text-right"
											value={drawingController.guidesLineOpacity}
											oninput={(e) => drawingController.setGuidesLineOpacity(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">%</span>
									</div>
								</label>
							</div>

							<div class="mb-2 rounded border border-base-content/10 p-2 space-y-2">
								<div class="flex items-center justify-between gap-3">
									<div class="flex items-center justify-between w-40">
										<span class="whitespace-nowrap" title="Show temporary alignment guides to help line up edges, centers, and spacing.">Smart Guides</span>
										<input
											type="checkbox"
											class="toggle toggle-xs toggle-info"
											checked={drawingController.smartGuides.enabled}
											onchange={(e) => drawingController.setSmartGuidesEnabled((e.target as HTMLInputElement).checked)}
										/>
									</div>
									<div class="flex items-center gap-1 w-[6.5rem] justify-end">
										<span title="How close you must be to an edge or center before Smart Guides appear or snap.">Distance</span>
										<input
											type="number"
											min="0"
											max="99"
											step="1"
											class="input input-xs grid-popup-number w-12 text-right"
											disabled={!drawingController.smartGuides.enabled}
											value={drawingController.smartGuides.tolerancePx}
											oninput={(e) => drawingController.setSmartGuidesTolerancePx(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
									</div>
								</div>
								<div class="flex items-center justify-between gap-3">
									<div class="flex items-center justify-between w-40">
										<span class="whitespace-nowrap" title="Snap objects to the nearest grid line or grid point.">Snap to grid</span>
										<input
											type="checkbox"
											class="toggle toggle-xs toggle-info"
											checked={drawingController.gridSnapEnabled}
											onchange={() => drawingController.toggleGridSnap()}
										/>
									</div>
									<div class="flex items-center gap-1 w-[6.5rem] justify-end">
										<span class="opacity-70" title="How close you must be to the grid before snapping starts.">Distance</span>
										<input
											type="number"
											min="0"
											max="99"
											step="1"
											class="input input-xs grid-popup-number w-12 text-right"
											value={drawingController.gridSnapDistance}
											oninput={(e) => drawingController.setGridSnapDistance(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
									</div>
								</div>
								<div class="flex items-center justify-between gap-3">
									<div class="flex items-center justify-between w-40">
										<span class="whitespace-nowrap">Snap to guide</span>
										<input
											type="checkbox"
											class="toggle toggle-xs toggle-info"
											checked={drawingController.smartGuides.snapEnabled}
											onchange={(e) => drawingController.setSmartGuidesSnapEnabled((e.target as HTMLInputElement).checked)}
										/>
									</div>
									<div class="flex items-center gap-1 w-[6.5rem] justify-end">
										<span title="How close you must be to an edge or center before guide snapping starts.">Distance</span>
										<input
											type="number"
											min="0"
											max="99"
											step="1"
											class="input input-xs grid-popup-number w-12 text-right"
											value={drawingController.smartGuides.tolerancePx}
											oninput={(e) => drawingController.setSmartGuidesTolerancePx(+(e.target as HTMLInputElement).value)}
										/>
										<span class="opacity-60">px</span>
									</div>
								</div>
								<div class="text-[10px] opacity-65">Distance 0 = always snap when enabled.</div>
							</div>

							<div class="mt-2 pt-2 border-t border-base-content/10">
								<button
									class="btn btn-xs btn-ghost w-full justify-between"
									onclick={() => { gridAdvancedOpen = !gridAdvancedOpen; }}
								>
									<span>Advanced</span>
									<span class="opacity-70">{gridAdvancedOpen ? '▴' : '▾'}</span>
								</button>
								{#if gridAdvancedOpen}
									<div class="mt-2 space-y-2">
										<label class="flex items-center justify-between">
											<span>Grid Offset X (px)</span>
											<input
												type="number"
												min="-5000"
												max="5000"
												step="1"
												class="input input-xs grid-popup-number w-20 text-right"
												value={drawingController.gridOffsetX}
												oninput={(e) => drawingController.setGridOffset(+(e.target as HTMLInputElement).value, drawingController.gridOffsetY)}
											/>
										</label>
										<label class="flex items-center justify-between">
											<span>Grid Offset Y (px)</span>
											<input
												type="number"
												min="-5000"
												max="5000"
												step="1"
												class="input input-xs grid-popup-number w-20 text-right"
												value={drawingController.gridOffsetY}
												oninput={(e) => drawingController.setGridOffset(drawingController.gridOffsetX, +(e.target as HTMLInputElement).value)}
											/>
										</label>
										<label class="flex items-center justify-between">
											<span>Isometric Grid Type</span>
											<select
												class="select select-xs grid-popup-select w-28"
												value={drawingController.gridIsometricType}
												onchange={(e) => drawingController.setGridIsometricType((e.target as HTMLSelectElement).value as 'square' | 'trixels' | 'ramp-right' | 'ramp-left' | 'ramp-forward' | 'shards')}
											>
												<option value="square">Square</option>
												<option value="trixels">Trixels</option>
												<option value="ramp-right">Ramp Right</option>
												<option value="ramp-left">Ramp Left</option>
												<option value="ramp-forward">Ramp Forward</option>
												<option value="shards">Shards</option>
											</select>
										</label>
									</div>
								{/if}
							</div>

							{#if drawingController.guides.length > 0}
								<div class="mt-2 pt-2 border-t border-base-content/10">
									<button class="btn btn-xs btn-ghost w-full text-warning"
										onclick={() => drawingController.clearGuides()}
									>Clear guides ({drawingController.guides.length})</button>
								</div>
							{/if}
						</div>
					{/if}
				</div>
				<ColorMiniPalette
					title={gridColorTarget === 'minor' ? 'Minor grid color' : (gridColorTarget === 'major' ? 'Major grid color' : (gridColorTarget === 'center' ? 'Center lines color' : 'Guides color'))}
					storageKey="draw_grid_color_palette_v1"
					currentColor={(gridColorTarget === 'minor' ? drawingController.gridMinorColor : (gridColorTarget === 'major' ? drawingController.gridMajorColor : (gridColorTarget === 'center' ? drawingController.gridCenterLineColor : drawingController.guidesLineColor)))?.startsWith('#')
						? (gridColorTarget === 'minor' ? drawingController.gridMinorColor : (gridColorTarget === 'major' ? drawingController.gridMajorColor : (gridColorTarget === 'center' ? drawingController.gridCenterLineColor : drawingController.guidesLineColor)))
						: '#7f8799'}
					onchange={(c) => gridColorTarget === 'minor' ? drawingController.setGridMinorColor(c) : (gridColorTarget === 'major' ? drawingController.setGridMajorColor(c) : (gridColorTarget === 'center' ? drawingController.setGridCenterLineColor(c) : drawingController.setGuidesLineColor(c)))}
					allowTransparent={false}
					bind:open={gridColorPaletteOpen}
					anchorRect={gridColorAnchorRect}
					onclose={() => { gridColorPaletteOpen = false; }}
				/>
				<ColorMiniPalette
					title={rulesColorTarget === 'bg' ? 'Ruler background color' : 'Cursor guides color'}
					storageKey="draw_ruler_bg_color_palette_v1"
					currentColor={
						rulesColorTarget === 'bg'
							? (drawingController.rulerBgColor?.startsWith('#') ? drawingController.rulerBgColor : '#616161')
							: (drawingController.rulerCursorGuideColor?.startsWith('#') ? drawingController.rulerCursorGuideColor : '#00d4ff')
					}
					onchange={(c) => {
						if (rulesColorTarget === 'bg') drawingController.setRulerBgColor(c);
						else drawingController.setRulerCursorGuideColor(c);
					}}
					allowTransparent={false}
					bind:open={rulesColorPaletteOpen}
					anchorRect={rulesColorAnchorRect}
					onclose={() => { rulesColorPaletteOpen = false; }}
				/>
			{/if}

		{#if canDraw}
			<!-- 🔍 SEARCH: "draw mode toggle" - toolbar entry point for non-destructive drawing overlay -->
			<!-- Intent: Keep draw action available for both plain images and image-backed `.flsup` previews. -->
			<button
				class="btn btn-xs rounded-sm px-1.5 {drawMode ? 'btn-primary' : 'btn-ghost'}"
				onclick={onDrawToggle}
				title="Draw + (D)"
				aria-label="Draw"
			>
				✏️
			</button>

			{/if}

		<!-- ─── Delete ────────────────────────────────────────────────── -->
		<button
			class="btn btn-xs btn-ghost rounded-sm px-1.5 disabled:opacity-40"
			onclick={onDelete}
			disabled={isDeleting}
			title="Delete (Del)"
			aria-label="Delete"
		>
			<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
				<polyline points="3 6 5 6 21 6"/>
				<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
				<path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
			</svg>
		</button>

		<button class="btn btn-xs" onclick={onReveal} title="Show in file manager">📁</button>

		<!-- ─── Close ─────────────────────────────────────────────────── -->
		<button class="btn btn-xs btn-circle btn-ghost" onclick={onClose} title="Close preview" aria-label="Close preview">✕</button>
	</div>
</div>

<!-- Resize popover — rendered outside the toolbar div so it can escape overflow:hidden -->
{#if kind === 'image' && showResize && url}
	<ResizePopover
		imagePath={path}
		{srcWidth}
		{srcHeight}
		srcFilesize={srcFilesize}
		srcDpi={srcDpi}
		onClose={() => (showResize = false)}
	/>
{/if}

<style>
	:global(.grid-popup-number) {
		border: none !important;
		box-shadow: none !important;
		background-color: var(--fallback-b1, oklch(var(--b1) / 1)) !important;
		color: var(--fallback-bc, oklch(var(--bc) / 1)) !important;
	}

	:global(.grid-popup-number::-webkit-outer-spin-button),
	:global(.grid-popup-number::-webkit-inner-spin-button) {
		margin: 0;
		position: relative;
		right: -1px;
	}

	:global(.grid-popup-select) {
		border: none !important;
		box-shadow: none !important;
		background-color: var(--fallback-b1, oklch(var(--b1) / 1)) !important;
		color: var(--fallback-bc, oklch(var(--bc) / 1)) !important;
	}

	:global(.rules-popup-slider[type='range']) {
		height: 14px;
		appearance: none;
		-webkit-appearance: none;
		--thumb-size: 11px;
		--track-h: 3px;
		--clr: #1e90e6;
		--bg: #dfe6eb;
		background: linear-gradient(90deg,
			var(--clr) 0%, var(--clr) var(--pct),
			var(--bg) var(--pct), var(--bg) 100%)
			no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
		border-radius: 9999px;
	}

	:global(.rules-popup-slider[type='range']::-webkit-slider-runnable-track) {
		height: var(--track-h);
		border-radius: 9999px;
		background: transparent;
	}

	:global(.rules-popup-slider[type='range']::-webkit-slider-thumb) {
		appearance: none;
		-webkit-appearance: none;
		width: var(--thumb-size);
		height: var(--thumb-size);
		border-radius: 9999px;
		background: var(--clr);
		border: none;
		box-shadow: none;
		margin-top: -4px;
	}

	:global(.rules-popup-slider[type='range']::-moz-range-track) {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--bg);
	}

	:global(.rules-popup-slider[type='range']::-moz-range-progress) {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--clr);
	}

	:global(.rules-popup-slider[type='range']::-moz-range-thumb) {
		width: var(--thumb-size);
		height: var(--thumb-size);
		border-radius: 9999px;
		background: var(--clr);
		border: none;
		box-shadow: none;
	}
</style>
