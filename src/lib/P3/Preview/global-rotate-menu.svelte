<!--
  FILE: src/lib/P3/Preview/global-rotate-menu.svelte
  USED BY: Tab1Layout.svelte (mounted globally, outside all stacking contexts)
  PURPOSE: Floating draggable rotate/flip toolbar — global host per Dialog Pattern Rules.
  TRIGGER: rotateMenuStore.visible === true (set by preview-toolbar trigger button)
  CRITICAL:
   - Mounted at top level in Tab1Layout → escapes all overflow:hidden / stacking contexts
   - Drag bounds come from store.boundsEl (the preview panel), fallback to window viewport
   - position:fixed relative to real viewport (no ancestor transforms)
  ====================================================================
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { rotateMenuStore, closeRotateMenu } from './rotate-menu.store';

	// 🔍 SEARCH: "global rotate menu state" — subscribes to store
	let visible = $state(false);
	let pinned  = $state(false);
	let hasUndo = $state(false);
	let callbacks: typeof $rotateMenuStore.callbacks = $state(null);
	let boundsEl: HTMLElement | null = $state(null);
	let triggerRect: DOMRect | null = $state(null);

	const unsub = rotateMenuStore.subscribe((s) => {
		const wasVisible = visible;
		visible   = s.visible;
		pinned    = s.pinned;
		hasUndo   = s.hasUndo;
		callbacks = s.callbacks;
		boundsEl  = s.boundsEl;
		triggerRect = s.triggerRect;

		if (s.visible && !wasVisible) {
			// Just opened — place near trigger
			tbOrientation = 'h';
			placeNearTrigger();
		}
	});

	onDestroy(unsub);

	// Floating toolbar position (viewport coordinates, position:fixed)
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

	// Geometry constants
	const BTN = 28;
	const GAP = 4;
	const PAD = 6;
	const MARGIN = 4;
	const LEFT_ENTER   = 48;    // pointer within 48px of left edge → vertical
	const LEFT_EXIT    = 100;   // pointer past 100px from left → horizontal
	const RIGHT_OVFLOW = 0.7;   // 70% toolbar overflows right edge → vertical
	const RIGHT_EXIT   = 200;   // pointer 200px inside from right → horizontal
	const BUTTON_COUNT = 9;

	function dims(o: Orient) {
		if (o === 'h') {
			return { w: PAD * 2 + BUTTON_COUNT * BTN + (BUTTON_COUNT - 1) * GAP, h: PAD * 2 + BTN };
		}
		return { w: PAD * 2 + BTN, h: PAD * 2 + BUTTON_COUNT * BTN + (BUTTON_COUNT - 1) * GAP };
	}

	// 🔍 SEARCH: "bounds rect global" — resolves drag boundary to preview panel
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
		if (!triggerRect) return;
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
		closeRotateMenu();
		dragging = false;
	}

	// ── Close timer (hover-close) ─────────────────────────────────────
	let closeTimer: ReturnType<typeof setTimeout> | null = null;
	function startClose() {
		if (pinned || dragging) return;
		closeTimer = setTimeout(() => closeAll(), 150);
	}
	function cancelClose() {
		if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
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
			// toolbar ~200 px to the left for one frame (visible shake).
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
		cancelClose();

		const candidateLeft = e.clientX - dragOffX;
		const { o, side } = decideOrientation(e.clientX, candidateLeft);
		const justTransitioned = o !== tbOrientation;

		// Reset offsets on orientation change to prevent wrong-edge jump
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
		const snapped = tbOrientation === 'v' ? snapAndClamp(tbX, tbY, 'v', dockSide) : clampToBounds(tbX, tbY, 'h');
		tbX = snapped.x;
		tbY = snapped.y;

		e.preventDefault();
		e.stopPropagation();
	}

	// ── Global listeners ──────────────────────────────────────────────
	function onGlobalKeydown(e: KeyboardEvent) {
		if (!visible) return;
		if (e.key === 'Escape') closeAll();
	}

	function onGlobalPointerDown(e: PointerEvent) {
		if (!visible || dragging) return;
		const t = e.target as Node | null;
		const inside = toolbarEl && t && toolbarEl.contains(t);
		// Don't close when user interacts with the StraightenRuler (companion element)
		const companion = t && (t as HTMLElement).closest?.('[data-rotate-companion]');
		if (inside || companion) return;
		closeAll();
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

	onDestroy(() => { if (closeTimer) clearTimeout(closeTimer); });
</script>

{#if visible && callbacks}
	<!-- Global floating toolbar — mounted in Tab1Layout, no ancestor overflow/transform issues -->
	<div
		bind:this={toolbarEl}
		role="toolbar"
		aria-label="Transform tools"
		tabindex="-1"
		class="fixed rounded-box bg-base-100 shadow-lg border border-base-300 select-none"
		style="left:{tbX}px; top:{tbY}px; z-index:9999;"
		onpointermove={onToolbarPointerMove}
		onpointerup={onToolbarPointerUp}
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

			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" title="Rotate right (R)" onclick={callbacks.onRotateRight} aria-label="Rotate right">
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 1 1-9-9 9 9 0 0 1 6.364 2.636"/>
					<path stroke-linecap="round" stroke-linejoin="round" d="M21 3v6h-6"/>
				</svg>
			</button>

			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" title="Rotate left (L)" onclick={callbacks.onRotateLeft} aria-label="Rotate left">
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M3 12a9 9 0 1 0 9-9 9 9 0 0 0-6.364 2.636"/>
					<path stroke-linecap="round" stroke-linejoin="round" d="M3 3v6h6"/>
				</svg>
			</button>

			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" title="Rotate 180° (Shift+R)" onclick={callbacks.onRotate180} aria-label="Rotate 180 degrees">
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h5M20 20v-5h-5M5.07 15a8 8 0 1 0 .49-4.37"/>
				</svg>
			</button>

			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" title="Flip horizontally" onclick={callbacks.onFlipH} aria-label="Flip horizontally">
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M12 3v18M4 7l4 4-4 4M20 7l-4 4 4 4"/>
				</svg>
			</button>

			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" title="Flip vertically" onclick={callbacks.onFlipV} aria-label="Flip vertically">
				<svg class="w-4 h-4 rotate-90" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M12 3v18M4 7l4 4-4 4M20 7l-4 4 4 4"/>
				</svg>
			</button>

			<button class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0" title="Straighten…" onclick={callbacks.onStraighten} aria-label="Straighten">
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M3 12h18M3 6l3 6-3 6M21 6l-3 6 3 6"/>
				</svg>
			</button>

			<button
				class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0"
				class:text-error={hasUndo}
				class:opacity-40={!hasUndo}
				title={hasUndo ? 'Revert to original' : 'Revert to original (not available yet)'}
				aria-label="Revert to original"
				disabled={!hasUndo}
				onclick={() => hasUndo && callbacks?.onRevert()}
			>
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path stroke-linecap="round" stroke-linejoin="round" d="M9 14l-5-5 5-5M4 9h11a5 5 0 1 1 0 10H4"/>
				</svg>
			</button>

			<!-- Close -->
			<button
				class="btn btn-ghost btn-xs w-7 h-7 min-h-7 p-0 opacity-60 hover:opacity-100"
				title="Close toolbar"
				aria-label="Close toolbar"
				onclick={() => closeAll()}
			>
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
				</svg>
			</button>
		</div>
	</div>
{/if}
