<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/compare/P3Toolbar.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  Main vertical toolbar for P3 panel comparison feature.
  Contains compare button, filter, and action buttons.

USED BY:
  - src/lib/P3/P3Panel.svelte

PATTERN:
  - Svelte 5 WITHOUT runes (traditional $: reactive)
  - DaisyUI + TailwindCSS styling
  - Resizable width (36-48px)

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
		import CompareButton from './CompareButton.svelte';
	import CompareFilter from './CompareFilter.svelte';
	import CompareActions from './CompareActions.svelte';
	import { compareActive, compareResult } from './store';

	// Props
	let {
		width = 40,
		minWidth = 36,
		maxWidth = 48,
		onactionComplete,
	}: {
		width?: number;
		minWidth?: number;
		maxWidth?: number;
		onactionComplete?: () => void;
	} = $props();

	// Resize state
	let isResizing = false;
	let startX = 0;
	let startWidth = 0;

	// Reactive: is comparison active
	let isActive = $derived($compareActive);
	let hasResult = $derived($compareResult !== null);

	function handleResizeStart(e: MouseEvent) {
		isResizing = true;
		startX = e.clientX;
		startWidth = width;
		document.body.style.cursor = 'ew-resize';
		document.body.style.userSelect = 'none';
	}

	function handleResizeMove(e: MouseEvent) {
		if (!isResizing) return;

		const delta = e.clientX - startX;
		const newWidth = Math.min(maxWidth, Math.max(minWidth, startWidth + delta));
		width = newWidth;
	}

	function handleResizeEnd() {
		isResizing = false;
		document.body.style.cursor = '';
		document.body.style.userSelect = '';
	}

	function handleActionComplete() {
		onactionComplete?.();
	}
</script>

<svelte:window onmousemove={handleResizeMove} onmouseup={handleResizeEnd} />

<div
	class="p3-toolbar flex flex-col bg-base-200 border-r border-base-300 h-full"
	style="width: {width}px; min-width: {minWidth}px; max-width: {maxWidth}px;"
>
	<!-- Toolbar Content -->
	<div class="flex flex-col items-center gap-2 py-2 flex-1 overflow-y-auto">
		<!-- Compare Button with Dropdown -->
		<CompareButton />

		<!-- Divider -->
		{#if hasResult}
			<div class="divider my-1 px-1"></div>

			<!-- Filter -->
			<CompareFilter />

			<!-- Divider -->
			<div class="divider my-1 px-1"></div>

			<!-- Actions -->
			<CompareActions onactionComplete={handleActionComplete} />
		{/if}
	</div>

	<!-- Resize Handle -->
	<div
		class="resize-handle absolute right-0 top-0 bottom-0 w-1 cursor-ew-resize hover:bg-primary/30 transition-colors"
		onmousedown={handleResizeStart}
		role="slider"
		aria-label="Resize toolbar"
		aria-orientation="horizontal"
		aria-valuenow={width}
		aria-valuemin={minWidth}
		aria-valuemax={maxWidth}
		tabindex="0"
		onkeydown={(e) => {
			if (e.key === 'ArrowLeft') {
				e.preventDefault();
				handleResizeStart({ clientX: window.innerWidth - 50 } as any);
			} else if (e.key === 'ArrowRight') {
				e.preventDefault();
				handleResizeStart({ clientX: window.innerWidth + 50 } as any);
			}
		}}
	></div>
</div>

<style>
	.p3-toolbar {
		position: relative;
		flex-shrink: 0;
	}

	.resize-handle {
		z-index: 10;
	}

	.divider {
		width: calc(100% - 8px);
		height: 1px;
		background: hsl(var(--bc) / 0.1);
		margin: 4px auto;
	}
</style>
