<!--
 * ====================================================================
 * FilesUP - Enhanced Grid Panel (Grid Navigation + Type-ahead Demo)
 * ====================================================================
 * 
 * USED BY: [NOT CURRENTLY USED] - Demo/Reference Component
 * STATUS: ⚠️ Prototype - Not integrated into production app
 * 
 * PURPOSE:
 * Demonstration component showcasing Phase 2 Grid Navigation patterns
 * with integrated type-ahead search. Serves as reference implementation
 * for advanced grid-based file browsing with keyboard-first interaction.
 * Combines GridNavigation (2D movement) with TypeAheadSearch (quick find).
 * 
 * TRIGGER: Would be mounted in main layout if integrated (not currently used)
 * 
 * EVENT FLOW:
 * 1. User focuses panel (Tab/click) → Panel registered with panelFocusManager
 * 2. User types characters → Type-ahead search activates, highlights matches
 * 3. User presses Arrow keys → 2D grid navigation (row/column movement)
 * 4. User presses Home/End → Navigate to row start/end or first/last item (with Ctrl)
 * 5. User presses PageUp/PageDown → Navigate up/down one page
 * 6. User presses F4 → Toggle between grid and list view modes
 * 7. User presses Ctrl+1-5 → Set specific grid column count (1=list, 2-5=grid)
 * 8. User presses Enter/Space → Opens file/folder or toggles selection (Ctrl)
 * 9. User presses Ctrl+Click → Multi-select items
 * 10. Visual indicators show: search query (top-right), grid position (bottom-right)
 * 11. Component emits 'navigate', 'select', or 'viewModeChange' events
 * 
 * FEATURES:
 * - 2D Grid Navigation: Arrow keys move by row/column, not just sequential
 * - Dynamic View Modes: Switch between list (1 col) and grid (2-5 cols)
 * - Type-ahead Search: Find items by typing with visual highlighting
 * - Multi-selection: Ctrl+Click and Ctrl+Space for multiple items
 * - Visual Indicators: Search overlay (top-right), grid position (bottom-right)
 * - Keyboard-first: All features accessible via keyboard shortcuts
 * - Responsive Grid: Adjusts layout based on column count
 * - Mock file data: PDF, images, videos, folders, code files
 * - File size display: Shows human-readable file sizes
 * - Icon detection: Auto-assigns emoji icons based on file extension
 * 
 * FUNCTIONS:
 * - handleItemClick(item, event): Mouse click handler with Ctrl/Shift modifiers
 * - getFileIcon(item): Returns emoji icon based on file extension or type
 * - formatFileSize(bytes): Converts bytes to KB/MB/GB format
 * - Navigation callbacks:
 *   - onActiveChange: Updates grid position when active item changes
 *   - onSelectionChange: Updates selected items, dispatches 'select' event
 *   - onOpen: Handles Enter/Space, dispatches 'navigate' event
 * - Grid Navigation callbacks:
 *   - onPositionChange: Syncs grid position with navigation active index
 *   - onViewModeChange: Updates viewMode and gridColumns, dispatches 'viewModeChange' event
 * 
 * KEYBOARD SHORTCUTS:
 * Navigation:
 * - ArrowUp/Down/Left/Right: 2D grid movement (grid mode) or linear (list mode)
 * - Home: Move to start of current row (or first item with Ctrl)
 * - End: Move to end of current row (or last item with Ctrl)
 * - PageUp/PageDown: Navigate one page up/down
 * 
 * View Modes:
 * - F4: Toggle between grid and list view
 * - Ctrl+1: Switch to list view (1 column)
 * - Ctrl+2: Switch to 2-column grid
 * - Ctrl+3: Switch to 3-column grid
 * - Ctrl+4: Switch to 4-column grid
 * - Ctrl+5: Switch to 5-column grid
 * 
 * Selection:
 * - Enter: Open item
 * - Space: Open item (or toggle selection with Ctrl)
 * - Ctrl+Space: Toggle item selection (multi-select)
 * - Ctrl+Click: Add/remove item from selection
 * 
 * Search:
 * - Type characters: Activate type-ahead search
 * - F3: Next match (if TypeAheadSearch supports it)
 * - Esc: Clear search query
 * 
 * EVENTS DISPATCHED:
 * - navigate: { path: string, item: GridItem } - When user opens file/folder
 * - select: { items: GridItem[] } - When selection changes
 * - viewModeChange: { mode: 'list' | 'grid' } - When view mode switches
 * 
 * DEPENDENCIES:
 * - NavigationController: Core keyboard navigation logic (linear)
 * - GridNavigation: 2D grid movement calculations (row/column)
 * - TypeAheadSearch: Search matching and highlighting
 * - panelFocusManager: Cross-panel focus coordination
 * - FocusIndicator: Accessibility wrapper for active/selected states
 * - TypeAheadSearch component: Visual search indicator overlay (top-right)
 * - GridNavigationIndicator component: Visual grid position overlay (bottom-right)
 * 
 * DATA STRUCTURE:
 * GridItem extends MyPCItem {
 *   id: string,
 *   label: string,
 *   kind: 'special' | 'group',
 *   path: string,
 *   size?: number,
 *   expanded?: boolean
 * }
 * 
 * GRID NAVIGATION STATE:
 * dimensions: {
 *   rows: number,
 *   columns: number,
 *   totalItems: number
 * }
 * position: {
 *   index: number,
 *   row: number,
 *   column: number
 * }
 * viewMode: 'list' | 'grid'
 * 
 * VISUAL INDICATORS:
 * 1. TypeAheadSearch (top-right): Shows current search query
 * 2. GridNavigationIndicator (bottom-right): Shows grid position (row, col, mode)
 * 3. View mode badge: Displays current layout (e.g., "4 cols", "list")
 * 4. Keyboard shortcut hints: "F4: Toggle • Ctrl+1-5: Layout"
 * 
 * FUTURE INTEGRATION:
 * To use this component in production:
 * 1. Replace mockGridItems with real file data from Tauri backend
 * 2. Import in NavigableFileViewPanel.svelte or Tab1Layout.svelte
 * 3. Connect 'navigate' event to actual folder navigation
 * 4. Add persistence for view mode preference (store in settings)
 * 5. Integrate with real file system operations (copy, move, delete)
 * 6. Add thumbnail loading for image/video files
 * 7. Connect to real file size and type detection
 * 
 * NOTES:
 * - Mock data includes various file types (PDF, images, videos, code, archives)
 * - Grid navigation calculates row/column from linear index automatically
 * - View mode switches recalculate grid dimensions dynamically
 * - Type-ahead search highlights matching text in file names
 * - Multi-selection state persists across view mode changes
 * - File icons are emoji-based (no image loading required for demo)
 * - Component uses ARIA grid role with rowindex/colindex for accessibility
 * 
 * PERFORMANCE:
 * - Grid calculations are O(1) (simple math: index / columns, index % columns)
 * - View mode changes trigger reactivity updates (grid dimensions recalculated)
 * - Type-ahead search timeout prevents excessive filtering (2-second reset)
 * - Uses Svelte keyed {#each} for efficient DOM updates
 * 
 * RELATED FILES:
 * - EnhancedMyPCPanel.svelte: Demo for tree navigation with type-ahead
 * - NavigableFileViewPanel.svelte: Production file panel (no grid nav yet)
 * - GridNavigation.ts: 2D grid movement calculations
 * - NavigationController.ts: Core navigation logic
 * - type-ahead-search.ts: Search implementation
 * - panel-focus-manager.ts: Cross-panel focus coordination
 * ====================================================================
 -->
<script lang="ts">

	let { onselect, onnavigate, onviewModeChange }: { onselect?: (detail: { items: GridItem[] }) => void;
	onnavigate?: (detail: { path: string; item: GridItem }) => void;
	onviewModeChange?: (detail: { mode: 'list' | 'grid' | 'gallery' }) => void; } = $props();
	import { onMount, onDestroy } from 'svelte';
	import FocusIndicator from '$lib/components/accessibility/FocusIndicator.svelte';
	import TypeAheadSearch from '$lib/features/navigation/TypeAheadSearch.svelte';
	import GridNavigationIndicator from '$lib/features/navigation/GridNavigationIndicator.svelte';
	import IconForFile from '$lib/components/Icon-for-file.svelte';
	import { NavigationController } from '$lib/keyboard/navigation-core';
	import { createKeyHandler } from '$lib/keyboard/key-handler';
	import { createTypeAheadSearch } from '$lib/keyboard/type-ahead-search';
	import { createGridNavigation } from '$lib/keyboard/grid-navigation';
	import { panelFocusManager } from '$lib/keyboard/panel-focus-manager';
	import type { MyPCItem } from '$lib/shared/core-types';

	// Mock data for demo - extending the existing MyPCItem interface
	interface GridItem extends MyPCItem {
		size?: number;
	}

	const mockGridItems: GridItem[] = [
		{
			id: 'doc1',
			label: 'Document.pdf',
			kind: 'special',
			path: '/docs/Document.pdf',
			size: 1024000
		},
		{ id: 'img1', label: 'Photo.jpg', kind: 'special', path: '/images/Photo.jpg', size: 2048000 },
		{ id: 'vid1', label: 'Video.mp4', kind: 'special', path: '/videos/Video.mp4', size: 15728640 },
		{ id: 'folder1', label: 'Projects', kind: 'group', path: '/Projects', expanded: false },
		{
			id: 'doc2',
			label: 'Spreadsheet.xlsx',
			kind: 'special',
			path: '/docs/Spreadsheet.xlsx',
			size: 512000
		},
		{
			id: 'img2',
			label: 'Screenshot.png',
			kind: 'special',
			path: '/images/Screenshot.png',
			size: 1536000
		},
		{ id: 'folder2', label: 'Downloads', kind: 'group', path: '/Downloads', expanded: false },
		{
			id: 'doc3',
			label: 'Presentation.pptx',
			kind: 'special',
			path: '/docs/Presentation.pptx',
			size: 3072000
		},
		{
			id: 'archive1',
			label: 'Backup.zip',
			kind: 'special',
			path: '/backups/Backup.zip',
			size: 20971520
		},
		{ id: 'img3', label: 'Avatar.svg', kind: 'special', path: '/images/Avatar.svg', size: 8192 },
		{ id: 'folder3', label: 'Music', kind: 'group', path: '/Music', expanded: false },
		{ id: 'code1', label: 'App.svelte', kind: 'special', path: '/src/App.svelte', size: 4096 }
	];

	let panelElement: HTMLElement;
	let items = mockGridItems;
	let selectedItems: GridItem[] = $state([]);
	let viewMode: 'list' | 'grid' | 'gallery' = $state('grid');
	let gridColumns = $state(4);

	// Navigation controllers
	const navigation = new NavigationController<GridItem>({
		items,
		multiSelect: true,
		getItemId: (item: GridItem) => item.id,
		onActiveChange: (index: number, item: GridItem | null) => {
			if (item) {
				gridNavigation.setPosition(index);
			}
		},
		onSelectionChange: (indices: Set<number>, items: GridItem[]) => {
			selectedItems = items;
			onselect?.({ items });
		},
		onOpen: (item: GridItem, index: number) => {
			if (item.path) {
				onnavigate?.({ path: item.path, item });
			}
		}
	});

	// Grid navigation
	const gridNavigation = createGridNavigation({
		columns: 4,
		viewMode: 'grid',
		onPositionChange: (position) => {
			navigation.setActiveIndex(position.index);
		},
		onViewModeChange: (mode) => {
			viewMode = mode;
			gridColumns = mode === 'grid' ? 4 : 1;
			onviewModeChange?.({ mode });
		}
	});

	// Type-ahead search
	const typeAheadSearch = createTypeAheadSearch({
		timeout: 2000,
		caseSensitive: false,
		matchStart: true,
		highlightMatches: true
	});

	// Get reactive states
	let searchStateStore = $derived(typeAheadSearch.state);
	let gridStateStore = $derived(gridNavigation.navigationState);

	// Update grid dimensions when items or view mode changes
	$effect(() => {
		gridNavigation.updateDimensions(items.length, gridColumns);
		gridNavigation.setViewMode(viewMode, gridColumns);
		navigation.updateItems(items);
	});

	// Update searchable items
	$effect(() => {
		const searchableItems = items.map((item) => ({
			id: item.id,
			text: item.label,
			data: item
		}));
		// Note: setItems method needs to be implemented in TypeAheadSearch
		// For now, this is just for demonstration
	});

	// Enhanced key handlers with grid navigation
	const keyHandler = createKeyHandler({
		navigation,
		typeAheadSearch,
		customKeyMap: {
			Enter: () => {
				const activeItem = navigation.activeItem;
				if (activeItem) {
					navigation.openActiveItem();
				}
				return true;
			},
			' ': (modifiers) => {
				const activeItem = navigation.activeItem;
				if (activeItem) {
					if (modifiers.ctrl) {
						navigation.toggleSelection(navigation.activeIndex);
					} else {
						navigation.openActiveItem();
					}
				}
				return true;
			},
			// Grid-specific navigation
			ArrowLeft: () => {
				if (viewMode === 'grid') {
					return gridNavigation.moveByGrid(0, -1);
				}
				return false;
			},
			ArrowRight: () => {
				if (viewMode === 'grid') {
					return gridNavigation.moveByGrid(0, 1);
				}
				return false;
			},
			ArrowUp: () => {
				if (viewMode === 'grid') {
					return gridNavigation.moveByGrid(-1, 0);
				}
				return false;
			},
			ArrowDown: () => {
				if (viewMode === 'grid') {
					return gridNavigation.moveByGrid(1, 0);
				}
				return false;
			},
			Home: (modifiers) => {
				if (modifiers.ctrl) {
					return gridNavigation.moveToFirst();
				} else {
					return gridNavigation.moveToRowStart();
				}
			},
			End: (modifiers) => {
				if (modifiers.ctrl) {
					return gridNavigation.moveToLast();
				} else {
					return gridNavigation.moveToRowEnd();
				}
			},
			PageUp: () => gridNavigation.pageUp(),
			PageDown: () => gridNavigation.pageDown(),
			F4: () => {
				gridNavigation.toggleViewMode();
				return true;
			},
			'Ctrl+1': () => {
				gridNavigation.setViewMode('list');
				return true;
			},
			'Ctrl+2': () => {
				gridNavigation.setViewMode('grid', 2);
				return true;
			},
			'Ctrl+3': () => {
				gridNavigation.setViewMode('grid', 3);
				return true;
			},
			'Ctrl+4': () => {
				gridNavigation.setViewMode('grid', 4);
				return true;
			},
			'Ctrl+5': () => {
				gridNavigation.setViewMode('grid', 5);
				return true;
			}
		}
	});

	function handleItemClick(item: GridItem, event: MouseEvent) {
		const index = items.findIndex((i) => i.id === item.id);
		navigation.setActiveIndex(index);
		gridNavigation.setPosition(index);

		if (event.ctrlKey) {
			navigation.toggleSelection(index);
		} else if (event.shiftKey) {
			// TODO: Range selection
			navigation.openActiveItem();
		} else {
			navigation.clearSelection();
			navigation.openActiveItem();
		}
	}

	// File type icons - now using centralized IconService
	// Removed duplicated getFileIcon function (consolidated into IconService)

	function formatFileSize(bytes: number): string {
		const units = ['B', 'KB', 'MB', 'GB', 'TB'];
		let size = bytes;
		let unitIndex = 0;

		while (size >= 1024 && unitIndex < units.length - 1) {
			size /= 1024;
			unitIndex++;
		}

		return `${size.toFixed(1)} ${units[unitIndex]}`;
	}

	onMount(() => {
		// Register with panel focus manager
		panelFocusManager.registerPanel({
			id: 'grid-panel',
			element: panelElement,
			navigation: navigation,
			isVisible: true
		});

		// Set up keyboard event handling
		const handleKeyDown = (event: KeyboardEvent) => {
			if (keyHandler(event)) {
				event.preventDefault();
			}
		};

		panelElement.addEventListener('keydown', handleKeyDown);

		// Activate grid navigation
		gridNavigation.activate();
		navigation.setActiveIndex(0);

		return () => {
			panelElement.removeEventListener('keydown', handleKeyDown);
			panelFocusManager.unregisterPanel('grid-panel');
			gridNavigation.destroy();
		};
	});

	onDestroy(() => {
		panelFocusManager.unregisterPanel('grid-panel');
		gridNavigation.destroy();
	});
</script>

<div
	bind:this={panelElement}
	class="grid-panel relative bg-base-100 border border-base-content/20 rounded-lg overflow-hidden focus-within:border-primary/30 shadow-sm"
	tabindex="0"
	role="grid"
	aria-label="Enhanced Grid Panel with Navigation"
>
	<!-- Search Indicator -->
	<TypeAheadSearch searchState={$searchStateStore} position="top-right" />

	<!-- Grid Navigation Indicator -->
	<GridNavigationIndicator
		navigationState={$gridStateStore}
		position="bottom-right"
		showCoordinates={true}
		showMode={true}
	/>

	<!-- Panel Header -->
	<div class="panel-header p-3 bg-base-200 border-b border-base-content/10">
		<div class="flex items-center justify-between">
			<div>
				<h3 class="text-sm font-medium text-base-content">Enhanced Grid Panel</h3>
				<p class="text-xs text-base-content/60">
					TypeAhead Search + Grid Navigation ({items.length} items)
				</p>
			</div>
			<div class="view-controls flex items-center gap-2">
				<div class="badge badge-outline badge-sm">
					{viewMode === 'grid' ? `${gridColumns} cols` : 'list'}
				</div>
				<div class="text-xs text-base-content/50">F4: Toggle • Ctrl+1-5: Layout</div>
			</div>
		</div>
	</div>

	<!-- Items Grid/List -->
	<div class="panel-content overflow-y-auto p-3" style="height: calc(100% - 5rem);">
		<div
			class="items-container"
			class:grid={viewMode === 'grid'}
			class:grid-cols-2={viewMode === 'grid' && gridColumns === 2}
			class:grid-cols-3={viewMode === 'grid' && gridColumns === 3}
			class:grid-cols-4={viewMode === 'grid' && gridColumns === 4}
			class:grid-cols-5={viewMode === 'grid' && gridColumns === 5}
			class:gap-3={viewMode === 'grid'}
			role="grid"
		>
			{#each items as item, index (item.id)}
				{@const isActive = index === navigation.activeIndex}
				{@const isSelected = selectedItems.some((selected) => selected.id === item.id)}
				{@const gridRow =
					$gridStateStore.dimensions.columns > 0
						? Math.floor(index / $gridStateStore.dimensions.columns)
						: index}
				{@const gridCol =
					$gridStateStore.dimensions.columns > 0 ? index % $gridStateStore.dimensions.columns : 0}

				<FocusIndicator
					active={isActive}
					selected={isSelected}
					element="div"
					role="gridcell"
					onclick={(event) => handleItemClick(item, event)}
				>
					<div
						class="item-card p-3 rounded-lg border border-base-content/10 hover:border-base-content/20 transition-colors cursor-pointer"
						class:bg-primary={isActive}
						class:border-primary={isActive}
						class:bg-secondary={isSelected}
						class:border-secondary={isSelected}
						class:flex={viewMode === 'list'}
						class:items-center={viewMode === 'list'}
						class:gap-3={viewMode === 'list'}
						role="gridcell"
						aria-rowindex={gridRow + 1}
						aria-colindex={gridCol + 1}
						tabindex={isActive ? 0 : -1}
					>
						<!-- File Icon -->
						<div class="item-icon text-2xl" class:text-lg={viewMode === 'list'}>
							<IconForFile
								path={item.label}
								isFolder={item.kind === 'group'}
								size={viewMode === 'list' ? 20 : 32}
								preferThumbnail={false}
								className="block"
							/>
						</div>

						<!-- Item Content -->
						<div class="item-content" class:flex-1={viewMode === 'list'}>
							<!-- Item Label with Highlighting -->
							<div
								class="item-label font-medium text-sm truncate"
								class:text-xs={viewMode === 'list'}
							>
								{#if $searchStateStore.query && item.label
										.toLowerCase()
										.includes($searchStateStore.query.toLowerCase())}
									{@const lowerLabel = item.label.toLowerCase()}
									{@const lowerQuery = $searchStateStore.query.toLowerCase()}
									{@const startIndex = lowerLabel.indexOf(lowerQuery)}
									{@const endIndex = startIndex + lowerQuery.length}
									<span>
										{item.label.slice(0, startIndex)}<mark
											class="bg-primary/30 text-primary-content rounded px-0.5"
											>{item.label.slice(startIndex, endIndex)}</mark
										>{item.label.slice(endIndex)}
									</span>
								{:else}
									{item.label}
								{/if}
							</div>

							<!-- File Details -->
							{#if item.kind !== 'group' && item.size}
								<div class="item-details text-xs text-base-content/50 mt-1">
									{formatFileSize(item.size)}
								</div>
							{/if}
						</div>
					</div>
				</FocusIndicator>
			{/each}
		</div>
	</div>
</div>

<style>
	/* .grid-panel:focus-within styles are handled by Tailwind at build time. */

	.items-container {
		min-height: 200px;
	}

	.item-card {
		min-height: 80px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		transition: all 0.2s ease;
	}

	.item-card:hover {
		transform: translateY(-1px);
	}

	.item-card:active {
		transform: translateY(0);
	}

	.item-icon {
		margin-bottom: 0.5rem;
	}

	/* List mode adjustments */
	.items-container:not(.grid) .item-card {
		flex-direction: row;
		text-align: left;
		justify-content: flex-start;
		min-height: 3rem;
		margin-bottom: 0.25rem;
	}

	.items-container:not(.grid) .item-icon {
		margin-bottom: 0;
		margin-right: 0.75rem;
	}

	/* High contrast mode */
	@media (prefers-contrast: high) {
		/* High contrast adjustments handled by Tailwind at build time. */
	}

	/* Reduced motion */
	@media (prefers-reduced-motion: reduce) {
		.item-card {
			transition: none;
		}

		.item-card:hover {
			transform: none;
		}
	}
</style>
