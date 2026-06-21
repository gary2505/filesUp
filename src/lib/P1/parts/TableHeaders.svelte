<!-- use only P1 panel Table Headers - Sortable column headers for Details view -->
<script lang="ts">
	import { onMount } from 'svelte';
	import SortChevron from '$lib/folderTree/parts/sort-chevron.svelte';
	import type { SortKey, SortDir } from '$lib/folderTree/sort/sortTree';
	import { folderTree } from '$lib/settings/registry';

	let { sortKey = 'name', sortDirection = 'asc', iconSize = 'medium', onsortChange }: {
		sortKey: string; sortDirection: 'asc' | 'desc'; iconSize: 'small' | 'medium' | 'large' | 'xlarge';
		onsortChange?: (detail: { key: string; direction: 'asc' | 'desc' }) => void;
	} = $props();

	// ✅ Responsive sizing based on iconSize (S=10px, M=12px, L=14px)
	let isSmall = $derived(iconSize === 'small');
	let isMedium = $derived(iconSize === 'medium');
	let headerFontClass = $derived(isSmall ? 'text-[10px]' : isMedium ? 'text-xs' : 'text-sm');
	let paddingClass = $derived(isSmall ? 'py-[2px] px-1' : isMedium ? 'py-0.5 px-2' : 'py-1 px-2');

	// Map display keys to sortTree keys
	function mapToSortKey(key: string): SortKey {
		switch (key) {
			case 'dateModified':
				return 'date';
			default:
				return key as SortKey;
		}
	}

	// Sort function (copied from DetailsView.svelte)
	function askSort(key: string) {
		const newDirection = sortKey === key && sortDirection === 'asc' ? 'desc' : 'asc';
		onsortChange?.({ key, direction: newDirection });
	}

	// Current sort state (copied from DetailsView.svelte)
	let current = $derived({ key: sortKey, direction: sortDirection });
	let mappedSortKey = $derived(mapToSortKey(sortKey));
	let sortDir = $derived(sortDirection as SortDir);

	// ✅ NEW: Resizable columns
	const DEFAULT_WIDTHS = {
		name: 600,
		dateModified: 180,
		size: 120,
		type: 120
	};

	let columnWidths = $state({ ...DEFAULT_WIDTHS });
	let resizing = $state<string | null>(null);
	let startX = 0;
	let startWidth = 0;

	onMount(async () => {
		// Load saved widths
		try {
			const sf = await folderTree.loadSession();
			const saved = (sf.p1ColumnWidths as Record<string, number>) ?? {};
			if (saved && Object.keys(saved).length > 0) {
				columnWidths = { ...DEFAULT_WIDTHS, ...saved };
			}
		} catch (e) {
			console.warn('[TableHeaders] Failed to load column widths:', e);
		}
	});

	function saveWidths() {
		folderTree.saveSession({ p1ColumnWidths: columnWidths });
	}

	function startResize(e: MouseEvent, column: string) {
		e.preventDefault();
		e.stopPropagation();
		resizing = column;
		startX = e.clientX;
		startWidth = columnWidths[column as keyof typeof columnWidths];

		document.addEventListener('mousemove', handleResize);
		document.addEventListener('mouseup', stopResize);
		document.body.style.cursor = 'col-resize';
		document.body.style.userSelect = 'none';
	}

	function handleResize(e: MouseEvent) {
		if (!resizing) return;
		const delta = e.clientX - startX;
		const newWidth = Math.max(60, startWidth + delta);
		columnWidths[resizing as keyof typeof columnWidths] = newWidth;
	}

	function stopResize() {
		if (resizing) {
			saveWidths();
			resizing = null;
		}
		document.removeEventListener('mousemove', handleResize);
		document.removeEventListener('mouseup', stopResize);
		document.body.style.cursor = '';
		document.body.style.userSelect = '';
	}

	function resetWidths() {
		columnWidths = { ...DEFAULT_WIDTHS };
		saveWidths();
	}
</script>

<!-- Sortable table headers with resizable columns -->
<thead class="bg-base-200 sticky top-0 z-10">
	<tr>
		<th
			class="cursor-pointer select-none {headerFontClass} {paddingClass} relative border-r-2 border-base-300"
			style="width: {columnWidths.name}px; min-width: 60px;"
			aria-sort={current.key === 'name'
				? current.direction === 'asc'
					? 'ascending'
					: 'descending'
				: 'none'}
			onclick={() => askSort('name')}
		>
			<div class="flex items-center justify-between">
				<span class="flex items-center gap-1">
					Name
					<SortChevron sortKey={mappedSortKey} {sortDir} me="name" />
				</span>
			</div>
			<!-- Resize handle -->
			<div
				class="resize-handle absolute top-0 right-0 w-2 h-full cursor-col-resize transition-colors {resizing ===
				'name'
					? 'bg-primary'
					: 'hover:bg-primary/30'}"
				role="presentation"
				onmousedown={(e) => startResize(e, 'name')}
				onclick={(e) => e.stopPropagation()}
				title="Drag to resize column"
			></div>
		</th>
		<th
			class="cursor-pointer select-none {headerFontClass} {paddingClass} relative border-r-2 border-base-300"
			style="width: {columnWidths.dateModified}px; min-width: 60px;"
			aria-sort={current.key === 'dateModified'
				? current.direction === 'asc'
					? 'ascending'
					: 'descending'
				: 'none'}
			onclick={() => askSort('dateModified')}
		>
			<div class="flex items-center justify-between">
				<span class="flex items-center gap-1">
					Date modified
					<SortChevron sortKey={mappedSortKey} {sortDir} me="date" />
				</span>
			</div>
			<!-- Resize handle -->
			<div
				class="resize-handle absolute top-0 right-0 w-2 h-full cursor-col-resize transition-colors {resizing ===
				'dateModified'
					? 'bg-primary'
					: 'hover:bg-primary/30'}"
				role="presentation"
				onmousedown={(e) => startResize(e, 'dateModified')}
				onclick={(e) => e.stopPropagation()}
				title="Drag to resize column"
			></div>
		</th>
		<th
			class="cursor-pointer select-none text-right {headerFontClass} {paddingClass} relative border-r-2 border-base-300"
			style="width: {columnWidths.size}px; min-width: 60px;"
			aria-sort={current.key === 'size'
				? current.direction === 'asc'
					? 'ascending'
					: 'descending'
				: 'none'}
			onclick={() => askSort('size')}
		>
			<div class="flex items-center justify-end">
				<span class="flex items-center gap-1">
					Size
					<SortChevron sortKey={mappedSortKey} {sortDir} me="size" />
				</span>
			</div>
			<!-- Resize handle -->
			<div
				class="resize-handle absolute top-0 right-0 w-2 h-full cursor-col-resize transition-colors {resizing ===
				'size'
					? 'bg-primary'
					: 'hover:bg-primary/30'}"
				role="presentation"
				onmousedown={(e) => startResize(e, 'size')}
				onclick={(e) => e.stopPropagation()}
				title="Drag to resize column"
			></div>
		</th>
		<th
			class="cursor-pointer select-none {headerFontClass} {paddingClass} relative"
			style="width: {columnWidths.type}px; min-width: 60px;"
			aria-sort={current.key === 'type'
				? current.direction === 'asc'
					? 'ascending'
					: 'descending'
				: 'none'}
			onclick={() => askSort('type')}
		>
			<div class="flex items-center justify-between">
				<span class="flex items-center gap-1">
					Type
					<SortChevron sortKey={mappedSortKey} {sortDir} me="type" />
				</span>
			</div>
			<!-- No resize handle on last column -->
		</th>
	</tr>
</thead>

<style>
	.resize-handle {
		/* Make the resize handle easier to grab with a wider invisible hit area */
		position: absolute;
		right: -4px;
		width: 8px;
		padding: 0 3px;
	}

	.resize-handle::before {
		content: '';
		position: absolute;
		top: 0;
		left: 50%;
		transform: translateX(-50%);
		width: 2px;
		height: 100%;
		background-color: currentColor;
		opacity: 0.3;
	}

	.resize-handle:hover::before {
		opacity: 0.7;
	}
</style>
