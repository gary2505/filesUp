<!--
This is GridView.svelte
Used by: $lib/folderViews/ViewHost.svelte
Purpose: Renders folder contents as a responsive grid with file icons/thumbnails; supports sorting, multi-select, double-click to open, and context menus with performance tracking
Trigger: User switches to grid view mode in ViewHost
Event Flow: Items rendered → click toggles selection → double-click dispatches 'open' → right-click dispatches 'contextmenu' → sort/iconSize settings adjust layout → performance logging for large sets
Functions: handleClick(item, ev), cellSize(iconSize), compare(a, b) - sorting logic, logRenderPerformance(operation, itemCount)
-->

<script lang="ts">
	import { onMount } from 'svelte';
	import type { ViewProps, ViewEvents, FileItem } from './view.types';

	let {
		items,
		settings,
		selection,
		loading = false,
		sortKey = 'name',
		sortDirection = 'asc',
		foldersFirst = true,
		caseInsensitive = true,
		preSorted = true,
		onpreview,
		oncontextmenu,
		onopen,
	}: {
		items: ViewProps['items'];
		settings: ViewProps['settings'];
		selection: ViewProps['selection'];
		loading?: boolean;
		sortKey?: 'name' | 'size' | 'type' | 'modifiedAt' | 'createdAt' | 'dateModified' | 'dateCreated';
		sortDirection?: 'asc' | 'desc';
		foldersFirst?: boolean;
		caseInsensitive?: boolean;
		preSorted?: boolean;
		onpreview?: (detail: { item: FileItem }) => void;
		oncontextmenu?: (detail: { item: FileItem; x: number; y: number }) => void;
		onopen?: (detail: { item: FileItem }) => void;
	} = $props();

	export const emptyLabel: string = 'No items'; // External reference only

	// Normalize sortKey to handle both naming conventions
	let normalizedSortKey = $derived(
		sortKey === 'dateModified' ? 'modifiedAt' : sortKey === 'dateCreated' ? 'createdAt' : sortKey
	);

	// ✅ PERFORMANCE: Track rendering performance for large image sets
	let renderStartTime = 0;
	let lastItemCount = 0;

	function logRenderPerformance(operation: string, itemCount: number) {
		const duration = performance.now() - renderStartTime;

		if (itemCount > 50 || duration > 100) {
			console.log(`🎨 [GridView] ${operation}:`, {
				itemCount,
				duration: `${duration.toFixed(1)}ms`,
				avgPerItem: itemCount > 0 ? `${(duration / itemCount).toFixed(2)}ms/item` : 'N/A',
				performance: duration > 500 ? '🔴 SLOW' : duration > 200 ? '🟡 MODERATE' : '🟢 FAST',
				timestamp: new Date().toISOString().split('T')[1].split('.')[0]
			});
		}
	}

	onMount(() => {
		renderStartTime = performance.now();
		console.log(`🎨 [GridView] Component mounted with ${items?.length || 0} items`, {
			sortKey,
			sortDirection,
			normalizedSortKey:
				sortKey === 'dateModified'
					? 'modifiedAt'
					: sortKey === 'dateCreated'
						? 'createdAt'
						: sortKey
		});
	});

	$effect(() => {
		if (items && items.length !== lastItemCount) {
			logRenderPerformance('Render Complete', items.length);
			lastItemCount = items.length;
		}
	});

	// Track reactive updates for items
	$effect(() => {
		if (items) {
			renderStartTime = performance.now();
		}
	});

	// Safer type for TS (optional):
	// function cellSize(icon: ViewProps['settings']['iconSize']): string {
	function cellSize(icon: typeof settings.iconSize): string {
		if (icon === 'large') return 'w-28';
		if (icon === 'small') return 'w-16';
		return 'w-20'; // medium
	}

	function handleClick(item: FileItem, ev: MouseEvent) {
		const multi = ev.ctrlKey || ev.metaKey || ev.shiftKey;
		selection.toggle(item.id, multi);
	}

	// ---------- Sorting helpers ----------
	function s(str: string | undefined) {
		return caseInsensitive ? (str ?? '').toLowerCase() : (str ?? '');
	}
	function num(v: number | Date | undefined | null): number {
		if (v instanceof Date) return v.valueOf();
		if (v === undefined || v === null) return Number.NaN;
		return v;
	}
	function extOf(item: FileItem): string {
		if (item.kind === 'folder') return ''; // folders group together via foldersFirst
		if ((item as any).ext) return String((item as any).ext).toLowerCase();
		const n = item.name ?? '';
		const i = n.lastIndexOf('.');
		return i >= 0 ? n.slice(i + 1).toLowerCase() : '';
	}

	function compare(a: FileItem, b: FileItem): number {
		// Folders first
		if (foldersFirst) {
			const af = a.kind === 'folder';
			const bf = b.kind === 'folder';
			if (af !== bf) return af ? -1 : 1;
		}

		// Primary key (use normalizedSortKey to handle both naming conventions)
		let c = 0;
		switch (normalizedSortKey) {
			case 'name':
				c = s(a.name).localeCompare(s(b.name));
				break;
			case 'type': {
				const at = extOf(a),
					bt = extOf(b);
				c = at.localeCompare(bt);
				break;
			}
			case 'size': {
				const asz = num(a.size);
				const bsz = num(b.size);
				// Put unknown sizes at the end consistently
				if (Number.isNaN(asz) && Number.isNaN(bsz)) c = 0;
				else if (Number.isNaN(asz)) c = 1;
				else if (Number.isNaN(bsz)) c = -1;
				else c = asz - bsz;
				break;
			}
			case 'modifiedAt': {
				const am = num((a as any).modifiedAt);
				const bm = num((b as any).modifiedAt);
				if (Number.isNaN(am) && Number.isNaN(bm)) c = 0;
				else if (Number.isNaN(am)) c = 1;
				else if (Number.isNaN(bm)) c = -1;
				else c = am - bm;
				break;
			}
			case 'createdAt': {
				const ac = num((a as any).createdAt);
				const bc = num((b as any).createdAt);
				if (Number.isNaN(ac) && Number.isNaN(bc)) c = 0;
				else if (Number.isNaN(ac)) c = 1;
				else if (Number.isNaN(bc)) c = -1;
				else c = ac - bc;
				break;
			}
			default:
				c = s(a.name).localeCompare(s(b.name));
				break;
		}

		if (c === 0) {
			// Stable-ish fallback by name so the list still changes predictably
			c = s(a.name).localeCompare(s(b.name));
		}

		return sortDirection === 'desc' ? -c : c;
	}

	// 🔁 Recompute whenever items or sort props change
	let displayItems: FileItem[] = $state([]);
	// ✅ FIXED: Only sort if preSorted=false (trust parent sorting by default)
	$effect(() => {
		if (preSorted) {
			// ✅ Trust parent sorting (already sorted by FolderTreePanel → applySortGroup)
			displayItems = Array.isArray(items) ? items : [];
			const renderTime = performance.now() - renderStartTime;
			// Silent render tracking (enable for debugging if needed)
		} else {
			// ❌ OLD: Local sorting (for backward compatibility)
			const _deps = [normalizedSortKey, sortDirection, items];
			console.log('🔄 [GridView] Local sorting (preSorted=false):', {
				itemsCount: items?.length || 0,
				sortKey,
				normalizedSortKey,
				sortDirection
			});
			displayItems = Array.isArray(items) ? [...items].sort(compare) : [];
		}
	});
</script>

{#if loading}
	<div class="p-4 text-sm opacity-70">Loading…</div>
{:else if displayItems.length > 0}
	<div
		class="grid auto-rows-min gap-3
              [grid-template-columns:repeat(auto-fill,minmax(8rem,1fr))]"
	>
		{#each displayItems as item (item.id)}
			<button
				class="group text-left rounded-2xl border border-base-300 p-3 hover:shadow
               focus:outline-none focus-visible:ring focus-visible:ring-primary/50
               {selection.isSelected(item.id) ? 'ring ring-primary/40' : ''}"
				title={item.path}
				onclick={(e) => handleClick(item, e)}
				ondblclick={() => onopen?.({ item })}
				onmouseenter={() => onpreview?.({ item })}
				oncontextmenu={(e) => {
					e.preventDefault();
					oncontextmenu?.({ item, x: e.clientX, y: e.clientY });
				}}
			>
				<div
					class="mx-auto {cellSize(
						settings.iconSize
					)} aspect-square rounded-xl bg-base-200 grid place-items-center text-2xl"
				>
					{item.kind === 'folder' ? '📁' : '📄'}
				</div>
				<div class="mt-2 text-xs leading-tight truncate" title={item.name}>{item.name}</div>
			</button>
		{/each}
	</div>
{/if}
