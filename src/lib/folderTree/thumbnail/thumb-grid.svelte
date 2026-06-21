<!--
====================================================================
FILE: src/lib/folderTree/thumbnail/ThumbGrid.svelte
LINES: ~450 target (virtual scrolling for large grids)
USED BY: P2+FolderGridPanel, P3+FolderGridPanel | NOT USED (legacy P1 has separate grid)
PURPOSE: Virtual-scrolled thumbnail grid with multi-select, inline rename, drag-drop for folders/files
TRIGGER: Parent passes items array + grid size; mounts in grid view panels; responds to selection store
EVENT FLOW: User click/double-click/drag → select/open/submitRename events → parent (FolderTreePanel) → rename store or nav
FUNCTIONS: Item export type, getKey(), handleEmptySpaceClick(), updateVisibleViewport(), getCols(), moveFocus()
CRITICAL:
  - Virtual scrolling only activates for >50 items (threshold: VIRTUAL_SCROLL_THRESHOLD)
  - Viewport updates throttled by RAF to prevent layout thrash during scrolls
  - Rename state driven by parent (renamePath prop) + renameToken counter; ThumbTile owns editing UI
  - ResizeObserver tracks container width for responsive column calc; cleanup in onDestroy
====================================================================
-->
<script module lang="ts">
	export type Item = {
		path: string;
		name?: string;
		secondaryText?: string;
		selected?: boolean;
		disabled?: boolean;
		isDirectory?: boolean; // ✅ NEW: Flag for folder vs file
		size?: number;
		modified?: number;
		created?: number;
		ext?: string;
	};
</script>

<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
		import ThumbTile from './thumb-tile.svelte';
	import {
		GRID_SIZE_CONFIG,
		type GridSize,
		type GridSizeConfig,
		DEBUG_THUMBS
	} from '$lib/folderTree/thumbnail/thumbnail.types';
	import { thumbnailQueue } from '$lib/folderTree/thumbnail/thumbnail.queue';
	import { VirtualListHost } from '$lib/components'; // ✅ Virtual scrolling for large grids
	import {
		isEmptyListSpace,
		detectEmptySpaceAction,
		updateEmptyClickStamp,
		type EmptyClickStamp
	} from '$lib/shared/empty-space-detector';
	import { parentOf } from '$lib/P2/NavigationHistory/pathUtils';

	// --- Local, cheap log gates (no-ops when DEBUG_THUMBS is false) ---
	const glog = (...args: any[]) => {
		if (DEBUG_THUMBS) console.log(...args);
	};
	const gwarn = (...args: any[]) => {
		if (DEBUG_THUMBS) console.warn(...args);
	};

	// ===== Props
	let {
		items = [] as Item[],
		size = 'M' as GridSize,
		folderPath = undefined as string | undefined,
		selection = null as any,
		showLabels = true,
		renamePath = null as string | null,
		renameToken = 0,
		loading = false,
		error = null as string | null,
		className = '',
		gapClass = 'gap-3',
		ariaLabel = 'Thumbnail grid',
		minColWidth = undefined as string | undefined,
		currentPath = '',
		onGoUp = null as (() => void) | null,
		onselect,
		onopen,
		onnavigate,
		oncontextmenu,
		onkeyopen,
		onkeyselect,
		ondragstart,
		ondrop,
		onsubmitRename,
		oncancelRename,
	}: {
		items?: Item[];
		size?: GridSize;
		folderPath?: string | undefined;
		selection?: any;
		showLabels?: boolean;
		renamePath?: string | null;
		renameToken?: number;
		loading?: boolean;
		error?: string | null;
		className?: string;
		gapClass?: string;
		ariaLabel?: string;
		minColWidth?: string | undefined;
		currentPath?: string;
		onGoUp?: (() => void) | null;
		onselect?: (detail: any) => void;
		onopen?: (detail: any) => void;
		onnavigate?: (detail: any) => void;
		oncontextmenu?: (detail: { path: string; event: MouseEvent }) => void;
		onkeyopen?: (detail: { path: string }) => void;
		onkeyselect?: (detail: { path: string }) => void;
		ondragstart?: (detail: { event: DragEvent; path: string; selected: boolean }) => void;
		ondrop?: (detail: { event: DragEvent; targetPath: string }) => void;
		onsubmitRename?: (detail: { newName: string; path: string }) => void;
		oncancelRename?: (detail: { reason: 'empty' | 'unchanged' | 'manual'; path: string }) => void;
	} = $props();

	// ✅ Debug: Log when props change
	// Props logging disabled for performance
	// $: console.log('📊 [ThumbGrid] Props updated:', { ... });

	// ⚡ CRITICAL: Create reactive subscription to selection store using $ syntax
	// This creates a proper Svelte subscription that updates on every change
	let selectionStore = $derived(selection && selection.subscribe ? selection : null);
	let selectionValue = $derived(selectionStore ? $selectionStore : { selected: new Set() });
	let selectedSet = $derived(selectionValue?.selected || new Set());

	// ✅ Virtual scrolling configuration
	const VIRTUAL_SCROLL_THRESHOLD = 50; // Enable virtualization for >50 items

	// ⚡ FIX: Precise row heights (GPT5 optimization - matches real tile box + padding)
	const GRID_ROW_HEIGHT = {
		S: 56, // 48px tile + minimal padding (was 52)
		M: 120, // 112px tile + minimal padding (unchanged)
		L: 300, // 288px tile + minimal padding (was 296)
		XL: 320 // Extra large tiles
	};

	// ✅ Viewport tracking for viewport-only thumbnail loading
	let currentFirstIndex = $state(0);
	let currentVisibleCount = $state(0);
	let scrollTop = 0; // Track scroll position for immediate viewport updates

	let prevFolderPath: string | undefined = $state(undefined);

	// ✅ Container dimensions for responsive layout (updated by ResizeObserver)
	let containerWidth = $state(800); // Will be measured from DOM
	let containerHeight = 600; // Will be measured from DOM

	// ✅ RAF throttling to prevent 60fps array operations
	let viewportUpdateRaf: number | null = null;

	// ✅ HOTFIX: Update visible viewport IMMEDIATELY when scroll position changes
	// This ensures markVisible() is called BEFORE queue resumes and cancelNonVisible() runs
	function updateVisibleViewport() {
		if (items.length <= VIRTUAL_SCROLL_THRESHOLD || currentVisibleCount === 0) {
			return;
		}

		// ✅ RESPONSIVE: Calculate columns based on container width (use CSS tileSize, not backend thumbnailSize)
		const tileSizePx = parseFloat(cfg.tileSize) * 16; // Convert rem to px (1rem = 16px)
		const gapPx = size === 'S' ? 4 : size === 'M' ? 8 : 12; // gap-1=4px, gap-2=8px, gap-3=12px

		// ✅ Conservative calculation: subtract safety margin to prevent overflow
		// (accounts for scrollbar, rounding, and browser layout quirks)
		const safeWidth = containerWidth - 32; // 32px safety margin (very conservative)
		const columns = Math.max(1, Math.floor(safeWidth / (tileSizePx + gapPx)));
		const firstItemIdx = currentFirstIndex * columns;
		const lastItemIdx = Math.min(
			items.length - 1,
			(currentFirstIndex + currentVisibleCount) * columns - 1
		);

		// Extract visible thumbnail keys (paths)
		const visibleKeys = items.slice(firstItemIdx, lastItemIdx + 1).map((it) => it.path);

		// ✅ Only log first viewport update to reduce noise
		if (viewportLogCount === 0) {
			console.log('👁️ [ThumbGrid] Viewport updated (first):', {
				columns,
				visible: visibleKeys.length,
				total: items.length,
				range: `${firstItemIdx}..${lastItemIdx}`
			});
			viewportLogCount++;
		}

		// ✅ ALWAYS mark visible keys (removed 90% threshold that was blocking viewport tracking)
		if (visibleKeys.length > 0) {
			thumbnailQueue.markVisible(visibleKeys);
		} else {
			console.warn('⚠️ [ThumbGrid] No visible keys (empty viewport):', {
				currentFirstIndex,
				currentVisibleCount,
				firstItemIdx,
				lastItemIdx,
				totalItems: items.length
			});
		}
	}

	// ✅ RAF throttle wrapper for updateVisibleViewport()
	function scheduleViewportUpdate() {
		if (viewportUpdateRaf !== null) return; // Already scheduled
		viewportUpdateRaf = requestAnimationFrame(() => {
			viewportUpdateRaf = null;
			updateVisibleViewport();
		});
	}

	// ✅ Trigger viewport update when virtual scroll position OR container width changes
	$effect(() => {
		if (
			currentFirstIndex >= 0 &&
			currentVisibleCount > 0 &&
			items.length > VIRTUAL_SCROLL_THRESHOLD
		) {
			scheduleViewportUpdate();
		}
	});

	// ✅ CRITICAL: When containerWidth changes, columns change, so recalculate visible items
	$effect(() => {
		if (containerWidth && items.length > VIRTUAL_SCROLL_THRESHOLD) {
			scheduleViewportUpdate();
		}
	});

	// ✅ FIX: When size mode changes (S/M/L), tile width changes, so columns change too
	// Need to recalculate visible items even though container width stays the same
	$effect(() => {
		if (size && items.length > VIRTUAL_SCROLL_THRESHOLD) {
			scheduleViewportUpdate();
		}
	});

	// ✅ Folder change detection: abort old thumbnails when switching folders
	$effect(() => {
		if (prevFolderPath === undefined) {
			// Initialize on first run without triggering bumpGeneration
			prevFolderPath = folderPath;
			return;
		}
		if (folderPath !== prevFolderPath) {
			glog('[ThumbGrid] 🔄 Folder changed from', prevFolderPath, 'to', folderPath);
			prevFolderPath = folderPath;
			thumbnailQueue.bumpGeneration('folder-changed');
		}
	});

	// ✅ FIX: Size change detection - recalculate visible thumbnails when size mode changes
	let prevSize: GridSize | null = null;
	$effect(() => {
		if (size && size !== prevSize && prevSize !== null) {
			glog('[ThumbGrid] 📏 Size changed from', prevSize, 'to', size);
			prevSize = size;
			// Force viewport update to reload thumbnails with new layout
			scheduleViewportUpdate();
		} else if (prevSize === null) {
			prevSize = size;
		}
	});

	// ===== Events

	// Track clicks for double-click detection in empty space
	let lastEmptyClick: EmptyClickStamp | null = null;

	// Handler for empty space click - single click clears selection, double click goes up
	function handleEmptySpaceClick(event: MouseEvent) {
		try {
			// ✅ FIX: Use event.currentTarget (the element handler is bound to) instead of event.target
			// event.target is the actual clicked element, but we want to ensure the handler runs on the grid
			if (!gridEl || event.currentTarget !== gridEl) return;

			console.log('[ThumbGrid] 🎯 Empty space click detected at:', {
				x: event.clientX,
				y: event.clientY,
				currentPath,
				targetElement: (event.target as HTMLElement)?.tagName,
				currentTargetElement: (event.currentTarget as HTMLElement)?.tagName
			});

			const isEmptySpace = isEmptyListSpace(
				event,
				gridEl,
				'grid', // This is grid view
				loading,
				!!error,
				items.length,
				'Grid'
			);

			if (!isEmptySpace) {
				console.log('[ThumbGrid] ❌ Not valid empty space');
				return;
			}

			event.preventDefault();
			event.stopPropagation();

			const action = detectEmptySpaceAction(event, lastEmptyClick, { panelId: 'Grid' });
			console.log('[ThumbGrid] 📊 Click action:', action);

			if (action === 'double') {
				// console.log('[ThumbGrid] 🔺 DOUBLE CLICK on empty space detected');
				const parent = parentOf(currentPath);
				// console.log('[ThumbGrid] 🔺 Current path:', currentPath);
				// console.log('[ThumbGrid] 🔺 Parent path:', parent);

				lastEmptyClick = null;

				if (!parent) {
					// console.log('[ThumbGrid] ⚠️ Already at root, cannot go up');
					return;
				}

				if (onGoUp) {
					console.log('[ThumbGrid] 🔺 Calling onGoUp() to navigate to parent:', parent);
					try {
						onGoUp();
						// console.log('[ThumbGrid] ✅ onGoUp() completed successfully');
					} catch (err) {
						console.error('[ThumbGrid] ❌ onGoUp() threw error:', err);
						throw err;
					}
				} else {
					console.warn('[ThumbGrid] ⚠️ onGoUp callback not provided');
				}
			} else {
				console.log('[ThumbGrid] 🧹 SINGLE CLICK on empty space - clearing selection');
				lastEmptyClick = updateEmptyClickStamp(event);
				if (selection && selection.clear) {
					selection.clear();
					console.log('[ThumbGrid] ✅ Selection cleared');
				}
			}
		} catch (err) {
			console.error('[ThumbGrid] 💥 handleEmptySpaceClick threw exception:', err);
			console.error(
				'[ThumbGrid] 💥 Error stack:',
				err instanceof Error ? err.stack : 'No stack trace'
			);
		}
	}

	// Getters
	export const getKey = (it: Item) => it.path || it.name || '';

	// ===== Derived
	let gridEl: HTMLDivElement | null = $state(null);
	let virtualContainerEl: HTMLDivElement | null = $state(null); // ✅ Container for measuring height
	let tileEls: Array<HTMLElement | null> = $state([]); // focusable wrappers

	// ✅ FIX B: Find the actual VirtualListHost scroll container (.vhost)
	let scrollRoot = $derived(
		((virtualContainerEl as HTMLDivElement | null)?.querySelector('.vhost') as HTMLElement | null) ?? virtualContainerEl
	);

	let cfg = $derived(GRID_SIZE_CONFIG[size] as GridSizeConfig);
	let resolvedMinWidth = $derived(minColWidth ?? cfg.minColWidth ?? cfg.tileSize);

	// Debug grid configuration - silent (too verbose)
	// Only enabled for specific debugging sessions

	// Make sure tileEls array matches items length
	$effect(() => {
		tileEls = new Array(items.length).fill(null);
	});

	// Track when tiles are bound (silent)
	// $: if (tileEls.some(el => el !== null)) { ... }

	// ===== Keyboard navigation (arrow keys to move focus like a true grid)
	function getCols(): number {
		if (!gridEl || tileEls.length === 0) return 1;
		// Estimate columns by first row wrap
		const validEls = tileEls.filter(Boolean) as HTMLElement[];
		if (validEls.length === 0) return 1;

		const rowsTop = validEls.map((el) => el.getBoundingClientRect().top);
		const firstRowTop = rowsTop[0];
		let cols = 0;
		for (const top of rowsTop) {
			if (Math.abs(top - firstRowTop) < 1) cols++;
			else break;
		}
		return Math.max(cols, 1);
	}

	function moveFocus(fromIdx: number, delta: number) {
		const maxIdx = items.length - 1;
		let toIdx = Math.min(Math.max(0, fromIdx + delta), maxIdx);

		// Clamp and focus (no selection, just focus border)
		toIdx = Math.min(Math.max(0, toIdx), maxIdx);
		const el = tileEls[toIdx];
		if (el) {
			el.focus();
		}
	}

	function handleGridKeydown(e: KeyboardEvent) {
		const active = document.activeElement as HTMLElement | null;
		const idx = active ? tileEls.indexOf(active) : -1;

		if (idx < 0) return;

		const cols = getCols();

		switch (e.key) {
			case 'ArrowRight':
				e.preventDefault();
				e.stopPropagation();
				moveFocus(idx, 1);
				break;
			case 'ArrowLeft':
				e.preventDefault();
				e.stopPropagation();
				moveFocus(idx, -1);
				break;
			case 'ArrowDown':
				e.preventDefault();
				e.stopPropagation();
				moveFocus(idx, cols);
				break;
			case 'ArrowUp':
				e.preventDefault();
				e.stopPropagation();
				moveFocus(idx, -cols);
				break;
			case 'Home':
				e.preventDefault();
				e.stopPropagation();
				moveFocus(idx, -9999);
				break;
			case 'End':
				e.preventDefault();
				e.stopPropagation();
				moveFocus(idx, 9999);
				break;
			case ' ':
				e.preventDefault();
				e.stopPropagation();
				if (e.ctrlKey || e.metaKey) {
					onkeyselect?.({ path: items[idx].path });
				} else {
					onkeyopen?.({ path: items[idx].path });
				}
				break;
			case 'Enter':
				e.preventDefault();
				e.stopPropagation();
				onkeyopen?.({ path: items[idx].path });
				break;
		}
	}

	// ===== Lifecycle
	let resizeObserver: ResizeObserver | null = null;
	let resizeRaf: number | null = null;
	let resizeLogCount = 0; // ✅ Counter to reduce log noise
	let viewportLogCount = 0; // ✅ Counter for viewport logs
	let lastW = 0; // ⚡ FIX 4: Track last width to prevent sub-pixel jitter
	let lastH = 0; // ⚡ FIX 4: Track last height to prevent sub-pixel jitter

	onMount(() => {
		// Mounted log disabled for performance
		glog('🚀 [ThumbGrid] mounted with', items.length, 'tiles');
		// Clean out stale entries once mounted
		tileEls = tileEls.filter(Boolean);

		// ✅ Use ResizeObserver to measure container dimensions reactively
		if (virtualContainerEl && !resizeObserver) {
			resizeObserver = new ResizeObserver((entries) => {
				// ⚡ FIX 4: RAF throttle + sub-pixel guard to prevent layout thrash
				if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);

				resizeRaf = requestAnimationFrame(() => {
					resizeRaf = null;

					for (const entry of entries) {
						// Read dimensions once (avoiding reflow)
						const { inlineSize, blockSize } = entry.contentBoxSize
							? (entry.contentBoxSize[0] ?? entry.contentBoxSize)
							: {
									inlineSize: virtualContainerEl?.clientWidth ?? 800,
									blockSize: virtualContainerEl?.clientHeight ?? 600
								};

						const newWidth = inlineSize as number;
						const newHeight = blockSize as number;

						// ⚡ FIX 4: Ignore sub-pixel noise (prevents thrash from micro-jitter)
						if (Math.abs(newWidth - lastW) < 1 && Math.abs(newHeight - lastH) < 1) return;

						lastW = newWidth;
						lastH = newHeight;

						// ✅ Only log first resize to reduce noise
						if (resizeLogCount === 0) {
							console.log('📏 [ThumbGrid] ResizeObserver fired:', {
								newWidth,
								newHeight,
								oldWidth: containerWidth,
								oldHeight: containerHeight
							});
						}

						if (newWidth !== containerWidth) {
							containerWidth = newWidth;

							if (resizeLogCount === 0) {
								console.log('📏 [ThumbGrid] ✅ Updated container width:', containerWidth);
							}
							resizeLogCount++;
						}

						if (newHeight !== containerHeight) {
							containerHeight = newHeight;
						}
					}
				});
			});

			resizeObserver.observe(virtualContainerEl);
			console.log('📏 [ThumbGrid] ResizeObserver attached to container');
		}
	});

	onDestroy(() => {
		gwarn('[ThumbGrid] onDestroy → aborting thumbnail queue');

		// ✅ Cancel any pending viewport update
		if (viewportUpdateRaf !== null) {
			cancelAnimationFrame(viewportUpdateRaf);
			viewportUpdateRaf = null;
		}

		// ✅ Cancel any pending resize RAF
		if (resizeRaf !== null) {
			cancelAnimationFrame(resizeRaf);
			resizeRaf = null;
		}

		// ✅ Cleanup ResizeObserver
		if (resizeObserver) {
			resizeObserver.disconnect();
			resizeObserver = null;
		}

		// When P1 grid is destroyed (navigating to P2), abort all queued/active requests
		thumbnailQueue.abort();
	});
</script>

<!--
  Accessibility notes:
  - role="grid" with gridcells gives assistive tech the right structure.
  - Each tile wrapper is focusable (tabindex="0") to support arrow-key navigation.
  - Enter/Space dispatch "keyopen"/"keyselect" for keyboard operability.
-->

{#if items.length > VIRTUAL_SCROLL_THRESHOLD}
	<!-- <div class="p-2 bg-green-500 text-white font-bold text-center">
    ✅ This is FolderTree ThumbGrid (src/lib/folderTree/thumbnail/)
  </div> -->
	<!-- ✅ Virtual scrolling for large grids (>50 items) -->
	<!-- ✅ RESPONSIVE: Calculate columns based on container width (like Windows 11 Explorer) -->
	{@const tileSizePx = parseFloat(cfg.tileSize) * 16}
	<!-- Convert rem to px -->
	{@const gapPx = size === 'S' ? 4 : size === 'M' ? 8 : 12}
	<!-- gap-1=4px, gap-2=8px, gap-3=12px -->
	{@const safeWidth = containerWidth - 32}
	<!-- 32px safety margin (very conservative) -->
	{@const columns = Math.max(1, Math.floor(safeWidth / (tileSizePx + gapPx)))}
	{@const gridRows = Math.ceil(items.length / columns)}
	{@const rowsData = Array.from({ length: gridRows }, (_, i) =>
		items.slice(i * columns, (i + 1) * columns)
	)}

	<!-- ✅ Wrapper for VirtualListHost - actual scrolling happens in .vhost -->
	<div bind:this={virtualContainerEl} class="w-full h-full">
		<!-- ✅ VirtualListHost will reactively update when rowsData or rowHeight changes -->
		<VirtualListHost
			items={rowsData}
			rowHeight={GRID_ROW_HEIGHT[size]}
			overscanScreens={0.75}
			let:visible
			let:firstIndex
		>
			<!-- ⚡ FIX 3: Reduced overscan from 2 to 0.75 (fewer tiles on mount) -->
			<!-- ✅ Track visible range for viewport-only thumbnail loading -->
			{#if visible.length > 0}
				{#key firstIndex}
					{@const _ =
						((currentFirstIndex = firstIndex),
						(currentVisibleCount = visible.length),
						// Silent - too noisy for scrolling
						'')}
				{/key}
			{/if}

			<div
				bind:this={gridEl}
				class={`grid auto-rows-max ${cfg.containerClass} ${gapClass} ${className}`}
				style={`grid-template-columns: repeat(${columns}, 1fr);`}
				role="grid"
				tabindex="-1"
				aria-label={ariaLabel}
				onkeydown={handleGridKeydown}
				onclick={handleEmptySpaceClick}
			>
				{#if loading}
					<div class="col-span-full py-8 text-center" role="status" aria-live="polite">
						<div class="text-sm opacity-70">Loading…</div>
					</div>
				{:else if error}
					<div class="col-span-full py-8 text-center text-error" role="alert">
						{error}
					</div>
				{:else}
					{#each visible as rowItems, rowIndex}
						{#each rowItems as it, colIndex}
							{@const i = (firstIndex + rowIndex) * columns + colIndex}
							{#if it}
								<div
									role="gridcell"
									tabindex="0"
									class="outline-none focus:ring-2 focus:ring-primary rounded-lg tile-{size.toLowerCase()}"
									style="content-visibility:auto; contain-intrinsic-size: var(--tile-h) var(--tile-w);"
									bind:this={tileEls[i]}
								onclick={(e: any) => {
									// Focus tile on click to enable keyboard navigation
									const target = e.currentTarget as HTMLElement;
									if (target) target.focus();
								}}
								onkeydown={handleGridKeydown}
								oncontextmenu={(e: any) => {
									oncontextmenu?.({ path: it.path, event: e as MouseEvent });
								}}
								ondblclick={() => {
										if (!it.disabled) onopen?.({ path: it.path });
									}}
								>
									<ThumbTile
										path={it.path}
										name={it.name ?? ''}
										secondaryText={it.secondaryText ?? null}
										selected={selectedSet.has(it.path)}
										disabled={!!it.disabled}
										isDirectory={!!it.isDirectory}
										showLabel={showLabels}
										fileSize={it.size}
										modified={it.modified}
										created={it.created}
										fileExt={it.ext}
										{size}
										{scrollRoot}
										index={i}
										isRenaming={renamePath === it.path}
										{renameToken}
										onselect={(detail: any) => onselect?.(detail)}
										onopen={(detail: any) => {
											onopen?.(detail);
											onnavigate?.(detail);
										}}
										oncontextmenu={(e: any) => oncontextmenu?.(e.detail)}
										ondragstart={(e: any) => ondragstart?.(e.detail)}
										ondrop={(e: any) => ondrop?.(e.detail)}
										onsubmitRename={(detail: any) =>
											onsubmitRename?.({ ...detail, path: it.path })}
										oncancelRename={(detail: any) =>
											oncancelRename?.({ ...detail, path: it.path })}
										onrequestRename={(detail: any) => {
											console.log('[ThumbGrid] 📝 requestRename from:', detail.path);
											renamePath = detail.path;
											renameToken++;
										}}
									/>
								</div>
							{/if}
						{/each}
					{/each}
				{/if}
			</div>
		</VirtualListHost>
	</div>
{:else}
	<!-- <div class="p-2 bg-green-500 text-white font-bold text-center">
    ✅ This is FolderTree ThumbGrid (src/lib/folderTree/thumbnail/)
  </div> -->
	<!-- Standard rendering for small grids (<50 items) -->
	<div
		bind:this={gridEl}
		class={`grid auto-rows-max ${cfg.containerClass} ${gapClass} ${className} w-full h-full`}
		style={`grid-template-columns: repeat(auto-fill, minmax(${resolvedMinWidth}, 1fr));`}
		role="grid"
		tabindex="-1"
		aria-label={ariaLabel}
		onkeydown={handleGridKeydown}
		onclick={handleEmptySpaceClick}
	>
		{#if loading}
			<div class="col-span-full py-8 text-center" role="status" aria-live="polite">
				<div class="text-sm opacity-70">Loading…</div>
			</div>
		{:else if error}
			<div class="col-span-full py-8 text-center text-error" role="alert">
				{error}
			</div>
		{:else if items.length === 0}
			<div class="col-span-full py-8 text-center opacity-70">
				No items
			</div>
		{:else}
			{#each items as it, i (getKey(it))}
				<!-- Focusable wrapper acts as gridcell for keyboard & ARIA semantics -->
				<div
					role="gridcell"
					tabindex="0"
					class="outline-none focus:ring-2 focus:ring-primary rounded-lg tile-{size.toLowerCase()}"
					style="content-visibility:auto; contain-intrinsic-size: var(--tile-h) var(--tile-w);"
					bind:this={tileEls[i]}
					onclick={(e: any) => {
						// Focus tile on click to enable keyboard navigation
						const target = e.currentTarget as HTMLElement;
						if (target) target.focus();
					}}
					onkeydown={handleGridKeydown}
					oncontextmenu={(e: any) => {
						// Forward grid-level contextmenu with item
						oncontextmenu?.({ path: it.path, event: e as MouseEvent });
					}}
					ondblclick={() => {
						if (!it.disabled) onopen?.({ path: it.path });
					}}
				>
					<ThumbTile
						path={it.path}
						name={it.name ?? ''}
						secondaryText={it.secondaryText ?? null}
						selected={selectedSet.has(it.path)}
						disabled={!!it.disabled}
						isDirectory={!!it.isDirectory}
						showLabel={showLabels}
						fileSize={it.size}
						modified={it.modified}
						created={it.created}
						fileExt={it.ext}
						{size}
						{scrollRoot}
						index={i}
						isRenaming={renamePath === it.path}
						{renameToken}
						onselect={(detail: any) => onselect?.(detail)}
						onopen={(detail: any) => {
							onopen?.(detail);
							onnavigate?.(detail);
						}}
						oncontextmenu={(e: any) => oncontextmenu?.(e.detail)}
						ondragstart={(e: any) => ondragstart?.(e.detail)}
						ondrop={(e: any) => ondrop?.(e.detail)}
						onsubmitRename={(detail: any) => onsubmitRename?.({ ...detail, path: it.path })}
						oncancelRename={(detail: any) => oncancelRename?.({ ...detail, path: it.path })}
						onrequestRename={(detail: any) => {
							console.log('[ThumbGrid] 📝 requestRename from:', detail.path);
							renamePath = detail.path;
							renameToken++;
						}}
					/>
				</div>
			{/each}
		{/if}
	</div>
{/if}

<style>
	/* Helps reduce layout shift during loading when images pop in */
	:global(img) {
		content-visibility: auto;
	}

	/* ⚡ FIX: Content-visibility intrinsic sizes per tile size (GPT5 optimization) */
	:global(.tile-s) {
		--tile-w: 56px;
		--tile-h: 56px;
	}
	:global(.tile-m) {
		--tile-w: 120px;
		--tile-h: 120px;
	}
	:global(.tile-l) {
		--tile-w: 300px;
		--tile-h: 300px;
	}
</style>
