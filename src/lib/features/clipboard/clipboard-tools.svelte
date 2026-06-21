<script lang="ts">
	import { globalClipboard, clearClipboard } from '$lib/features/clipboard/clipboard.store';
	import {
		clipboardMenuPosition,
		type ClipboardMenuPosition
	} from '$lib/features/clipboard/menu-position-store';
	import { globalSelection } from '$lib/stores/globalSelection.store';
	import { onMount } from 'svelte';
	import { openClipboardListSnackbar, closeClipboardListSnackbar, clipboardListSnackbarStore } from '$lib/features/statusbar/clipboard-list-snackbar.store';

	let {
		variant = 'navbar',
		oncopy,
		oncut,
		onpaste,
		ondelete,
		onrename,
	}: {
		variant?: 'navbar' | 'statusbar' | 'floating';
		oncopy?: () => void;
		oncut?: () => void;
		onpaste?: () => void;
		ondelete?: (detail: { shiftKey: boolean }) => void;
		onrename?: () => void;
	} = $props();

	let clipState = $derived($globalClipboard);
	let hasClipboard = $derived(clipState.items.length > 0);
	let isCutMode = $derived(clipState.kind === 'Cut');
	let isCopyMode = $derived(clipState.kind === 'Copy');

	// Get selection count from global selection coordinator (works with both P2 and P3)
	let selectionCount = $derived($globalSelection.selectionCount);
	let hasSelection = $derived(selectionCount > 0);
	let hasSingleSelection = $derived(selectionCount === 1);

	// Debug logging - log on every change
	// $: {
	//   console.log('[ClipboardMenu] Selection state:', { selectionCount, hasSelection, hasSingleSelection, hasClipboard });
	// }

	let menuPosition = $derived($clipboardMenuPosition);
	let isFloating = $derived(menuPosition.position === 'floating');

	// Log position changes
	// $: if (menuPosition.position === 'floating') {
	//   console.log('[ClipboardMenu] STORE UPDATED → floating position:', {
	//     x: menuPosition.floatingX,
	//     y: menuPosition.floatingY,
	//     isDragging: menuPosition.isDragging
	//   });
	// }

	// Element ref for position calculations
	let floatingEl: HTMLDivElement | null = null;

	function handleCopy() {
		if (!hasSelection) return;
		oncopy?.();
	}

	function handleCut() {
		if (!hasSelection) return;
		oncut?.();
	}

	function handlePaste() {
		if (!hasClipboard) return;
		onpaste?.();
	}

	function handleDelete(event?: MouseEvent) {
		if (!hasSelection) return;
		// Prevent text selection on shift+click
		event?.preventDefault();
		window.getSelection()?.removeAllRanges();
		// console.log('[ClipboardMenu] Delete clicked, shiftKey:', event?.shiftKey);
		ondelete?.({ shiftKey: event?.shiftKey ?? false });
	}

	function handleRename() {
		if (!hasSingleSelection) return;
		onrename?.();
	}

	// 🔍 SEARCH: "clipboard focus restore dispatch" | "filesup:clipboard-focus-restore"
	// CRITICAL for next agent:
	// 1) Clearing clipboard from toolbar/menu steals DOM focus onto the button, which breaks immediate Ctrl+C/Ctrl+X in the active panel.
	// 2) Dispatch this event after clipboard mutations that originate outside the panel so P1/P2/P3 can re-focus their keyboard root.
	// 3) Keep this browser-only and fire it on the next frame so menu/button click cleanup finishes first.
	function dispatchClipboardFocusRestore() {
		if (typeof window === 'undefined') return;
		window.dispatchEvent(new CustomEvent('filesup:clipboard-focus-restore'));
	}

	async function handleClearClipboard() {
		await clearClipboard();
		requestAnimationFrame(dispatchClipboardFocusRestore);
	}

	// Clipboard list snackbar (global store)
	let showClipboardList = $derived($clipboardListSnackbarStore.visible);

	function handlePasteContextMenu(e: MouseEvent) {
		if (hasClipboard) {
			e.preventDefault();
			openClipboardListSnackbar();
		}
	}

	function handleCancelFloating() {
		clipboardMenuPosition.pin('navbar-left');
	}

	/**
	 * Clamp the toolbar to a visible area inside the window
	 * so it never disappears off-screen.
	 */
	function clampToViewport(x: number, y: number) {
		if (!floatingEl) return { x, y };

		const rect = floatingEl.getBoundingClientRect();
		const padding = 8; // px from edges

		const maxX = Math.max(padding, window.innerWidth - rect.width - padding);
		const maxY = Math.max(padding, window.innerHeight - rect.height - padding);

		return {
			x: Math.min(Math.max(x, padding), maxX),
			y: Math.min(Math.max(y, padding), maxY)
		};
	}

	// Use store-based drag state (survives component remount)
	let isDragging = $derived(menuPosition.isDragging);
	let dragOffsetX = $derived(menuPosition.dragOffsetX);
	let dragOffsetY = $derived(menuPosition.dragOffsetY);

	// Pending drag state - only undock after moving past threshold
	let pendingDrag: {
		startX: number;
		startY: number;
		offsetX: number;
		offsetY: number;
		startRect: DOMRect;
	} | null = null;
	const DRAG_THRESHOLD = 5; // pixels before undocking

	/**
	 * Start dragging – works in both floating and docked modes.
	 * When docked, we wait until mouse moves past threshold before undocking.
	 */
	function handleStartDrag(e: MouseEvent) {
		if (!floatingEl) return;
		e.preventDefault(); // Prevent text selection during drag

		const rect = floatingEl.getBoundingClientRect();

		// Calculate offset from cursor to top-left corner of toolbar
		const offsetX = e.clientX - rect.left;
		const offsetY = e.clientY - rect.top;

		// console.log('[ClipboardMenu] DRAG START', {
		//   isFloating,
		//   mouseX: e.clientX,
		//   mouseY: e.clientY,
		//   rectLeft: rect.left,
		//   rectTop: rect.top,
		//   offsetX,
		//   offsetY,
		// });

		if (!isFloating) {
			// Docked: don't undock immediately, wait for threshold
			pendingDrag = {
				startX: e.clientX,
				startY: e.clientY,
				offsetX,
				offsetY,
				startRect: rect
			};
			// console.log('[ClipboardMenu] PENDING DRAG (docked, waiting for threshold)');
		} else {
			// Already floating: start drag immediately
			clipboardMenuPosition.startDrag(offsetX, offsetY);
		}

		window.addEventListener('mousemove', handleDrag);
		window.addEventListener('mouseup', handleEndDrag);
	}

	/**
	 * Drag handler – updates the floating position,
	 * clamped to the viewport so the toolbar always stays visible.
	 */
	let dragLogCount = 0;
	function handleDrag(e: MouseEvent) {
		// If pending drag (docked, waiting for threshold)
		if (pendingDrag) {
			const dx = e.clientX - pendingDrag.startX;
			const dy = e.clientY - pendingDrag.startY;
			const distance = Math.sqrt(dx * dx + dy * dy);

			if (distance >= DRAG_THRESHOLD) {
				// Threshold reached - undock now!
				// console.log('[ClipboardMenu] THRESHOLD REACHED, undocking', { distance, threshold: DRAG_THRESHOLD });

				// Calculate where the toolbar should be based on current mouse position
				const newX = e.clientX - pendingDrag.offsetX;
				const newY = e.clientY - pendingDrag.offsetY;
				const { x, y } = clampToViewport(newX, newY);

				// Set floating position and start drag
				clipboardMenuPosition.setFloatingPosition(x, y);
				clipboardMenuPosition.startDrag(pendingDrag.offsetX, pendingDrag.offsetY);
				pendingDrag = null;
			}
			return; // Don't process further until threshold reached
		}

		// Normal drag (already floating)
		if (!menuPosition.isDragging) return;

		const rawX = e.clientX - menuPosition.dragOffsetX;
		const rawY = e.clientY - menuPosition.dragOffsetY;

		const { x, y } = clampToViewport(rawX, rawY);

		// Log first few drag events to see what's happening
		// if (dragLogCount < 5) {
		//   console.log('[ClipboardMenu] DRAG MOVE #' + dragLogCount, {
		//     mouseX: e.clientX,
		//     mouseY: e.clientY,
		//     dragOffsetX: menuPosition.dragOffsetX,
		//     dragOffsetY: menuPosition.dragOffsetY,
		//     rawX,
		//     rawY,
		//     clampedX: x,
		//     clampedY: y,
		//   });
		//   dragLogCount++;
		// }

		clipboardMenuPosition.updateDragPosition(x, y);
	}

	/**
	 * Try to dock the toolbar to the top navbar when dragging ends.
	 * If the final position overlaps the navbar area, snap to
	 * navbar-left or navbar-right based on the toolbar's center.
	 */
	function dockIfOverNavbar(): boolean {
		const navbarEl = document.querySelector<HTMLElement>('.files-navbar');
		if (!navbarEl) return false;

		const navRect = navbarEl.getBoundingClientRect();

		// 🔍 SEARCH: floatingEl stale-ref fix
		// When dragging FROM a docked position, the docked component is destroyed mid-drag
		// and floatingEl becomes a detached DOM node → getBoundingClientRect() returns zeros.
		// Use store's floatingX/Y (updated every mousemove) for position; only use floatingEl for size.
		const storedX = menuPosition.floatingX;
		const storedY = menuPosition.floatingY;

		// Get element dimensions from live element if available, else floatingEl (may be detached)
		const liveEl = (floatingEl && document.contains(floatingEl))
			? floatingEl
			: document.querySelector<HTMLElement>('.clipboard-menu-root');
		const menuWidth = liveEl ? liveEl.offsetWidth || 140 : 140;
		const menuHeight = liveEl ? liveEl.offsetHeight || 28 : 28;

		const menuLeft = storedX;
		const menuRight = storedX + menuWidth;
		const menuTop = storedY;
		const menuBottom = storedY + menuHeight;

		const overlapsHorizontally = menuRight > navRect.left && menuLeft < navRect.right;
		const overlapsVertically = menuBottom > navRect.top && menuTop < navRect.bottom;

		if (!overlapsHorizontally || !overlapsVertically) {
			return false;
		}

		// Divide navbar into thirds: left | center | right
		const menuCenterX = storedX + menuWidth / 2;
		const leftBoundary = navRect.left + navRect.width / 3;
		const rightBoundary = navRect.left + (navRect.width * 2) / 3;

		let targetPosition: Exclude<ClipboardMenuPosition, 'floating'>;
		if (menuCenterX < leftBoundary) {
			targetPosition = 'navbar-left';
		} else if (menuCenterX > rightBoundary) {
			targetPosition = 'navbar-right';
		} else {
			targetPosition = 'navbar-center';
		}

		// "Pin" to the navbar position
		clipboardMenuPosition.pin(targetPosition);
		return true;
	}

	function handleEndDrag() {
		// If was pending drag (didn't reach threshold), just cancel
		if (pendingDrag) {
			// console.log('[ClipboardMenu] DRAG CANCELLED (threshold not reached)');
			pendingDrag = null;
			window.removeEventListener('mousemove', handleDrag);
			window.removeEventListener('mouseup', handleEndDrag);
			return;
		}

		if (!menuPosition.isDragging) return;

		// console.log('[ClipboardMenu] DRAG END', {
		//   finalStoreX: $clipboardMenuPosition.floatingX,
		//   finalStoreY: $clipboardMenuPosition.floatingY,
		// });

		clipboardMenuPosition.endDrag();
		dragLogCount = 0; // Reset for next drag
		window.removeEventListener('mousemove', handleDrag);
		window.removeEventListener('mouseup', handleEndDrag);

		// If we dropped over the navbar, we dock there.
		const docked = dockIfOverNavbar();

		// If not docked, make sure the final position is clamped & saved.
		if (!docked && floatingEl) {
			const rect = floatingEl.getBoundingClientRect();
			const { x, y } = clampToViewport(rect.left, rect.top);
			clipboardMenuPosition.updateDragPosition(x, y);
		}
	}

	// Pin options dropdown
	let showPinOptions = $state(false);

	function handlePinTo(position: Exclude<ClipboardMenuPosition, 'floating'>) {
		clipboardMenuPosition.pin(position);
		showPinOptions = false;
	}

	onMount(() => {
		// If we mounted mid-drag (component remount during undock), re-attach listeners
		if (menuPosition.isDragging) {
			// console.log('[ClipboardMenu] REMOUNTED MID-DRAG, re-attaching listeners');
			window.addEventListener('mousemove', handleDrag);
			window.addEventListener('mouseup', handleEndDrag);
		}

		return () => {
			// console.log('[ClipboardMenu] UNMOUNTED');
			window.removeEventListener('mousemove', handleDrag);
			window.removeEventListener('mouseup', handleEndDrag);
		};
	});
</script>

<div
	class="clipboard-menu clipboard-menu-root"
	class:floating={isFloating}
	class:dragging={isDragging}
	class:navbar={variant === 'navbar'}
	class:statusbar={variant === 'statusbar'}
	bind:this={floatingEl}
	style={isFloating ? `left: ${menuPosition.floatingX}px; top: ${menuPosition.floatingY}px;` : ''}
>
	<!-- Drag handle - floating: drag to move, docked: drag to undock -->
	<button
		class="btn btn-ghost btn-xs btn-square opacity-30 hover:opacity-60 cursor-grab active:cursor-grabbing"
		class:opacity-20={!isFloating}
		onmousedown={handleStartDrag}
		title={isFloating ? 'Drag to move' : 'Drag to undock'}
		aria-label={isFloating ? 'Drag to move' : 'Drag to undock'}
	>
		<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
			<circle cx="8" cy="6" r="2" />
			<circle cx="16" cy="6" r="2" />
			<circle cx="8" cy="12" r="2" />
			<circle cx="16" cy="12" r="2" />
			<circle cx="8" cy="18" r="2" />
			<circle cx="16" cy="18" r="2" />
		</svg>
	</button>

	<!-- Main clipboard actions - always visible in order: Copy, Cut, Paste, Clear, Rename, Delete -->
	<div class="clipboard-actions">
		<!-- Copy -->
		<button
			class="btn btn-ghost btn-xs btn-square"
			class:btn-disabled={!hasSelection}
			onclick={handleCopy}
			disabled={!hasSelection}
			title={hasSelection ? 'Copy selected items (Ctrl+C)' : 'Select items to copy'}
			aria-label="Copy"
		>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path
					d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"
				/>
			</svg>
		</button>

		<!-- Cut -->
		<button
			class="btn btn-ghost btn-xs btn-square"
			class:btn-disabled={!hasSelection}
			onclick={handleCut}
			disabled={!hasSelection}
			title={hasSelection ? 'Cut selected items (Ctrl+X)' : 'Select items to cut'}
			aria-label="Cut"
		>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path
					d="M9.64 7.64c.23-.5.36-1.05.36-1.64 0-2.21-1.79-4-4-4S2 3.79 2 6s1.79 4 4 4c.59 0 1.14-.13 1.64-.36L10 12l-2.36 2.36C7.14 14.13 6.59 14 6 14c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4c0-.59-.13-1.14-.36-1.64L12 14l7 7h3v-1L9.64 7.64zM6 8c-1.1 0-2-.89-2-2s.9-2 2-2 2 .89 2 2-.9 2-2 2zm0 12c-1.1 0-2-.89-2-2s.9-2 2-2 2 .89 2 2-.9 2-2 2zm6-7.5c-.28 0-.5-.22-.5-.5s.22-.5.5-.5.5.22.5.5-.22.5-.5.5zM19 3l-6 6 2 2 7-7V3z"
				/>
			</svg>
		</button>

		<!-- Paste block - icon + count + kebab + clear -->
		<div class="paste-block" class:active={hasClipboard}>
			<!-- Paste - enabled only when clipboard has items -->
			<button
				class="btn btn-ghost btn-xs gap-1"
				class:btn-disabled={!hasClipboard}
				onclick={handlePaste}
				oncontextmenu={handlePasteContextMenu}
				disabled={!hasClipboard}
				title={hasClipboard
					? clipState.items.length === 1
						? isCutMode
							? `Move ${clipState.items[0].path.split(/[/\\]/).pop() || 'item'} (Ctrl+V)`
							: `Paste ${clipState.items[0].path.split(/[/\\]/).pop() || 'item'} (Ctrl+V)`
						: isCutMode
							? `Move ${clipState.items.length} items (Ctrl+V)`
							: `Paste ${clipState.items.length} items (Ctrl+V)`
					: 'Nothing to paste'}
				aria-label="Paste"
			>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
					<path
						d="M19 2h-4.18C14.4.84 13.3 0 12 0c-1.3 0-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm7 18H5V4h2v3h10V4h2v16z"
					/>
				</svg>
				{#if hasClipboard}
					<span class="text-xs font-semibold">{clipState.items.length}</span>
				{/if}
			</button>

			<!-- Kebab + Clear - only shown when clipboard has items -->
			{#if hasClipboard}
				<!-- Kebab menu to show clipboard items -->
				<button
					class="btn btn-ghost btn-xs btn-square"
					onclick={(e) => { e.stopPropagation(); showClipboardList ? closeClipboardListSnackbar() : openClipboardListSnackbar(); }}
					title="Show clipboard items"
					aria-label="Show clipboard items"
				>
					<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
						<circle cx="12" cy="5" r="2" />
						<circle cx="12" cy="12" r="2" />
						<circle cx="12" cy="19" r="2" />
					</svg>
				</button>

				<button
					class="btn btn-ghost btn-xs btn-square opacity-40 hover:opacity-100 hover:text-warning transition-all duration-150"
					onclick={handleClearClipboard}
					title="Clear clipboard"
					aria-label="Clear clipboard"
				>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<!-- broom bristles -->
						<path d="M7 14l-3 8h4l1-4"/>
						<path d="M10 14l0 8"/>
						<path d="M13 14l0 8"/>
						<path d="M16 14l2 8"/>
						<!-- broom head -->
						<rect x="5" y="12" width="13" height="3" rx="1"/>
						<!-- handle -->
						<line x1="11.5" y1="2" x2="11.5" y2="12"/>
					</svg>
				</button>
			{/if}
		</div>

		<div class="action-separator"></div>

		<!-- Rename -->
		<button
			class="btn btn-ghost btn-xs btn-square"
			class:btn-disabled={!hasSingleSelection}
			onclick={handleRename}
			disabled={!hasSingleSelection}
			title={hasSingleSelection ? 'Rename (F2)' : 'Select one item to rename'}
			aria-label="Rename"
		>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path
					d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
				/>
			</svg>
		</button>

		<!-- Delete -->
		<button
			class="btn btn-ghost btn-xs btn-square hover:text-error"
			class:btn-disabled={!hasSelection}
			onclick={(e) => handleDelete(e)}
			disabled={!hasSelection}
			title={hasSelection ? 'Delete (Del), Shift+Click for permanent' : 'Select items to delete'}
			aria-label="Delete"
		>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
			</svg>
		</button>

		<!-- Close floating button - inside actions -->
		{#if isFloating}
			<button
				class="btn btn-ghost btn-xs btn-square opacity-50 hover:opacity-100"
				onclick={handleCancelFloating}
				title="Pin to navbar"
				aria-label="Pin to navbar"
			>
				<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
					<path
						d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
					/>
				</svg>
			</button>
		{/if}
	</div>

	<!-- Pin options dropdown -->
	{#if showPinOptions}
		<button
			class="btn btn-ghost btn-xs btn-square opacity-50 hover:opacity-100"
			onclick={handleCancelFloating}
			title="Pin to navbar"
			aria-label="Pin to navbar"
		>
			<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
				<path
					d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
				/>
			</svg>
		</button>
	{/if}

	<!-- Pin options dropdown (right-click or long press) -->
	{#if showPinOptions}
		<ul class="menu menu-sm bg-base-100 rounded-box shadow-lg absolute top-full right-0 mt-1 z-50">
			<li><button onclick={() => handlePinTo('navbar-left')}>Pin to Navbar (Left)</button></li>
			<li><button onclick={() => handlePinTo('navbar-center')}>Pin to Navbar (Center)</button></li>
			<li><button onclick={() => handlePinTo('navbar-right')}>Pin to Navbar (Right)</button></li>
			<li>
				<button onclick={() => handlePinTo('statusbar-left')}>Pin to Status Bar (Left)</button>
			</li>
			<li>
				<button onclick={() => handlePinTo('statusbar-right')}>Pin to Status Bar (Right)</button>
			</li>
		</ul>
	{/if}
</div>

<!-- ClipboardListSnackbar now mounted globally in Tab1Layout -->

<style>
	.clipboard-menu {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px 4px;
		border-radius: 6px;
	}

	.clipboard-menu.floating {
		position: fixed;
		z-index: 60;
		background: oklch(var(--b2));
		border: 1px solid oklch(var(--bc) / 0.1);
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
	}

	.clipboard-menu.dragging {
		transition: none !important;
	}

	.clipboard-menu.navbar {
		height: 28px;
	}

	.clipboard-menu.statusbar {
		height: 22px;
	}

	.clipboard-actions {
		display: flex;
		align-items: center;
		gap: 2px;
	}

	/* Override DaisyUI btn styles - transparent bg, less rounded */
	.clipboard-actions :global(.btn) {
		border-radius: 4px;
		background: transparent !important;
		border: none !important;
	}

	.clipboard-actions :global(.btn:hover) {
		background: oklch(var(--bc) / 0.1) !important;
	}

	/* Disabled buttons - just opacity, no bg */
	.clipboard-actions :global(.btn-disabled),
	.clipboard-actions :global(.btn:disabled) {
		opacity: 0.5 !important;
		background: transparent !important;
	}

	.action-separator {
		width: 1px;
		height: 16px;
		background: oklch(var(--bc) / 0.2);
		margin: 0 4px;
	}

	/* Paste block - groups paste icon + count + kebab + clear */
	.paste-block {
		display: flex;
		align-items: center;
		gap: 0;
		padding: 0 2px;
		border-radius: 4px;
		transition: background 0.15s;
	}

	.paste-block.active {
		background: oklch(var(--p) / 0.1);
	}

	.paste-block.active :global(.btn) {
		color: oklch(var(--p));
	}
</style>
