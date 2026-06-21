<!--
This is ListView.svelte
Used by: $lib/folderViews/ViewHost.svelte
Purpose: Renders folder contents as a vertical list with file icons, names, types, and dates; supports multi-select, double-click to open, and context menus
Trigger: User switches to list view mode in ViewHost
Event Flow: Items rendered → click toggles selection → double-click dispatches 'open' → right-click dispatches 'contextmenu' → iconSize setting adjusts icon/font/padding classes
Functions: handleClick(item, ev), handleDblClick(item), handleContextMenu(item, ev)
-->

<script lang="ts">
		import type { ViewProps, ViewEvents, FileItem } from './view.types';
	import { formatDate } from './format';
	import IconForFile from '$lib/components/Icon-for-file.svelte';

	let {
		items,
		settings,
		selection,
		loading = false,
		oncontextmenu,
		onopen,
	}: {
		items: ViewProps['items'];
		settings: ViewProps['settings'];
		selection: ViewProps['selection'];
		loading: boolean;
		oncontextmenu?: (detail: { item: FileItem; x: number; y: number }) => void;
		onopen?: (detail: { item: FileItem }) => void;
	} = $props();
	export const emptyLabel: string = 'No items'; // External reference only

	// ✅ NEW: Accept sort props (external reference only for ViewHost compatibility)
	export const sortKey: string = 'name';
	export const sortDirection: 'asc' | 'desc' = 'asc';

	function handleClick(item: FileItem, ev: MouseEvent) {
		const multi = ev.ctrlKey || ev.metaKey || ev.shiftKey;
		selection.toggle(item.id, multi);
	}

	function handleDblClick(item: FileItem) {
		onopen?.({ item });
	}

	function handleContextMenu(item: FileItem, ev: MouseEvent) {
		ev.preventDefault();
		oncontextmenu?.({ item, x: ev.clientX, y: ev.clientY });
	}

	// ✅ Icon and font size based on iconSize setting
	let iconSize = $derived(settings.iconSize || 'medium');
	let iconClasses = $derived({
		small: 'w-4 h-4 text-xs',
		medium: 'w-5 h-5 text-xs',
		large: 'w-8 h-8 text-base',
		xlarge: 'w-10 h-10 text-lg'
	}[iconSize]);
	let fontClasses = $derived({
		small: 'text-[10px]', // 10px
		medium: 'text-xs', // 12px
		large: 'text-sm', // 14px
		xlarge: 'text-base' // 16px
	}[iconSize]);
	let paddingClasses = $derived({
		small: 'py-[2px]', // minimal
		medium: 'py-0.5', //
		large: 'py-1', //
		xlarge: 'py-1.5' //
	}[iconSize]);

	// ✅ LOGGING: Monitor size changes
	$effect(() => {
		console.log('📋 [ListView] Size config:', {
			iconSize,
			itemCount: items.length,
			fontSizes: {
				main: iconSize === 'small' ? '10px' : iconSize === 'medium' ? '12px' : '14px',
				subtitle: iconSize === 'small' ? '10px' : iconSize === 'medium' ? '12px' : '14px'
			},
			classes: {
				font: fontClasses,
				padding: paddingClasses,
				icon: iconClasses
			},
			settingsIconSize: settings?.iconSize
		});
	});

	// File type icons - now using centralized IconService
	// Removed duplicated getFileIcon function (consolidated into IconService)
</script>

<div role="list" class="flex flex-col divide-y divide-base-300">
	{#if loading}
		<div class="p-4 text-sm opacity-70">Loading…</div>
	{:else if items.length > 0}
		{#each items as item (item.id)}
			<div role="listitem">
				<button
					type="button"
					class="w-full text-left flex items-center gap-2 px-2 {paddingClasses} cursor-default select-none hover:bg-base-200 font-normal
                 {selection.isSelected(item.id)
						? 'bg-base-200/80 outline outline-1 outline-base-300'
						: ''}"
					title={item.path}
					onclick={(e) => handleClick(item, e)}
					ondblclick={() => handleDblClick(item)}
					oncontextmenu={(e) => handleContextMenu(item, e)}
				>
					<!-- icon - file type specific emoji (no thumbnails, no loading) -->
						<IconForFile
							{item}
							size={
								iconSize === 'small'
									? 16
									: iconSize === 'medium'
										? 20
										: iconSize === 'large'
											? 24
											: 32
							}
							preferThumbnail={false}
							className="shrink-0 mr-2"
						/>
					<div class="min-w-0 flex-1">
						<div class="truncate {fontClasses}">{item.name}</div>
						{#if iconSize !== 'small'}
							<div class="{fontClasses} opacity-60 truncate">
								{item.kind === 'folder' ? 'Folder' : 'File'} • {formatDate(item.modifiedAt)}
							</div>
						{/if}
					</div>
				</button>
			</div>
		{/each}
	{/if}
</div>
