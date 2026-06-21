<!--lib/components/panels/NavigableFileViewPanel.svelte
 * ====================================================================
 * FilesUP - Navigable File View Panel (P2/P3 Production Panel)
 * ====================================================================
 * 
 * USED BY: Tab1Layout.svelte (P2 and P3 panels)
 * STATUS: ✅ PRODUCTION - Actively used in main application
 * 
 * PURPOSE:
 * Primary file viewing component for P2 (middle) and P3 (right) panels in
 * the 3-panel layout. Displays folder contents in grid view with comprehensive
 * keyboard navigation, multi-selection, and virtual scrolling for performance.
 * Handles file/folder navigation with Windows Explorer-like keyboard shortcuts.
 * 
 * TRIGGER: Mounted in Tab1Layout when user navigates to a folder
 * 
 * EVENT FLOW:
 * 1. User navigates to folder (P1 tree click, address bar, etc.) → Tab1Layout sets folderPath prop
 * 2. Component detects folderPath change → startLoad() → loadFolderContents()
 * 3. GPS single-flight controller starts → Cancels previous load if exists
 * 4. safeInvoke('list_dir') calls Rust backend → Returns FileItem[] array
 * 5. Files rendered in VirtualListHost (grid layout, 4 columns)
 * 6. User interactions:
 *    - Arrow keys → Navigation controller updates active item
 *    - Click → Selection controller handles single/multi-select
 *    - Double-click → Opens file/folder (emits 'fileOpen' or 'folderNavigate' event)
 *    - Type-ahead → Searches file names and jumps to matches
 *    - Context menu → Right-click shows file operations
 * 7. Selection changes → Emits 'selectionChange' event to parent (Tab1Layout + SelectAllBar)
 * 8. Folder navigation → Emits 'folderNavigate' event → Tab1Layout updates folderPath → Cycle repeats
 * 
 * FEATURES:
 * - Virtual scrolling: Renders only visible items (50+ file threshold)
 * - GPS single-flight: Auto-cancels stale folder loads on rapid navigation
 * - Multi-selection: Windows-like Ctrl+Click, Shift+Click, Ctrl+A
 * - Keyboard navigation: Arrow keys, Home/End, PageUp/PageDown
 * - Type-ahead search: Type characters to find files by name
 * - Context menu: Right-click for file operations (copy, delete, rename)
 * - Performance optimizations:
 *   - Memoized selection set (prevents reactive storms during scroll)
 *   - WorkGate (prevents freeze from heavy work during pointerdown)
 *   - VirtualListHost (renders ~100 items instead of all files)
 * - Accessibility: Screen reader announcements, ARIA roles, focus indicators
 * 
 * FUNCTIONS:
 * Navigation & Selection:
 * - handleActiveChange(index, item): Updates active item, announces to screen reader, sets selection anchor
 * - handleSelectionChange(indices, items): Syncs selection store, updates panel state, dispatches 'selectionChange'
 * - handleItemOpen(item, index): Opens file/folder, dispatches 'fileOpen' or 'folderNavigate' event
 * - announceActiveItem(item, index): Screen reader announcement with position, type, size
 * 
 * Folder Loading:
 * - startLoad(path): Entry point for folder changes, handles special cases (empty, "This PC")
 * - loadFolderContents(path): Async load with GPS cancellation, calls list_dir via safeInvoke
 * 
 * Keyboard Handlers:
 * - handleKeydown(event): Main keyboard handler, delegates to selectionController
 * - handleTypeAhead(char): Type-ahead search, finds next match by first letter
 * 
 * Mouse Handlers:
 * - handleContainerClick(event): Background click clears selection
 * - handleFileDoubleClick(file): Opens file/folder on double-click
 * - handlePointerDown(): Sets isPointerDown flag for WorkGate
 * - handlePointerUp(): Clears isPointerDown, processes queued work
 * - handleMouseLeave(): Clears isPointerDown on mouse exit
 * 
 * Focus Handlers:
 * - handleFocus(): Registers panel with panelFocusManager, sets panelFocused=true
 * - handleBlur(): Sets panelFocused=false
 * 
 * Utilities:
 * - getFileIcon(file): Returns SVG path data for file/folder icons (generic, NO thumbnails)
 * - formatFileSize(bytes): Converts bytes to KB/MB/GB/TB format
 * - isItemSelected(index): Checks if item is in selection set (uses memoized set)
 * - isItemActive(index): Checks if item is the active navigation target
 * 
 * KEYBOARD SHORTCUTS:
 * Navigation:
 * - ArrowUp/Down: Move selection up/down (linear in grid, row-by-row)
 * - ArrowLeft/Right: Move left/right in grid (NOT 2D grid nav, just linear)
 * - Home: Jump to first item
 * - End: Jump to last item
 * - PageUp/PageDown: Navigate one page up/down
 * 
 * Selection:
 * - Click: Select single item, clear others
 * - Ctrl+Click: Toggle item in/out of selection
 * - Shift+Click: Range select from anchor to clicked item
 * - Ctrl+A: Select all items
 * - Enter: Open active item (file or folder)
 * - Space: (Handled by navigation controller)
 * 
 * Search:
 * - Type characters: Type-ahead search, jumps to next match
 * 
 * Context Menu:
 * - Right-click: Show context menu (not implemented in this component)
 * - Shift+F10: Keyboard context menu trigger
 * 
 * EVENTS DISPATCHED:
 * - folderNavigate: { path: string, name: string } - User opened a folder
 * - fileOpen: { path: string, name: string } - User opened a file
 * - selectionChange: { selectedCount: number, selectedPaths: string[] } - Selection changed
 * 
 * PROPS:
 * - viewType: string = 'explorer' - Panel type identifier (not currently used)
 * - folderPath: string = '' - Current folder path to display
 * - folderName: string = '' - Current folder name for display
 * 
 * STATE:
 * - files: FileItem[] - Array of files/folders in current directory
 * - loading: boolean - True while loading folder contents
 * - error: string - Error message if folder load failed
 * - screenReaderText: string - Live region text for screen readers
 * - panelFocused: boolean - True when panel has focus
 * - isPointerDown: boolean - True during mouse drag (WorkGate optimization)
 * 
 * DEPENDENCIES:
 * - NavigationController: Keyboard navigation logic (arrow keys, Home/End, etc.)
 * - SelectionController: Multi-selection logic (Ctrl+Click, Shift+Click)
 * - panelFocusManager: Cross-panel focus coordination
 * - VirtualListHost: Virtual scrolling for large file lists (>50 items)
 * - WorkGate: Prevents UI freeze during heavy work (thumbnails, sorting)
 * - GPS (gps-lite): Single-flight controller for cancelling stale operations
 * - safeInvoke: Safe IPC wrapper with CancelToken support
 * - Selection store: Shared selection state across panels
 * - FocusIndicator: Accessibility wrapper for active/selected visual states
 * 
 * DATA FLOW:
 * 1. Tab1Layout sets folderPath prop → Reactive $: statement triggers
 * 2. startLoad(path) → loadFolderContents(path)
 * 3. GPS starts operation (cancels previous if exists)
 * 4. safeInvoke('list_dir', { path, op_id }) → Rust backend
 * 5. Rust returns FileItem[] → files = contents
 * 6. VirtualListHost renders visible items (grid layout, 4 columns)
 * 7. User interaction → Navigation/Selection controllers update state
 * 8. State change → Dispatch events → Tab1Layout handles
 * 
 * PERFORMANCE OPTIMIZATIONS:
 * 1. Virtual Scrolling (VirtualListHost):
 *    - Threshold: 50+ files
 *    - Renders: ~100 items (visible + overscan)
 *    - Grid layout: 4 columns, 120px row height
 *    - Memory: 5x reduction for large folders
 * 
 * 2. Memoized Selection Set:
 *    - Problem: Reading $selection.selected 100s of times per scroll = freeze
 *    - Solution: Cache Set in memoizedSelectedSet, only update when selection changes
 *    - Check: lastSelectionVersion tracks when to refresh cache
 * 
 * 3. GPS Single-Flight:
 *    - Problem: Rapid folder navigation causes multiple concurrent loads
 *    - Solution: start('P3:load-dir') cancels previous operation
 *    - Result: Only latest folder load completes
 * 
 * 4. WorkGate (Pointer Freeze Prevention):
 *    - Problem: Heavy work during pointerdown (drag) freezes UI
 *    - Solution: isPointerDown flag + WorkGate queues work until pointerup
 *    - Use case: Thumbnail loading, sorting (future)
 * 
 * 5. RAF-Throttled Scroll:
 *    - VirtualListHost uses requestAnimationFrame for scroll handling
 *    - One state update per frame (max 60fps)
 * 
 * KNOWN LIMITATIONS:
 * ⚠️ NO THUMBNAIL SUPPORT:
 * - Component uses getFileIcon() which returns generic SVG paths
 * - Does NOT use ThumbGrid or ThumbTile components
 * - Shows folder icon (📁) and file icon (📄) only
 * - To add thumbnails: Integrate ThumbGrid.svelte (see TreeNodeView.svelte for example)
 * 
 * ⚠️ NOT 2D GRID NAVIGATION:
 * - Arrow keys move linearly (item-by-item), not by row/column
 * - For true 2D grid nav, see EnhancedGridPanel.svelte demo
 * 
 * ⚠️ VIRTUAL SCROLLING ONLY IN GRID MODE:
 * - Currently uses grid layout only (4 columns fixed)
 * - No list view or detail view modes (single column)
 * 
 * FUTURE ENHANCEMENTS:
 * 1. Add ThumbGrid integration for image/video thumbnails
 * 2. Implement 2D grid navigation (GridNavigation controller)
 * 3. Add view mode switcher (list, grid, details)
 * 4. Add sorting options (name, date, size, type)
 * 5. Add grouping (by type, date, etc.)
 * 6. Add inline rename support
 * 7. Add drag-and-drop file operations
 * 8. Add context menu integration
 * 
 * RELATED FILES:
 * - Tab1Layout.svelte: Parent component, manages P1/P2/P3 panels
 * - TreeNodeView.svelte: P1 panel component (HAS thumbnail support via ThumbGrid)
 * - EnhancedGridPanel.svelte: Demo component with 2D grid navigation
 * - VirtualListHost.svelte: Virtual scrolling component (reusable)
 * - NavigationController.ts: Keyboard navigation logic
 * - SelectionController.ts: Multi-selection logic
 * - gps-lite.ts: Single-flight operation controller
 * - safeInvoke.ts: Safe IPC wrapper with cancellation
 * 
 * TESTING NOTES:
 * - Test with 149+ files to verify virtual scrolling activates
 * - Test rapid folder navigation to verify GPS cancellation works
 * - Test multi-selection with Ctrl+Click, Shift+Click, Ctrl+A
 * - Test type-ahead with quick typing (2-second timeout)
 * - Test scroll performance (should be smooth 60fps with virtual scrolling)
 * ====================================================================
 -->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { invoke } from '$lib/tauri/ipc';
	import { globalIsTauri } from '$lib/stores/platform-store';
	import type { FileItem } from '$lib/shared/core-types';
	import { NavigationController } from '$lib/keyboard/navigation-core';
	import { panelFocusManager } from '$lib/keyboard/panel-focus-manager';
	import FocusIndicator from '$lib/components/accessibility/FocusIndicator.svelte';
	import ScreenReaderText from '$lib/components/accessibility/ScreenReaderText.svelte';
	import { createSelection } from '$lib/P2/store/selection.store';
	import { createSelectionController } from '$lib/P3/Preview/selectionController';
	import { panelStateActions, P3_State } from '$lib/features/sidepanel/side-panel-store';
	import IconForFileSVG from '$lib/components/Icon-for-file-SVG.svelte';
	import { VirtualListHost } from '$lib/components'; // ✅ Virtual scrolling for large folders
	import { WorkGate } from '$lib/shared/work-gate'; // ✅ Prevent pointerup freeze
	import { start, end, cancelAll } from '$lib/features/panels/gps-lite'; // ⚡ GPS for cancellation
	import { safeInvoke } from '$lib/services/safeInvoke'; // ⚡ Safe IPC with cancellation
	import { loadFolderChunked } from '$lib/tauri/load-folder'; // 🚀 NEW: Chunked streaming for large folders
	import type { UnlistenFn } from '@tauri-apps/api/event'; // For event cleanup

	// Component props
	let {
		viewType = 'explorer',
		folderPath = '',
		folderName = '',
		onfolderNavigate = undefined as ((detail: { path: string; name: string }) => void) | undefined,
		onselectionChange = undefined as ((detail: { selectedCount: number; selectedPaths: string[] }) => void) | undefined,
		onfileOpen,
	}: {
		viewType?: string;
		folderPath?: string;
		folderName?: string;
		onfolderNavigate?: (detail: { path: string; name: string }) => void;
		onselectionChange?: (detail: { selectedCount: number; selectedPaths: string[] }) => void;
		onfileOpen?: (detail: { path: string; name: string }) => void;
	} = $props();

	// Component state
	let containerRef: HTMLElement;
	let files: FileItem[] = $state([]);
	let loading = $state(false);
	let error = $state('');
	let screenReaderText = $state('');
	let columnCount = 4; // Grid view by default, can be 1 for list view

	// 🚀 NEW: Streaming cleanup
	let currentStreamCleanup: UnlistenFn | null = null;

	// ✅ Virtual scrolling configuration
	let containerHeight = 600; // Will be measured from DOM
	const GRID_ITEM_HEIGHT = 120; // Approximate height of each grid item (in a ROW)
	const VIRTUAL_SCROLL_THRESHOLD = 50; // Enable virtualization for >50 items
	const GRID_COLUMNS = 4; // Grid layout uses 4 columns (can be auto with columnsAuto)
	const MIN_COLUMN_WIDTH = 200; // Minimum width per column for auto layout

	// ✅ REMOVED: gridRowsData is no longer needed!
	// VirtualListHost now handles grid math internally with columns prop

	// Enhanced selection store
	const selection = createSelection();

	// ✅ WorkGate to prevent pointerup freeze from heavy thumbnail/sort work
	const workGate = new WorkGate();
	let isPointerDown = $state(false);

	// ✅ FIX: Memoize selection set to prevent reactive storms during scroll
	// Reading $selection.selected hundreds of times per scroll frame causes freeze
	let memoizedSelectedSet = $state(new Set<string>());
	let lastSelectionVersion = $state(0);

	$effect(() => {
		// Only update memoized set when selection actually changes
		const currentVersion =
			$selection.selected.size + Array.from($selection.selected).join('').length;
		if (currentVersion !== lastSelectionVersion) {
			memoizedSelectedSet = new Set($selection.selected);
			lastSelectionVersion = currentVersion;
		}
	});

	// Selection controller for Windows-like behavior
	const selectionController = createSelectionController({
		panelId: 'P3',
		selection,
		getVisibleKeys: () => files.map((f) => f.path)
	});

	// Debug: Log selection changes and dispatch event
	$effect(() => {
		console.log('[NavigableFileViewPanel] Selection state:', {
			selectedCount: $selection.selected.size,
			selectedPaths: Array.from($selection.selected),
			anchorId: $selection.anchorId,
			focusedId: $selection.focusedId
		});

		const _selDetail = {
				selectedCount: $selection.selected.size,
				selectedPaths: Array.from($selection.selected)
			};
		onselectionChange?.(_selDetail);
		onselectionChange?.(_selDetail);
	});

	// Navigation controller setup
	const navigation = new NavigationController<FileItem>({
		items: [],
		multiSelect: true, // File panels support multi-selection
		onActiveChange: handleActiveChange,
		onSelectionChange: handleSelectionChange,
		onOpen: handleItemOpen
	});

	// Navigation epoch for bulletproof async protection
	let navEpoch = 0;

	// Panel focus management
	let panelFocused = $state(false);
	const panelId = 'file-view-panel';

	// ⚡ GPS: Track current path for reactive updates (replaced epoch pattern)
	let currentPath = $state('');

	// Reactive updates - safe because navigation.updateItems doesn't write to tracked state
	$effect(() => {
		navigation.updateItems(files);
	});

	// CRITICAL: Only track folderPath changes - never reference files, loading, or navEpoch here!
	// This prevents the infinite reactive loop where loadFolderContents mutates state we depend on.
	$effect(() => {
		if (folderPath !== currentPath) {
			console.log('[NavigableFileViewPanel] 🔄 Path changed from', currentPath, 'to', folderPath);
			startLoad(folderPath);
		}
	});

	// Event handlers
	function handleActiveChange(index: number, item: FileItem | null): void {
		if (item) {
			announceActiveItem(item, index);

			// Update selection store to reflect focused item
			if (selection) {
				selection.setAnchor(item.path);
			}
		}
	}

	function handleSelectionChange(indices: Set<number>, items: FileItem[]): void {
		if (selection) {
			// Update selection store
			const paths = items.map((item) => item.path);
			selection.replace(paths);
		}

		// Update panel state
		if (items.length > 0) {
			const lastItem = items[items.length - 1];
			if (lastItem.is_directory) {
				panelStateActions.setSelectedFolder('P3', lastItem.path, 'folder', {
					persistSession: false
				});
			} else {
				panelStateActions.setSelectedFolder('P3', folderPath, 'file_parent', {
					persistSession: false
				});
			}
		}

		// Screen reader announcement
		if (items.length > 0) {
			screenReaderText = `Selected ${items.length} item${items.length === 1 ? '' : 's'}`;
		}
	}

	function handleItemOpen(item: FileItem, index: number): void {
		if (item.is_directory) {
			onfolderNavigate?.({ path: item.path, name: item.name });
			onfolderNavigate?.({ path: item.path, name: item.name });
		} else {
			onfileOpen?.({ path: item.path, name: item.name });
		}
	}

	function announceActiveItem(item: FileItem, index: number): void {
		const position = `${index + 1} of ${files.length}`;
		const type = item.is_directory ? 'folder' : 'file';
		const size = item.is_directory ? '' : `, ${formatFileSize(item.size || 0)}`;
		screenReaderText = `${item.name}, ${type}${size}, ${position}`;
	}

	async function startLoad(path: string) {
		console.log('[NavigableFileViewPanel] 🚀 startLoad:', { path });

		// Update current path tracker
		currentPath = path;

		// Handle special cases
		if (!path || path === '') {
			console.log('[NavigableFileViewPanel] Empty path, clearing files');
			files = [];
			loading = false;
			return;
		}

		if (path === 'This PC') {
			console.log('[NavigableFileViewPanel] This PC detected, clearing file list');
			files = [];
			loading = false;
			return;
		}

		// Start actual load with GPS cancellation
		loadFolderContents(path);
	}

	async function loadFolderContents(path: string) {
		console.log('[NavigableFileViewPanel] 🚀 loadFolderContents START (STREAMING):', {
			path,
			timestamp: Date.now()
		});

		// ⚡ GPS: Start operation, cancelling previous if exists
		const proc = start('P3:load-dir');

		// 🚀 NEW: Cleanup previous streaming listeners if they exist
		if (currentStreamCleanup) {
			console.log('[NavigableFileViewPanel] 🧹 Cleaning up previous stream');
			currentStreamCleanup();
			currentStreamCleanup = null;
		}

		loading = true;
		error = '';
		files = []; // Clear immediately for clean UI state

		console.log('[NavigableFileViewPanel] 📌 Set loading=true, files cleared');

		if (!globalIsTauri) {
			console.log('[NavigableFileViewPanel] Not in Tauri mode, using mock data');
			files = [
				{
					id: path + '\\Sample Folder',
					name: 'Sample Folder',
					path: path + '\\Sample Folder',
					kind: 'folder',
					is_directory: true,
					size: 0
				},
				{
					id: path + '\\document.txt',
					name: 'document.txt',
					path: path + '\\document.txt',
					kind: 'file',
					is_directory: false,
					size: 1024
				},
				{
					id: path + '\\image.jpg',
					name: 'image.jpg',
					path: path + '\\image.jpg',
					kind: 'file',
					is_directory: false,
					size: 2048
				},
				{
					id: path + '\\Another Folder',
					name: 'Another Folder',
					path: path + '\\Another Folder',
					kind: 'folder',
					is_directory: true,
					size: 0
				}
			];
			loading = false;
			return;
		}

		try {
			console.log('📦 [NavigableFileViewPanel] 🔥 Starting CHUNKED STREAM for:', path);
			console.log('📦 [NavigableFileViewPanel] ⏱️ Stream starting at:', Date.now());

			// 🚀 NEW: Use chunked streaming for responsive UI
			const cleanup = await loadFolderChunked(path, {
				chunkSize: 100, // Load 100 files at a time

				onChunk: (chunk) => {
					// ⚡ GPS: Check if operation was cancelled
					if (proc.token.isCancelled()) {
						console.log(
							'📦 [NavigableFileViewPanel] ⏭️ Chunk received but operation cancelled, ignoring'
						);
						return;
					}

					console.log(
						'📦 [NavigableFileViewPanel] 📥 Received chunk:',
						chunk.length,
						'items (total now:',
						files.length + chunk.length,
						')'
					);
					// Append to existing files array (triggers reactivity)
					files = [...files, ...chunk];
				},

				onComplete: (total, errors) => {
					// ⚡ GPS: Check if operation was cancelled
					if (proc.token.isCancelled()) {
						console.log('📦 [NavigableFileViewPanel] ⏭️ Complete event but operation cancelled');
						return;
					}

					console.log('📦 [NavigableFileViewPanel] ✅ Stream COMPLETE:', {
						total,
						errors,
						timestamp: Date.now()
					});
					if (errors > 0) {
						console.warn(
							`📦 [NavigableFileViewPanel] ⚠️ Loaded ${total} files with ${errors} errors`
						);
					}
					loading = false;
					end('P3:load-dir', proc.id);
				},

				onError: (err) => {
					// ⚡ GPS: Check if operation was cancelled
					if (proc.token.isCancelled()) {
						console.log('📦 [NavigableFileViewPanel] ⏭️ Error event but operation cancelled');
						return;
					}

					console.error('📦 [NavigableFileViewPanel] ❌ Stream ERROR:', err);
					error = `Failed to load "${path}": ${err}`;
					loading = false;
					files = [];
					end('P3:load-dir', proc.id);
				}
			});

			// Store cleanup for later
			currentStreamCleanup = cleanup;

			console.log('📦 [NavigableFileViewPanel] 📡 Stream initiated, waiting for chunks...');
		} catch (err) {
			console.error('📦 [NavigableFileViewPanel] ❌ Failed to start stream:', err);
			error = `Failed to load "${path}": ${err}`;
			files = [];
			loading = false;
			end('P3:load-dir', proc.id);
		}
	}

	function handleKeydown(event: KeyboardEvent): void {
		// Silent - keydown events (too frequent during typing/navigation)

		if (!panelFocused) return;

		// Handle keyboard events with selection controller first
		if (selectionController.handleKeyDown(event)) {
			return; // Selection controller handled it
		}

		// Handle context menu
		if (event.key === 'F10' && event.shiftKey) {
			event.preventDefault();
			event.stopPropagation();

			const activeItem = navigation.activeItem;
			if (activeItem) {
				console.log('[NavigableFileViewPanel] Context menu for:', activeItem.name);
				// Context menu implementation would go here
			}
			return;
		}

		// Handle basic navigation
		const modifiers = {
			ctrl: event.ctrlKey,
			shift: event.shiftKey,
			alt: event.altKey,
			meta: event.metaKey
		};

		switch (event.key) {
			case 'ArrowUp':
				event.preventDefault();
				navigation.move(-columnCount, modifiers);
				break;
			case 'ArrowDown':
				event.preventDefault();
				navigation.move(columnCount, modifiers);
				break;
			case 'ArrowLeft':
				event.preventDefault();
				navigation.move(-1, modifiers);
				break;
			case 'ArrowRight':
				event.preventDefault();
				navigation.move(1, modifiers);
				break;
			case 'Home':
				event.preventDefault();
				navigation.setActiveIndex(0);
				if (!modifiers.ctrl) {
					navigation.clearSelectionExceptActive();
				}
				break;
			case 'End':
				event.preventDefault();
				navigation.setActiveIndex(files.length - 1);
				if (!modifiers.ctrl) {
					navigation.clearSelectionExceptActive();
				}
				break;
			case 'Enter':
			case ' ':
				event.preventDefault();
				navigation.openActiveItem();
				break;
			case 'Escape':
				event.preventDefault();
				navigation.clearSelection();
				break;
			default:
				// Type-ahead search
				if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
					handleTypeAhead(event.key);
				}
				break;
		}
	}

	function handleTypeAhead(char: string): void {
		const currentIndex = navigation.activeIndex;
		const searchStart = currentIndex + 1;

		for (let i = 0; i < files.length; i++) {
			const index = (searchStart + i) % files.length;
			const item = files[index];

			if (item.name.toLowerCase().startsWith(char.toLowerCase())) {
				navigation.setActiveIndex(index);
				break;
			}
		}
	}

	function handleContainerClick(event: MouseEvent): void {
		const target = event.target as HTMLElement;
		const fileElement = target.closest('.file-item');

		if (!fileElement) {
			// Clicked on empty space - clear selection
			selection.clear();
			navigation.clearSelection();
			return;
		}

		const index = parseInt(fileElement.getAttribute('data-index') || '0');
		const file = files[index];

		if (!file) return;

		// Use selection controller for Windows-like behavior
		selectionController.handleClick(file.path, {
			ctrlKey: event.ctrlKey,
			shiftKey: event.shiftKey
		});

		// Keep navigation in sync
		navigation.setActiveIndex(index);
	}

	function handleFileDoubleClick(file: FileItem): void {
		const index = files.indexOf(file);
		if (index !== -1) {
			handleItemOpen(file, index);
		}
	}

	// File type icons - now using centralized IconService
	// Removed duplicated getFileIcon function (consolidated into IconService)

	function formatFileSize(bytes: number): string {
		if (!bytes || bytes === 0) return '';
		const sizes = ['B', 'KB', 'MB', 'GB'];
		const i = Math.floor(Math.log(bytes) / Math.log(1024));
		return Math.round((bytes / Math.pow(1024, i)) * 100) / 100 + ' ' + sizes[i];
	}

	function isItemSelected(index: number): boolean {
		const file = files[index];
		// ✅ Use memoized set instead of accessing $selection store directly
		// This prevents reactive storm during scroll (200+ reads per frame)
		return file ? memoizedSelectedSet.has(file.path) : false;
	}

	function isItemActive(index: number): boolean {
		return navigation.activeIndex === index;
	}

	// ✅ Pointer event guards to prevent pointerup freeze
	function handlePointerDown() {
		isPointerDown = true;
		// Abort any pending heavy work (thumbnails, sort, etc.)
		workGate.abortAll();
	}

	function handlePointerUp() {
		isPointerDown = false;
		// Abort any work started during scroll
		workGate.abortAll();
		// Schedule viewport update in idle time (won't block UI)
		workGate.idleWork(() => {
			// Any heavy work here (thumbnail scheduling, etc.) runs when idle
			// This prevents the freeze on mouse release
		}, 150);
	}

	function handleMouseLeave() {
		if (isPointerDown) {
			handlePointerUp();
		}
	}

	// Panel focus management
	function handleFocus(): void {
		panelFocused = true;
		panelFocusManager.setActivePanel(panelId);
		console.log('[NavigableFileViewPanel] Panel focused');
	}

	function handleBlur(): void {
		panelFocused = false;
		console.log('[NavigableFileViewPanel] Panel blurred');
	}

	onMount(() => {
		panelFocusManager.registerPanel({
			id: panelId,
			element: containerRef,
			navigation,
			isVisible: true
		});
	});

	onDestroy(() => {
		panelFocusManager.unregisterPanel(panelId);
		// Clean up work gate
		workGate.abortAll();

		// 🚀 NEW: Clean up streaming event listeners
		if (currentStreamCleanup) {
			console.log('[NavigableFileViewPanel] 🧹 onDestroy: Cleaning up stream listeners');
			currentStreamCleanup();
			currentStreamCleanup = null;
		}
		// ⚡ GPS: Cancel all P3 operations on unmount
		cancelAll('P3:');
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	id="navigableFileviewPanel"
	bind:this={containerRef}
	class="navigable-fileview-panel h-full bg-base-100"
	role="grid"
	aria-label="File View Panel"
	aria-multiselectable="true"
	tabindex="0"
	onfocus={handleFocus}
	onblur={handleBlur}
	onkeydown={handleKeydown}
	onclick={handleContainerClick}
	onpointerdown={handlePointerDown}
	onpointerup={handlePointerUp}
	onmouseleave={handleMouseLeave}
>
	<!-- Panel Header - only show when there's actual content -->
	{#if folderPath && folderPath !== '' && folderPath !== 'This PC'}
		<div class="panel-header p-2 border-b border-base-content/10">
			<h3 class="text-sm font-semibold">
				{#if viewType === 'explorer'}
					File Explorer - {folderName || 'Folder'}
				{:else if viewType === 'commander-left'}
					Commander - Left Pane
				{:else if viewType === 'commander-right'}
					Commander - Right Pane
				{:else if viewType === 'diff'}
					File Comparison
				{:else}
					File View
				{/if}
			</h3>
			{#if folderPath && folderPath !== 'This PC'}
				<div class="text-xs text-base-content/50">{folderPath}</div>
			{/if}
		</div>
	{/if}

	<!-- Panel Content -->
	<div class="panel-content flex-1 overflow-auto">
		{#if loading}
			<div class="loading-state flex items-center justify-center h-32">
				<div class="loading loading-spinner loading-md"></div>
				<span class="ml-2">Loading...</span>
			</div>
		{:else if error}
			<div class="error-state p-4 text-error">
				<div class="font-semibold">Error</div>
				<div class="text-sm">{error}</div>
			</div>
		{:else if !folderPath || folderPath === ''}
			<!-- P3 stays completely empty when no folderPath (when P2 is empty) -->
		{:else if folderPath === 'This PC'}
			<div class="empty-state flex items-center justify-center h-32 text-base-content/50">
				<div class="text-center">
					<div class="text-xs mb-2">💻</div>
					<div>Select a file to preview.</div>
				</div>
			</div>
		{:else if files.length === 0}
			<div class="empty-state flex items-center justify-center h-32 text-base-content/50">
				<div class="text-center">
					<div class="text-lg mb-2">📂</div>
					<div>This folder is empty</div>
				</div>
			</div>
		{:else}
			<!-- Grid View with Windows 11 authentic colors -->
			<!-- ✅ Use batched rendering for large folders to prevent scroll freeze -->
			{#if files.length > VIRTUAL_SCROLL_THRESHOLD}
				<!-- Virtual scrolling for large folders (>50 files) -->
				<!-- ✅ VirtualListHost exposes visible array and firstIndex -->

				<VirtualListHost
					items={files}
					rowHeight={GRID_ITEM_HEIGHT}
					overscanScreens={2}
					columns={GRID_COLUMNS}
					columnsAuto={false}
					minColumnWidth={MIN_COLUMN_WIDTH}
					keyProp="path"
					className="p-4"
					let:visible
					let:firstIndex
				>
					<!-- ✅ FIX: Render as separate rows, not one massive CSS grid -->
					<!-- Each row is independent, reduces layout recalculation cost -->
					{#if visible.length > 0}
						{#each Array(Math.ceil(visible.length / GRID_COLUMNS)) as _, rowIdx}
							{@const rowStart = rowIdx * GRID_COLUMNS}
							{@const rowEnd = Math.min(rowStart + GRID_COLUMNS, visible.length)}
							{@const rowFiles = visible.slice(rowStart, rowEnd)}

							<div class="grid grid-cols-4 gap-4 mb-3" style="height: {GRID_ITEM_HEIGHT}px;">
								{#each rowFiles as file, colIdx (file.path)}
									{@const index = firstIndex + rowStart + colIdx}
									<div
										class="file-item relative flex flex-col items-center p-3 rounded-lg
                       cursor-pointer transition-colors duration-100
                       outline-none"
										style="background-color: {isItemSelected(index) ? 'transparent' : '#ffffff'};"
										class:selected={isItemSelected(index)}
										class:active={isItemActive(index)}
										data-index={index}
										role="gridcell"
										tabindex="-1"
										aria-selected={isItemSelected(index)}
										ondblclick={() => handleFileDoubleClick(file)}
									>
										<!-- Selection Background Overlay -->
										{#if isItemSelected(index)}
											<div
												class="absolute inset-0 rounded-lg -z-10 pointer-events-none transition-colors duration-100"
												style="background-color: #dbeafe;"
												aria-hidden="true"
											></div>
										{/if}

										<!-- Focus Ring -->
										{#if isItemActive(index)}
											<div
												class="absolute inset-0 rounded-lg -z-30 pointer-events-none"
												style="outline: 1px solid #3b82f6; outline-offset: 1px;"
												aria-hidden="true"
											></div>
											<FocusIndicator />
										{/if}

										<!-- File icon -->
										<div class="file-icon mb-2">
											<IconForFileSVG
												item={file}
												size={48}
												preferThumbnail={false}
												className="mb-2"
												folderColor="text-yellow-500"
												fileColor="text-base-content/60"
											/>
										</div>

										<!-- File name -->
										<span
											class="file-name text-sm text-center break-words max-w-full"
											title={file.name}
										>
											{file.name}
										</span>

										<!-- File size -->
										{#if !file.is_directory && file.size}
											<span class="file-size text-xs text-base-content/50 mt-1">
												{formatFileSize(file.size)}
											</span>
										{/if}
									</div>
								{/each}
							</div>
						{/each}
					{/if}
				</VirtualListHost>
			{:else}
				<!-- Standard rendering for small folders (<50 files) -->
				<div class="file-grid grid grid-cols-4 gap-4 p-4">
					{#each files as file, index (file.path)}
						<div
							class="file-item relative flex flex-col items-center p-3 rounded-lg
                   cursor-pointer transition-colors duration-100
                   outline-none"
							style="background-color: {isItemSelected(index) ? 'transparent' : '#ffffff'};"
							class:selected={isItemSelected(index)}
							class:active={isItemActive(index)}
							data-index={index}
							role="gridcell"
							tabindex="-1"
							aria-selected={isItemSelected(index)}
							ondblclick={() => handleFileDoubleClick(file)}
						>
							<!-- Selection Background Overlay - hardcoded colors -->
							{#if isItemSelected(index)}
								<div
									class="absolute inset-0 rounded-lg -z-10 pointer-events-none
                       transition-colors duration-100"
									style="background-color: #dbeafe;"
									aria-hidden="true"
								></div>
							{/if}

							<!-- Hover+Selected Overlay - hardcoded colors -->
							{#if isItemSelected(index)}
								<div
									class="absolute inset-0 rounded-lg -z-20 pointer-events-none
                       opacity-0 hover:opacity-100
                       transition-colors duration-100"
									style="background-color: #bfdbfe;"
									aria-hidden="true"
								></div>
							{/if}

							<!-- Focus Ring - hardcoded colors -->
							{#if isItemActive(index)}
								<div
									class="absolute inset-0 rounded-lg -z-30 pointer-events-none"
									style="outline: 1px solid #3b82f6; outline-offset: 1px;"
									aria-hidden="true"
								></div>
							{/if}

							<!-- Focus indicator (accessibility) -->
							{#if isItemActive(index)}
								<FocusIndicator />
							{/if}

							<!-- File icon -->
							<div class="file-icon mb-2">
								<IconForFileSVG
									item={file}
									size={48}
									preferThumbnail={false}
									className="mb-2"
									folderColor="text-yellow-500"
									fileColor="text-base-content/60"
								/>
							</div>

							<!-- File name -->
							<span class="file-name text-sm text-center break-words max-w-full" title={file.name}>
								{file.name}
							</span>

							<!-- File size -->
							{#if !file.is_directory && file.size}
								<span class="file-size text-xs text-base-content/50 mt-1">
									{formatFileSize(file.size)}
								</span>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		{/if}
	</div>

	<!-- Screen Reader Announcements -->
	<ScreenReaderText text={screenReaderText} />
</div>

<style>
	/* Windows 11 File Explorer authentic styling */
	.file-item {
		/* Base styles handled by Tailwind classes */
		position: relative;
	}

	/* ✅ CSS hover instead of JavaScript event handlers for better performance */
	.file-item:not(.selected):hover {
		background-color: #f1f5f9 !important;
	}

	.panel-content {
		display: flex;
		flex-direction: column;
		padding-bottom: 24px;
	}

	.file-grid {
		min-height: 100%;
	}
</style>
