<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/color-mini-palette.svelte
USED BY: (future) pdf annotation toolbar / style popups
PURPOSE: Reusable draggable color mini-palette with presets, custom "My colors" row, and native picker.
TRIGGER: Opened by parent via `open` prop; emits color via `onchange` callback.
FUNCTIONS: open/close, drag, preset select, my-colors save/delete, native picker side-anchor
CRITICAL:
- Fully self-contained: own drag state, own localStorage persistence, own native picker anchor.
- Parent only needs to pass: title, storageKey, currentColor, allowTransparent, onchange, open, anchorRect.
====================================================================
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { pdf } from '$lib/settings/registry';

	// 🔍 SEARCH: "selection state" | "popup close guard" - keep transparent swatch as immutable first tile in row 1.
	// CRITICAL for next agent:
	// 1) First tile in first row must always be transparent (#00000000).
	// 2) This transparent tile must stay at position [row1,col1] across all palette contexts.
	// 3) do-not-break rule: never fallback this slot to opaque black.
	const FIRST_ROW_TRANSPARENT = '#00000000' as const;
	const STD_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6'] as const;
	const GRAY_COLORS = ['#FFFFFF', '#DDE1E6', '#B0B7C3', '#7A8494', '#4B5563', '#000000'] as const;
	const MY_COLOR_SLOTS = 7;
	const DEFAULT_MY_COLORS = ['#F5F5F5', '#E5E5E5', '#D4D4D4', '#A3A3A3', '#737373', '#525252', '#262626'] as const;

	interface Props {
		/** Palette header title */
		title?: string;
		/** localStorage key for "My colors" persistence */
		storageKey?: string;
		/** Current active color (hex) */
		currentColor?: string;
		/** Show transparent swatch in first row */
		allowTransparent?: boolean;
		/** Called when user picks a color */
		onchange: (color: string) => void;
		/** Controls visibility */
		open: boolean;
		/** Anchor rect (from trigger button getBoundingClientRect) for initial position */
		anchorRect?: { left: number; bottom: number } | null;
		/** Called when palette closes itself */
		onclose: () => void;
		/** Override z-index (default 70, use 1000+ for modals) */
		zIndex?: number;
		/** Whether Escape should close the palette */
		closeOnEscape?: boolean;
	}

	let {
		title = 'Colors',
		storageKey = '',
		currentColor = '#000000',
		allowTransparent = false,
		onchange,
		open = $bindable(false),
		anchorRect = null,
		onclose,
		zIndex = 70,
		closeOnEscape = true
	}: Props = $props();

	let paletteEl: HTMLDivElement | null = $state(null);
	let portalHost: HTMLDivElement | null = $state(null);
	let pickerEl: HTMLInputElement | null = $state(null);
	let posX = $state(0);
	let posY = $state(0);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;

	let nativeAnchorX = $state(0);
	let nativeAnchorY = $state(0);
	let nativePickerActive = $state(false);

	let myColors = $state<string[]>([...DEFAULT_MY_COLORS]);
	let myColorsLoaded = false;
	let selectedIdx = $state<number | null>(null);

	function clamp(n: number, lo: number, hi: number): number {
		return Math.max(lo, Math.min(hi, n));
	}

	function clampToViewport(nx: number, ny: number): { x: number; y: number } {
		const w = paletteEl?.getBoundingClientRect().width ?? 184;
		const h = paletteEl?.getBoundingClientRect().height ?? 176;
		const m = 6;
		return { x: clamp(nx, m, window.innerWidth - w - m), y: clamp(ny, m, window.innerHeight - h - m) };
	}

	function ensurePortal(): void {
		if (!portalHost) {
			portalHost = document.createElement('div');
			portalHost.style.position = 'fixed';
			portalHost.style.left = '0';
			portalHost.style.top = '0';
			portalHost.style.zIndex = String(zIndex);
			document.body.appendChild(portalHost);
		}
		if (paletteEl && portalHost && paletteEl.parentElement !== portalHost) {
			portalHost.appendChild(paletteEl);
		}
	}

	onDestroy(() => {
		if (portalHost?.parentNode) portalHost.parentNode.removeChild(portalHost);
		portalHost = null;
	});

	// Load my colors from pdf module settings once
	$effect(() => {
		if (myColorsLoaded) return;
		myColorsLoaded = true;
		if (!storageKey) return;
		void pdf.loadSettings().then((file) => {
			const map = (file.v2ColorPalettes as Record<string, string[]>) ?? {};
			const saved = map?.[storageKey];
			if (Array.isArray(saved) && saved.length > 0) {
				myColors = saved.filter((c) => typeof c === 'string').slice(0, MY_COLOR_SLOTS);
			}
		}).catch(() => { myColors = [...DEFAULT_MY_COLORS]; });
	});


	// Position when opening
	$effect(() => {
		if (!open) {
			selectedIdx = null;
			return;
		}
		ensurePortal();
		if (anchorRect) {
			const next = clampToViewport(anchorRect.left - 2, anchorRect.bottom + 4);
			posX = next.x;
			posY = next.y;
		}
	});

	$effect(() => {
		if (!portalHost) return;
		portalHost.style.zIndex = String(zIndex);
	});

	// Click-outside to close
	$effect(() => {
		if (!open) return;
		function onPointerDown(e: PointerEvent): void {
			const t = e.target as Node | null;
			if (!t || paletteEl?.contains(t)) return;
			onclose();
		}
		window.addEventListener('pointerdown', onPointerDown, true);
		return () => window.removeEventListener('pointerdown', onPointerDown, true);
	});

	// 🔍 SEARCH: "color mini palette esc close" | "popup close guard" - allow parent callers to opt out of palette closing on Escape.
	// CRITICAL for next agent:
	// 1) `closeOnEscape=false` must still consume Escape so parent popup/global shortcuts do not fire.
	// 2) Delete-to-remove-my-color behavior stays unchanged.
	// 3) do-not-break rule: default palette behavior still closes on Escape for every existing caller unless explicitly overridden.
	// Keyboard: Delete removes my color, Esc closes
	$effect(() => {
		if (!open) return;
		function onKey(e: KeyboardEvent): void {
			if (e.key === 'Delete' && selectedIdx != null) {
				deleteMyColor();
				e.stopImmediatePropagation();
				e.preventDefault();
				return;
			}
			if (e.key === 'Escape') {
				if (closeOnEscape) onclose();
				e.stopImmediatePropagation();
				e.preventDefault();
			}
		}
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	function saveMyColors(): void {
		if (!storageKey) return;
		const key = storageKey;
		void pdf.loadSettings().then((file) => {
			const map = (file.v2ColorPalettes as Record<string, string[]>) ?? {};
			void pdf.saveSettings({ v2ColorPalettes: { ...map, [key]: myColors.slice(0, MY_COLOR_SLOTS) } });
		}).catch(() => { /* ignore */ });
	}

	function addCurrentToMyColors(): void {
		const color = currentColor.length >= 7 ? currentColor.slice(0, 7) : '#000000';
		myColors = [color, ...myColors.filter((c) => c !== color)].slice(0, MY_COLOR_SLOTS);
		saveMyColors();
	}

	function deleteMyColor(): void {
		if (selectedIdx == null) return;
		const next = [...myColors];
		next[selectedIdx] = '';
		myColors = next;
		saveMyColors();
	}

	let moreBtnEl: HTMLButtonElement | null = $state(null);

	function openNativePicker(): void {
		if (!paletteEl) return;
		const paletteRect = paletteEl.getBoundingClientRect();
		if (!paletteRect.width) return;
		const gapRight = window.innerWidth - paletteRect.right;
		const gapBottom = window.innerHeight - paletteRect.bottom;
		// X: if <350px gap to right edge → left side; otherwise right side
		nativeAnchorX =
			gapRight < 350
				? clamp(paletteRect.left - 4, 0, window.innerWidth - 4)
				: clamp(paletteRect.right, 0, window.innerWidth - 4);
		// Y: if not enough room below, push anchor up so OS dialog fits on screen (~450px tall)
		nativeAnchorY =
			gapBottom < 350
				? clamp(window.innerHeight - 450, 4, window.innerHeight - 4)
				: clamp(paletteRect.bottom - 24, 0, window.innerHeight - 4);
		nativePickerActive = true;
		void moreBtnEl;

		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				pickerEl?.click();
			});
		});
	}

	function onGripDown(e: PointerEvent): void {
		if (!paletteEl) return;
		dragging = true;
		const r = paletteEl.getBoundingClientRect();
		dragOffX = e.clientX - r.left;
		dragOffY = e.clientY - r.top;
		paletteEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function onMove(e: PointerEvent): void {
		if (!dragging) return;
		const next = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
		posX = next.x;
		posY = next.y;
		e.preventDefault();
		e.stopPropagation();
	}

	function onUp(e: PointerEvent): void {
		if (!dragging) return;
		dragging = false;
		const next = clampToViewport(posX, posY);
		posX = next.x;
		posY = next.y;
		e.preventDefault();
		e.stopPropagation();
	}
</script>

{#if open}
	<div
		bind:this={paletteEl}
		class="fixed w-[184px] rounded border border-base-300 bg-base-100 p-2 shadow-lg select-none"
		style={`left:${posX}px; top:${posY}px; z-index:${zIndex};`}
		onpointermove={onMove}
		onpointerup={onUp}
		role="dialog"
		aria-label="{title} palette"
		tabindex="0"
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="mb-2 flex items-center justify-between cursor-grab active:cursor-grabbing" onpointerdown={onGripDown}>
			<div class="text-[11px] font-semibold opacity-80">{title}</div>
			<button class="btn btn-ghost btn-xs h-5 min-h-5 w-5 rounded-[3px] p-0" onpointerdown={(e) => e.stopPropagation()} onclick={onclose} aria-label="Close {title}">×</button>
		</div>

		<!-- Row 1: transparent (optional) + grays -->
		<div class="grid grid-cols-7 gap-1">
			<button
				class="fill-swatch-transparent h-5 rounded border border-base-300"
				title="Transparent"
				aria-label="Transparent"
				onclick={() => onchange(FIRST_ROW_TRANSPARENT)}
			></button>
			{#each GRAY_COLORS as color}
				<button class="h-5 rounded border border-base-300" style={`background:${color};`} title={color} aria-label={color} onclick={() => onchange(color)}></button>
			{/each}
		</div>

		<!-- Row 2: standard colors -->
		<div class="mt-1 grid grid-cols-7 gap-1">
			{#each STD_COLORS as color}
				<button class="h-5 rounded border border-base-300" style={`background:${color};`} title={color} aria-label={color} onclick={() => onchange(color)}></button>
			{/each}
		</div>

		<!-- Row 3: my colors -->
		<div class="mt-2 grid grid-cols-7 gap-1">
			{#each Array(MY_COLOR_SLOTS) as _, idx}
				{#if myColors[idx]}
					<button class={`h-5 rounded border ${selectedIdx === idx ? 'border-primary ring-1 ring-primary/50' : 'border-base-300'}`} style={`background:${myColors[idx]};`} title={myColors[idx]} aria-label={`My color ${myColors[idx]}`} onclick={() => {
						selectedIdx = idx;
						onchange(myColors[idx]);
					}}></button>
				{:else}
					<button class={`h-5 rounded border border-dashed ${selectedIdx === idx ? 'border-primary ring-1 ring-primary/50' : 'border-base-300'} bg-base-200/40`} onclick={() => {
						selectedIdx = idx;
					}} aria-label={`Empty slot ${idx + 1}`}></button>
				{/if}
			{/each}
		</div>

		<!-- Buttons -->
		<div class="mt-2 flex gap-1">
			<button class={`btn btn-ghost btn-xs h-6 min-h-6 flex-1 rounded-[4px] ${nativePickerActive ? 'opacity-100' : 'opacity-70'}`} onclick={addCurrentToMyColors} disabled={!nativePickerActive} aria-label="Save color" title="Add this color to My Colors">Save</button>
			<button class="btn btn-ghost btn-xs h-6 min-h-6 flex-1 rounded-[4px]" bind:this={moreBtnEl} onclick={openNativePicker} aria-label="Open color picker" title="Pick a custom color">More...</button>
			<input bind:this={pickerEl} class="pointer-events-none fixed h-4 w-4 opacity-0" style={`left:${nativeAnchorX}px; top:${nativeAnchorY}px; z-index:${zIndex};`} type="color" value={currentColor.slice(0, 7)} oninput={(e) => onchange((e.target as HTMLInputElement).value)} onchange={() => {
				setTimeout(() => {
					nativePickerActive = false;
				}, 120);
			}} onblur={() => {
				setTimeout(() => {
					nativePickerActive = false;
				}, 120);
			}} />
		</div>
	</div>
{/if}

<style>
	.fill-swatch-transparent {
		background-color: #ffffff;
		background-image:
			linear-gradient(45deg, #d1d5db 25%, transparent 25%),
			linear-gradient(-45deg, #d1d5db 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, #d1d5db 75%),
			linear-gradient(-45deg, transparent 75%, #d1d5db 75%);
		background-size: 8px 8px;
		background-position: 0 0, 0 4px, 4px -4px, -4px 0;
	}
</style>
