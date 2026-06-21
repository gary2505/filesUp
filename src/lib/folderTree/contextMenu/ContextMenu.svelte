<!--
╔════════════════════════════════════════════════════════════════════════════════╗
║ lib/folderTree/contextMenu/ContextMenu.svelte - Right-Click Context Menu Component                       ║
╚════════════════════════════════════════════════════════════════════════════════╝

Used by: FolderTreePanel, FileListPanel, and other panels

Purpose: 
  Displays a right-click context menu with file/folder operations. Provides quick
  actions (copy/cut/paste/rename/delete) and text menu items (open, reveal, zip, etc).
  Includes undo/redo history integration and keyboard navigation support.

Trigger: 
  - User right-clicks on a file/folder
  - Parent component sets visible=true and provides x/y coordinates + target

Event Flow:
  1. Parent shows menu via visible=true with x,y coordinates
  2. Menu measures itself and positions to avoid viewport overflow
  3. User clicks action → dispatches 'action' event to parent
  4. Menu auto-closes on outside click, Escape, or after action

Key Features:
  - Quick action buttons (emoji icons: Copy, Cut, Paste, Rename, Delete)
  - Text menu items (Open, Reveal, Zip, Properties, etc)
  - History integration (Undo/Redo with Ctrl+Z/Y)
  - Permanent Delete option (Shift+Delete)
  - Keyboard navigation (Arrow keys, Enter, Escape)
  - Smart positioning (flips if overflowing viewport)
  - Clipboard detection for Paste button state

Functions:
  - detectClipboard(): Checks if clipboard has content
  - measureAndPlace(): Positions menu to fit viewport
  - fire(action): Dispatches action event and closes menu
  - handleUndoClick(): Executes undo operation
  - handleRedoClick(): Executes redo operation
  - safeClose(): Closes menu via 'close' event
  - setupFocusable(): Builds keyboard navigation list
  - focusFirst/Last/Next/Prev(): Keyboard navigation helpers
  - activateFocused(): Executes focused item

Events Dispatched:
  - action: { action: MenuAction, target: ContextTarget, ownerPanelId: string }
  - close: {}

Props:
  - visible: boolean - Show/hide menu
  - x, y: number - Screen coordinates for positioning
  - target: ContextTarget - File/folder being acted upon
  - canPaste: boolean | null - Override clipboard detection
  - extraItems: ExtraItem[] - Additional custom actions
  - ownerPanelId: string - ID of calling panel (P1/P2/P3)
  - show* flags: Control which actions to display
-->

<script lang="ts" module>
	// ——————————— Types ———————————
	export type MenuAction =
		| 'copy'
		| 'cut'
		| 'paste'
		| 'bookmark'
		| 'rename'
		| 'delete'
		| 'delete-permanent'
		| 'cancel'
		| 'open-in-panel'
		| 'open-in-p3'
		| 'open-in-window'
		| 'open-with'
		| 'open-preview'
		| 'open-pdf-v1'
		| 'preview-in-window'
		| 'reveal-in-explorer'
		| 'zip'
		| 'select-for-compare'
		| 'copy-as-path'
		| 'properties'
		| 'share' // generic (OneDrive/Share/etc.)
		| 'new-folder'
		| 'new-file'
		| 'refresh' // Refresh folder tree
		| 'collapse-all' // Collapse all tree nodes
		| 'smart-expand' // Smart expand (small folders fully, big folders 1-3 levels)
		| 'smart-expand-selected' // Smart expand only selected folders
		| 'add-to-pinned'
		| 'select-all'
		| 'unselect-all'
		| 'view-details'
		| 'view-list'
		| 'view-grid'
		| 'view-gallery'
		| 'size-xl'
		| 'size-l'
		| 'size-m'
		| 'size-s'
		| 'sort-by-name'
		| 'sort-by-date-modified'
		| 'sort-by-size'
		| 'sort-by-type'
		| 'sort-by-date-created'
		| 'group-by-name'
		| 'group-by-date-modified'
		| 'group-by-size'
		| 'group-by-type'
		| 'group-by-date-created'
		| { custom: string }; // for extensibility

	export type ContextTarget = {
		path: string;
		isFile?: boolean;
		isFolder?: boolean;
		// add anything else you need (drive, volumeId, etc.)
	};

	export type ExtraItem = {
		id: string;
		label: string;
		hotkey?: string;
		disabled?: boolean;
		action: MenuAction;
	};
</script>

<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import { get, type Readable } from 'svelte/store';
	import { llog } from '$lib/system/logging/llog';
	import { pinnedRaw } from '$lib/stores/pinned.store';
	import {
		historyState as p2HistoryState,
		undoLatest as p2UndoLatest,
		redoLatest as p2RedoLatest
	} from '$lib/P2/services/history.service';
	import { globalClipboard } from '$lib/features/clipboard/clipboard.store';
	import {
		openClipboardListSnackbar,
		closeClipboardListSnackbar,
		clipboardListSnackbarStore
	} from '$lib/features/statusbar/clipboard-list-snackbar.store';

	// ——————————— History State Type ———————————
	type HistoryStateValue = {
		canUndo: boolean;
		canRedo: boolean;
		nextUndoLabel: string | null;
		nextUndoSummary: string | null;
		nextRedoLabel: string | null;
		nextRedoSummary: string | null;
	};

	// ——————————— Props ———————————
	let {
		visible = false,
		x = 0,
		y = 0,
		target = null,
		canPaste = null,
		extraItems = [],
		ownerPanelId = null,
		maxWidthPx = 320,
		showCopy = true,
		showCut = true,
		showPaste = true,
		showDelete = true,
		showRename = true,
		showCancel = false,
		showPermanentDelete = true,
		showCollapseAll = true,
		targetIsExpanded = false,
		showNewFolder = true,
		showNewFile = true,
		showEmptySelectionGroup = true,
		hasSelection = false,
		customHistoryState = null,
		customUndoLatest = null,
		customRedoLatest = null,
		onaction = undefined as ((detail: { action: MenuAction; target: ContextTarget | null; ownerPanelId: string | null }) => void) | undefined,
		onclose = undefined as (() => void) | undefined
	}: {
		visible?: boolean;
		x?: number;
		y?: number;
		target?: ContextTarget | null;
		canPaste?: boolean | null;
		extraItems?: ExtraItem[];
		ownerPanelId?: string | null;
		maxWidthPx?: number;
		showCopy?: boolean;
		showCut?: boolean;
		showPaste?: boolean;
		showDelete?: boolean;
		showRename?: boolean;
		showCancel?: boolean;
		showPermanentDelete?: boolean;
		showCollapseAll?: boolean;
		targetIsExpanded?: boolean;
		showNewFolder?: boolean;
		showNewFile?: boolean;
		showEmptySelectionGroup?: boolean;
		hasSelection?: boolean;
		customHistoryState?: Readable<HistoryStateValue> | null;
		customUndoLatest?: (() => Promise<void>) | null;
		customRedoLatest?: (() => Promise<void>) | null;
		onaction?: (detail: { action: MenuAction; target: ContextTarget | null; ownerPanelId: string | null }) => void;
		onclose?: () => void;
	} = $props();

	// Use custom history if provided, otherwise fall back to P2's
	let historyState = $derived(customHistoryState ?? p2HistoryState);
	let undoLatest = $derived(customUndoLatest ?? p2UndoLatest);
	let redoLatest = $derived(customRedoLatest ?? p2RedoLatest);

	// ——————————— Internal state ———————————

	let rootEl: HTMLDivElement | null = $state(null);
	let menuEl: HTMLDivElement | null = $state(null);
	let quickRowEl: HTMLDivElement | null = $state(null);

	let computedLeft = $state(0);
	let computedTop = $state(0);
	let measured = false;
	const CONTEXT_MENU_JUMP_TRACE_ID = 'CMJ1';

	// keyboard nav
	let focusable: HTMLElement[] = [];
	let focusIndex = 0;

	// paste visibility state (if not overridden)
	let _canPaste = false;
	let localPasteCleared = false;

	// clipboard summary for UI
	let clipState = $derived($globalClipboard);
	let clipboardCount = $derived(clipState.items?.length ?? 0);
	let hasClipboardItems = $derived(clipboardCount > 0);
	let clipboardPrimaryName = $derived(
		clipboardCount === 1 ? basename(clipState.items[0]?.path || '') : null);
	let clipboardLabel = $derived(
		clipboardCount === 1
			? truncateName(clipboardPrimaryName || 'item')
			: `${clipboardCount} items`);
	let showClipboardList = $derived($clipboardListSnackbarStore.visible);
	let renderLeft = $derived(measured ? computedLeft : x);
	let renderTop = $derived(measured ? computedTop : y);

	async function handleUndoClick() {
		const state = get(historyState);
		console.log('[ContextMenu] Undo clicked, state:', {
			canUndo: state.canUndo,
			label: state.nextUndoLabel,
			summary: state.nextUndoSummary
		});
		if (!state.canUndo) return;
		safeClose();
		try {
			await undoLatest();
			console.log('[ContextMenu] Undo completed successfully');
		} catch (err) {
			console.error('[ContextMenu] Undo failed', err);
		}
	}

	async function handleRedoClick() {
		const state = get(historyState);
		console.log('[ContextMenu] Redo clicked, state:', {
			canRedo: state.canRedo,
			label: state.nextRedoLabel,
			summary: state.nextRedoSummary
		});
		if (!state.canRedo) return;
		safeClose();
		try {
			await redoLatest();
			console.log('[ContextMenu] Redo completed successfully');
		} catch (err) {
			console.error('[ContextMenu] Redo failed', err);
		}
	}

	// ——————————— Clipboard detection (safe, fallback-first) ———————————
	async function detectClipboard(): Promise<boolean> {
		try {
			// Prefer the Web Clipboard API if available
			// (tauri v2 can also allow navigator.clipboard with proper permissions)
			// If blocked, we swallow errors and default to false.
			// NOTE: In prod you may replace with a tauri command returning OS clipboard file list.
			// We only need "any text" to show Paste button; parent can still decide actual paste feasibility.
			// This keeps UI snappy and platform code outside the component.
			if (navigator?.clipboard?.readText) {
				const t = await navigator.clipboard.readText();
				return typeof t === 'string' && t.length > 0;
			}
		} catch (_err) {
			// ignore
		}
		return false;
	}

	function basename(path: string): string {
		return path.split(/[/\\]/).pop() || path;
	}

	function truncateName(name: string, max = 20): string {
		return name.length > max ? `${name.slice(0, max)}...` : name;
	}

	function toggleClipboardList() {
		if (!hasClipboardItems) return;
		if (showClipboardList) {
			closeClipboardListSnackbar();
			return;
		}
		openClipboardListSnackbar();
	}

	// Log history state changes
	// $: {
	//   console.log('[ContextMenu] History state updated:', {
	//     canUndo: $historyState.canUndo,
	//     canRedo: $historyState.canRedo,
	//     nextUndoLabel: $historyState.nextUndoLabel,
	//     nextRedoLabel: $historyState.nextRedoLabel,
	//     nextUndoSummary: $historyState.nextUndoSummary,
	//     nextRedoSummary: $historyState.nextRedoSummary,
	//   });
	// }

	// react to visible changes → measure + place + check paste
	let abortController: AbortController | null = null;
	$effect(() => {
		if (visible) {
			localPasteCleared = false;
			// console.log('[ContextMenu] Menu opened with target:', target);
			computedLeft = x;
			computedTop = y;
			measured = false;
			/* LLOG-T:CMJ1:start */ llog('CM', 'ST', target?.path ?? ownerPanelId ?? '-', `T:${CONTEXT_MENU_JUMP_TRACE_ID} start=${x},${y}`); /* LLOG-T:CMJ1:end */

			if (abortController) abortController.abort();
			abortController = new AbortController();

			(async () => {
				await tick();
				if (abortController?.signal.aborted) return;

				measureAndPlace();
				if (canPaste == null && !abortController?.signal.aborted) {
					_canPaste = await detectClipboard();
				}
				setupFocusable();
				focusFirst();
			})();
		} else {
			if (abortController) {
				abortController.abort();
				abortController = null;
			}
			measured = false;
		}
	});

	function measureAndPlace() {
		if (!rootEl || !menuEl) return;
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const rect = menuEl.getBoundingClientRect();

		let left = x;
		let top = y;

		// flip horizontally if overflowing
		if (left + rect.width > vw) left = Math.max(8, vw - rect.width - 8);
		// flip vertically if overflowing
		if (top + rect.height > vh) top = Math.max(8, vh - rect.height - 8);

		computedLeft = left;
		computedTop = top;
		measured = true;
		/* LLOG-T:CMJ1:start */ llog('CM', 'PL', target?.path ?? ownerPanelId ?? '-', `T:${CONTEXT_MENU_JUMP_TRACE_ID} start=${x},${y} final=${left},${top} size=${Math.round(rect.width)}x${Math.round(rect.height)}`); /* LLOG-T:CMJ1:end */
	}

	function onWindowResize() {
		if (visible) measureAndPlace();
	}

	// ——————————— Outside click / Escape to close ———————————
	function onDocPointerDown(e: PointerEvent) {
		if (!visible) return;
		if (!rootEl) return;
		const targetEl = e.target as HTMLElement | null;
		if (targetEl?.closest?.('.clipboard-snackbar')) {
			return;
		}
		if (!rootEl.contains(e.target as Node)) {
			safeClose();
		}
	}
	function onKeydown(e: KeyboardEvent) {
		if (!visible) return;
		const key = e.key;
		if (key === 'Escape') {
			e.preventDefault();
			safeClose();
			return;
		}
		if (key === 'ArrowDown') {
			e.preventDefault();
			focusNext();
			return;
		}
		if (key === 'ArrowUp') {
			e.preventDefault();
			focusPrev();
			return;
		}
		if (key === 'Home') {
			e.preventDefault();
			focusFirst();
			return;
		}
		if (key === 'End') {
			e.preventDefault();
			focusLast();
			return;
		}
		if (key === 'Enter') {
			e.preventDefault();
			activateFocused();
			return;
		}
	}

	function safeClose() {
		onclose?.();
	}

	// ——————————— Focus management ———————————
	function setupFocusable() {
		if (!menuEl) return;
		focusable = Array.from(
			menuEl.querySelectorAll<HTMLElement>('[data-menuitem="1"]:not([data-disabled="1"])')
		);
		focusIndex = Math.max(0, Math.min(focusIndex, focusable.length - 1));
	}
	function focusFirst() {
		if (focusable.length) {
			focusIndex = 0;
			focusable[0].focus();
		}
	}
	function focusLast() {
		if (focusable.length) {
			focusIndex = focusable.length - 1;
			focusable[focusIndex].focus();
		}
	}
	function focusNext() {
		if (!focusable.length) return;
		focusIndex = (focusIndex + 1) % focusable.length;
		focusable[focusIndex].focus();
	}
	function focusPrev() {
		if (!focusable.length) return;
		focusIndex = (focusIndex - 1 + focusable.length) % focusable.length;
		focusable[focusIndex].focus();
	}
	function activateFocused() {
		focusable[focusIndex]?.click();
	}

	// ——————————— Action dispatch ———————————
	function fire(action: MenuAction) {
		// Defensive: never throw from UI
		try {
			console.log('[ContextMenu] fire() called:', { action, target, ownerPanelId });
			onaction?.({ action, target, ownerPanelId });
			if (action === 'cancel') {
				localPasteCleared = true;
				_canPaste = false;
				return;
			}
		} catch (_err) {
			console.error('[ContextMenu] fire() error:', _err);
			// swallow to avoid breaking UI
		} finally {
			if (action !== 'cancel') safeClose();
		}
	}

	// Helpers for aria
	function dataAttrs(disabled = false) {
		return {
			'data-menuitem': '1',
			'data-disabled': disabled ? '1' : undefined,
			tabindex: disabled ? -1 : 0,
			role: 'menuitem' as const,
			'aria-disabled': disabled
		};
	}

	onMount(() => {
		window.addEventListener('resize', onWindowResize, { passive: true });
		document.addEventListener('pointerdown', onDocPointerDown, { capture: true });
		document.addEventListener('keydown', onKeydown, { capture: true });
	});
	onDestroy(() => {
		window.removeEventListener('resize', onWindowResize);
		document.removeEventListener('pointerdown', onDocPointerDown, { capture: true } as any);
		document.removeEventListener('keydown', onKeydown, { capture: true } as any);
	});

	// derived booleans
	let isFolder = $derived(!!target?.isFolder);
	let isFile = $derived(!!target?.isFile);
	let hasTarget = $derived(!!target);
	let showPasteActive = $derived((canPaste != null ? !!canPaste : _canPaste) && !localPasteCleared);
	let showPasteDisabled = $derived(localPasteCleared);
	let showPasteVisible = $derived(showPaste && (showPasteActive || showPasteDisabled));
	let showPasteLabel = $derived(showPasteActive && hasClipboardItems);
	let showCancelEffective = $derived(showCancel && !localPasteCleared);
	let showCopyEffective = $derived(localPasteCleared ? hasTarget : showCopy);
	let showCutEffective = $derived(localPasteCleared ? hasTarget : showCut);
	let showRenameEffective = $derived(localPasteCleared ? hasTarget : showRename);
	let showDeleteEffective = $derived(localPasteCleared ? hasTarget : showDelete);
	let showPermanentDeleteEffective = $derived(localPasteCleared ? hasTarget : showPermanentDelete);

	function normalizePinnedPath(path: string): string {
		const normalized = (path ?? '').trim().replace(/\//g, '\\').replace(/\\+$/g, '');
		return normalized.toLowerCase();
	}

	let targetIsPinned = $derived(
		!!(
			target?.path &&
			$pinnedRaw.some((item) => normalizePinnedPath(item.path) === normalizePinnedPath(target.path))
		)
	);
	let sidebarPinLabel = $derived(targetIsPinned ? 'Unpin from Sidebar' : 'Pin to Sidebar');

	// 🔍 SEARCH: "context menu dragging" - make menu draggable
	let isDragging = false;
	let dragOffsetX = 0;
	let dragOffsetY = 0;

	function handleDragStart(e: MouseEvent) {
		// Only drag from non-interactive areas (not buttons)
		const target = e.target as HTMLElement;
		if (target.tagName === 'BUTTON' || target.closest('button') || target.closest('li')) {
			return;
		}

		isDragging = true;
		dragOffsetX = e.clientX - renderLeft;
		dragOffsetY = e.clientY - renderTop;

		const handleDragMove = (moveEvent: MouseEvent) => {
			if (!isDragging) return;
			computedLeft = moveEvent.clientX - dragOffsetX;
			computedTop = moveEvent.clientY - dragOffsetY;
		};

		const handleDragEnd = () => {
			isDragging = false;
			document.removeEventListener('mousemove', handleDragMove);
			document.removeEventListener('mouseup', handleDragEnd);
		};

		document.addEventListener('mousemove', handleDragMove);
		document.addEventListener('mouseup', handleDragEnd);
	}

	// accessibility label
	let menuLabel = $derived(target?.path
		? `Context menu for ${target.isFolder ? 'folder' : 'item'} ${target.path}`
		: 'Context menu');
</script>

{#if visible}
	<div
		bind:this={rootEl}
		class="fixed z-[79] animate-in fade-in zoom-in-95 duration-150 cursor-move"
		style="left: {`${renderLeft}px`}; top: {`${renderTop}px`};"
		aria-hidden={visible ? 'false' : 'true'}
		role="dialog"
		aria-label={menuLabel}
		aria-modal="true"
		onmousedown={handleDragStart}
	>
		<!-- Card shell -->
		<div
			bind:this={menuEl}
			class="shadow-xl rounded-2xl bg-base-100 bg-opacity-100 border border-base-300/60 overflow-hidden"
			style="max-width: {maxWidthPx * 1.2}px; min-width: 336px;"
		>
			<!-- 🔍 SEARCH: "quick actions padding" - minimal gap around Copy/Cut/Delete buttons -->
			<!-- Quick Actions Row - Decision Logic: tight spacing for compact context menu -->
			<div bind:this={quickRowEl} class="px-2 pt-2 pb-2">
				<div class="flex gap-1.5">
					{#if showCopyEffective}
						<button
							class="btn btn-ghost btn-sm rounded-xl flex-1 min-w-0 h-8 flex flex-row flex-nowrap items-center justify-start gap-1 px-3"
							onclick={() => fire('copy')}
							{...dataAttrs()}
							title="Copy"
						>
							<span class="inline-flex shrink-0 items-center justify-center w-4 h-4 text-lg leading-none">📋</span>
							<span class="text-xs leading-none whitespace-nowrap">Copy</span>
						</button>
					{/if}

					{#if showCutEffective}
						<button
							class="btn btn-ghost btn-sm rounded-xl flex-1 min-w-0 h-8 flex flex-row flex-nowrap items-center justify-start gap-1 px-3"
							onclick={() => fire('cut')}
							{...dataAttrs()}
							title="Cut"
						>
							<span class="inline-flex shrink-0 items-center justify-center w-4 h-4 text-lg leading-none">✂️</span>
							<span class="text-xs leading-none whitespace-nowrap">Cut</span>
						</button>
					{/if}

					{#if showPasteVisible}
						{#if showPasteActive && showCancelEffective}
							<!-- Active paste with bin (clear clipboard) icon -->
							<div class="paste-group flex-1 min-w-0">
								<button
									class="btn btn-ghost btn-sm rounded-xl flex-1 min-w-0 h-20 !flex !flex-row !items-center !justify-start gap-1 px-3 ctx-item paste-item with-kebab-and-clear"
									onclick={() => fire('paste')}
									{...dataAttrs()}
									title="Paste"
								>
									<span class="inline-flex shrink-0 items-center justify-center w-4 h-4 text-lg leading-none">📥</span>
									<span class="text-xs leading-none whitespace-nowrap">Paste</span>
									{#if showPasteLabel}
										<span
											class="text-xs opacity-70 ml-1 truncate max-w-[140px]"
											title={clipboardPrimaryName || clipboardLabel}
										>
											{clipboardLabel}
										</span>
									{/if}
								</button>
								{#if showPasteLabel}
									<button
										class="btn btn-ghost btn-sm btn-circle kebab-btn"
										onclick={(e) => { e.stopPropagation(); toggleClipboardList(); }}
										{...dataAttrs()}
										title="Show clipboard items"
									>
										⋮
									</button>
								{/if}
								<button
									class="btn btn-ghost btn-sm btn-circle clear-btn"
									onclick={() => fire('cancel')}
									{...dataAttrs()}
									title="Clear Clipboard"
								>
									<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
										<path d="M7 14l-3 8h4l1-4"/>
										<path d="M10 14l0 8"/>
										<path d="M13 14l0 8"/>
										<path d="M16 14l2 8"/>
										<rect x="5" y="12" width="13" height="3" rx="1"/>
										<line x1="11.5" y1="2" x2="11.5" y2="12"/>
									</svg>
								</button>
							</div>
						{:else}
							<!-- Normal paste button (active or disabled/grayed) -->
							{#if showPasteLabel}
								<div class="paste-group flex-1 min-w-0">
									<button
										class="btn btn-ghost btn-sm rounded-xl flex-1 min-w-0 h-20 flex items-center justify-start gap-2 px-3 ctx-item paste-item with-kebab"
										class:opacity-30={showPasteDisabled}
										onclick={() => {
											if (!showPasteDisabled) fire('paste');
										}}
										{...dataAttrs(showPasteDisabled)}
										title="Paste"
									>
										<span class="inline-flex items-center justify-center w-4 h-4 text-lg leading-none">📥</span>
										<span class="text-xs leading-none">Paste</span>
										<span
											class="text-xs opacity-70 ml-1 truncate max-w-[140px]"
											title={clipboardPrimaryName || clipboardLabel}
										>
											{clipboardLabel}
										</span>
									</button>
									<button
										class="btn btn-ghost btn-sm btn-circle kebab-btn"
										onclick={(e) => { e.stopPropagation(); toggleClipboardList(); }}
										{...dataAttrs()}
										title="Show clipboard items"
									>
										⋮
									</button>
								</div>
							{:else}
								<button
										class="btn btn-ghost btn-sm rounded-xl flex-1 min-w-0 h-20 flex items-center justify-start gap-2 px-3 ctx-item"
										class:opacity-30={showPasteDisabled}
										onclick={() => {
											if (!showPasteDisabled) fire('paste');
										}}
										{...dataAttrs(showPasteDisabled)}
										title="Paste"
									>
										<span class="inline-flex items-center justify-center w-4 h-4 text-lg leading-none">📥</span>
										<span class="text-xs leading-none">Paste</span>
									</button>
							{/if}
						{/if}
					{/if}

					{#if showRenameEffective}
						<button
							class="btn btn-ghost btn-sm rounded-xl flex-1 min-w-0 h-8 flex flex-row flex-nowrap items-center justify-start gap-1 px-3"
							onclick={() => fire('rename')}
							{...dataAttrs()}
							title="Rename"
						>
							<span class="inline-flex shrink-0 items-center justify-center w-4 h-4 text-lg leading-none">✏️</span>
							<span class="text-xs leading-none whitespace-nowrap">Rename</span>
						</button>
					{/if}

					{#if showDeleteEffective}
						<button
							class="btn btn-ghost btn-sm rounded-xl flex-1 min-w-0 h-8 flex flex-row flex-nowrap items-center justify-start gap-1 px-3"
							onclick={() => fire('delete')}
							{...dataAttrs()}
							title="Delete"
						>
							<span class="inline-flex shrink-0 items-center justify-center w-4 h-4 text-lg leading-none">🗑️</span>
							<span class="text-xs leading-none whitespace-nowrap">Delete</span>
						</button>
					{/if}
				</div>
			</div>

			<!-- 🔍 SEARCH: "divider spacing" - minimal gap around horizontal separator line -->
			<!-- Divider (only show if any quick actions are visible) -->
			{#if showCopyEffective || showCutEffective || showPasteVisible || showRenameEffective || showDeleteEffective || showCancelEffective}
				<div class="px-2 py-0">
					<div class="divider my-0.5"></div>
				</div>
			{/if}

			<!-- Text Menu Items -->
			<div class="px-1 pb-0.5">
				<ul class="menu menu-compact bg-base-100 bg-opacity-100">
					{#if !target}
						{#if showEmptySelectionGroup}
							<li>
								<button
									class="justify-between"
									{...dataAttrs()}
									onclick={() => fire('select-all')}
								>
									<span>Select All / Unselect All</span>
								</button>
							</li>
							<li>
								<details>
									<summary class="justify-between">View</summary>
									<ul>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('view-details')}><span>Details</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('view-list')}><span>List</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('view-grid')}><span>Grid</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('view-gallery')}><span>Gallery</span></button></li>
									</ul>
								</details>
							</li>
							<li>
								<details>
									<summary class="justify-between">Size</summary>
									<ul>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('size-xl')}><span>XL - Extra-large</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('size-l')}><span>L - Large</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('size-m')}><span>M - Medium</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('size-s')}><span>S - Small</span></button></li>
									</ul>
								</details>
							</li>
							<li>
								<details>
									<summary class="justify-between">Sort by</summary>
									<ul>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('sort-by-name')}><span>Name</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('sort-by-date-modified')}><span>Date modified</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('sort-by-size')}><span>Size</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('sort-by-type')}><span>Type</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('sort-by-date-created')}><span>Date created</span></button></li>
									</ul>
								</details>
							</li>
							<li>
								<details>
									<summary class="justify-between">Group by</summary>
									<ul>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('group-by-name')}><span>Name</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('group-by-date-modified')}><span>Date modified</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('group-by-size')}><span>Size</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('group-by-type')}><span>Type</span></button></li>
										<li><button class="justify-between" {...dataAttrs()} onclick={() => fire('group-by-date-created')}><span>Date created</span></button></li>
									</ul>
								</details>
							</li>
						{/if}
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('bookmark')}>
								<span>Bookmark</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('properties')}>
								<span>Properties</span><kbd class="kbd kbd-xs opacity-60">Alt+Enter</kbd>
							</button>
						</li>
						<li>
							<button
								type="button"
								class="justify-between items-center gap-2"
								class:opacity-40={!hasSelection && targetIsExpanded}
								{...dataAttrs(!hasSelection && targetIsExpanded)}
								onclick={() => { if (hasSelection || !targetIsExpanded) fire(hasSelection ? 'smart-expand-selected' : 'smart-expand'); }}
							>
								<span>{hasSelection ? 'Smart Expand Selection' : 'Smart Expand'}</span>
								<span class="tooltip tooltip-left" data-tip="Expands up to 5 screens.
Skips folders that only contain files and folders with lots of files (>10) plus subfolders.">
									<span class="info-bubble" style="background: rgb(59 130 246); color: white;" aria-label="Smart Expand rules">?</span>
								</span>
							</button>
						</li>
						<li>
							<button class="justify-between" class:opacity-40={!showCollapseAll} {...dataAttrs(!showCollapseAll)} onclick={() => { if (showCollapseAll) fire('collapse-all'); }}>
								<span>Collapse All</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('refresh')}>
								<span>Refresh</span><kbd class="kbd kbd-xs opacity-60">F5</kbd>
							</button>
						</li>
					{:else if target?.isFolder}
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('open-in-panel')}>
								<span>
									{#if ownerPanelId === 'P1'}
										Open in Left Panel
									{:else if ownerPanelId === 'P3'}
										Open in this Panel
									{:else}
										Open in Panel
									{/if}
								</span>
								<kbd class="kbd kbd-xs opacity-60">Space</kbd>
							</button>
						</li>
						{#if ownerPanelId === 'P1'}
							<li>
								<button class="justify-between" {...dataAttrs()} onclick={() => fire('open-in-p3')}>
									<span>Open in Right Panel</span><kbd class="kbd kbd-xs opacity-60">Alt+Space</kbd>
								</button>
							</li>
						{/if}
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('open-in-window')}>
								<span>Open in Window</span><kbd class="kbd kbd-xs opacity-60">Ctrl+Space</kbd>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('reveal-in-explorer')}>
								<span>Reveal in File Explorer</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('copy-as-path')}>
								<span>Copy as path</span><kbd class="kbd kbd-xs opacity-60">Ctrl+Shift+C</kbd>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('bookmark')}>
								<span>Bookmark</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('properties')}>
								<span>Properties</span><kbd class="kbd kbd-xs opacity-60">Alt+Enter</kbd>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('add-to-pinned')}>
								<span>{sidebarPinLabel}</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('select-for-compare')}>
								<span>Select for Compare</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('zip')}>
								<span>Compress to ZIP</span>
							</button>
						</li>
						<li>
							<button
								type="button"
								class="justify-between items-center gap-2"
								class:opacity-40={!hasSelection && targetIsExpanded}
								{...dataAttrs(!hasSelection && targetIsExpanded)}
								onclick={() => { if (hasSelection || !targetIsExpanded) fire(hasSelection ? 'smart-expand-selected' : 'smart-expand'); }}
							>
								<span>{hasSelection ? 'Smart Expand Selection' : 'Smart Expand'}</span>
								<span class="tooltip tooltip-left" data-tip="Expands up to 5 screens.
Skips folders that only contain files and folders with lots of files (>10) plus subfolders.">
									<span class="info-bubble" style="background: rgb(59 130 246); color: white;" aria-label="Smart Expand rules">?</span>
								</span>
							</button>
						</li>
						<li>
							<button class="justify-between" class:opacity-40={!showCollapseAll} {...dataAttrs(!showCollapseAll)} onclick={() => { if (showCollapseAll) fire('collapse-all'); }}>
								<span>Collapse All</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('refresh')}>
								<span>Refresh</span><kbd class="kbd kbd-xs opacity-60">F5</kbd>
							</button>
						</li>
					{:else if target?.isFile}
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('open-preview')}>
								<span>Preview</span><kbd class="kbd kbd-xs opacity-60">Space</kbd>
							</button>
						</li>
						{#if target?.path?.toLowerCase().endsWith('.pdf')}
						<!-- 🔍 SEARCH: "pdf viewer 1 context menu item" - explicit legacy PDF viewer entry remains available after default PDF open moved to viewer v2. -->
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('open-pdf-v1')}>
								<span>PDF Viewer 1</span>
							</button>
						</li>
						{/if}
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('preview-in-window')}>
								<span>Preview in Window</span><kbd class="kbd kbd-xs opacity-60">Ctrl+Space</kbd>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('open-with')}>
								<span>Open with</span><kbd class="kbd kbd-xs opacity-60">Shift+Enter</kbd>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('reveal-in-explorer')}>
								<span>Reveal in File Explorer</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('copy-as-path')}>
								<span>Copy as path</span><kbd class="kbd kbd-xs opacity-60">Ctrl+Shift+C</kbd>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('bookmark')}>
								<span>Bookmark</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('properties')}>
								<span>Properties</span><kbd class="kbd kbd-xs opacity-60">Alt+Enter</kbd>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('add-to-pinned')}>
								<span>{sidebarPinLabel}</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('select-for-compare')}>
								<span>Select for Compare</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('zip')}>
								<span>Compress to ZIP</span>
							</button>
						</li>
						<li>
							<button class="justify-between" {...dataAttrs()} onclick={() => fire('refresh')}>
								<span>Refresh</span><kbd class="kbd kbd-xs opacity-60">F5</kbd>
							</button>
						</li>
					{/if}

					{#if $historyState.canUndo || $historyState.canRedo}
						<li class="menu-title mt-1 opacity-60"><span>History</span></li>
					{/if}

					{#if $historyState.canUndo}
						<li>
							<button
								class="justify-between items-center gap-2"
								onclick={(e) => { e.stopPropagation(); handleUndoClick(); }}
								{...dataAttrs()}
							>
								<span>{$historyState.nextUndoLabel ?? 'Undo'}</span>
								<span class="flex items-center gap-2">
									<kbd class="kbd kbd-xs opacity-60">Ctrl+Z</kbd>
									{#if $historyState.nextUndoSummary}
										<span
											class="tooltip tooltip-left"
											data-tip={$historyState.nextUndoSummary}
											aria-label={$historyState.nextUndoSummary}
										>
											<span class="info-bubble" aria-hidden="true">i</span>
										</span>
									{/if}
								</span>
							</button>
						</li>
					{/if}

					{#if $historyState.canRedo}
						<li>
							<button
								class="justify-between items-center gap-2"
								onclick={(e) => { e.stopPropagation(); handleRedoClick(); }}
								{...dataAttrs()}
							>
								<span>{$historyState.nextRedoLabel ?? 'Redo'}</span>
								<span class="flex items-center gap-2">
									<kbd class="kbd kbd-xs opacity-60">Ctrl+Y</kbd>
									{#if $historyState.nextRedoSummary}
										<span
											class="tooltip tooltip-left"
											data-tip={$historyState.nextRedoSummary}
											aria-label={$historyState.nextRedoSummary}
										>
											<span class="info-bubble" aria-hidden="true">i</span>
										</span>
									{/if}
								</span>
							</button>
						</li>
					{/if}


			{#if showPermanentDeleteEffective && hasTarget}
				<li class="mt-1 border-t border-base-300/60 pt-1">
					<button
						class="justify-between items-center gap-2 text-error"
						onclick={(e) => { e.stopPropagation(); fire('delete-permanent'); }}
						{...dataAttrs()}
						title="Permanently delete (Shift+Delete)"
					>
						<span>Permanently Delete</span>
						<kbd class="kbd kbd-xs opacity-60">Shift+Delete</kbd>
					</button>
				</li>
			{/if}
				{#if extraItems?.length}
					<li class="menu-title mt-1 opacity-60"><span>Integrations</span></li>
					{#each extraItems as item (item.id)}
							<li>
								<button
									class="justify-between"
									{...dataAttrs(!!item.disabled)}
									disabled={!!item.disabled}
									onclick={() => fire(item.action)}
								>
									<span>{item.label}</span>
									{#if item.hotkey}<kbd class="kbd kbd-xs opacity-60">{item.hotkey}</kbd>{/if}
								</button>
							</li>
						{/each}
					{/if}
				</ul>
			</div>

			<!-- Footer (+New …) -->
			{#if showNewFolder || showNewFile}
				<div class="px-2 py-2">
					<div class="flex gap-1.5">
						{#if showNewFolder}
							<button
							class="btn btn-outline btn-xs rounded-lg grow justify-start text-xs h-7"
							{...dataAttrs()}
							onclick={() => fire('new-folder')}
							>
							+ New Folder
							</button>
						{/if}
						{#if showNewFile}
							<button
							class="btn btn-outline btn-xs rounded-lg grow justify-start text-xs h-7"
							{...dataAttrs()}
							onclick={() => fire('new-file')}
							>
							+ New File
							</button>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.ctx-item {
		display: flex;
		align-items: center;
		justify-content: flex-start;
		gap: 0.5rem;
		padding: 0;
		min-height: unset;
		width: 100%;
		height: auto;
	}

	.ctx-icon {
		margin-left: auto;
		margin-right: auto;
		width: 16px;
		height: 16px;
		font-size: 16px;
		display: inline-block;
	}

	.ctx-label {
		margin-left: auto;
		margin-right: auto;
		text-align: center;
		line-height: 1;
		display: block;
		width: 100%;
	}

	.paste-icon-abs {
		position: absolute;
		left: 20px;
		top: 50%;
		transform: translateY(-50%);
		width: 16px;
		height: 16px;
		font-size: 16px;
	}

	.paste-group {
		position: relative;
		display: inline-flex;
		align-items: stretch;
		flex: 1;
		min-width: 0;
	}

	.paste-item {
		position: relative;
	}

	.paste-group button:first-child {
		width: 100%;
		flex: 1;
	}

	.paste-group button.with-clear {
		padding-right: 2.75rem;
	}

	.paste-group button.with-kebab {
		padding-right: 2.75rem;
	}

	.paste-group button.with-kebab-and-clear {
		padding-right: 4.75rem;
	}

	.clear-btn {
		position: absolute;
		top: 50%;
		left: auto;
		right: 20px;
		transform: translateY(-50%);
		width: 22px;
		height: 22px;
		min-height: 22px;
		padding: 0;
		font-size: 14px;
		line-height: 1;
		opacity: 0.6;
		z-index: 10;
		border: 1px solid hsl(var(--bc) / 0.2);
		background: hsl(var(--b1));
	}

	.kebab-btn {
		position: absolute;
		top: 50%;
		left: auto;
		right: 48px;
		transform: translateY(-50%);
		width: 22px;
		height: 22px;
		min-height: 22px;
		padding: 0;
		font-size: 14px;
		line-height: 1;
		opacity: 0.6;
		z-index: 10;
		border: 1px solid hsl(var(--bc) / 0.2);
		background: hsl(var(--b1));
	}

	.kebab-btn:hover {
		opacity: 1;
		background: hsl(var(--b3) / 0.35);
		border-color: hsl(var(--bc) / 0.35);
	}

	:global(.menu-compact :where(li > button)) {
		padding-top: 0.25rem;
		padding-bottom: 0.25rem;
		min-height: 1.75rem;
	}

	.clear-btn:hover {
		opacity: 1;
		background: hsl(var(--er) / 0.15);
		border-color: hsl(var(--er));
		color: hsl(var(--er));
	}

	.info-bubble {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		border-radius: 9999px;
		font-size: 10px;
		font-weight: 600;
		background: hsl(var(--b3) / 0.4);
		color: hsl(var(--bc) / 0.7);
	}

	.info-bubble:hover {
		background: hsl(var(--b3) / 0.6);
		color: hsl(var(--bc));
	}

	/* ✅ Enable multi-line tooltips with \n line breaks */
	.tooltip::before,
	.tooltip::after {
		white-space: pre-line;
		max-width: 250px;
		text-align: left;
	}
</style>
