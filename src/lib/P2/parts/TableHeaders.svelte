<!-- Table Headers - Sortable column headers for Details view (P2 version) -->
<script lang="ts">

	import { columnWidthsStore } from '../store/columnWidths.store';
	import HeaderChevronMenu from './HeaderChevronMenu.svelte';
	import { compareModeCtrl } from '$lib/features/compare/compare-mode-controller.svelte';
	const compareModeActive = $derived(compareModeCtrl.compareModeActive);
	import {
		fetchGroupBuckets,
		clearBucketCache,
		type GroupBucket,
		type GroupColumn
	} from '$lib/P2/store/grouping.store';

	let {
		sortKey = 'name',
		sortDirection = 'asc',
		folderPath = '',
		hideDateColumn = false,
		onsortChange,
		onfiltersChanged
	}: {
		sortKey: string;
		sortDirection: 'asc' | 'desc';
		folderPath: string;
		hideDateColumn?: boolean;
		onsortChange?: (detail: { key: string; direction: 'asc' | 'desc' }) => void;
		onfiltersChanged?: (detail: { column: GroupColumn; activeBuckets: Set<string>; isOnlyFiles: boolean }) => void;
	} = $props();

	// ⚡ Store per-column directions (each column remembers its own direction)
	let columnDirections: Record<string, 'asc' | 'desc'> = $state({
		name: 'asc',
		dateModified: 'asc',
		size: 'asc',
		type: 'asc'
	});

	// Sync incoming sortDirection with stored column direction
	$effect(() => {
		if (sortKey && sortDirection) {
			columnDirections[sortKey] = sortDirection;
		}
	});

	function askSort(key: string) {
		// Toggle the clicked column's stored direction
		const currentDir = columnDirections[key] || 'asc';
		const newDirection = currentDir === 'asc' ? 'desc' : 'asc';
		columnDirections[key] = newDirection;

		// console.log('🔄 [TableHeaders] Sort requested:', { key, oldDir: currentDir, newDir: newDirection });
		onsortChange?.({ key, direction: newDirection });
	}

	let current = $derived({ key: sortKey, direction: sortDirection });

	// ✅ Resizable columns with % widths
	let resizing = $state<string | null>(null);
	let startX = $state(0);
	let startWidth = $state(0);
	let containerWidth = $state(0);

	function startResize(e: MouseEvent, column: string) {
		e.preventDefault();
		e.stopPropagation();

		// Get container width for % calculation
		const tableHeader = (e.target as HTMLElement).closest('thead');
		if (tableHeader) {
			containerWidth = tableHeader.clientWidth;
		}

		resizing = column;
		startX = e.clientX;
		startWidth = $columnWidthsStore[column as keyof typeof $columnWidthsStore];

		document.addEventListener('mousemove', handleResize);
		document.addEventListener('mouseup', stopResize);
		document.body.style.cursor = 'col-resize';
		document.body.style.userSelect = 'none';
	}

	function handleResize(e: MouseEvent) {
		if (!resizing || !containerWidth) return;
		const deltaPx = e.clientX - startX;
		const deltaPct = (deltaPx / containerWidth) * 100;
		const newWidth = Math.max(5, startWidth + deltaPct); // Min 5%

		columnWidthsStore.update((widths) => ({
			...widths,
			[resizing as string]: newWidth
		}));
	}

	function stopResize() {
		if (resizing) {
			resizing = null;
		}
		document.removeEventListener('mousemove', handleResize);
		document.removeEventListener('mouseup', stopResize);
		document.body.style.cursor = '';
		document.body.style.userSelect = '';
	}

	// Bucket management
	let nameBuckets = $state<GroupBucket[]>([]);
	let dateBuckets = $state<GroupBucket[]>([]);
	let sizeBuckets = $state<GroupBucket[]>([]);
	let typeBuckets = $state<GroupBucket[]>([]);

	async function loadBuckets(column: GroupColumn, isOnlyFiles: boolean = false) {
		if (!folderPath) return;

		console.log('[TableHeaders] 🔄 LOADING BUCKETS:', { folderPath, column, isOnlyFiles });

		const buckets = await fetchGroupBuckets(folderPath, column, isOnlyFiles);

		console.log('[TableHeaders] ✅ BUCKETS LOADED:', {
			column,
			count: buckets.length,
			buckets: buckets.map((b) => ({ id: b.id, label: b.label, count: b.count, order: b.order }))
		});

		if (column === 'name') nameBuckets = buckets;
		else if (column === 'dateModified') dateBuckets = buckets;
		else if (column === 'size') sizeBuckets = buckets;
		else if (column === 'type') typeBuckets = buckets;
	}

	function handleFiltersChanged(detail: { column: GroupColumn; activeBuckets: Set<string>; isOnlyFiles: boolean }) {
		onfiltersChanged?.(detail);
	}

	// Clear bucket cache when folder changes
	$effect(() => {
		if (folderPath) {
			clearBucketCache(folderPath);
			nameBuckets = [];
			dateBuckets = [];
			sizeBuckets = [];
			typeBuckets = [];
		}
	});
</script>

<thead class="bg-base-200 sticky top-0 z-[83]">
	<tr>
		<th
			class="cursor-pointer select-none py-2 px-3 relative border-r border-base-300"
			style="width: {$columnWidthsStore.name}%; min-width: 100px; font-size: 1.125rem !important;"
			aria-sort={current.key === 'name'
				? current.direction === 'asc'
					? 'ascending'
					: 'descending'
				: 'none'}
			onclick={() => askSort('name')}
		>
			<div class="flex items-center justify-between">
				<span>
					Name <span class:active={current.key === 'name'}
						>{(columnDirections.name || 'asc') === 'asc' ? '▲' : '▼'}</span
					>
				</span>
					<span role="none" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
					<HeaderChevronMenu
						column="name"
						{folderPath}
						buckets={nameBuckets}
						onmenuOpened={(data) => loadBuckets('name', data.isOnlyFiles)}
						{onfiltersChanged}
					/>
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
		{#if !hideDateColumn}
			<th
				class="cursor-pointer select-none py-2 px-3 relative border-r border-base-300"
				style="width: {$columnWidthsStore.dateModified}%; min-width: 120px;"
				aria-sort={current.key === 'dateModified'
					? current.direction === 'asc'
						? 'ascending'
						: 'descending'
					: 'none'}
				onclick={() => askSort('dateModified')}
			>
				<div class="flex items-center justify-between">
					<span>
						Date <span class:active={current.key === 'dateModified'}
							>{(columnDirections.dateModified || 'asc') === 'asc' ? '▲' : '▼'}</span
						>
					</span>
					<span role="none" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
						<HeaderChevronMenu
							column="dateModified"
							{folderPath}
							buckets={dateBuckets}
							onmenuOpened={(data) => loadBuckets('dateModified', data.isOnlyFiles)}
							{onfiltersChanged}
						/>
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
		{/if}
		<th
			class="cursor-pointer select-none py-2 px-3 relative border-r border-base-300"
			style="width: {$columnWidthsStore.size}%; min-width: 80px;"
			aria-sort={current.key === 'size'
				? current.direction === 'asc'
					? 'ascending'
					: 'descending'
				: 'none'}
			onclick={() => askSort('size')}
		>
			<div class="flex items-center justify-center">
				<span>
					Size <span class:active={current.key === 'size'}
						>{(columnDirections.size || 'asc') === 'asc' ? '▲' : '▼'}</span
					>
				</span>
				<span role="none" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
					<HeaderChevronMenu
						column="size"
						{folderPath}
						buckets={sizeBuckets}
						onmenuOpened={(data) => loadBuckets('size', data.isOnlyFiles)}
						{onfiltersChanged}
					/>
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
			class="cursor-pointer select-none py-2 px-3 relative"
			style="width: {$columnWidthsStore.type}%; min-width: 24px;"
			aria-sort={current.key === 'type'
				? current.direction === 'asc'
					? 'ascending'
					: 'descending'
				: 'none'}
			onclick={() => askSort('type')}
		>
			<div class="flex items-center justify-between">
				<span>
					Type <span class:active={current.key === 'type'}
						>{(columnDirections.type || 'asc') === 'asc' ? '▲' : '▼'}</span
					>
				</span>
				<span role="none" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
					<HeaderChevronMenu
						column="type"
						{folderPath}
						buckets={typeBuckets}
						onmenuOpened={(data) => loadBuckets('type', data.isOnlyFiles)}
						{onfiltersChanged}
					/>
				</span>
			</div>
			<!-- No resize handle on last column -->
		</th>
		{#if compareModeActive}
		<th
			class="select-none py-2 px-1 text-center"
			style="width: 60px; min-width: 60px; max-width: 60px; border-left: 1px solid oklch(var(--bc) / 0.2);"
			title="Comparison status"
		>
			<div style="display: flex; justify-content: center; align-items: center;"><span>Δ</span></div>
		</th>
		{/if}
	</tr>
</thead>

<style>
	thead {
		position: sticky;
		top: 0;
		z-index: 5;
	}

	th {
		text-align: left;
		font-weight: 600;
		border-top: 0;
		border-bottom: 0;
		border-left: 0;
		user-select: none;

		/* 🔧 Darker grey using DaisyUI base-content */
		color: hsl(var(--bc));
		font-size: 1rem;
	}

	/* Size column should be center-aligned */
	th:nth-child(3) {
		text-align: center;
	}

	th:hover {
		background: hsl(var(--b3) / 0.5);
	}

	th > div {
		font-size: 0.75rem !important;
		color: hsl(var(--bc)) !important;
	}

	th > div > span {
		opacity: 1 !important;
	}

	th span span {
		opacity: 0.3;
		font-size: 0.75em;
		margin-left: 4px;
	}

	th span span.active {
		opacity: 1;
		font-weight: bold;
	}

	.resize-handle {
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
