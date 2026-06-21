<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { onDocument, DisposableBin } from '$lib/shared/eventRegistry';
	import { resizeActivity } from '$lib/features/resizer/resize-activity';

	let { direction = 'vertical' }: { direction?: 'vertical' | 'horizontal' } = $props();

	// Create logger for this component
	const log = createDebugLogger('Resizer');
	const SCOPE = 'ui' as const;

	untrack(() => log.debug(SCOPE, 'init', 'Resizer loading', { direction }));

	let isResizing = $state(false);
	let resizer: HTMLElement;
	let startX = 0;
	let startY = 0;
	let bin: DisposableBin | null = null;
	let rafId: number | null = null; // ✅ For throttling with requestAnimationFrame
	let lastClientX = 0; // ✅ Store latest mouse position
	let lastClientY = 0;

	// ✅ Cache constraints AND widths at resize start (avoid ALL DOM reads)
	let cachedState: {
		prevMin: number;
		prevMax: number;
		nextMin: number;
		nextMax: number;
		prevWidth: number;
		nextWidth: number;
	} | null = null;

	// ✅ Cleanup on component unmount
	onDestroy(() => {
		if (bin) {
			log.debug(SCOPE, 'cleanup', 'Resizer cleanup on destroy');
			bin.dispose();
			bin = null;
		}
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
		document.body.style.cursor = '';
		document.body.style.userSelect = '';
	});

	function startResize(e: MouseEvent) {
		// ✅ Clean up any existing listeners first
		if (bin) {
			log.debug(SCOPE, 'resize', 'Disposing previous bin before starting new resize');
			bin.dispose();
		}

		isResizing = true;
		startX = e.clientX;
		startY = e.clientY;

		// ✅ Cache constraints AND initial widths ONCE at start (zero DOM reads during resize!)
		const prevSibling = resizer.previousElementSibling as HTMLElement;
		const nextSibling = resizer.nextElementSibling as HTMLElement;
		if (prevSibling && nextSibling) {
			const prevStyle = getComputedStyle(prevSibling);
			const nextStyle = getComputedStyle(nextSibling);
			cachedState = {
				prevMin: parseInt(prevStyle.minWidth) || 200,
				prevMax: parseInt(prevStyle.maxWidth) || 9999,
				nextMin: parseInt(nextStyle.minWidth) || 200,
				nextMax: parseInt(nextStyle.maxWidth) || 9999,
				prevWidth: prevSibling.offsetWidth,
				nextWidth: nextSibling.offsetWidth
			};
		}

		// ✅ Use event registry to prevent leaks + throttle with RAF
		bin = new DisposableBin();
		bin.add(onDocument('mousemove', scheduleResize, { ns: 'Resizer:mousemove' }));
		bin.add(onDocument('mouseup', stopResize, { ns: 'Resizer:mouseup' }));

		document.body.style.cursor = direction === 'vertical' ? 'col-resize' : 'row-resize';
		document.body.style.userSelect = 'none';

		e.preventDefault();
	}

	// ✅ Throttled resize handler (schedules work for next frame)
	function scheduleResize(e: MouseEvent) {
		if (!isResizing || !resizer) return;

		// ✅ Notify resize activity tracker (pauses thumbnails)
		resizeActivity.tick();

		// ✅ Store latest mouse position
		lastClientX = e.clientX;
		lastClientY = e.clientY;

		// ✅ Only schedule one resize per frame
		if (rafId !== null) return;

		rafId = requestAnimationFrame(() => {
			rafId = null;
			performResize();
		});
	}

	// ✅ Pure delta-based resize (ZERO DOM reads = no layout thrashing!)
	function performResize() {
		if (!isResizing || !resizer || !cachedState) return;

		if (direction === 'vertical') {
			const deltaX = lastClientX - startX;
			const prevSibling = resizer.previousElementSibling as HTMLElement;
			const nextSibling = resizer.nextElementSibling as HTMLElement;

			if (prevSibling && nextSibling && deltaX !== 0) {
				// ✅ Calculate new widths from cached state + total delta (no DOM reads!)
				const newPrevWidth = cachedState.prevWidth + deltaX;
				const newNextWidth = cachedState.nextWidth - deltaX;

				// ✅ Check constraints (cached, no getComputedStyle!)
				if (
					newPrevWidth >= cachedState.prevMin &&
					newPrevWidth <= cachedState.prevMax &&
					newNextWidth >= cachedState.nextMin &&
					newNextWidth <= cachedState.nextMax
				) {
					// ✅ Apply styles (write-only, no reads = fast!)
					prevSibling.style.flex = `0 0 ${newPrevWidth}px`;
					nextSibling.style.flex = `0 0 ${newNextWidth}px`;
				}
			}
		} else {
			// Horizontal resizing logic can be added here if needed
			const deltaY = lastClientY - startY;
			// Implementation for horizontal panels
		}
	}

	function stopResize() {
		isResizing = false;
		cachedState = null; // ✅ Clear cache

		// ✅ Cancel any pending animation frame
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}

		// ✅ Dispose event listeners using registry
		if (bin) {
			bin.dispose();
			bin = null;
		}

		document.body.style.cursor = '';
		document.body.style.userSelect = '';
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
			e.preventDefault();
			const delta = e.key === 'ArrowLeft' ? -10 : 10;
			simulateResize(delta, 0);
		}
	}

	function simulateResize(deltaX: number, deltaY: number) {
		if (!resizer) return;

		const container = resizer.parentElement;
		if (!container) return;

		if (direction === 'vertical') {
			const prevSibling = resizer.previousElementSibling as HTMLElement;
			const nextSibling = resizer.nextElementSibling as HTMLElement;

			log.debug(SCOPE, 'keyboard', 'Keyboard resize', { deltaX, deltaY });

			if (prevSibling && nextSibling) {
				const prevWidth = prevSibling.offsetWidth;
				const nextWidth = nextSibling.offsetWidth;

				const newPrevWidth = prevWidth + deltaX;
				const newNextWidth = nextWidth - deltaX;

				// Respect min and max widths
				const prevMinWidth = parseInt(getComputedStyle(prevSibling).minWidth) || 50;
				const prevMaxWidth = parseInt(getComputedStyle(prevSibling).maxWidth) || 9999;
				const nextMinWidth = parseInt(getComputedStyle(nextSibling).minWidth) || 50;
				const nextMaxWidth = parseInt(getComputedStyle(nextSibling).maxWidth) || 9999;

				if (
					newPrevWidth >= prevMinWidth &&
					newPrevWidth <= prevMaxWidth &&
					newNextWidth >= nextMinWidth &&
					newNextWidth <= nextMaxWidth
				) {
					// Fix: Update flex-basis for flexbox compatibility
					prevSibling.style.flex = `0 0 ${newPrevWidth}px`;
					nextSibling.style.flex = `0 0 ${newNextWidth}px`;

					// Also set width as fallback
					prevSibling.style.width = newPrevWidth + 'px';
					nextSibling.style.width = newNextWidth + 'px';

					log.debug(SCOPE, 'keyboard', 'Keyboard resize applied', {
						prevWidth: newPrevWidth,
						nextWidth: newNextWidth
					});
				} else {
					log.debug(SCOPE, 'keyboard', 'Keyboard resize blocked by constraints');
				}
			}
		}
	}
</script>

<button
	bind:this={resizer}
	class="resizer {direction === 'vertical' ? 'resizer-vertical' : 'resizer-horizontal'} {isResizing
		? 'resizing'
		: ''}"
	onmousedown={startResize}
	onkeydown={handleKeyDown}
	aria-label={direction === 'vertical' ? 'Resize panels horizontally' : 'Resize panels vertically'}
>
	{#if direction === 'vertical'}
		<div class="resize-handle-vertical"></div>
	{:else}
		<div class="resize-handle-horizontal"></div>
	{/if}
</button>

<style>
	.resizer {
		user-select: none;
		position: relative;
		z-index: 10;
		flex-shrink: 0;
		border: none;
		background: transparent;
		padding: 0;
		outline: none;
	}

	.resizer:focus {
		outline: 2px solid hsl(var(--p) / 0.6);
		outline-offset: -1px;
	}

	.resizer-vertical {
		width: 6px;
		cursor: col-resize;
		background: transparent;
		border-left: 1px solid hsl(var(--bc) / 0.1);
		border-right: 1px solid hsl(var(--bc) / 0.1);
		transition: background 0.2s ease;
	}

	.resizer-horizontal {
		height: 6px;
		cursor: row-resize;
		background: transparent;
		border-top: 1px solid hsl(var(--bc) / 0.1);
		border-bottom: 1px solid hsl(var(--bc) / 0.1);
		transition: background 0.2s ease;
	}

	.resizer:hover {
		background: hsl(var(--p) / 0.2);
	}

	.resizer.resizing {
		background: hsl(var(--p) / 0.4);
	}

	.resize-handle-vertical {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 50%;
		width: 2px;
		transform: translateX(-50%);
		background: transparent;
	}

	.resize-handle-horizontal {
		position: absolute;
		left: 0;
		right: 0;
		top: 50%;
		height: 2px;
		transform: translateY(-50%);
		background: transparent;
	}
</style>
