<!--
  FILE: src/lib/P3/Preview/global-crop-toolbar.svelte
  USED BY: Tab1Layout.svelte (mounted globally, outside all stacking contexts)
  PURPOSE: Floating draggable crop toolbar — global host per Dialog Pattern Rules.
  TRIGGER: cropToolbarStore.visible === true (set by P3-preview when cropMode=true)
  CRITICAL:
   - Mounted at top level in Tab1Layout → escapes all overflow:hidden / stacking contexts
   - Drag bounds come from store.boundsEl (the preview panel), fallback to window viewport
   - position:fixed relative to real viewport (no ancestor transforms)
   - aspectRatio & hasSelection synced via store with crop-overlay.svelte
  ====================================================================
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { cropToolbarStore, closeCropToolbar, setCropAspectRatio, type AspectRatio } from './crop-toolbar.store';

	// ── Store subscription ────────────────────────────────────────────
	let visible      = $state(false);
	let aspectRatio: AspectRatio = $state('free');
	let hasSelection  = $state(false);
	let applied       = $state(false);
	let callbacks: typeof $cropToolbarStore.callbacks = $state(null);
	let boundsEl: HTMLElement | null = $state(null);
	let triggerRect: DOMRect | null = $state(null);

	const unsub = cropToolbarStore.subscribe((s) => {
		const wasVisible = visible;
		const wasApplied = applied;
		visible      = s.visible;
		aspectRatio  = s.aspectRatio;
		hasSelection = s.hasSelection;
		applied      = s.applied;
		callbacks    = s.callbacks;
		boundsEl     = s.boundsEl;
		triggerRect  = s.triggerRect;

		if (s.visible && !wasVisible) {
			tbOrientation = 'h';
			placeNearTrigger();
		}
	});

	onDestroy(unsub);

	// ── Toolbar position (viewport coordinates, position:fixed) ───────
	let tbX = $state(0);
	let tbY = $state(0);

	type Orient = 'h' | 'v';
	let tbOrientation: Orient = $state('h');
	let dockSide: 'left' | 'right' = $state('right');

	// Drag state
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;

	let toolbarEl: HTMLDivElement | null = $state(null);

	// ── Aspect ratio options ──────────────────────────────────────────
	const AR_OPTIONS: { key: AspectRatio; label: string; tip: string }[] = [
		{ key: 'free',     label: 'Free',   tip: 'No aspect ratio lock.' },
		{ key: 'original', label: 'Orig',   tip: 'Keeps the image\u2019s original aspect ratio.' },
		{ key: '1:1',      label: '1:1',    tip: 'Square' },
		{ key: '2:1',      label: '2:1',    tip: 'Twitter/X' },
		{ key: '4:5',      label: '4:5',    tip: 'Instagram portrait' },
		{ key: '2:3',      label: '2:3',    tip: 'Pinterest' },
		{ key: '3:2',      label: '3:2',    tip: 'DSLR / 35mm photo' },
		{ key: '4:3',      label: '4:3',    tip: 'Classic compact cameras' },
		{ key: '16:9',     label: '16:9',   tip: 'Most monitors / TV / video' },
		{ key: '9:16',     label: '9:16',   tip: 'Stories / Reels / TikTok' },
	];

	// ── Geometry constants ────────────────────────────────────────────
	const BTN = 28;
	const GAP = 4;
	const PAD = 6;
	const MARGIN = 4;
	const LEFT_ENTER   = 48;    // pointer within 48px of left edge → vertical
	const LEFT_EXIT    = 100;   // pointer past 100px from left → horizontal
	const RIGHT_OVFLOW = 0.7;   // 70% toolbar overflows right edge → vertical
	const RIGHT_EXIT   = 200;   // pointer 200px inside from right → horizontal
	// grip(1) + AR buttons(10) + sep(0.25) + clear(1) + apply(1) + cancel/undo(1) = ~14.25 slots
	const BUTTON_COUNT = 15;

	function dims(o: Orient) {
		if (o === 'h') {
			return { w: PAD * 2 + BUTTON_COUNT * BTN + (BUTTON_COUNT - 1) * GAP, h: PAD * 2 + BTN };
		}
		return { w: PAD * 2 + BTN, h: PAD * 2 + BUTTON_COUNT * BTN + (BUTTON_COUNT - 1) * GAP };
	}

	function getBoundsRect() {
		if (boundsEl) {
			const r = boundsEl.getBoundingClientRect();
			if (r.width > 0 && r.height > 0) return r;
		}
		return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, width: window.innerWidth, height: window.innerHeight } as DOMRect;
	}

	function clamp(n: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, n)); }

	function clampToBounds(x: number, y: number, o: Orient) {
		const b = getBoundsRect();
		const d = dims(o);
		return {
			x: clamp(x, b.left + MARGIN, b.right - d.w - MARGIN),
			y: clamp(y, b.top + MARGIN, b.bottom - d.h - MARGIN),
		};
	}

	function placeNearTrigger() {
		if (!triggerRect) {
			// Centre in bounds
			const b = getBoundsRect();
			const d = dims('h');
			tbX = b.left + (b.width - d.w) / 2;
			tbY = b.top + 8;
			return;
		}
		const b = getBoundsRect();
		const d = dims('h');
		let x = triggerRect.right - d.w;
		let y = triggerRect.bottom + 6;
		({ x, y } = clampToBounds(x, y, 'h'));
		tbX = x;
		tbY = y;
		const mid = b.left + b.width / 2;
		dockSide = triggerRect.left < mid ? 'left' : 'right';
	}

	function closeAll() {
		closeCropToolbar();
		dragging = false;
	}

	// ── Orientation / snap ────────────────────────────────────────────
	function decideOrientation(pointerX: number, candidateLeft?: number): { o: Orient; side: 'left' | 'right' } {
		const b = getBoundsRect();
		const dh = dims('h');
		const tbLeft = (candidateLeft ?? pointerX) - b.left;
		const tbRight = tbLeft + dh.w;
		const px = pointerX - b.left;  // pointer relative to bounds left
		const canFitH = b.width >= dh.w + MARGIN * 2;
		const nearSide: 'left' | 'right' = px < b.width / 2 ? 'left' : 'right';
		if (!canFitH) return { o: 'v', side: nearSide };

		if (tbOrientation === 'h') {
			// LEFT: pointer near left edge → vertical
			if (px <= LEFT_ENTER) return { o: 'v', side: 'left' };
			// RIGHT: 70% of toolbar overflows right edge → vertical
			const overflowRight = tbRight - b.width;
			if (overflowRight >= RIGHT_OVFLOW * dh.w) return { o: 'v', side: 'right' };
			return { o: 'h', side: dockSide };
		}
		// Currently vertical — exit to horizontal (side-specific)
		if (dockSide === 'left'  && px >= LEFT_EXIT  && canFitH) return { o: 'h', side: 'left' };
		if (dockSide === 'right' && px <= b.width - RIGHT_EXIT && canFitH) return { o: 'h', side: 'right' };
		return { o: 'v', side: dockSide };
	}

	function snapAndClamp(x: number, y: number, o: Orient, side: 'left' | 'right', justTransitioned = false) {
		const b = getBoundsRect();
		if (o === 'v') {
			const d = dims('v');
			// During orientation switch the DOM still shows old layout —
			// measured rect would return the *horizontal* width, placing the
			// toolbar hundreds of px to the left for one frame (visible shake).
			// Use computed dims on the transition frame; measured on subsequent.
			const measured = (!justTransitioned && toolbarEl) ? toolbarEl.getBoundingClientRect() : null;
			const tw = measured ? measured.width  : d.w;
			const th = measured ? measured.height : d.h;
			const sx = side === 'left' ? b.left + MARGIN : b.right - tw - MARGIN;
			return { x: sx, y: clamp(y, b.top + MARGIN, b.bottom - th - MARGIN) };
		}
		return clampToBounds(x, y, 'h');
	}

	// ── Drag handlers ─────────────────────────────────────────────────
	function onGripPointerDown(e: PointerEvent) {
		if (!visible || !toolbarEl) return;
		dragging = true;
		const tr = toolbarEl.getBoundingClientRect();
		dragOffX = e.clientX - tr.left;
		dragOffY = e.clientY - tr.top;
		toolbarEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function onToolbarPointerMove(e: PointerEvent) {
		if (!dragging) return;

		const candidateLeft = e.clientX - dragOffX;
		const { o, side } = decideOrientation(e.clientX, candidateLeft);
		const justTransitioned = o !== tbOrientation;

		if (justTransitioned && toolbarEl) {
			const b = getBoundsRect();
			const d = dims(o);
			if (o === 'h') {
				// Switching v→h: position toolbar based on which side it was docked.
				if (dockSide === 'right') {
					// Right side: 65% overflow (35% visible) to stay below 70% entry threshold
					const targetLeft = b.right - d.w * 0.35;
					dragOffX = e.clientX - targetLeft;
				} else {
					// Left side: flush with left edge (fully visible) —
					// left entry is pointer-based (48px), no overflow concern.
					const targetLeft = b.left;
					dragOffX = e.clientX - targetLeft;
				}
			}
			// h→v: do NOT touch dragOffX — snapAndClamp docks to edge regardless.
			// Preserving the original offset prevents candidateLeft from jumping
			// back inside on the next frame (which would trigger v→h = bounce).
			dragOffY = Math.min(dragOffY, d.h / 2);
		}

		const nx = e.clientX - dragOffX;
		const ny = e.clientY - dragOffY;
		tbOrientation = o;
		dockSide = side;

		if (o === 'v') {
			const snapped = snapAndClamp(nx, ny, 'v', side, justTransitioned);
			tbX = snapped.x;
			tbY = snapped.y;
		} else {
			// Horizontal during drag: allow toolbar to go off-screen (no X clamp).
			// The 30% overflow rule triggers vertical before too much is hidden.
			const bRect = getBoundsRect();
			const dh = dims('h');
			tbX = nx;
			tbY = clamp(ny, bRect.top + MARGIN, bRect.bottom - dh.h - MARGIN);
		}

		e.preventDefault();
		e.stopPropagation();
	}

	function onToolbarPointerUp(e: PointerEvent) {
		if (!dragging) return;
		dragging = false;
		// On release, clamp back into bounds so no buttons are hidden
		const snapped = tbOrientation === 'v' ? snapAndClamp(tbX, tbY, 'v', dockSide) : clampToBounds(tbX, tbY, 'h');
		tbX = snapped.x;
		tbY = snapped.y;
		e.preventDefault();
		e.stopPropagation();
	}

	// ── Global listeners ──────────────────────────────────────────────
	function onGlobalPointerDown(e: PointerEvent) {
		if (!visible || dragging) return;
		const t = e.target as Node | null;
		if (toolbarEl && t && toolbarEl.contains(t)) return;
		// Don't close on clicks inside the crop overlay itself
		// (the overlay handles its own pointer events for selection)
	}

	function onGlobalKeydown(e: KeyboardEvent) {
		if (!visible) return;
		if (e.key === 'Escape') {
			callbacks?.onCancel();
		}
	}

	$effect(() => {
		if (!visible) return;
		window.addEventListener('keydown', onGlobalKeydown, true);
		window.addEventListener('pointerdown', onGlobalPointerDown, true);
		return () => {
			window.removeEventListener('keydown', onGlobalKeydown, true);
			window.removeEventListener('pointerdown', onGlobalPointerDown, true);
		};
	});

	onDestroy(() => {});
</script>

{#if visible && callbacks}
	<!-- Global floating crop toolbar — mounted in Tab1Layout, no ancestor overflow/transform issues -->
	<!-- svelte-ignore a11y_no_static_element_interactions a11y_interactive_supports_focus -->
	<div
		bind:this={toolbarEl}
		class="fixed rounded-box bg-base-100 shadow-lg border border-base-300 select-none"
		style="left:{tbX}px; top:{tbY}px; z-index:9999;"
		onpointermove={onToolbarPointerMove}
		onpointerup={onToolbarPointerUp}
		role="toolbar"
		aria-label="Crop controls"
		tabindex="-1"
	>
		<div
			class="p-1.5 flex gap-1"
			class:flex-row={tbOrientation === 'h'}
			class:items-center={tbOrientation === 'h'}
			class:flex-col={tbOrientation === 'v'}
			class:items-stretch={tbOrientation === 'v'}
		>
			<!-- Drag handle -->
			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0 cursor-move" title="Drag" aria-label="Drag toolbar"
				onpointerdown={onGripPointerDown}>
				<svg class="w-4 h-4 opacity-70" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
					<circle cx="8" cy="7" r="1.6"/><circle cx="16" cy="7" r="1.6"/>
					<circle cx="8" cy="12" r="1.6"/><circle cx="16" cy="12" r="1.6"/>
					<circle cx="8" cy="17" r="1.6"/><circle cx="16" cy="17" r="1.6"/>
				</svg>
			</button>

			<!-- Aspect ratio buttons -->
			{#each AR_OPTIONS as opt}
				<button
					class="btn btn-xs px-1.5 min-h-7 h-7 {aspectRatio === opt.key ? 'btn-primary' : 'btn-ghost'}"
					onclick={() => setCropAspectRatio(opt.key)}
					title={opt.tip}
				>{opt.label}</button>
			{/each}

			<!-- Separator -->
			<div class="{tbOrientation === 'v' ? 'h-px w-full' : 'w-px h-4'} bg-base-300"></div>

			<!-- Clear selection -->
			<button
				class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0"
				onclick={() => callbacks?.onClear()}
				title="Clear selection"
				aria-label="Clear selection"
			>
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
				</svg>
			</button>

			<!-- Apply -->
			<!-- 🔍 SEARCH: "crop apply enable" - keep Apply clickable and let overlay validate actual selection -->
			<!-- Intent: Avoid stuck disabled state when hasSelection store desyncs; overlay apply() still guards invalid rects. -->
			<button
				class="btn btn-xs px-1.5 min-h-7 h-7 {!applied ? 'btn-primary' : 'btn-ghost'} disabled:opacity-40"
				onclick={() => callbacks?.onApply()}
				disabled={applied}
				title="Apply crop (Enter)"
				aria-label="Apply crop"
			>Apply</button>

			<!-- Undo / Cancel -->
			{#if applied}
				<button
					class="btn btn-xs px-1.5 min-h-7 h-7 btn-ghost"
					onclick={() => callbacks?.onUndo?.()}
					title="Undo crop"
					aria-label="Undo crop"
				>↩ Undo</button>
			{:else}
				<button
					class="btn btn-xs btn-ghost px-1.5 min-h-7 h-7"
					onclick={() => callbacks?.onCancel()}
					title="Cancel crop (Esc)"
					aria-label="Cancel crop"
				>Cancel</button>
			{/if}
		</div>
	</div>
{/if}
