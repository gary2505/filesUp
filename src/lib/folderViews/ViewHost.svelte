<!--
This is ViewHost.svelte
Used by: $lib/services/componentLoader.ts (lazy-loaded for panels)
Purpose: Dynamic view switcher that renders the appropriate folder view component (ListView, GridView, or DetailsView) based on settings.mode
Trigger: Parent panel loads ViewHost and changes settings.mode to switch between list/grid/details views
Event Flow: settings.mode change → select component → render ListView/GridView/DetailsView → forward events (open/preview/contextmenu/sortChange) to parent
Functions: N/A (declarative component switcher using svelte:component)
-->

<script lang="ts">
		import type { ViewProps, ViewEvents, ViewMode } from './view.types';
	import ListView from './ListView.svelte';
	import GridView from './GridView.svelte';
	import DetailsView from './DetailsView.svelte';

	let {
		items,
		settings,
		selection,
		loading = false,
		emptyLabel = 'No items',
		sortKey = 'name',
		sortDirection = 'asc',
		onpreview,
		onsortChange,
		oncontextmenu,
		onopen,
	}: {
		items: ViewProps['items'];
		settings: ViewProps['settings'];
		selection: ViewProps['selection'];
		loading: boolean;
		emptyLabel: string;
		sortKey: string;
		sortDirection: 'asc' | 'desc';
		onpreview?: (detail: any) => void;
		onsortChange?: (detail: any) => void;
		oncontextmenu?: (detail: any) => void;
		onopen?: (detail: any) => void;
	} = $props();

	const componentByMode: Record<ViewMode, any> = {
		list: ListView,
		grid: GridView,
		gallery: GridView,
		details: DetailsView
	};

	// ✅ LOGGING: Track ViewHost props (reduced noise - only on mode change)
	let lastLoggedMode = $state('');
	$effect(() => {
		if (settings.mode !== lastLoggedMode) {
			lastLoggedMode = settings.mode;
			console.log('🎯 [ViewHost] Mode changed:', settings.mode, `(${items?.length || 0} items)`);
		}
	});

	let CurrentView = $derived(componentByMode[settings.mode]);
</script>

<CurrentView
	{items}
	{settings}
	{selection}
	{loading}
	{emptyLabel}
	{sortKey}
	{sortDirection}
	onopen={(detail: any) => onopen?.(detail)}
	onpreview={(detail: any) => onpreview?.(detail)}
	oncontextmenu={(detail: any) => oncontextmenu?.(detail)}
	onsortChange={(detail: any) => onsortChange?.(detail)}
/>
