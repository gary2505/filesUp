<script lang="ts">
	import { onMount, onDestroy, untrack } from 'svelte';
	import { coreModule } from '$lib/settings/registry';

	let {
		minSize = 50,
		maxSize = 800,
		initialSize = 200,
		direction = 'horizontal',
		onResize = () => {},
		resizerClass = '',
		storageKey = ''
	}: {
		minSize: number;
		maxSize: number;
		initialSize: number;
		direction: 'horizontal' | 'vertical';
		onResize: (size: number) => void;
		resizerClass: string;
		storageKey: string;
	} = $props();

	let size = $state(untrack(() => initialSize));
	let isDragging = false;
	let resizerElement: HTMLDivElement = $state(undefined as any);

	// Load saved size from coreModule session if storageKey provided
	onMount(async () => {
		if (storageKey) {
			try {
				const sf = await coreModule.loadSession();
				const map = (sf.panelSizes as Record<string, number>) ?? {};
				const savedSize = map?.[storageKey];
				if (typeof savedSize === 'number' && savedSize >= minSize && savedSize <= maxSize) {
					size = savedSize;
				}
			} catch { /* use initial size */ }
		}
	});

	function startResize(e: PointerEvent) {
		e.preventDefault();
		isDragging = true;

		// Capture pointer to handle movement outside component
		resizerElement.setPointerCapture(e.pointerId);

		document.addEventListener('pointermove', handleResize);
		document.addEventListener('pointerup', stopResize);
		document.body.style.cursor = direction === 'horizontal' ? 'row-resize' : 'col-resize';
		document.body.style.userSelect = 'none';
	}

	function handleResize(e: PointerEvent) {
		if (!isDragging) return;

		const rect = resizerElement.parentElement?.getBoundingClientRect();
		if (!rect) return;

		let newSize: number;
		if (direction === 'horizontal') {
			// For horizontal resizing, we use Y position
			newSize = e.clientY - rect.top;
		} else {
			// For vertical resizing, we use X position
			newSize = e.clientX - rect.left;
		}

		// Clamp to min/max
		newSize = Math.min(Math.max(newSize, minSize), maxSize);
		size = newSize;

		// Save to coreModule session if key provided
		if (storageKey) {
			void coreModule.loadSession().then((sf) => {
				const map = (sf.panelSizes as Record<string, number>) ?? {};
				coreModule.saveSession({ panelSizes: { ...map, [storageKey]: size } });
			}).catch(() => {});
		}

		// Call callback
		onResize(size);
	}

	function stopResize(e: PointerEvent) {
		if (!isDragging) return;

		isDragging = false;
		resizerElement.releasePointerCapture(e.pointerId);

		document.removeEventListener('pointermove', handleResize);
		document.removeEventListener('pointerup', stopResize);
		document.body.style.cursor = '';
		document.body.style.userSelect = '';
	}

	onDestroy(() => {
		document.removeEventListener('pointermove', handleResize);
		document.removeEventListener('pointerup', stopResize);
		document.body.style.cursor = '';
		document.body.style.userSelect = '';
	});
</script>

{#if direction === 'horizontal'}
	<!-- Horizontal layout: top panel, resizer, bottom panel -->
	<div class="flex flex-col w-full h-full">
		<div class="panel overflow-hidden" style="height: {size}px; min-height: {minSize}px;">
			<!-- svelte-ignore slot_element_deprecated -->
			<slot name="top" />
		</div>
		<div
			bind:this={resizerElement}
			class="resizer-horizontal bg-base-300 hover:bg-primary/30 transition-colors cursor-row-resize select-none {resizerClass}"
			style="height: 4px; min-height: 4px;"
			onpointerdown={startResize}
			role="separator"
			aria-orientation="horizontal"
			aria-label="Resize panels"
		></div>
		<div class="flex-1 panel overflow-hidden" style="min-height: {minSize}px;">
			<!-- svelte-ignore slot_element_deprecated -->
			<slot name="bottom" />
		</div>
	</div>
{:else}
	<!-- Vertical layout: left panel, resizer, right panel -->
	<div class="flex flex-row w-full h-full">
		<div class="panel overflow-hidden" style="width: {size}px; min-width: {minSize}px;">
			<!-- svelte-ignore slot_element_deprecated -->
			<slot name="left" />
		</div>
		<div
			bind:this={resizerElement}
			class="resizer-vertical bg-base-300 hover:bg-primary/30 transition-colors cursor-col-resize select-none {resizerClass}"
			style="width: 4px; min-width: 4px;"
			onpointerdown={startResize}
			role="separator"
			aria-orientation="vertical"
			aria-label="Resize panels"
		></div>
		<div class="flex-1 panel overflow-hidden" style="min-width: {minSize}px;">
			<!-- svelte-ignore slot_element_deprecated -->
			<slot name="right" />
		</div>
	</div>
{/if}

<style>
	.panel {
		background: hsl(var(--b1));
	}

	.resizer-horizontal:hover,
	.resizer-vertical:hover {
		background: hsl(var(--p) / 0.3);
	}

	.resizer-horizontal:active,
	.resizer-vertical:active {
		background: hsl(var(--p) / 0.5);
	}

	/* Focus styles for accessibility */
	.resizer-horizontal:focus,
	.resizer-vertical:focus {
		outline: 2px solid hsl(var(--p));
		outline-offset: 1px;
	}
</style>
