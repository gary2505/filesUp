<!--
  FILE: src/lib/P3/Preview/enhance-panel.svelte
  USED BY: Tab1Layout.svelte (global host — Dialog Pattern Rules)
  PURPOSE: Full-screen Enhance overlay — 2×2 comparison grid (Original + 3 enhanced slots)
           with sliders (Enhance / Light / Contrast / Warmth / Dynamic Range) and Quick Tune Map.
  TRIGGER: enhancePanelStore.visible === true (set by preview-toolbar Enhance button)
  FUNCTIONS: getFilter, updateMapFromPointer, resetFocusedSlot
  CRITICAL:
   - Mounted globally in Tab1Layout (no stacking context traps)
   - Enhancement is pure CSS filter; Save button renders via canvas → Tauri save_file_base64
   - Ctrl+Tab cycles focused slot; Escape closes panel
   - Save writes {stem}_enhanced_{slot}.png next to the original file
  ====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { enhancePanelStore, closeEnhancePanel } from './enhance-panel.store';
	import EnhanceMorePopup, { type MorePreset } from './enhance-more-popup.svelte';

	// 🔍 SEARCH: "enhance slot params" — per-slot enhancement settings
	interface SlotParams {
		enhance:      number; // 0–100
		light:        number; // −50…+50  (brightness)
		contrast:     number; // −50…+50
		warmth:       number; // −50…+50  (hue temperature)
		vibrance:     number; // −50…+50  (color vibrance/saturation boost)
		clarity:      number; // −50…+50  (midtone contrast / texture)
		dynamicRange: number; // −50…+50  (shadow/highlight detail)
	}

	type SlotKey = 'A' | 'B' | 'C';
	const SLOT_KEYS: SlotKey[] = ['A', 'B', 'C'];

	type SliderKey = 'enhance' | 'light' | 'contrast' | 'warmth' | 'vibrance' | 'clarity' | 'dynamicRange';
	interface SliderDef { key: SliderKey; label: string; tip: string; min: number; max: number; }
	const SLIDERS: SliderDef[] = [
		{ key: 'enhance',      label: 'Enhance',              tip: 'Apply automatic enhancement.',                min:   0, max: 100 },
		{ key: 'light',        label: 'Light',                tip: 'Make the photo brighter or darker.',          min: -50, max:  50 },
		{ key: 'contrast',     label: 'Contrast',             tip: 'Increase or reduce contrast.',                min: -50, max:  50 },
		{ key: 'warmth',       label: 'Cool ↔ Warm',           tip: 'Adjust color temperature.',                   min: -50, max:  50 },
		{ key: 'vibrance',     label: 'Vibrance',             tip: 'Boost muted colors without oversaturating.',  min: -50, max:  50 },
		{ key: 'clarity',      label: 'Clarity',              tip: 'Enhance midtone contrast and texture.',       min: -50, max:  50 },
		{ key: 'dynamicRange', label: 'Dynamic Range',        tip: 'Recover details in shadows and highlights.',  min: -50, max:  50 },
	];

	// 🔍 SEARCH: "enhance looks" — 7 built-in Filter/Look presets
	interface LookDef { name: string; params: SlotParams; }
	const LOOKS: LookDef[] = [
		{ name: 'Natural', params: { enhance: 85, light:  5, contrast:  5, warmth:  5, vibrance:  5, clarity:  5, dynamicRange: 15 } },
		{ name: 'Vibrant', params: { enhance: 90, light:  5, contrast:  8, warmth:  4, vibrance: 20, clarity:  8, dynamicRange: 12 } },
		{ name: 'Warm',    params: { enhance: 85, light:  4, contrast:  4, warmth: 20, vibrance: 10, clarity:  5, dynamicRange: 10 } },
		{ name: 'Cool',    params: { enhance: 85, light:  4, contrast:  4, warmth:-20, vibrance: 10, clarity:  5, dynamicRange: 10 } },
		{ name: 'Punchy',  params: { enhance: 90, light:  2, contrast: 18, warmth:  2, vibrance: 15, clarity: 20, dynamicRange:  5 } },
		{ name: 'Soft',    params: { enhance: 80, light:  8, contrast:-12, warmth:  8, vibrance:  5, clarity:-10, dynamicRange: 20 } },
		{ name: 'B&W',     params: { enhance: 75, light:  5, contrast: 15, warmth:  0, vibrance:  0, clarity: 10, dynamicRange: 15 } },
	];

	// 🔍 SEARCH: "enhance slot state" — per-slot look selection + slider values + per-look custom memory
	interface SlotState {
		selectedLook:  string;
		values:        SlotParams;
		lookMemory:    Record<string, SlotParams>; // custom slider values saved per Look name
		bw:            boolean;                    // true = grayscale (B&W look or B&W more preset)
		morePresetId:  string;                     // id of active "More" preset, '' if none
	}

	// A/B/C start on different looks so the grid immediately shows 3 distinct variations
	const SLOT_INITIAL_LOOKS: Record<SlotKey, string> = { A: 'Natural', B: 'Vibrant', C: 'Punchy' };

	function makeSlotState(slot: SlotKey): SlotState {
		const name = SLOT_INITIAL_LOOKS[slot];
		return { selectedLook: name, values: { ...LOOKS.find(l => l.name === name)!.params }, lookMemory: {}, bw: false, morePresetId: '' };
	}

	// 🔍 SEARCH: "enhance panel state" — reactive local state
	let focusedSlot: SlotKey = $state('A');
	let slots: Record<SlotKey, SlotState> = $state({
		A: makeSlotState('A'),
		B: makeSlotState('B'),
		C: makeSlotState('C'),
	});

	// Map dot position derived from focused slot warmth/contrast
	// 🔍 SEARCH: "map dot position" — 2D pad derived coordinates
	let mapX = $derived(Math.max(0, Math.min(1, 0.5 + slots[focusedSlot].values.warmth   / 40)));
	let mapY = $derived(Math.max(0, Math.min(1, 0.5 + slots[focusedSlot].values.contrast / 20)));

	let mapEl: HTMLDivElement | null = $state(null);
	let mapDragging:    boolean          = $state(false);
	let draggingSlider: SliderKey | null = $state(null);
	let showMore:       boolean          = $state(false); // "More Filters" popup visibility
	let viewMode:       '2' | '4'        = $state('4');  // 2 = side-by-side Original+Focused, 4 = 2x2 grid

	// Subscribed store values
	let imageUrl:   string | null = $state(null);
	let imagePath:  string | null = $state(null);
	let baseTransformCss: string = $state('none');
	let visible:    boolean       = $state(false);
	let saveStatus: string        = $state(''); // '' | 'saving' | 'ok:<filename>' | 'error'

	const unsub = enhancePanelStore.subscribe((s) => {
		visible   = s.visible;
		imageUrl  = s.imageUrl;
		imagePath = s.imagePath;
		baseTransformCss = s.baseTransformCss || 'none';
		const kind = s.imageUrl
			? (s.imageUrl.startsWith('data:') ? 'data-url' : (s.imageUrl.startsWith('blob:') ? 'blob-url' : 'file-url'))
			: 'none';
		if (s.visible) {
			// Reset all slots on panel open — clears look memory and restores initial looks
			slots       = { A: makeSlotState('A'), B: makeSlotState('B'), C: makeSlotState('C') };
			focusedSlot = 'A';
			saveStatus  = '';
		}
	});

	// 🔍 SEARCH: "css filter builder" — converts SlotParams to CSS filter string; bw=true forces grayscale
	function getFilter(p: SlotParams, bw = false): string {
		const e   = p.enhance / 100;
		const br  = 1 + (p.light        / 100) * 0.8 + e * 0.05 + (p.dynamicRange / 100) * 0.04;
		const ct  = 1 + (p.contrast     / 100) * 0.8 + e * 0.04 + (p.clarity     / 100) * 0.4;
		const sat = bw ? 0 : 1 + e * 0.18 + (p.warmth > 0 ? (p.warmth / 100) * 0.08 : 0) + (p.vibrance / 100) * 0.6;
		const hue = bw ? 0 : (p.warmth / 50) * 14;
		return [
			bw ? 'grayscale(1)' : '',
			`brightness(${Math.max(0.1, br).toFixed(3)})`,
			`contrast(${Math.max(0.1, ct).toFixed(3)})`,
			`saturate(${Math.max(0, sat).toFixed(3)})`,
			`hue-rotate(${hue.toFixed(1)}deg)`,
		].filter(Boolean).join(' ');
	}

	// 🔍 SEARCH: "map pointer update" — drag handler updates focused slot warmth+contrast
	function updateMapFromPointer(e: PointerEvent) {
		if (!mapEl) return;
		const r  = mapEl.getBoundingClientRect();
		const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
		const ny = Math.max(0, Math.min(1, (e.clientY - r.top)  / r.height));
		// X → warmth (−20…+20), Y → contrast (−10…+10), reverse-Y → dynamicRange (0…+20)
		const v = slots[focusedSlot].values;
		v.warmth       = Math.round((nx - 0.5) * 40);
		v.contrast     = Math.round((ny - 0.5) * 20);
		v.dynamicRange = Math.round((0.5 - ny) * 20 + 10);
		// Save to look memory so returning to this look restores the map position
		slots[focusedSlot].lookMemory[slots[focusedSlot].selectedLook] = { ...v };
	}

	function setSliderVal(key: SliderKey, val: number) {
		slots[focusedSlot].values[key] = val;
		// Persist to look memory whenever a slider changes
		const sl = slots[focusedSlot];
		sl.lookMemory[sl.selectedLook] = { ...sl.values };
	}

	// 🔍 SEARCH: "look modified" — true when the current look has custom slider values
	function isLookModified(slot: SlotKey): boolean {
		return slots[slot].lookMemory[slots[slot].selectedLook] !== undefined;
	}

	function resetFocusedSlot() {
		// Full reset: clear look memory and restore initial look defaults
		slots[focusedSlot] = makeSlotState(focusedSlot);
	}

	// 🔍 SEARCH: "apply look" — applies a named Look; restores custom memory if the look was previously tweaked
	function applyLook(name: string) {
		const look = LOOKS.find(l => l.name === name);
		if (!look) return;
		const sl    = slots[focusedSlot];
		// Restore custom memory for this look, or fall back to look defaults
		sl.values       = sl.lookMemory[name] ? { ...sl.lookMemory[name] } : { ...look.params };
		sl.selectedLook = name;
		sl.bw           = (name === 'B&W');
		sl.morePresetId = '';
	}
	function cycleLook(dir: 1 | -1) {
		const idx  = LOOKS.findIndex(l => l.name === slots[focusedSlot].selectedLook);
		const next = LOOKS[(idx + dir + LOOKS.length) % LOOKS.length];
		applyLook(next.name);
	}

	// 🔍 SEARCH: "apply more preset" — applies a preset from the More Filters popup to the focused slot
	function applyMorePreset(preset: MorePreset) {
		const sl        = slots[focusedSlot];
		sl.values       = { ...preset.params };
		sl.selectedLook = preset.id;  // use id as the look key for memory tracking
		sl.bw           = preset.bw;
		sl.morePresetId = preset.id;
		// Persist initial values to lookMemory so the modified dot starts clean
		sl.lookMemory[preset.id] = { ...preset.params };
		// Note: popup stays open — dblclick closes it via onClose callback
	}

	// 🔍 SEARCH: "save enhanced image" — canvas renders filtered slot → Tauri writes PNG next to original
	async function saveEnhanced() {
		if (!imageUrl || !imagePath) return;
		saveStatus = 'saving';
		try {
			// Build output path: /dir/name_enhanced_A.png
			const sep   = imagePath.includes('\\') ? '\\' : '/';
			const parts = imagePath.split(sep);
			const file  = parts.pop() ?? 'image.png';
			const stem  = file.includes('.') ? file.slice(0, file.lastIndexOf('.')) : file;
			const dir   = parts.join(sep);
			const outPath = `${dir}${sep}${stem}_enhanced_${focusedSlot}.png`;

			// Load image into an HTMLImageElement then draw on canvas with filter
			const img = new Image();
			img.crossOrigin = 'anonymous';
			await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; img.src = imageUrl!; });

			const canvas  = document.createElement('canvas');
			canvas.width  = img.naturalWidth;
			canvas.height = img.naturalHeight;
			const ctx = canvas.getContext('2d')!;
			ctx.filter = getFilter(slots[focusedSlot].values, slots[focusedSlot].bw);
			ctx.drawImage(img, 0, 0);

			const dataUrl = canvas.toDataURL('image/png');
			const base64  = dataUrl.replace(/^data:[^;]+;base64,/, '');

			await invoke('save_file_base64', { path: outPath, base64Data: base64 });
			saveStatus = 'ok:' + outPath.split(sep).pop();
		} catch (err) {
			console.error('[EnhancePanel] save failed', err);
			saveStatus = 'error';
		}
	}

	// 🔍 SEARCH: "enhance keyboard handler" — Ctrl+Tab next slot, Ctrl+Shift+Tab prev, Escape close
	function handleKeydown(e: KeyboardEvent) {
		if (!visible) return;
		if (e.key === 'Escape') {
			if (showMore) { showMore = false; return; } // popup catches Esc first via capture; this is fallback
			closeEnhancePanel(); return;
		}
		if (e.ctrlKey && !e.shiftKey && e.key === 'Tab') {
			e.preventDefault();
			focusedSlot = SLOT_KEYS[(SLOT_KEYS.indexOf(focusedSlot) + 1) % 3];
		} else if (e.ctrlKey && e.shiftKey && e.key === 'Tab') {
			e.preventDefault();
			focusedSlot = SLOT_KEYS[(SLOT_KEYS.indexOf(focusedSlot) + 2) % 3];
		}
	}

	onMount(() => { window.addEventListener('keydown', handleKeydown); });
	onDestroy(() => { unsub(); window.removeEventListener('keydown', handleKeydown); });
</script>

{#if visible}
	<!-- Full-screen overlay -->
	<div class="fixed inset-0 z-[200] bg-black flex flex-col" role="dialog" aria-label="Enhance image">

		<!-- ─── Header bar ──────────────────────────────────────────── -->
		<div class="flex items-center justify-between px-4 py-2 bg-base-300 border-b border-base-100 shrink-0">
			<div class="flex items-center gap-2">
				<span class="text-sm font-semibold">✨ Enhance</span>
				<span class="text-xs text-base-content/50">{imageUrl ? '— editing preview only, not saved' : ''}</span>
			</div>
			<button onclick={closeEnhancePanel} class="btn btn-xs btn-circle btn-ghost" aria-label="Close enhance panel">✕</button>
		</div>

		<!-- ─── Main area ───────────────────────────────────────────── -->
		<div class="flex flex-1 min-h-0 overflow-hidden">

			<!-- Left: image area ── takes ~75% of width -->
			<!-- 🔍 SEARCH: "enhance 2x2 grid" — original + 3 enhanced comparison layout -->
			{#if viewMode === '2'}
				<!-- 2-up mode: Original (left 50%) vs focused slot (right 50%) -->
				<div class="relative flex-[3] min-w-0 grid grid-cols-2 grid-rows-1 gap-1 p-1 bg-base-300">
					<!-- Explicit center divider (left/right) -->
					<div class="pointer-events-none absolute top-1 bottom-1 left-1/2 -translate-x-1/2 w-px bg-base-content/35 z-20"></div>
					<!-- Original -->
					<div class="relative min-h-0 bg-base-300 rounded overflow-hidden border-2 border-base-300 flex flex-col">
						<div class="absolute top-1 left-1 z-10 text-[10px] bg-info text-white px-1.5 py-0.5 rounded pointer-events-none">Original</div>
						{#if imageUrl}
							<img
								src={imageUrl}
								alt="Original"
								class="w-full h-full object-contain select-none"
								draggable={false}
								style={`transform:${baseTransformCss};transform-origin:center;`}
							/>
						{/if}
					</div>
					<!-- Focused slot -->
					<div class="relative min-h-0 bg-base-300 rounded overflow-hidden border-2 border-primary flex flex-col">
						<div class="absolute top-1 left-1 z-10 text-[10px] bg-primary text-white px-1.5 py-0.5 rounded pointer-events-none flex items-center gap-1">
							Enhanced {focusedSlot} <span class="text-primary-content">●</span>
						</div>
						{#if imageUrl}
							<img src={imageUrl} alt="Enhanced {focusedSlot}" class="w-full h-full object-contain select-none" draggable={false}
								style="filter: {getFilter(slots[focusedSlot].values, slots[focusedSlot].bw)}; transform: {baseTransformCss}; transform-origin: center;" />
						{/if}
					</div>
				</div>
			{:else}
				<!-- 4-up mode: 2x2 grid -->
				<div class="relative flex-[3] min-w-0 grid grid-cols-2 grid-rows-2 gap-1 p-1 bg-base-300">
					<!-- Explicit center dividers (left/right + top/bottom) -->
					<div class="pointer-events-none absolute top-1 bottom-1 left-1/2 -translate-x-1/2 w-px bg-base-content/35 z-20"></div>
					<div class="pointer-events-none absolute left-1 right-1 top-1/2 -translate-y-1/2 h-px bg-base-content/35 z-20"></div>

					<!-- Original (top-left) -->
					<div class="relative min-h-0 bg-base-300 rounded overflow-hidden border-2 border-base-300 flex flex-col">
						<div class="absolute top-1 left-1 z-10 text-[10px] bg-info text-white px-1.5 py-0.5 rounded pointer-events-none">Original</div>
						{#if imageUrl}
							<img src={imageUrl} alt="Original" class="w-full h-full object-contain select-none" draggable={false}
								style={`transform:${baseTransformCss};transform-origin:center;`} />
						{/if}
					</div>

				<!-- Enhanced A (top-right) — focused by default -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="relative min-h-0 bg-base-300 rounded overflow-hidden border-2 flex flex-col cursor-pointer transition-colors {focusedSlot === 'A' ? 'border-primary' : 'border-base-300 hover:border-primary/70'}"
					onclick={() => (focusedSlot = 'A')}
				>
					<div class="absolute top-1 left-1 z-10 text-[10px] {focusedSlot === 'A' ? 'bg-primary' : 'bg-black/60'} text-white px-1.5 py-0.5 rounded pointer-events-none flex items-center gap-1">
						Enhanced A {#if focusedSlot === 'A'}<span class="text-primary-content">●</span>{/if}
					</div>
					{#if imageUrl}
						<img src={imageUrl} alt="Enhanced A" class="w-full h-full object-contain select-none" draggable={false}
					style="filter: {getFilter(slots.A.values, slots.A.bw)}; transform: {baseTransformCss}; transform-origin: center;" />
					{/if}
				</div>

				<!-- Enhanced B (bottom-left) -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="relative min-h-0 bg-base-300 rounded overflow-hidden border-2 flex flex-col cursor-pointer transition-colors {focusedSlot === 'B' ? 'border-primary' : 'border-base-300 hover:border-primary/70'}"
					onclick={() => (focusedSlot = 'B')}
				>
					<div class="absolute top-1 left-1 z-10 text-[10px] {focusedSlot === 'B' ? 'bg-primary' : 'bg-black/60'} text-white px-1.5 py-0.5 rounded pointer-events-none flex items-center gap-1">
						Enhanced B {#if focusedSlot === 'B'}<span class="text-primary-content">●</span>{/if}
					</div>
					{#if imageUrl}
						<img src={imageUrl} alt="Enhanced B" class="w-full h-full object-contain select-none" draggable={false}
					style="filter: {getFilter(slots.B.values, slots.B.bw)}; transform: {baseTransformCss}; transform-origin: center;" />
					{/if}
				</div>

				<!-- Enhanced C (bottom-right) -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="relative min-h-0 bg-base-300 rounded overflow-hidden border-2 flex flex-col cursor-pointer transition-colors {focusedSlot === 'C' ? 'border-primary' : 'border-base-300 hover:border-primary/70'}"
					onclick={() => (focusedSlot = 'C')}
				>
					<div class="absolute top-1 left-1 z-10 text-[10px] {focusedSlot === 'C' ? 'bg-primary' : 'bg-black/60'} text-white px-1.5 py-0.5 rounded pointer-events-none flex items-center gap-1">
						Enhanced C {#if focusedSlot === 'C'}<span class="text-primary-content">●</span>{/if}
					</div>
					{#if imageUrl}
						<img src={imageUrl} alt="Enhanced C" class="w-full h-full object-contain select-none" draggable={false}
					style="filter: {getFilter(slots.C.values, slots.C.bw)}; transform: {baseTransformCss}; transform-origin: center;" />
					{/if}
				</div><!-- /Enhanced C -->
			</div><!-- /4-up grid -->
			{/if}<!-- /image area -->

			<!-- Right: controls panel ── ~25% of width -->
			<div class="flex-1 min-w-[220px] max-w-[260px] flex flex-col bg-base-200 border-l border-base-300 overflow-y-auto p-3 gap-3 shrink-0">

				<!-- Instructions -->
				<div class="text-xs text-base-content/70 leading-relaxed">
					<div class="flex items-center justify-between gap-1 mb-0.5">
						<p class="font-semibold text-base-content">
							{#if viewMode === '2'}Compare Original with {focusedSlot}.{:else}Compare Original with A/B/C.{/if}
						</p>
						<!-- 2 | 4 view toggle — same style as Fit | 100% -->
						<div class="join shrink-0">
							<button
								onclick={() => (viewMode = '2')}
								class="join-item btn btn-xs {viewMode === '2' ? 'btn-primary' : 'btn-ghost border border-base-300'}"
								title="Show 2 images: Original vs focused slot"
							>2</button>
							<button
								onclick={() => (viewMode = '4')}
								class="join-item btn btn-xs {viewMode === '4' ? 'btn-primary' : 'btn-ghost border border-base-300'}"
								title="Show 4 images: Original + A/B/C"
							>4</button>
						</div>
					</div>
				{#if viewMode === '4'}
					<p class="text-base-content/50"><kbd class="kbd kbd-xs">Ctrl+Tab</kbd>: switch slots.</p>
				{/if}
				<!-- Slot selector tabs -->
				{#if viewMode === '4'}
				<div class="flex gap-1" role="group" aria-label="Enhanced slot selection">
					{#each SLOT_KEYS as slot}
						<button
							onclick={() => (focusedSlot = slot)}
							class="btn btn-xs flex-1 {focusedSlot === slot ? 'btn-primary' : 'btn-ghost border border-base-300'}"
						>{slot}</button>
					{/each}
				</div>
				{/if}
				</div><!-- /instructions -->

				<!-- 🔍 SEARCH: "look selector" — Filter/Look preset: dropdown + ◀ ▶ arrows; remembers custom tweaks per Look -->
				<div class="flex items-center gap-1">
					<button
						onclick={() => cycleLook(-1)}
						class="btn btn-xs btn-square btn-ghost text-info"
						aria-label="Previous look"
					>&#9664;</button>
					<select
						value={slots[focusedSlot].selectedLook}
						onchange={(e) => applyLook((e.target as HTMLSelectElement).value)}
						class="select select-xs flex-1 min-w-0"
					>
						{#each LOOKS as l}
							<option value={l.name}>{l.name}</option>
						{/each}
					</select>
					<button
						onclick={() => cycleLook(1)}
						class="btn btn-xs btn-square btn-ghost text-info"
						aria-label="Next look"
					>&#9654;</button>
				</div>

				<!-- Sliders ── apply to focused slot only -->
				<!-- 🔍 SEARCH: "enhance sliders" — per-slot parameter controls -->
				<div class="flex flex-col gap-1.5">
					<!-- More… button — opens the 21-preset More Looks popup -->
					<button
						onclick={() => (showMore = !showMore)}
						class="btn btn-xs btn-ghost border border-base-300 w-full text-info {showMore ? 'bg-info/10' : ''}"
						title="Browse more looks and filters."
					>More…</button>
					{#each SLIDERS as s}
						{@const val      = slots[focusedSlot].values[s.key]}
						{@const thumbPct = (val - s.min) / (s.max - s.min) * 100}
						{@const zeroPct  = (0   - s.min) / (s.max - s.min) * 100}
						{@const fillL    = Math.min(thumbPct, zeroPct)}
						{@const fillW    = Math.abs(thumbPct - zeroPct)}
					{@const lookDef  = LOOKS.find(l => l.name === slots[focusedSlot].selectedLook)?.params}
					{@const isModified = lookDef !== undefined && val !== lookDef[s.key]}
					<div class="flex flex-col gap-0.5" title={s.tip}>
						<div class="flex items-center justify-between">
							<span class="text-xs font-medium">{s.label}</span>
							<span class="text-[10px] tabular-nums text-base-content/60 min-w-[3rem] text-right">
								{val > 0 ? '+' : ''}{val}%
							</span>
						</div>
						<!-- Custom slider: dark-gray track + cyan fill + cyan dot; dot at right = modified indicator -->
						<div class="flex items-center gap-1.5">
						<div
							class="relative h-5 flex-1 flex items-center cursor-pointer select-none"
								role="slider"
								aria-label={s.label}
								aria-valuenow={val}
								aria-valuemin={s.min}
								aria-valuemax={s.max}
								tabindex="0"
								onpointerdown={(e) => {
									draggingSlider = s.key;
									(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
									const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
									setSliderVal(s.key, Math.round(s.min + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (s.max - s.min)));
								}}
								onpointermove={(e) => {
									if (draggingSlider !== s.key) return;
									const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
									setSliderVal(s.key, Math.round(s.min + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (s.max - s.min)));
								}}
								onpointerup={() => { draggingSlider = null; }}
								onpointercancel={() => { draggingSlider = null; }}
								onkeydown={(e) => {
									if (e.key === 'ArrowRight' || e.key === 'ArrowUp')   { e.preventDefault(); setSliderVal(s.key, Math.min(s.max, val + 1)); }
									if (e.key === 'ArrowLeft'  || e.key === 'ArrowDown') { e.preventDefault(); setSliderVal(s.key, Math.max(s.min, val - 1)); }
								}}
							>
								<!-- Dark gray track -->
								<div class="absolute inset-x-0 h-[3px] rounded-full bg-base-content/20 pointer-events-none"></div>
								<!-- Cyan fill: from zero point to thumb -->
								<div
									class="absolute h-[3px] rounded-full bg-info pointer-events-none"
									style="left: {fillL}%; width: {fillW}%"
								></div>
								<!-- Cyan thumb dot -->
								<div
									class="absolute w-3 h-3 rounded-full bg-info shadow-md -translate-x-1/2 pointer-events-none"
									style="left: {thumbPct}%"
								></div>
							</div>
							<!-- Modified indicator dot — visible only when this slider differs from Look default -->
							<span
								class="w-1.5 h-1.5 rounded-full shrink-0 transition-opacity {isModified ? 'bg-info opacity-100' : 'opacity-0'}"
								title={isModified ? 'modified' : ''}
							></span>
							</div><!-- /slider+dot row -->
						</div>
					{/each}
				</div>

				<!-- ─── Quick Tune Map (2D pad) ──────────────────────── -->
				<!-- 🔍 SEARCH: "quick tune map" — 2D drag pad for fast warmth+contrast tuning -->
				<div class="flex flex-col gap-1">
					<span class="text-[10px] font-semibold uppercase tracking-wide text-base-content/50">Quick Tune Map</span>

					<!-- Axis labels (X) -->
					<div class="flex justify-between text-[9px] text-base-content/40 px-0.5">
						<span>← Cool</span><span>Warm →</span>
					</div>

					<!-- Map pad -->
					<div class="relative pl-5">
						<!-- Y label -->
						<div class="absolute left-0 top-0 h-full flex flex-col justify-between text-[9px] text-base-content/40 pointer-events-none pb-px">
							<span>Soft</span><span>Punchy</span>
						</div>
						<div
							bind:this={mapEl}
							role="slider"
							aria-label="Quick Tune Map — X: Warmth, Y: Contrast"
							aria-valuenow={0}
							tabindex="0"
							class="relative w-full aspect-[5/4] rounded border border-base-300 cursor-crosshair select-none"
					style="background: linear-gradient(to bottom right, hsl(0 0% 55%), hsl(0 0% 75%))"
							onpointerdown={(e) => { mapDragging = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); updateMapFromPointer(e); }}
							onpointermove={(e) => { if (mapDragging) updateMapFromPointer(e); }}
							onpointerup={() => (mapDragging = false)}
							onpointercancel={() => (mapDragging = false)}
						>
							<!-- Dot -->
							<div
								class="absolute w-3 h-3 rounded-full border-2 border-white shadow-md pointer-events-none -translate-x-1/2 -translate-y-1/2 transition-none {mapDragging ? 'bg-blue-400' : 'bg-blue-500'}"
								style="left: {mapX * 100}%; top: {mapY * 100}%"
							></div>
						</div>
					</div>
				</div>

				<!-- Save + Reset -->
				<div class="flex flex-col gap-1.5 mt-auto">
					<!-- 🔍 SEARCH: "save enhanced button" — saves focused slot as PNG next to original -->
					<button
						onclick={saveEnhanced}
						disabled={saveStatus === 'saving'}
						class="btn btn-xs btn-primary w-full disabled:opacity-60"
					>
						{#if saveStatus === 'saving'}Saving…{:else}💾 Save Enhanced {focusedSlot}{/if}
					</button>
					{#if saveStatus.startsWith('ok:')}
						<p class="text-[10px] text-success text-center truncate" title={saveStatus.slice(3)}>
							✓ Saved: {saveStatus.slice(3)}
						</p>
					{:else if saveStatus === 'error'}
						<p class="text-[10px] text-error text-center">✕ Save failed</p>
					{/if}
					<button onclick={resetFocusedSlot} class="btn btn-xs btn-ghost border border-base-300 w-full">
						Reset slot {focusedSlot}
					</button>
				</div>

			</div><!-- /controls -->
		</div><!-- /main area -->
	</div><!-- /overlay -->
{/if}

<!-- 🔍 SEARCH: "more popup" — More Looks preset picker (rendered outside overlay stack) -->
{#if visible && showMore}
	<EnhanceMorePopup
		selectedId={slots[focusedSlot].morePresetId}
		onSelect={applyMorePreset}
		onClose={() => (showMore = false)}
	/>
{/if}
