<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/PreviewWindow.svelte
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - src/lib/layout/tabs/Tab1Layout.svelte (renders floating preview windows)

PURPOSE:
  Floating MDI-style preview window with min/max/close controls.
  Provides full-featured file preview in a draggable, resizable window.
  Used for "Preview in New Window" context menu action.

TRIGGER:
  - Context menu "Preview in New Window" action
  - Opens file in floating window instead of P3 panel

EVENT FLOW:
  1. User selects "Preview in New Window" from context menu
  2. previewWindowsStore.open(path) called
  3. Tab1Layout renders PreviewWindow component
  4. Window displays P3Preview with advanced toolbar
  5. User can minimize/maximize/close window

FUNCTIONS:
  - handleClose(): Removes window from store
  - handleMinimize(): Toggles minimized state
  - handleMaximize(): Toggles maximized state
  - startDrag(e): Initiates window drag
  - startResize(e, direction): Initiates window resize

REPORT: Floating MDI preview window with drag/resize/min/max/close controls.
═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import P3Preview from './P3-preview.svelte';
	import { fileName } from '$lib/P3/NavigationHistory/pathUtils';

	const log = createDebugLogger('PreviewWindow');
	const SCOPE = 'ui' as const;

	// ═══════════════════════════════════════════════════════════════════════════
	// PROPS
	// ═══════════════════════════════════════════════════════════════════════════

	let {
		id,
		path,
		title = '',
		x = $bindable(100),
		y = $bindable(100),
		width = $bindable(600),
		height = $bindable(500),
		minimized = $bindable(false),
		maximized = $bindable(false),
		zIndex = 100,
		onclose = undefined as (() => void) | undefined,
		onminimize = undefined as (() => void) | undefined,
		onmaximize = undefined as (() => void) | undefined,
		onfocus = undefined as (() => void) | undefined,
		onmove = undefined as ((detail: { x: number; y: number }) => void) | undefined,
		onresize = undefined as ((detail: { width: number; height: number }) => void) | undefined
	}: {
		id: string;
		path: string;
		title: string;
		x: number;
		y: number;
		width: number;
		height: number;
		minimized: boolean;
		maximized: boolean;
		zIndex: number;
		onclose?: () => void;
		onminimize?: () => void;
		onmaximize?: () => void;
		onfocus?: () => void;
		onmove?: (detail: { x: number; y: number }) => void;
		onresize?: (detail: { width: number; height: number }) => void;
	} = $props();

	// ═══════════════════════════════════════════════════════════════════════════
	// STATE
	// ═══════════════════════════════════════════════════════════════════════════

	let windowEl: HTMLDivElement;
	let isDragging = false;
	let isResizing = false;
	let resizeDirection = '';
	let dragStartX = 0;
	let dragStartY = 0;
	let startX = 0;
	let startY = 0;
	let startWidth = 0;
	let startHeight = 0;

	// Pre-maximize state for restore
	let preMaxX = x;
	let preMaxY = y;
	let preMaxWidth = width;
	let preMaxHeight = height;

	let displayName = $derived(title || fileName(path));

	// ═══════════════════════════════════════════════════════════════════════════
	// HANDLERS
	// ═══════════════════════════════════════════════════════════════════════════

	function handleClose() {
		log.debug(SCOPE, 'close', 'Closing preview window', { id, path });
		onclose?.();
		onclose?.();
	}

	function handleMinimize() {
		minimized = !minimized;
		log.debug(SCOPE, 'minimize', 'Toggle minimize', { id, minimized });
		onminimize?.();
		onminimize?.();
	}

	function handleMaximize() {
		if (maximized) {
			// Restore
			x = preMaxX;
			y = preMaxY;
			width = preMaxWidth;
			height = preMaxHeight;
			maximized = false;
		} else {
			// Save current state and maximize
			preMaxX = x;
			preMaxY = y;
			preMaxWidth = width;
			preMaxHeight = height;
			x = 0;
			y = 0;
			width = window.innerWidth;
			height = window.innerHeight - 50; // Leave room for taskbar
			maximized = true;
		}
		log.debug(SCOPE, 'maximize', 'Toggle maximize', { id, maximized });
		onmaximize?.();
		onmaximize?.();
	}

	function handleFocus() {
		onfocus?.();
		onfocus?.();
	}

	function startDrag(e: MouseEvent) {
		if (maximized) return;
		if ((e.target as HTMLElement).closest('button')) return;

		isDragging = true;
		dragStartX = e.clientX - x;
		dragStartY = e.clientY - y;

		window.addEventListener('mousemove', onDrag);
		window.addEventListener('mouseup', stopDrag);
		handleFocus();
	}

	function onDrag(e: MouseEvent) {
		if (!isDragging) return;
		x = Math.max(0, Math.min(window.innerWidth - 100, e.clientX - dragStartX));
		y = Math.max(0, Math.min(window.innerHeight - 50, e.clientY - dragStartY));
	}

	function stopDrag() {
		isDragging = false;
		window.removeEventListener('mousemove', onDrag);
		window.removeEventListener('mouseup', stopDrag);
		onmove?.({ x, y });
		onmove?.({ x, y });
	}

	function startResize(e: MouseEvent, direction: string) {
		if (maximized) return;
		e.stopPropagation();

		isResizing = true;
		resizeDirection = direction;
		startX = e.clientX;
		startY = e.clientY;
		startWidth = width;
		startHeight = height;

		window.addEventListener('mousemove', onResize);
		window.addEventListener('mouseup', stopResize);
		handleFocus();
	}

	function onResize(e: MouseEvent) {
		if (!isResizing) return;

		const dx = e.clientX - startX;
		const dy = e.clientY - startY;

		if (resizeDirection.includes('e')) {
			width = Math.max(300, startWidth + dx);
		}
		if (resizeDirection.includes('w')) {
			const newWidth = Math.max(300, startWidth - dx);
			if (newWidth !== width) {
				x = startX + (startWidth - newWidth) + (e.clientX - startX);
				width = newWidth;
			}
		}
		if (resizeDirection.includes('s')) {
			height = Math.max(200, startHeight + dy);
		}
		if (resizeDirection.includes('n')) {
			const newHeight = Math.max(200, startHeight - dy);
			if (newHeight !== height) {
				y = startY + (startHeight - newHeight) + (e.clientY - startY);
				height = newHeight;
			}
		}
	}

	function stopResize() {
		isResizing = false;
		window.removeEventListener('mousemove', onResize);
		window.removeEventListener('mouseup', stopResize);
		onresize?.({ width, height });
		onresize?.({ width, height });
	}

	onMount(() => {
		log.debug(SCOPE, 'mount', 'Preview window mounted', { id, path });
		return () => {
			log.debug(SCOPE, 'unmount', 'Preview window unmounted', { id });
			window.removeEventListener('mousemove', onDrag);
			window.removeEventListener('mouseup', stopDrag);
			window.removeEventListener('mousemove', onResize);
			window.removeEventListener('mouseup', stopResize);
		};
	});
</script>

<!-- ═══════════════════════════════════════════════════════════════════════════ -->
<!-- TEMPLATE -->
<!-- ═══════════════════════════════════════════════════════════════════════════ -->

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={windowEl}
	class="preview-window"
	class:minimized
	class:maximized
	style="left: {x}px; top: {y}px; width: {width}px; height: {minimized
		? 'auto'
		: height + 'px'}; z-index: {zIndex};"
	onmousedown={handleFocus}
	role="dialog"
	tabindex="-1"
	aria-label="Preview window for {displayName}"
>
	<!-- Title bar -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="title-bar"
		onmousedown={startDrag}
		ondblclick={handleMaximize}
		role="toolbar"
		tabindex="-1"
	>
		<div class="title-icon">👁️</div>
		<div class="title-text" title={path}>{displayName}</div>
		<div class="title-buttons">
			<button
				class="title-btn minimize"
				onclick={handleMinimize}
				title={minimized ? 'Restore' : 'Minimize'}
			>
				{minimized ? '🗖' : '🗕'}
			</button>
			<button
				class="title-btn maximize"
				onclick={handleMaximize}
				title={maximized ? 'Restore' : 'Maximize'}
			>
				{maximized ? '🗗' : '🗖'}
			</button>
			<button class="title-btn close" onclick={handleClose} title="Close"> ✕ </button>
		</div>
	</div>

	<!-- Content area -->
	{#if !minimized}
		<div class="window-content">
			<P3Preview {path} />
		</div>

		<!-- Resize handles -->
		{#if !maximized}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle n"
				onmousedown={(e) => startResize(e, 'n')}
				role="presentation"
			></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle s"
				onmousedown={(e) => startResize(e, 's')}
				role="presentation"
			></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle e"
				onmousedown={(e) => startResize(e, 'e')}
				role="presentation"
			></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle w"
				onmousedown={(e) => startResize(e, 'w')}
				role="presentation"
			></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle ne"
				onmousedown={(e) => startResize(e, 'ne')}
				role="presentation"
			></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle nw"
				onmousedown={(e) => startResize(e, 'nw')}
				role="presentation"
			></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle se"
				onmousedown={(e) => startResize(e, 'se')}
				role="presentation"
			></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="resize-handle sw"
				onmousedown={(e) => startResize(e, 'sw')}
				role="presentation"
			></div>
		{/if}
	{/if}
</div>

<!-- ═══════════════════════════════════════════════════════════════════════════ -->
<!-- STYLES -->
<!-- ═══════════════════════════════════════════════════════════════════════════ -->

<style lang="postcss">
	.preview-window {
		position: fixed;
		display: flex;
		flex-direction: column;
		background: hsl(var(--b1));
		border: 1px solid hsl(var(--bc) / 0.2);
		border-radius: 8px;
		box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
		overflow: hidden;
		min-width: 300px;
		min-height: 200px;
	}

	.preview-window.maximized {
		border-radius: 0;
	}

	.preview-window.minimized {
		height: auto !important;
		min-height: auto;
	}

	/* Title bar */
	.title-bar {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 8px;
		background: hsl(var(--b2));
		border-bottom: 1px solid hsl(var(--bc) / 0.1);
		cursor: grab;
		user-select: none;
	}

	.title-bar:active {
		cursor: grabbing;
	}

	.title-icon {
		font-size: 14px;
	}

	.title-text {
		flex: 1;
		font-size: 13px;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.title-buttons {
		display: flex;
		gap: 4px;
	}

	.title-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border: none;
		border-radius: 4px;
		background: transparent;
		color: hsl(var(--bc));
		font-size: 12px;
		cursor: pointer;
		transition: background-color 0.15s;
	}

	.title-btn:hover {
		background: hsl(var(--bc) / 0.1);
	}

	.title-btn.close:hover {
		background: hsl(var(--er));
		color: hsl(var(--erc));
	}

	/* Content area */
	.window-content {
		flex: 1;
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}

	/* Resize handles */
	.resize-handle {
		position: absolute;
		background: transparent;
	}

	.resize-handle.n,
	.resize-handle.s {
		height: 6px;
		left: 8px;
		right: 8px;
		cursor: ns-resize;
	}

	.resize-handle.n {
		top: 0;
	}
	.resize-handle.s {
		bottom: 0;
	}

	.resize-handle.e,
	.resize-handle.w {
		width: 6px;
		top: 8px;
		bottom: 8px;
		cursor: ew-resize;
	}

	.resize-handle.e {
		right: 0;
	}
	.resize-handle.w {
		left: 0;
	}

	.resize-handle.ne,
	.resize-handle.nw,
	.resize-handle.se,
	.resize-handle.sw {
		width: 12px;
		height: 12px;
	}

	.resize-handle.ne {
		top: 0;
		right: 0;
		cursor: nesw-resize;
	}
	.resize-handle.nw {
		top: 0;
		left: 0;
		cursor: nwse-resize;
	}
	.resize-handle.se {
		bottom: 0;
		right: 0;
		cursor: nwse-resize;
	}
	.resize-handle.sw {
		bottom: 0;
		left: 0;
		cursor: nesw-resize;
	}
</style>
