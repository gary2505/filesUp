<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-preset-editor-dialog.svelte
PURPOSE: Modal dialog to edit a preset's name, appearance, geometry, and text settings.
CRITICAL:
  1) Live SVG preview updates on every input — no debounce on preview.
  2) builtIn presets: name is read-only, appearance still editable.
  3) Validate before save — show inline error.
  4) Closes on Escape or Cancel without saving.
  5) Uses color-mini-palette for color swatches.
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import PdfShapeSvgRenderer from './pdf-shape-svg-renderer.svelte';
	import ColorMiniPalette from '../color-mini-palette.svelte';
	import type { PdfPreset } from '../presets/pdf-preset-types';
	import { validatePreset, clampOpacity, clampStrokeWidth, clampCornerRadius } from '../presets/pdf-preset-types';

	interface Props {
		preset: PdfPreset;
		onsave: (p: PdfPreset) => void;
		oncancel: () => void;
	}

	let { preset, onsave, oncancel }: Props = $props();

	// 🕐 CHANGED: 2026-06-12 00:00 — avoid DataCloneError when preset arrives as a proxied object
	// 🔍 SEARCH: "pdf preset editor safe clone" - snapshot-first clone for preset dialog draft/save
	// CRITICAL for next agent: never pass reactive proxies directly into structuredClone; snapshot first, then clone.
	function clonePresetSafely(source: PdfPreset): PdfPreset {
		const snapshot = $state.snapshot(source) as PdfPreset;
		try {
			return structuredClone(snapshot);
		} catch {
			return JSON.parse(JSON.stringify(snapshot)) as PdfPreset;
		}
	}

	// Working copy — mutations here don't affect parent until Save
	let draft = $state<PdfPreset>(clonePresetSafely(preset));
	let error = $state('');

	// Color palettes
	let strokePaletteOpen = $state(false);
	let fillPaletteOpen   = $state(false);
	let shadowPaletteOpen = $state(false);
	let strokeBtnEl = $state<HTMLButtonElement | null>(null);
	let fillBtnEl   = $state<HTMLButtonElement | null>(null);
	let shadowBtnEl = $state<HTMLButtonElement | null>(null);
	let modalRootEl = $state<HTMLDivElement | null>(null);
	let dialogEl = $state<HTMLDivElement | null>(null);
	let dialogX = $state(80);
	let dialogY = $state(80);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;
	let didPosition = false;
	let lineStyleMenuOpen = $state(false);

	// 🔍 SEARCH: "pdf preset editor line style options" - custom style dropdown data
	const LINE_STYLE_OPTIONS: { id: 'solid' | 'dashed' | 'dash-dot' | 'dotted'; label: string; dasharray: string }[] = [
		{ id: 'solid', label: 'Solid', dasharray: '' },
		{ id: 'dashed', label: 'Dashed', dasharray: '6 3' },
		{ id: 'dash-dot', label: 'Dash·', dasharray: '6 2 1 2' },
		{ id: 'dotted', label: 'Dotted', dasharray: '1 3' },
	];
	// 🕐 CHANGED: 2026-06-12 00:00 — move style lookup out of template const-tag
	// 🔍 SEARCH: "pdf preset editor active line style" - compile-safe derived style option
	// CRITICAL for next agent: keep this in <script>; inline {@const} under <button> is invalid in Svelte.
	const activeLineStyle = $derived.by(() =>
		LINE_STYLE_OPTIONS.find((s) => s.id === draft.appearance.strokeStyle)
	);

	const isBuiltIn = $derived(draft.meta.builtIn);
	const showRadius = $derived(draft.sourceObjectKey === 'basic.rounded-rectangle');
	const geometryRatio = $derived.by(() => {
		const w = Math.max(1, Number(draft.geometry.defaultWidth) || 1);
		const h = Math.max(1, Number(draft.geometry.defaultHeight) || 1);
		const ratio = Math.min(w, h) / Math.max(w, h);
		return Math.max(0.01, Math.min(1, Math.round(ratio * 100) / 100));
	});

	// 🕐 CHANGED: 2026-06-12 00:00 — add geometry ratio slider in preset editor
	// 🔍 SEARCH: "pdf preset editor ratio slider" - short-side ÷ long-side geometry control
	// CRITICAL for next agent: ratio slider updates only the shorter side and keeps the larger side unchanged.
	function setGeometryRatio(value: number): void {
		const ratio = Math.max(0.01, Math.min(1, Number.isFinite(value) ? value : 1));
		const w = Math.max(10, Number(draft.geometry.defaultWidth) || 10);
		const h = Math.max(10, Number(draft.geometry.defaultHeight) || 10);
		if (w >= h) draft.geometry.defaultHeight = Math.max(10, Math.round(w * ratio));
		else draft.geometry.defaultWidth = Math.max(10, Math.round(h * ratio));
		draft.geometry.aspectRatioLocked = true;
	}

	// 🕐 CHANGED: 2026-06-12 00:00 — draggable preset editor popup with viewport clamp
	// 🔍 SEARCH: "pdf preset editor drag" - drag header to reposition dialog
	// CRITICAL for next agent: keep drag bounded to viewport so the dialog cannot be moved off-screen.
	function clamp(n: number, lo: number, hi: number): number {
		return Math.max(lo, Math.min(hi, n));
	}

	function clampToViewport(x: number, y: number): { x: number; y: number } {
		const w = dialogEl?.getBoundingClientRect().width ?? 320;
		const h = dialogEl?.getBoundingClientRect().height ?? 560;
		return {
			x: clamp(x, 8, window.innerWidth - w - 8),
			y: clamp(y, 8, window.innerHeight - h - 8),
		};
	}

	function onHeaderPointerDown(e: PointerEvent): void {
		if (!dialogEl) return;
		dragging = true;
		const r = dialogEl.getBoundingClientRect();
		dragOffX = e.clientX - r.left;
		dragOffY = e.clientY - r.top;
		(dialogEl as HTMLElement).setPointerCapture?.(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function onWindowPointerMove(e: PointerEvent): void {
		if (!dragging) return;
		const next = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
		dialogX = next.x;
		dialogY = next.y;
		e.preventDefault();
	}

	function onWindowPointerUp(): void {
		dragging = false;
	}

	$effect(() => {
		if (!dialogEl || didPosition) return;
		didPosition = true;
		const r = dialogEl.getBoundingClientRect();
		const centeredX = Math.round((window.innerWidth - r.width) / 2);
		const centeredY = Math.round((window.innerHeight - r.height) / 2);
		const next = clampToViewport(centeredX, centeredY);
		dialogX = next.x;
		dialogY = next.y;
		dialogEl.focus();
	});

	// 🕐 CHANGED: 2026-06-12 00:00 — style dropdown close guard (outside + Escape)
	// 🔍 SEARCH: "pdf preset editor style menu close" - keep menu behavior aligned with style popup menus
	// CRITICAL for next agent: Escape should close this inline menu first before closing the whole dialog.
	$effect(() => {
		if (!lineStyleMenuOpen) return;
		function onPointerDown(e: PointerEvent): void {
			const t = e.target as HTMLElement;
			if (t.closest('.preset-style-menu') || t.closest('.preset-style-toggle')) return;
			lineStyleMenuOpen = false;
		}
		function onKeyDown(e: KeyboardEvent): void {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			e.stopPropagation();
			e.stopImmediatePropagation();
			lineStyleMenuOpen = false;
		}
		window.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			window.removeEventListener('pointerdown', onPointerDown, true);
			window.removeEventListener('keydown', onKeyDown, true);
		};
	});

	function openStroke(): void {
		fillPaletteOpen = false; shadowPaletteOpen = false;
		strokePaletteOpen = !strokePaletteOpen;
	}
	function openFill(): void {
		strokePaletteOpen = false; shadowPaletteOpen = false;
		fillPaletteOpen = !fillPaletteOpen;
	}
	function openShadow(): void {
		strokePaletteOpen = false; fillPaletteOpen = false;
		shadowPaletteOpen = !shadowPaletteOpen;
	}

	// 🕐 CHANGED: 2026-06-12 00:00 — align transparent fill handling with style popup
	// 🔍 SEARCH: "pdf preset editor transparent swatch" - same transparent detection as shape style popup
	// CRITICAL for next agent: preserve checkerboard swatch for transparent fill values so users never see a misleading black sample.
	function isTransparentColor(color: string): boolean {
		const value = (color ?? '').trim().toLowerCase();
		if (!value) return false;
		if (value === 'transparent') return true;
		if (value === '#00000000' || value === '#0000') return true;
		if (/^#[0-9a-f]{8}$/i.test(value)) return value.endsWith('00');
		if (/^#[0-9a-f]{4}$/i.test(value)) return value.endsWith('0');
		const rgba = /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9]*\.?[0-9]+)\s*\)$/i.exec(value);
		if (rgba) return Number(rgba[1]) <= 0;
		return false;
	}

	function save(): void {
		error = '';
		draft.appearance.opacity      = clampOpacity(draft.appearance.opacity);
		draft.appearance.strokeWidth  = clampStrokeWidth(draft.appearance.strokeWidth);
		draft.appearance.cornerRadius = clampCornerRadius(draft.appearance.cornerRadius);
		if (!validatePreset(draft)) { error = 'Invalid preset data.'; return; }
		onsave(clonePresetSafely(draft));
	}

	function onKeydown(e: KeyboardEvent): void {
		if (e.key === 'Escape') { e.stopPropagation(); oncancel(); }
	}

	onMount(() => {
		document.addEventListener('keydown', onKeydown, true);
		// 🕐 CHANGED: 2026-06-12 00:00 — portal edit dialog root to body
		// 🔍 SEARCH: "pdf preset editor body portal" - prevent clipping inside style popup/card containers
		// CRITICAL for next agent: dialog must live under document.body so fixed backdrop/dialog use viewport coordinates reliably.
		if (modalRootEl) document.body.appendChild(modalRootEl);
	});
	onDestroy(() => {
		document.removeEventListener('keydown', onKeydown, true);
		modalRootEl?.remove();
	});
</script>

<svelte:window onpointermove={onWindowPointerMove} onpointerup={onWindowPointerUp} />

<!-- 🔍 SEARCH: "pdf-preset-editor-dialog" - modal for editing preset appearance -->
<!-- Backdrop -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={modalRootEl}
	class="fixed inset-0 z-[701] bg-black/40"
	onmousedown={(e) => { if (e.target === e.currentTarget) oncancel(); }}
>
	<div
		bind:this={dialogEl}
		class="fixed card bg-base-100/95 shadow-xl border border-base-300 backdrop-blur-sm w-[212px] max-h-[90vh] overflow-y-auto flex flex-col"
		style="left:{dialogX}px; top:{dialogY}px;"
		role="dialog"
		aria-label="Edit Preset"
		tabindex="-1"
	>
		<!-- Header -->
		<div class="px-4 py-3 border-b border-base-300/70 flex items-center justify-between shrink-0 cursor-grab active:cursor-grabbing select-none" onpointerdown={onHeaderPointerDown}>
			<h3 class="text-sm font-semibold">Edit {draft.name || 'Preset'}</h3>
			<button type="button" class="btn btn-ghost btn-xs p-0 w-6 h-6 min-h-6 rounded-[4px]" onclick={oncancel} onpointerdown={(e) => e.stopPropagation()} aria-label="Close">
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
			</button>
		</div>

		<div class="px-4 py-3 space-y-3 flex-1">
			<!-- Live preview -->
			<div class="flex items-center justify-between gap-2">
				<div class="w-16 h-12 rounded border border-base-300 bg-base-200/50 flex items-center justify-center shrink-0">
					<PdfShapeSvgRenderer item={draft} size={52} />
				</div>
				<label class="flex items-center gap-1.5 cursor-pointer select-none text-[11px]">
					<input type="checkbox" class="checkbox checkbox-xs" checked={draft.isFavorite} onchange={(e) => { draft.isFavorite = (e.target as HTMLInputElement).checked; }} />
					<span>Favorite ★</span>
				</label>
			</div>

			{#if !isBuiltIn}
				<!-- Name -->
				<div>
					<label class="text-[11px] font-medium opacity-75" for="preset-name">Name</label>
					<input
						id="preset-name"
						type="text"
						class="input input-sm input-bordered w-full text-[12px] mt-0.5"
						value={draft.name}
						oninput={(e) => { draft.name = (e.target as HTMLInputElement).value; }}
					/>
				</div>
			{/if}

			<div class="space-y-2">
				<!-- Stroke -->
				<div class="flex items-center justify-between">
					<span class="text-[11px] opacity-75">Border color</span>
					<div class="relative">
						<button bind:this={strokeBtnEl} type="button" class="w-8 h-7 rounded border border-base-300/60 bg-base-100 flex items-center justify-center" onclick={openStroke} aria-label="Border color">
							<div class="w-5 h-5 rounded-sm border-[4px]" style="border-color:{draft.appearance.strokeColor};"></div>
						</button>
						{#if strokePaletteOpen}
							<ColorMiniPalette
								title="Border"
								storageKey="pdf-preset-stroke"
								currentColor={draft.appearance.strokeColor}
								allowTransparent={false}
								open={strokePaletteOpen}
								anchorRect={strokeBtnEl?.getBoundingClientRect() ?? null}
								zIndex={750}
								onchange={(c) => { draft.appearance.strokeColor = c; }}
								onclose={() => { strokePaletteOpen = false; }}
							/>
						{/if}
					</div>
				</div>

				<!-- Fill -->
				<div class="flex items-center justify-between">
					<span class="text-[11px] opacity-75">Fill color</span>
					<div class="relative">
						<button bind:this={fillBtnEl} type="button" class="w-8 h-7 rounded border border-base-300/60 bg-base-100 flex items-center justify-center" onclick={openFill} aria-label="Fill color">
							<div
								class="w-5 h-5 rounded-sm border border-neutral/20 {isTransparentColor(draft.appearance.fillColor) ? 'fill-swatch-transparent' : ''}"
								style="{isTransparentColor(draft.appearance.fillColor) ? '' : `background:${draft.appearance.fillColor};`}"
							></div>
						</button>
						{#if fillPaletteOpen}
							<ColorMiniPalette
								title="Fill"
								storageKey="pdf-preset-fill"
								currentColor={draft.appearance.fillColor}
								allowTransparent={true}
								open={fillPaletteOpen}
								anchorRect={fillBtnEl?.getBoundingClientRect() ?? null}
								zIndex={750}
								onchange={(c) => { draft.appearance.fillColor = c; }}
								onclose={() => { fillPaletteOpen = false; }}
							/>
						{/if}
					</div>
				</div>

				<!-- Stroke width -->
				<div class="flex items-center gap-1">
					<span class="text-[11px] opacity-80 w-10 shrink-0">Width</span>
						<input
							type="range"
							min="0"
							max="20"
							step="0.5"
							class="flex-1 min-w-0 popup-slider"
							style="--pct:{Math.max(0, Math.min(100, (draft.appearance.strokeWidth / 20) * 100))}%"
							value={draft.appearance.strokeWidth}
							oninput={(e) => { draft.appearance.strokeWidth = Number((e.target as HTMLInputElement).value); }}
						/>
						<input
							type="number"
							min="0"
							max="20"
							step="0.5"
							class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
							value={draft.appearance.strokeWidth}
							onchange={(e) => { draft.appearance.strokeWidth = Number((e.target as HTMLInputElement).value); }}
						/>
				</div>

				<!-- Stroke style -->
				<div class="flex items-center gap-1 mt-1">
					<span class="text-[11px] opacity-80 w-10 shrink-0">Style</span>
					<div class="flex-1 min-w-0 flex justify-start relative">
						<button
							type="button"
							class="preset-style-toggle w-full h-6 border border-base-300 rounded-[4px] text-[10px] bg-base-100 px-1.5 outline-none flex items-center relative"
							onclick={() => { lineStyleMenuOpen = !lineStyleMenuOpen; }}
							aria-label="Stroke style"
						>
							<div class="flex items-center gap-1 w-full overflow-hidden">
								<span class="flex-1 min-w-0 overflow-hidden whitespace-nowrap font-mono text-left">{`${activeLineStyle?.dasharray ? '- - -' : '─────'}`}</span>
								<span class="shrink-0 text-left truncate">{activeLineStyle?.label ?? ''}</span>
							</div>
						</button>
						{#if lineStyleMenuOpen}
							<div class="preset-style-menu absolute top-full left-0 z-[100] w-[140px] mt-1 bg-base-100 border border-base-300 rounded-[4px] shadow-lg py-1 flex flex-col">
								{#each LINE_STYLE_OPTIONS as style}
									<button
										type="button"
										class="flex items-center gap-1 w-full px-2 py-1 text-[10px] text-left cursor-pointer fu-list-row-focus {draft.appearance.strokeStyle === style.id ? 'fu-list-row-selected' : 'fu-list-row-hover'}"
										onclick={() => { draft.appearance.strokeStyle = style.id; lineStyleMenuOpen = false; }}
									>
										<span class="w-[55%] overflow-hidden whitespace-nowrap font-mono text-left tracking-widest">{style.dasharray ? '- - -' : '─────'}</span>
										<span class="flex-1 text-left truncate">{style.label}</span>
									</button>
								{/each}
							</div>
						{/if}
					</div>
				</div>

				<!-- Radius (rounded-rectangle only) -->
				{#if showRadius}
					<div class="flex items-center gap-1 mt-1">
						<span class="text-[11px] opacity-80 w-10 shrink-0">Radius</span>
						<input
							type="range"
							min="0"
							max="60"
							step="1"
							class="flex-1 min-w-0 popup-slider"
							style="--pct:{Math.max(0, Math.min(100, (draft.appearance.cornerRadius / 60) * 100))}%"
							value={draft.appearance.cornerRadius}
							oninput={(e) => { draft.appearance.cornerRadius = Number((e.target as HTMLInputElement).value); }}
						/>
						<input
							type="number"
							min="0"
							max="60"
							step="1"
							class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
							value={draft.appearance.cornerRadius}
							onchange={(e) => { draft.appearance.cornerRadius = Number((e.target as HTMLInputElement).value); }}
						/>
					</div>
				{/if}

				<!-- Opacity -->
				<div class="flex items-center gap-1 mt-1">
					<span class="text-[11px] opacity-80 w-10 shrink-0">Opacity</span>
						<input
							type="range"
							min="0"
							max="100"
							step="1"
							class="flex-1 min-w-0 popup-slider"
							style="--pct:{Math.round(draft.appearance.opacity * 100)}%"
							value={Math.round(draft.appearance.opacity * 100)}
							oninput={(e) => { draft.appearance.opacity = Number((e.target as HTMLInputElement).value) / 100; }}
						/>
						<input
							type="number"
							min="0"
							max="100"
							class="input input-xs w-7 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
							value={Math.round(draft.appearance.opacity * 100)}
							onchange={(e) => { draft.appearance.opacity = Number((e.target as HTMLInputElement).value) / 100; }}
						/>
				</div>

			</div>

			<div class="space-y-2">
				<div class="grid grid-cols-2 gap-2">
					<div>
						<label class="text-[10px] opacity-60" for="geom-w">Default W</label>
						<input id="geom-w" type="number" min="10" max="2000" class="input input-xs input-bordered w-full mt-0.5" value={draft.geometry.defaultWidth} oninput={(e) => { draft.geometry.defaultWidth = Math.max(10, Number((e.target as HTMLInputElement).value)); }} />
					</div>
					<div>
						<label class="text-[10px] opacity-60" for="geom-h">Default H</label>
						<input id="geom-h" type="number" min="10" max="2000" class="input input-xs input-bordered w-full mt-0.5" value={draft.geometry.defaultHeight} oninput={(e) => { draft.geometry.defaultHeight = Math.max(10, Number((e.target as HTMLInputElement).value)); }} />
					</div>
				</div>
				<div class="flex items-center gap-1 mt-1">
					<span class="text-[11px] opacity-80 w-10 shrink-0">Ratio</span>
					<input
						type="range"
						min="0.01"
						max="1"
						step="0.01"
						class="flex-1 min-w-0 popup-slider ratio-slider"
						style="--pct:{geometryRatio * 100}%"
						value={geometryRatio}
						oninput={(e) => { setGeometryRatio(Number((e.target as HTMLInputElement).value)); }}
					/>
					<input
						type="number"
						min="0.01"
						max="1"
						step="0.01"
						class="input input-xs w-9 text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
						value={geometryRatio}
						onchange={(e) => { setGeometryRatio(Number((e.target as HTMLInputElement).value)); }}
					/>
				</div>
			</div>

			<!-- Text (only if text is enabled or preset type supports it) -->
			{#if draft.text.enabled}
				<div class="space-y-2">
					<div class="text-[11px] font-semibold opacity-70 border-b border-base-300/60 pb-0.5">Text</div>
					<div class="flex items-center justify-between gap-2">
						<span class="text-[11px] opacity-75">Default text</span>
						<input type="text" class="input input-xs input-bordered w-32 text-[11px]" value={draft.text.defaultValue ?? ''} oninput={(e) => { draft.text.defaultValue = (e.target as HTMLInputElement).value; }} />
					</div>
					<div class="flex items-center justify-between gap-2">
						<span class="text-[11px] opacity-75">Font size</span>
						<input type="number" min="6" max="72" class="input input-xs input-bordered w-16 text-[11px]" value={draft.text.fontSize ?? 12} oninput={(e) => { draft.text.fontSize = Math.max(6, Number((e.target as HTMLInputElement).value)); }} />
					</div>
				</div>
			{/if}

			<!-- Error -->
			{#if error}
				<p class="text-[11px] text-error">{error}</p>
			{/if}
		</div>

		<!-- Footer -->
		<div class="px-4 py-3 border-t border-base-300/70 flex justify-end gap-2 shrink-0">
			<button type="button" class="btn btn-sm btn-ghost" onclick={oncancel}>Cancel</button>
			<button type="button" class="btn btn-sm btn-primary" onclick={save}>Save</button>
		</div>
	</div>
</div>

<style>
	/* 🔍 SEARCH: "pdf preset editor popup slider css" - match shape style popup slider visuals */
	:global(.popup-slider[type='range']) {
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
	:global(.popup-slider[type='range']::-webkit-slider-runnable-track) {
		height: var(--track-h);
		border-radius: 9999px;
		background: transparent;
	}
	:global(.popup-slider[type='range']::-webkit-slider-thumb) {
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
	:global(.popup-slider[type='range']::-moz-range-track) {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--bg);
	}
	:global(.popup-slider[type='range']::-moz-range-progress) {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--clr);
	}
	:global(.popup-slider[type='range']::-moz-range-thumb) {
		width: var(--thumb-size);
		height: var(--thumb-size);
		border-radius: 9999px;
		background: var(--clr);
		border: none;
		box-shadow: none;
	}
	:global(.ratio-slider[type='range']) {
		--clr: #1e90e6;
		--bg: #f59e0b;
	}
	:global(input.no-spin[type='number']::-webkit-outer-spin-button),
	:global(input.no-spin[type='number']::-webkit-inner-spin-button) {
		-webkit-appearance: none;
		margin: 0;
	}
	:global(input.no-spin[type='number']) {
		-moz-appearance: textfield;
		appearance: textfield;
	}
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
