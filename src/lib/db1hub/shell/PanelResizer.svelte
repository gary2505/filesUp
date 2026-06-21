<!--
====================================================================
FILE: src/lib/db1hub/shell/PanelResizer.svelte
USED BY: src/lib/db1hub/shell/DbHubShell.svelte
PURPOSE: Drag handle between two panels. Updates panel width in panel-layout store.
TRIGGER: Mounted between panels in DbHubShell
FUNCTIONS: handleMouseDown
CRITICAL:
- Uses pointercapture for reliable drag outside element bounds
- Updates store directly; DbHubShell reads store for panel widths
- direction='vertical' = resize left/right panels; 'horizontal' = top/bottom
====================================================================
-->
<script lang="ts">
	// 🔍 SEARCH: "panel resizer" | "drag handle" | "splitter"
	// CRITICAL for next agent:
	// 1) Always release pointer capture on pointerup/pointercancel
	// 2) Clamp values to min/max before writing to store
	// 3) Do not capture pointer on double-click (collapses panel instead)

	interface Props {
		direction?: 'vertical' | 'horizontal';
		onResize: (delta: number) => void;
		onDoubleClick?: () => void;
	}

	let { direction = 'vertical', onResize, onDoubleClick }: Props = $props();

	let dragging = $state(false);
	let resizerEl: HTMLDivElement | null = $state(null);

	function handlePointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		e.preventDefault();
		dragging = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function handlePointerMove(e: PointerEvent) {
		if (!dragging) return;
		const delta = direction === 'vertical' ? e.movementX : e.movementY;
		if (delta !== 0) onResize(delta);
	}

	function handlePointerUp(e: PointerEvent) {
		dragging = false;
		(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	bind:this={resizerEl}
	class="dbhub-resizer {direction === 'vertical' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'}
		flex-shrink-0 bg-base-300 hover:bg-primary/40 active:bg-primary/60 transition-colors
		{dragging ? 'bg-primary/60' : ''}"
	onpointerdown={handlePointerDown}
	onpointermove={handlePointerMove}
	onpointerup={handlePointerUp}
	onpointercancel={handlePointerUp}
	ondblclick={onDoubleClick}
	role="separator"
	aria-orientation={direction === 'vertical' ? 'vertical' : 'horizontal'}
	aria-label="Resize panel"
></div>
