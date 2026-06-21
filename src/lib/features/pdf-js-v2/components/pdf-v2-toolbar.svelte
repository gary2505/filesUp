<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-toolbar.svelte
USED BY: pdf-v2-workspace.svelte
PURPOSE: Top toolbar — sidebar toggle | [left-dock] | [center-dock] | flex-1 | [right-dock] | close
Design: both pager and zoom are dockable via widgetSlots passed to PdfV2DockZone.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import PdfV2DockZone from './pdf-v2-dock-zone.svelte';
	import PdfV2SaveButton from './pdf-v2-save-button.svelte';
	import type { PDFDocumentProxy } from '../services/pdf-v2-loader';

	type DockBar = 'toolbar' | 'statusbar';
	type DockPos = 'left' | 'center' | 'right';

	interface Props {
		sidebarOpen: boolean;
		onToggleSidebar: () => void;
		onClose?: () => void;
		// Full mode
		onFullMode?: () => void;
		isFullMode?: boolean;
		// Pager
		pagerDock: { bar: DockBar; pos: DockPos };
		isPagerDragging: boolean;
		pagerIsFloating?: boolean;
		pagerWidget: Snippet;
		// Zoom
		zoomDock: { bar: DockBar; pos: DockPos };
		isZoomDragging: boolean;
		zoomIsFloating?: boolean;
		zoomWidget: Snippet;
		// Save
		hasChanges?: boolean;
		filePath?: string;
		pageOrder?: number[];
		pdf?: PDFDocumentProxy | null;
		numPages?: number;
		onSaved?: () => void;
		// 🔍 SEARCH: "pdf-v2 toolbar open copy" - bindable; set true to open Save Copy modal from outside
		openCopyModal?: boolean;
		// Tools panel
		onToggleTools?: (rect: DOMRect) => void;
		toolsPanelOpen?: boolean;
	}

	let {
		sidebarOpen,
		onToggleSidebar,
		onClose,
		onFullMode,
		isFullMode = false,
		pagerDock,
		isPagerDragging,
		pagerIsFloating = false,
		pagerWidget,
		zoomDock,
		isZoomDragging,
		zoomIsFloating = false,
		zoomWidget,
		hasChanges = false,
		filePath = '',
		pageOrder = [],
		pdf = null,
		numPages = 0,
		onSaved,
		openCopyModal = $bindable(false),
		onToggleTools,
		toolsPanelOpen = false,
	}: Props = $props();

	// 🔍 SEARCH: "pdf-v2 toolbar slots" - combined widget slots passed to each dock zone
	let widgetSlots = $derived([
		{ activeDock: pagerDock, isDragging: isPagerDragging, isFloating: pagerIsFloating, widget: pagerWidget },
		{ activeDock: zoomDock, isDragging: isZoomDragging, isFloating: zoomIsFloating, widget: zoomWidget }
	]);
</script>

<!-- 🔍 SEARCH: "pdf-v2 toolbar layout" - [≡] | [left-dock] | [center-dock] | flex | [right-dock] | [×] -->
<div
	class="flex items-center gap-1 px-2 py-1.5 bg-base-300 border-b border-base-300 shrink-0 min-w-0 h-10"
>
	<!-- Sidebar toggle -->
	<button
		class="btn btn-xs btn-ghost rounded px-2"
		onclick={onToggleSidebar}
		title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
		aria-label="Toggle sidebar"
	>
		<svg class="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
			<rect x="2" y="3" width="5" height="14" rx="1" opacity={sidebarOpen ? '1' : '0.4'} />
			<rect x="9" y="3" width="9" height="14" rx="1" opacity="0.7" />
		</svg>
	</button>

	<div class="w-px h-5 bg-base-content/20 mx-0.5"></div>

	<!-- Left dock zone (save button + dockable widgets) -->
	<div class="min-w-0 shrink flex items-center gap-1">
		<!-- 🔍 SEARCH: "pdf-v2 toolbar save btn" - shows when hasChanges=true -->
		<PdfV2SaveButton {hasChanges} {filePath} {pageOrder} {pdf} {numPages} {onSaved} bind:openCopyModal />
		<PdfV2DockZone bar="toolbar" pos="left" {widgetSlots} />
	</div>

	<!-- Center dock zone — wrapper is flex-1 so full middle area is a drop target -->
	<div class="flex-1 flex items-center justify-center" data-dock-bar="toolbar" data-dock-pos="center">
		<PdfV2DockZone bar="toolbar" pos="center" {widgetSlots} />
	</div>

	<!-- Right dock zone — before close button -->
	<PdfV2DockZone bar="toolbar" pos="right" {widgetSlots} />

	<!-- 🔍 SEARCH: "pdf-v2 fullscreen toggle button" - shrink-0 keeps both buttons always visible -->
	<div class="flex items-center gap-1 shrink-0">
	<!-- 🔍 SEARCH: "pdf-v2 tools toggle button" -->
	{#if onToggleTools}
		<button
			class="group btn btn-xs btn-ghost rounded px-2 {toolsPanelOpen ? 'opacity-100' : 'opacity-70 hover:opacity-100'}"
			onclick={(e) => onToggleTools?.((e.currentTarget as HTMLButtonElement).getBoundingClientRect())}
			title="Edit & Annotate"
			aria-label="Edit & Annotate"
			aria-pressed={toolsPanelOpen}
		>
			<svg class="w-4 h-4" viewBox="-49.49 -49.49 593.92 593.92" xmlns="http://www.w3.org/2000/svg">
				<g class="{toolsPanelOpen ? 'fill-orange-500 stroke-orange-500' : 'fill-[#aaaaaa] stroke-[#aaaaaa] group-hover:fill-orange-500 group-hover:stroke-orange-500'}" stroke-width="3.46">
					<path d="M389.844,182.85c-6.743,0-12.21,5.467-12.21,12.21v222.968c0,23.562-19.174,42.735-42.736,42.735H67.157c-23.562,0-42.736-19.174-42.736-42.735V150.285c0-23.562,19.174-42.735,42.736-42.735h267.741c6.743,0,12.21-5.467,12.21-12.21s-5.467-12.21-12.21-12.21H67.157C30.126,83.13,0,113.255,0,150.285v267.743c0,37.029,30.126,67.155,67.157,67.155h267.741c37.03,0,67.156-30.126,67.156-67.155V195.061C402.054,188.318,396.587,182.85,389.844,182.85z"/>
					<path d="M483.876,20.791c-14.72-14.72-38.669-14.714-53.377,0L221.352,229.944c-0.28,0.28-3.434,3.559-4.251,5.396l-28.963,65.069c-2.057,4.619-1.056,10.027,2.521,13.6c2.337,2.336,5.461,3.576,8.639,3.576c1.675,0,3.362-0.346,4.96-1.057l65.07-28.963c1.83-0.815,5.114-3.97,5.396-4.25L483.876,74.169c7.131-7.131,11.06-16.61,11.06-26.692C494.936,37.396,491.007,27.915,483.876,20.791z M466.61,56.897L257.457,266.05c-0.035,0.036-0.055,0.078-0.089,0.107l-33.989,15.131L238.51,247.3c0.03-0.036,0.071-0.055,0.107-0.09L447.765,38.058c5.038-5.039,13.819-5.033,18.846,0.005c2.518,2.51,3.905,5.855,3.905,9.414C470.516,51.036,469.127,54.38,466.61,56.897z"/>
				</g>
			</svg>
		</button>
	{/if}
	{#if onFullMode}
		<button
			class="btn btn-xs btn-ghost rounded px-2 opacity-60 hover:opacity-100"
			onclick={onFullMode}
			title={isFullMode ? 'Exit full screen' : 'Full screen'}
			aria-label={isFullMode ? 'Exit full screen' : 'Full screen'}
		>
			{#if isFullMode}
				<!-- Inward arrows (collapse) -->
				<svg class="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
					<polyline points="6,2 6,6 2,6" />
					<line x1="2" y1="2" x2="6" y2="6" />
					<polyline points="10,2 10,6 14,6" />
					<line x1="14" y1="2" x2="10" y2="6" />
					<polyline points="6,14 6,10 2,10" />
					<line x1="2" y1="14" x2="6" y2="10" />
					<polyline points="10,14 10,10 14,10" />
					<line x1="14" y1="14" x2="10" y2="10" />
				</svg>
			{:else}
				<!-- Outward arrows (expand) -->
				<svg class="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
					<polyline points="2,6 2,2 6,2" />
					<line x1="2" y1="2" x2="6" y2="6" />
					<polyline points="14,6 14,2 10,2" />
					<line x1="14" y1="2" x2="10" y2="6" />
					<polyline points="2,10 2,14 6,14" />
					<line x1="2" y1="14" x2="6" y2="10" />
					<polyline points="14,10 14,14 10,14" />
					<line x1="14" y1="14" x2="10" y2="10" />
				</svg>
			{/if}
		</button>
	{/if}

	<!-- Close button -->
	{#if onClose}
		<button
			class="btn btn-xs btn-ghost rounded px-2 opacity-60 hover:opacity-100"
			onclick={onClose}
			title="Close preview"
			aria-label="Close preview"
		>
			<svg class="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2">
				<line x1="3" y1="3" x2="13" y2="13" />
				<line x1="13" y1="3" x2="3" y2="13" />
			</svg>
		</button>
	{/if}
	</div><!-- /shrink-0 group -->
</div>
