<!--
  FILE: src/lib/P3/Preview/enhance-more-popup.svelte
  USED BY: enhance-panel.svelte
  PURPOSE: "More Filters" preset picker popup — 21 additional presets with search, favorites, draggable.
  PERSISTENCE: Favorites stored in localStorage under "filesup.enhance.favoritePresets"
  SEARCH TAGS: "more presets", "favorites", "more popup", "more filters"
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { preview } from '$lib/settings/registry';

	// 🔍 SEARCH: "more presets" — 21 additional named looks with stable ids
	export interface MorePreset {
		id:     string;
		name:   string;
		group:  string;
		bw:     boolean;
		params: {
			enhance:      number;
			light:        number;
			contrast:     number;
			warmth:       number;
			vibrance:     number;
			clarity:      number;
			dynamicRange: number;
		};
	}

	const MORE_PRESETS: MorePreset[] = [
		// ── Film (6) ──────────────────────────────────────────────────────────
		{ id: 'film-warm',        name: 'Film Warm',         group: 'Film',         bw: false, params: { enhance:82, light: 3,  contrast: 10, warmth: 18, vibrance:  8, clarity:  8, dynamicRange:  8 } },
		{ id: 'film-cool',        name: 'Film Cool',         group: 'Film',         bw: false, params: { enhance:82, light: 3,  contrast: 10, warmth:-15, vibrance:  8, clarity:  8, dynamicRange:  8 } },
		{ id: 'matte',            name: 'Matte',             group: 'Film',         bw: false, params: { enhance:78, light: 6,  contrast:-10, warmth:  6, vibrance: -5, clarity: -5, dynamicRange: 20 } },
		{ id: 'fade',             name: 'Fade',              group: 'Film',         bw: false, params: { enhance:75, light:10,  contrast:-18, warmth:  4, vibrance: -8, clarity: -8, dynamicRange: 15 } },
		{ id: 'vintage',          name: 'Vintage',           group: 'Film',         bw: false, params: { enhance:80, light: 5,  contrast: -5, warmth: 22, vibrance:-10, clarity:  0, dynamicRange: 12 } },
		{ id: 'cinematic',        name: 'Cinematic',         group: 'Film',         bw: false, params: { enhance:85, light: 0,  contrast: 14, warmth: -6, vibrance: 10, clarity: 12, dynamicRange:  6 } },
		// ── Light & Tone (6) ──────────────────────────────────────────────────
		{ id: 'bright',           name: 'Bright',            group: 'Light & Tone', bw: false, params: { enhance:85, light:18,  contrast:  5, warmth:  4, vibrance:  6, clarity:  5, dynamicRange: 10 } },
		{ id: 'moody',            name: 'Moody',             group: 'Light & Tone', bw: false, params: { enhance:82, light:-8,  contrast: 12, warmth:  6, vibrance: -5, clarity: 10, dynamicRange:  6 } },
		{ id: 'high-contrast',    name: 'High Contrast',     group: 'Light & Tone', bw: false, params: { enhance:85, light: 0,  contrast: 30, warmth:  0, vibrance:  5, clarity: 15, dynamicRange: -5 } },
		{ id: 'low-contrast',     name: 'Low Contrast',      group: 'Light & Tone', bw: false, params: { enhance:80, light: 6,  contrast:-20, warmth:  3, vibrance:  0, clarity: -5, dynamicRange: 18 } },
		{ id: 'hdr-light',        name: 'HDR Light',         group: 'Light & Tone', bw: false, params: { enhance:88, light: 6,  contrast: 10, warmth:  0, vibrance:  6, clarity: 10, dynamicRange: 35 } },
		{ id: 'night-boost',      name: 'Night Boost',       group: 'Light & Tone', bw: false, params: { enhance:86, light:12,  contrast: -5, warmth:  5, vibrance:  5, clarity: -8, dynamicRange: 30 } },
		// ── Color (6) ─────────────────────────────────────────────────────────
		{ id: 'rich-color',       name: 'Rich Color',        group: 'Color',        bw: false, params: { enhance:88, light: 2,  contrast: 10, warmth:  3, vibrance: 30, clarity:  8, dynamicRange: 10 } },
		{ id: 'muted-color',      name: 'Muted Color',       group: 'Color',        bw: false, params: { enhance:82, light: 3,  contrast:  6, warmth:  2, vibrance:-15, clarity:  5, dynamicRange: 12 } },
		{ id: 'golden-hour',      name: 'Golden Hour',       group: 'Color',        bw: false, params: { enhance:85, light: 6,  contrast:  8, warmth: 28, vibrance: 15, clarity:  5, dynamicRange:  8 } },
		{ id: 'teal-orange',      name: 'Teal & Orange',     group: 'Color',        bw: false, params: { enhance:86, light: 0,  contrast: 16, warmth: -6, vibrance: 18, clarity: 10, dynamicRange:  5 } },
		{ id: 'pastel',           name: 'Pastel',            group: 'Color',        bw: false, params: { enhance:80, light:10,  contrast:-15, warmth:  6, vibrance: 12, clarity: -5, dynamicRange: 20 } },
		{ id: 'deep-blue',        name: 'Deep Blue',         group: 'Color',        bw: false, params: { enhance:84, light: 0,  contrast: 10, warmth:-25, vibrance: 10, clarity:  8, dynamicRange:  8 } },
		// ── B&W (3) ───────────────────────────────────────────────────────────
		{ id: 'bw-strong',        name: 'B&W Strong',        group: 'B&W',          bw: true,  params: { enhance:80, light: 2,  contrast: 20, warmth:  0, vibrance:  0, clarity: 15, dynamicRange: 10 } },
		{ id: 'bw-soft',          name: 'B&W Soft',          group: 'B&W',          bw: true,  params: { enhance:75, light: 6,  contrast:-10, warmth:  0, vibrance:  0, clarity: -5, dynamicRange: 22 } },
		{ id: 'bw-high-contrast', name: 'B&W High Contrast', group: 'B&W',          bw: true,  params: { enhance:82, light: 0,  contrast: 35, warmth:  0, vibrance:  0, clarity: 12, dynamicRange: -5 } },
	];

	const LS_KEY = 'enhanceFavoritePresets'; // settings.ts key

	// Props
	let {
		selectedId = '',
		onSelect,
		onClose,
	}: {
		selectedId?: string;
		onSelect:  (preset: MorePreset) => void;
		onClose:   () => void;
	} = $props();

	// 🔍 SEARCH: "favorites" — favorite preset ids persisted in localStorage
	let favoriteIds: string[] = $state([]);
	let query:       string   = $state('');
	let popupEl:  HTMLDivElement | null = $state(null);
	let scrollEl: HTMLDivElement | null = $state(null);

	// 🔍 SEARCH: "keyboard nav" — arrow-key / Home / End navigation through the flat item list
	let focusedIdx = $state(-1);

	// 🔍 SEARCH: "drag" — draggable popup via header
	let posX     = $state(0);
	let posY     = $state(108);
	let dragging = $state(false);
	let dragAnchorX = 0;
	let dragAnchorY = 0;

	function onDragStart(e: PointerEvent) {
		dragging = true;
		dragAnchorX = e.clientX - posX;
		dragAnchorY = e.clientY - posY;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function onDragMove(e: PointerEvent) {
		if (!dragging) return;
		posX = e.clientX - dragAnchorX;
		posY = e.clientY - dragAnchorY;
	}
	function onDragEnd() { dragging = false; }

	function loadFavorites() {
		void preview.loadSettings().then((file) => {
			const stored = (file.enhanceFavoritePresets as string[]) ?? [];
			favoriteIds = Array.isArray(stored) ? stored : [];
		}).catch(() => { favoriteIds = []; });
	}

	function saveFavorites() {
		void preview.saveSettings({ enhanceFavoritePresets: favoriteIds });
	}

	function toggleFavorite(id: string, e: Event) {
		e.stopPropagation();
		favoriteIds = favoriteIds.includes(id)
			? favoriteIds.filter(f => f !== id)
			: [...favoriteIds, id];
		saveFavorites();
	}

	// Derived filtered lists
	let filtered = $derived(
		query.trim() === ''
			? MORE_PRESETS
			: MORE_PRESETS.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase()))
	);
	let favPresets = $derived(filtered.filter(p => favoriteIds.includes(p.id)));

	// 🔍 SEARCH: "grouped" — presets grouped by category for the All Filters section
	const GROUP_ORDER = ['Film', 'Light & Tone', 'Color', 'B&W'];
	let groupedFiltered = $derived.by(() => {
		const map: Record<string, MorePreset[]> = {};
		for (const p of filtered) {
			if (!map[p.group]) map[p.group] = [];
			map[p.group].push(p);
		}
		return GROUP_ORDER.filter(g => map[g]?.length).map(g => ({ group: g, items: map[g] }));
	});

	// Flat ordered list of all visible items (favorites first, then grouped) — used by keyboard nav
	let allItems = $derived([...favPresets, ...groupedFiltered.flatMap(g => g.items)]);

	// Start index of each group inside allItems (for template index math)
	let groupOffsets = $derived.by(() => {
		const offsets: Record<string, number> = {};
		let i = favPresets.length;
		for (const { group, items } of groupedFiltered) {
			offsets[group] = i;
			i += items.length;
		}
		return offsets;
	});

	// Reset keyboard focus when the query changes
	$effect(() => { query; focusedIdx = -1; });

	// Scroll the keyboard-focused row into view
	$effect(() => {
		if (focusedIdx < 0 || !scrollEl) return;
		scrollEl.querySelector<HTMLElement>(`[data-kidx="${focusedIdx}"]`)?.scrollIntoView({ block: 'nearest' });
	});

	// Esc closes popup; Arrow/Home/End navigates list and previews preset; Enter = apply+close
	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onClose();
			return;
		}
		const total = allItems.length;
		if (total === 0) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault(); e.stopPropagation();
			focusedIdx = focusedIdx < total - 1 ? focusedIdx + 1 : 0;
			onSelect(allItems[focusedIdx]);
			return;
		}
		if (e.key === 'ArrowUp') {
			e.preventDefault(); e.stopPropagation();
			focusedIdx = focusedIdx > 0 ? focusedIdx - 1 : total - 1;
			onSelect(allItems[focusedIdx]);
			return;
		}
		if (e.key === 'Home') {
			e.preventDefault(); e.stopPropagation();
			focusedIdx = 0;
			onSelect(allItems[0]);
			return;
		}
		if (e.key === 'End') {
			e.preventDefault(); e.stopPropagation();
			focusedIdx = total - 1;
			onSelect(allItems[total - 1]);
			return;
		}
		// Enter = close (preset already applied via arrow-key preview)
		if (e.key === 'Enter' && focusedIdx >= 0) {
			e.preventDefault(); e.stopPropagation();
			onClose();
		}
	}

	onMount(() => {
		loadFavorites();
		// Align to right side initially (mirror old fixed position)
		posX = window.innerWidth - 264 - 160 - 8;
		// capture phase so we beat the panel's keydown handler
		window.addEventListener('keydown', handleKeydown, true);
	});
	onDestroy(() => {
		window.removeEventListener('keydown', handleKeydown, true);
	});
</script>

<!-- 🔍 SEARCH: "more popup" — backdrop + draggable popup panel -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
	class="fixed inset-0 z-[210]"
	onpointerdown={(e) => { if (popupEl && !popupEl.contains(e.target as Node)) onClose(); }}
>
	<!-- Popup panel — draggable, positioned via posX/posY -->
	<div
		bind:this={popupEl}
		class="absolute w-[160px] max-h-[68vh] flex flex-col bg-base-100 border border-base-300 rounded-lg shadow-2xl overflow-hidden"
		style="left:{posX}px; top:{posY}px;"
		role="dialog"
		aria-label="More Filters"
		tabindex="-1"
		onpointerdown={(e) => e.stopPropagation()}
	>
		<!-- Header — drag handle -->
		<div
			class="flex items-center justify-between px-3 py-2 bg-base-200 border-b border-base-300 shrink-0 cursor-grab {dragging ? 'cursor-grabbing select-none' : ''}"
			onpointerdown={onDragStart}
			onpointermove={onDragMove}
			onpointerup={onDragEnd}
			onpointercancel={onDragEnd}
		>
			<span class="text-xs font-semibold">More Filters</span>
			<!-- svelte-ignore a11y_consider_explicit_label -->
			<button
				onclick={onClose}
				onpointerdown={(e) => e.stopPropagation()}
				class="btn btn-xs btn-circle btn-ghost"
				aria-label="Close"
			>✕</button>
		</div>

		<!-- Search + Cancel -->
		<div class="flex items-center gap-1 px-2 py-1.5 shrink-0 border-b border-base-300">
			<!-- svelte-ignore a11y_autofocus -->
			<input
				type="text"
				bind:value={query}
				placeholder="Search…"
				class="input input-xs flex-1 min-w-0"
				autofocus
			/>
			{#if query}
				<!-- svelte-ignore a11y_consider_explicit_label -->
				<button
					onclick={() => (query = '')}
					class="btn btn-xs btn-circle btn-ghost text-base-content/50"
					title="Clear search"
					aria-label="Clear search"
				>↺</button>
			{/if}
		</div>

		<!-- Scrollable list -->
		<div bind:this={scrollEl} class="overflow-y-auto flex-1 flex flex-col min-h-0">

			<!-- ── Favorites section ─────────────────────────────────── -->
			{#if favPresets.length > 0}
			<div class="px-2 pt-2 pb-1 shrink-0">
				<div class="text-[9px] font-semibold uppercase tracking-widest text-base-content/40 mb-0.5 px-1">Favorites</div>
				{#each favPresets as p, fi (p.id)}
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						data-kidx={fi}
						class="flex items-center justify-between rounded px-1.5 py-0.5 cursor-pointer hover:bg-base-200 transition-colors
							{selectedId === p.id ? 'bg-primary/15 text-primary' : ''}
							{focusedIdx === fi ? 'ring-1 ring-inset ring-primary/50' : ''}"
						onclick={() => onSelect(p)}
						ondblclick={onClose}
					>
						<span class="text-xs truncate flex-1">{p.name}</span>
						<button
							class="btn btn-xs btn-circle btn-ghost text-warning shrink-0"
							onclick={(e) => toggleFavorite(p.id, e)}
							title="Remove from favorites"
							aria-label="Remove from favorites"
						>★</button>
					</div>
				{/each}
			</div>
			<div class="border-t border-base-300 mx-2 shrink-0"></div>
			{/if}

			<!-- ── All Filters section — grouped by category ────────── -->
			<div class="px-2 pt-1.5 pb-3">
				{#if groupedFiltered.length === 0}
					<p class="text-[10px] text-base-content/40 italic py-1 px-1">No matches.</p>
				{:else}
					{#each groupedFiltered as { group, items }}
						<!-- Group heading -->
						<div class="text-[9px] font-semibold uppercase tracking-widest text-base-content/40 mt-2 mb-0.5 px-1">{group}</div>
					{#each items as p, ii (p.id)}
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						{@const kidx = groupOffsets[group] + ii}
						<div
							data-kidx={kidx}
							class="flex items-center justify-between rounded px-1.5 py-0.5 cursor-pointer hover:bg-base-200 transition-colors
								{selectedId === p.id ? 'bg-primary/15 text-primary' : ''}
								{focusedIdx === kidx ? 'ring-1 ring-inset ring-primary/50' : ''}"
								onclick={() => onSelect(p)}
								ondblclick={onClose}
							>
								<span class="text-xs truncate flex-1">{p.name}</span>
								<button
									class="btn btn-xs btn-circle btn-ghost shrink-0 {favoriteIds.includes(p.id) ? 'text-warning' : 'text-base-content/25 hover:text-warning'}"
									onclick={(e) => toggleFavorite(p.id, e)}
									title={favoriteIds.includes(p.id) ? 'Remove from favorites' : 'Add to favorites'}
									aria-label={favoriteIds.includes(p.id) ? 'Remove from favorites' : 'Add to favorites'}
								>{favoriteIds.includes(p.id) ? '★' : '☆'}</button>
							</div>
						{/each}
					{/each}
				{/if}
			</div>

		</div><!-- /scrollable list -->
	</div>
</div>
