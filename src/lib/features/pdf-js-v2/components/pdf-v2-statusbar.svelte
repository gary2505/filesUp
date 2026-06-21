<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-statusbar.svelte
USED BY: pdf-v2-workspace.svelte
PURPOSE: Bottom status bar with three dockable zones: left | center | right.
         Supports both pager and zoom widgets via widgetSlots.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import PdfV2DockZone from './pdf-v2-dock-zone.svelte';

	type DockBar = 'toolbar' | 'statusbar';
	type DockPos = 'left' | 'center' | 'right';

	interface Props {
		pagerDock: { bar: DockBar; pos: DockPos };
		isPagerDragging: boolean;
		pagerIsFloating?: boolean;
		pagerWidget: Snippet;
		zoomDock: { bar: DockBar; pos: DockPos };
		isZoomDragging: boolean;
		zoomIsFloating?: boolean;
		zoomWidget: Snippet;
	}

	let { pagerDock, isPagerDragging, pagerIsFloating = false, pagerWidget, zoomDock, isZoomDragging, zoomIsFloating = false, zoomWidget }: Props = $props();

	// 🔍 SEARCH: "pdf-v2 statusbar slots" - combined slots for all dock zones
	let widgetSlots = $derived([
		{ activeDock: pagerDock, isDragging: isPagerDragging, isFloating: pagerIsFloating, widget: pagerWidget },
		{ activeDock: zoomDock, isDragging: isZoomDragging, isFloating: zoomIsFloating, widget: zoomWidget }
	]);
</script>

<!-- 🔍 SEARCH: "pdf-v2 statusbar layout" - left zone | flex-1 | center zone | flex-1 | right zone -->
<div class="flex items-center px-2 h-7 bg-base-300 border-t border-base-content/10 shrink-0 gap-1">
	<PdfV2DockZone bar="statusbar" pos="left" {widgetSlots} />

	<!-- data-dock-bar on wrapper so elementFromPoint hitting wrapper still finds the zone -->
	<div class="flex-1 flex items-center justify-center" data-dock-bar="statusbar" data-dock-pos="center">
		<PdfV2DockZone bar="statusbar" pos="center" {widgetSlots} />
	</div>

	<PdfV2DockZone bar="statusbar" pos="right" {widgetSlots} />
</div>
