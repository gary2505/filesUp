<script lang="ts">
	import { onMount } from 'svelte';
	import type { ViewProps, ViewEvents, FileItem } from './view.types';
	import { formatBytes, formatDate, typeLabel } from './format';
	import IconForFile from '$lib/components/Icon-for-file.svelte';

	// ✅ Virtualization for large datasets
	let VirtualListHostCmp: any = $state(null);
	onMount(async () => {
		const module = await import('$lib/components/virtual-list-host.svelte');
		VirtualListHostCmp = module.default || module;
	});

	let {
		items,
		settings,
		selection,
		loading = false,
		sortKey = 'name',
		sortDirection = 'asc',
		onopen,
		oncontextmenu,
		onsortChange,
	}: {
		items: ViewProps['items'];
		settings: ViewProps['settings'];
		selection: ViewProps['selection'];
		loading: boolean;
		sortKey: string;
		sortDirection: 'asc' | 'desc';
		onopen?: (detail: { item: FileItem }) => void;
		oncontextmenu?: (detail: { item: FileItem; x: number; y: number }) => void;
		onsortChange?: (detail: { key: string; direction: 'asc' | 'desc' }) => void;
	} = $props();

	export const emptyLabel: string = 'No items'; // External reference only

	type SortKey = 'name' | 'modifiedAt' | 'createdAt' | 'size' | 'type';

	// ✅ Responsive sizing based on iconSize setting
	let iconSize = $derived(settings?.iconSize || 'medium');
	let isSmall = $derived(iconSize === 'small');
	let isMedium = $derived(iconSize === 'medium');
	let isLarge = $derived(iconSize === 'large');

	// Font and padding classes (S=10px, M=12px, L=14px)
	let fontClass = $derived(isSmall ? 'text-[10px]' : isMedium ? 'text-xs' : 'text-sm');
	let dateFontClass = $derived(isSmall ? 'text-[7px]' : isMedium ? 'text-[9px]' : 'text-[11px]'); // -3px from main
	let smallFontClass = $derived(isSmall ? 'text-[7px]' : isMedium ? 'text-[9px]' : 'text-[11px]'); // Same as date for Size/Type
	let paddingClass = $derived(isSmall ? 'py-[2px] px-1' : isMedium ? 'py-0.5 px-2' : 'py-1 px-2');
	let headerFontClass = $derived(isSmall ? 'text-[10px]' : isMedium ? 'text-xs' : 'text-sm');
	let tableClass = $derived(isSmall ? 'table-xs' : 'table-sm');

	// ✅ Row height for virtualization (matches padding + font size)
	let rowHeight = $derived(isSmall ? 24 : isMedium ? 28 : 40);

	// ✅ Enable virtualization for large datasets (>100 items)
	let useVirtualization = $derived(items.length > 100 && !!VirtualListHostCmp);

	// ✅ LOGGING: Monitor size changes
	$effect(() => {
		console.log('📊 [DetailsView] Size config:', {
			iconSize,
			itemCount: items.length,
			useVirtualization: items.length > 100,
			rowHeight: isSmall ? 24 : isMedium ? 28 : 40,
			fontSizes: {
				name: isSmall ? '10px' : isMedium ? '12px' : '14px',
				date: isSmall ? '7px' : isMedium ? '9px' : '11px',
				size: isSmall ? '7px' : isMedium ? '9px' : '11px',
				type: isSmall ? '7px' : isMedium ? '9px' : '11px'
			},
			classes: {
				font: fontClass,
				dateFont: dateFontClass,
				smallFont: smallFontClass,
				padding: paddingClass
			}
		});
	});

	// File type icons - now using centralized IconService
	// Removed duplicated getFileIcon function (consolidated into IconService)

	import { coerceDate, getModifiedAt } from './date-utils';

	function modifiedMs(item: FileItem): number | null {
		const d = getModifiedAt(item);
		return d ? d.getTime() : null;
	}

	function modifiedDisplay(item: FileItem): string {
		const ms = modifiedMs(item);
		return ms != null ? formatDate(ms) : '——';
	}

	// Map external sort keys to internal keys
	const mapToLocalKey = (externalKey: string): SortKey => {
		const keyMap: Record<string, SortKey> = {
			name: 'name',
			dateModified: 'modifiedAt',
			dateCreated: 'createdAt',
			size: 'size',
			type: 'type'
		};
		return keyMap[externalKey] || 'name';
	};

	// Map internal sort keys back to external API
	const mapToExternalKey = (local: SortKey): string => {
		const m: Record<SortKey, string> = {
			name: 'name',
			modifiedAt: 'dateModified',
			createdAt: 'dateCreated',
			size: 'size',
			type: 'type'
		};
		return m[local] ?? 'name';
	};

	// Reactive current sort state based on external props
	let current: { key: SortKey; direction: 'asc' | 'desc' } = $derived({
		key: mapToLocalKey(sortKey),
		direction: sortDirection
	});

	function askSort(key: SortKey) {
		const direction = current.key === key && current.direction === 'asc' ? 'desc' : 'asc';
		const externalKey = mapToExternalKey(key);
		// console.log('🔄 [DetailsView] Sort requested:', { key: externalKey, direction });
		onsortChange?.({ key: externalKey as any, direction });
	}

	function rowClick(item: FileItem, ev: MouseEvent) {
		const multi = ev.ctrlKey || ev.metaKey || ev.shiftKey;
		selection.toggle(item.id, multi);
	}
</script>

<div class="overflow-auto rounded-xl border border-base-300">
	<table class="table table-zebra {tableClass}">
		<thead class="bg-base-200 sticky top-0 z-10">
			<tr>
				<th class="w-6 {paddingClass}"></th>
				<th
					class="cursor-pointer select-none {headerFontClass} {paddingClass}"
					aria-sort={current.key === 'name'
						? current.direction === 'asc'
							? 'ascending'
							: 'descending'
						: 'none'}
					onclick={() => askSort('name')}
				>
					Name {#if current.key === 'name'}{current.direction === 'asc' ? '▲' : '▼'}{/if}
				</th>
				<th
					class="cursor-pointer select-none w-36 {paddingClass}"
					style="font-size: calc(1em - 1px);"
					aria-sort={current.key === 'modifiedAt'
						? current.direction === 'asc'
							? 'ascending'
							: 'descending'
						: 'none'}
					onclick={() => askSort('modifiedAt')}
				>
					Date {#if current.key === 'modifiedAt'}{current.direction === 'asc' ? '▲' : '▼'}{/if}
				</th>
				<th
					class="cursor-pointer select-none w-28 text-right {headerFontClass} {paddingClass}"
					aria-sort={current.key === 'size'
						? current.direction === 'asc'
							? 'ascending'
							: 'descending'
						: 'none'}
					onclick={() => askSort('size')}
				>
					Size {#if current.key === 'size'}{current.direction === 'asc' ? '▲' : '▼'}{/if}
				</th>
				<th
					class="cursor-pointer select-none w-28 {headerFontClass} {paddingClass}"
					aria-sort={current.key === 'type'
						? current.direction === 'asc'
							? 'ascending'
							: 'descending'
						: 'none'}
					onclick={() => askSort('type')}
				>
					Type {#if current.key === 'type'}{current.direction === 'asc' ? '▲' : '▼'}{/if}
				</th>
			</tr>
		</thead>
		<tbody>
			{#if loading}
				<tr><td colspan="5" class="p-4 text-sm opacity-70">Loading…</td></tr>
			{:else if items.length > 0}
				{#if useVirtualization}
					{@const VList = VirtualListHostCmp}
					<!-- ✅ Virtualized rendering for large datasets -->
					<tr
						><td colspan="5" style="padding: 0; height: 100%; position: relative;">
							<!-- svelte-ignore svelte_component_deprecated -->
							<svelte:component
								this={VList}
								{items}
								{rowHeight}
								columns={1}
								columnsAuto={false}
								keyProp="id"
								className="details-virtual-host"
								let:visible
								let:firstIndex
							>
								{#each visible as item, idx (item.id)}
									<tr
										class="hover"
										style="height: {rowHeight}px; box-sizing: border-box;"
										onclick={(e) => rowClick(item, e)}
										ondblclick={() => onopen?.({ item })}
										oncontextmenu={(e) => {
											e.preventDefault();
											oncontextmenu?.({ item, x: e.clientX, y: e.clientY });
										}}
									>
										<td class={paddingClass}>{selection.isSelected(item.id) ? '✓' : ''}</td>
										<td class="truncate {fontClass} {paddingClass}" title={item.path}>
											<IconForFile
												{item}
												size={isSmall ? 16 : isMedium ? 20 : 24}
												preferThumbnail={false}
												className="mr-1 inline-block"
											/>
											{item.name}
										</td>
										<td class="{dateFontClass} opacity-90 {paddingClass}">
											{#if modifiedDisplay(item)}
												{modifiedDisplay(item)}
											{:else}
												—
											{/if}
										</td>
										<td class="text-right {smallFontClass} opacity-80 {paddingClass}"
											>{item.kind === 'folder' ? '' : formatBytes(item.size)}</td
										>
										<td class="{smallFontClass} opacity-80 {paddingClass}"
											>{typeLabel(item.ext, item.mime)}</td
										>
									</tr>
								{/each}
							</svelte:component>
						</td></tr
					>
				{:else}
					<!-- ✅ Standard rendering for small datasets (<100 items) -->
					{#each items as item (item.id)}
						<tr
							class="hover"
							onclick={(e) => rowClick(item, e)}
							ondblclick={() => onopen?.({ item })}
							oncontextmenu={(e) => {
								e.preventDefault();
								oncontextmenu?.({ item, x: e.clientX, y: e.clientY });
							}}
						>
							<td class={paddingClass}>{selection.isSelected(item.id) ? '✓' : ''}</td>
							<td class="truncate {fontClass} {paddingClass}" title={item.path}>
								<IconForFile
									{item}
									size={isSmall ? 16 : isMedium ? 20 : 24}
									preferThumbnail={false}
									className="mr-1 inline-block"
								/>
								{item.name}
							</td>
							<td class="{dateFontClass} opacity-90 {paddingClass}">
								{#if modifiedDisplay(item)}
									{modifiedDisplay(item)}
								{:else}
									—
								{/if}
							</td>
							<td class="text-right {smallFontClass} opacity-80 {paddingClass}"
								>{item.kind === 'folder' ? '' : formatBytes(item.size)}</td
							>
							<td class="{smallFontClass} opacity-80 {paddingClass}"
								>{typeLabel(item.ext, item.mime)}</td
							>
						</tr>
					{/each}
				{/if}
			{/if}
		</tbody>
	</table>
</div>
