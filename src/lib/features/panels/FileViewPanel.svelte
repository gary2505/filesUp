<script lang="ts">
	import { onMount } from 'svelte';
	import { invoke } from '$lib/tauri/ipc';
	import { isTauriContext } from '$lib/shared/platform';
	import type { FileItem } from '$lib/shared/core-types';
	import SelectAllControl from '$lib/folderTree/selection/select-all-control.svelte';
	import { createSelection } from '$lib/P2/store/selection.store';
	import { panelStateActions, P3_State } from '$lib/features/sidepanel/side-panel-store';
	import { selectAllInListScope } from '$lib/keyboard/selection-helpers';
	import { shouldIgnoreCtrlA } from '$lib/keyboard/commands/ctrlA';
	import { makeListNavOptionsN } from '$lib/keyboard/panels-nav-glue.normalized';
	import { createListKeyHandler } from '$lib/keyboard/key-navigation-helpers';
	import { _ } from 'svelte-i18n';
	import IconForFileSVG from '$lib/components/Icon-for-file-SVG.svelte';

	// Create selection store for multi-select functionality
	const selection = createSelection();

	// Panel-specific selection tracking
	let panelSelectedItems = new Set<string>(); // Items selected specifically in this panel's context

	// Panel focus tracking for keyboard shortcuts
	let panelFocused = false;

	let {
		viewType = 'explorer',
		folderPath = '',
		folderName = '',
		onfolderNavigate,
		onfileOpen,
	}: {
		viewType: string;
		folderPath?: string;
		folderName?: string;
		onfolderNavigate?: (detail: { path: string; name: string }) => void;
		onfileOpen?: (detail: { path: string; name: string }) => void;
	} = $props();

	let files = $state<FileItem[]>([]);
	let loading = $state(false);
	let error = $state('');

	// Selection control state for new SelectAllControl
	// ✅ FIX: Memoize to prevent reactive storms during scroll
	let cachedTotalFolders = 0;
	let cachedTotalFiles = 0;
	let cachedSelectedFolders = new Set<string>();
	let cachedSelectedFiles = new Set<string>();
	let lastFilesLength = 0;
	let lastSelectionSize = 0;

	$effect(() => {
		// Only recalculate if files array or selection actually changed
		const filesChanged = files.length !== lastFilesLength;
		const selectionChanged = ($selection?.selected.size || 0) !== lastSelectionSize;

		if (filesChanged) {
			cachedTotalFolders = files.filter((file) => file.is_directory).length;
			cachedTotalFiles = files.filter((file) => !file.is_directory).length;
			lastFilesLength = files.length;
		}

		if (filesChanged || selectionChanged) {
			cachedSelectedFolders = new Set(
				Array.from($selection?.selected || []).filter((path) => {
					const file = files.find((f) => f.path === path);
					return file && file.is_directory;
				})
			);
			cachedSelectedFiles = new Set(
				Array.from($selection?.selected || []).filter((path) => {
					const file = files.find((f) => f.path === path);
					return file && !file.is_directory;
				})
			);
			lastSelectionSize = $selection?.selected.size || 0;
		}
	});

	let totalFolders = $derived(cachedTotalFolders);
	let totalFiles = $derived(cachedTotalFiles);
	let selectedFolders = $derived(cachedSelectedFolders);
	let selectedFiles = $derived(cachedSelectedFiles);

	// List navigation handler using the glue layer
	let isRenamingFlag = false;
	let columnCount = 1; // 1 for list view, could be computed for grid view

	const listNavOptions = makeListNavOptionsN<FileItem>({
		selection,
		getItems: () => files,
		getColumnCount: () => columnCount,
		onOpen: (id: string) => {
			// Open the selected file or navigate to folder
			console.log('[FileViewPanel] List navigation - opening:', id);
			const item = files.find((f) => f.path === id);
			if (item) {
				if (item.is_directory) {
					onfolderNavigate?.({ path: item.path, name: item.name });
				} else {
					onfileOpen?.({ path: item.path, name: item.name });
				}
			}
		},
		isRenaming: () => isRenamingFlag,
		pageSize: () => 40 // Larger page size for file lists
	});

	const listKeyHandler = createListKeyHandler(listNavOptions);

	// Navigation epoch for bulletproof async protection
	let navEpoch = 0;

	// Panel-specific keyboard handling
	function handlePanelKeydown(event: KeyboardEvent) {
		if (!selection || !$selection) return;

		console.log(`[FileViewPanel] Panel keydown:`, {
			key: event.key,
			ctrlKey: event.ctrlKey,
			metaKey: event.metaKey,
			panelFocused,
			target: event.target
		});

		const isCtrlA =
			(event.ctrlKey || event.metaKey) &&
			(event.key === 'a' || event.key === 'A' || event.code === 'KeyA' || event.keyCode === 65);

		if (isCtrlA) {
			// Check if we should ignore this Ctrl+A (focus is on input/button/etc.)
			if (shouldIgnoreCtrlA(event, '.fileview-panel')) {
				console.log('[FileViewPanel] Ctrl+A ignored - focus is on input element');
				return;
			}

			// Prevent the default browser Ctrl+A behavior
			event.preventDefault();
			event.stopPropagation();

			console.log(`[FileViewPanel] P3 Ctrl+A - selecting all items in current folder:`, {
				folderPath,
				filesCount: files.length,
				panelSelectedItemsCount: panelSelectedItems.size
			});

			// Use the clean helper function for list selection
			selectAllInListScope(selection, files);

			// Update panel-specific tracking
			panelSelectedItems = new Set($selection.selected);

			// Debug: Log all panel states for comparison
			panelStateActions.logStates();
		} else if (
			[
				'ArrowUp',
				'ArrowDown',
				'ArrowLeft',
				'ArrowRight',
				'Home',
				'End',
				'PageUp',
				'PageDown',
				'Enter'
			].includes(event.key)
		) {
			// Handle list navigation using the glue layer
			if (!isRenamingFlag) {
				console.log(`[FileViewPanel] P3: List navigation key:`, event.key);
				listKeyHandler(event);
			}
		} else if (event.key === 'F10' && event.shiftKey) {
			// Shift+F10 = context menu for currently focused item
			event.preventDefault();
			event.stopPropagation();

			// Find focused item based on last selection or navigation
			const focusedPath = $selection.last || $selection.focusedId;
			if (focusedPath) {
				const focusedFile = files.find((file) => file.path === focusedPath);
				if (focusedFile) {
					// Show context menu at reasonable position (center of panel)
					const panelElement = document.querySelector('.file-view-panel');
					if (panelElement) {
						const rect = panelElement.getBoundingClientRect();
						console.log('[FileViewPanel] P3: Shift+F10 context menu for:', focusedFile.name);
						// Note: FileViewPanel context menu to be enhanced in future
					}
				}
			}
		}
	}

	$effect(() => { console.log('[FileViewPanel] Props changed:', { viewType, folderPath, folderName }); });

	// Reactively load folder contents when folderPath changes
	$effect(() => {
		if (folderPath && folderPath !== '' && folderPath !== 'This PC') {
			console.log('[FileViewPanel] Loading contents for:', folderPath);
			loadFolderContents(folderPath);
		} else if (folderPath === 'This PC') {
			console.log('[FileViewPanel] This PC detected, clearing file list');
			files = [];
		} else {
			console.log('[FileViewPanel] No folder path, clearing files');
			files = [];
		}
	});

	async function loadFolderContents(path: string) {
		const myEpoch = ++navEpoch;
		console.log('[FileViewPanel] Loading folder contents:', { path, epoch: myEpoch });

		loading = true;
		error = '';

		if (!isTauriContext()) {
			console.log('[FileViewPanel] Not in Tauri mode, using mock data');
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
				}
			];
			loading = false;
			return;
		}

		try {
			console.log('📅 [CONVERTED] FileViewPanel using list_dir for:', path);
			const contents = await invoke<FileItem[]>('list_dir', { path });
			console.log(
				'📅 [CONVERTED] FileViewPanel received:',
				contents?.length || 0,
				'items, first dates:',
				contents?.[0] ? { mtime: contents[0].mtime, ctime: contents[0].ctime } : 'no items'
			);

			// Check if request is still current
			if (myEpoch !== navEpoch) {
				console.log('[FileViewPanel] 🛡️ BULLETPROOF: Stale file load ignored', {
					staleEpoch: myEpoch,
					currentEpoch: navEpoch,
					path
				});
				return;
			}

			console.log('[FileViewPanel] Loaded', contents?.length || 0, 'items for', path);
			files = contents || [];
		} catch (err) {
			if (myEpoch !== navEpoch) {
				console.log('[FileViewPanel] Stale error ignored:', err);
				return;
			}

			console.error('[FileViewPanel] Error loading folder contents:', err);
			error = `Failed to load "${path}": ${err}`;
			files = [];
		} finally {
			if (myEpoch === navEpoch) {
				loading = false;
			}
		}
	}

	function handleFileClick(file: FileItem, event?: MouseEvent) {
		console.log('[FileViewPanel] File/folder clicked:', file.name, {
			ctrlKey: event?.ctrlKey,
			shiftKey: event?.shiftKey,
			button: event?.button
		});

		const key = file.path;
		if (!selection || !$selection) {
			console.log('[FileViewPanel] No selection store available');
			return;
		}

		// Handle multi-select modifiers
		if (event?.ctrlKey && !event?.shiftKey) {
			// Ctrl+Click: Toggle selection independently
			console.log('[FileViewPanel] Ctrl+Click - toggling selection for', file.name);
			selection.toggle(key, true); // Make this the new anchor

			if ($selection.selected.has(key)) {
				panelSelectedItems.add(key);
			} else {
				panelSelectedItems.delete(key);
			}
			panelSelectedItems = new Set(panelSelectedItems);
			return;
		}

		if (event?.shiftKey && !event?.ctrlKey) {
			// Shift+Click: Range selection from anchor
			console.log('[FileViewPanel] Shift+Click - range selection for', file.name);
			const allFiles = files.map((f) => f.path);
			selection.rangeTo(key, allFiles, false); // Non-additive range

			// Update panel selection to match global selection
			panelSelectedItems.clear();
			allFiles.forEach((path) => {
				if ($selection.selected.has(path)) {
					panelSelectedItems.add(path);
				}
			});
			panelSelectedItems = new Set(panelSelectedItems);
			return;
		}

		if (event?.ctrlKey && event?.shiftKey) {
			// Ctrl+Shift+Click: Additive range selection
			console.log('[FileViewPanel] Ctrl+Shift+Click - additive range selection for', file.name);
			const allFiles = files.map((f) => f.path);
			selection.rangeTo(key, allFiles, true); // Additive range

			// Update panel selection to match global selection
			allFiles.forEach((path) => {
				if ($selection.selected.has(path)) {
					panelSelectedItems.add(path);
				}
			});
			panelSelectedItems = new Set(panelSelectedItems);
			return;
		}

		// Regular click (no modifiers): Single selection
		console.log('[FileViewPanel] Single click - replacing selection with', file.name);
		selection.replace([key]);

		// Update panel selection
		panelSelectedItems.clear();
		panelSelectedItems.add(key);
		panelSelectedItems = new Set(panelSelectedItems);

		// Update the panel state with the selected folder context
		if (file.is_directory) {
			// Selected a folder -> update selected folder context
			panelStateActions.setSelectedFolder('P3', file.path, 'folder', {
				persistSession: false
			});
			console.log('[FileViewPanel] Updated P3 selected folder state:', {
				path: file.path,
				contextType: 'folder',
				name: file.name
			});
		} else {
			// Selected a file -> update with parent folder context
			const parentPath = folderPath;
			if (parentPath && parentPath !== '') {
				panelStateActions.setSelectedFolder('P3', parentPath, 'file_parent', {
					persistSession: false
				});
				console.log('[FileViewPanel] Updated P3 selected folder state (file parent):', {
					filePath: file.path,
					parentPath,
					fileName: file.name
				});
			}
		}
	}

	function handleFileDoubleClick(file: FileItem) {
		console.log('[FileViewPanel] File/folder double-clicked:', file.name, {
			isDirectory: file.is_directory
		});

		if (file.is_directory) {
			// Double-click folder = NAVIGATE (Windows Explorer behavior)
			console.log('[FileViewPanel] Navigating to folder:', file.path);
			onfolderNavigate?.({
				path: file.path,
				name: file.name
			});
		} else {
			// Double-click file = OPEN
			console.log('[FileViewPanel] Opening file:', file.path);
			onfileOpen?.({
				path: file.path,
				name: file.name
			});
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

	function handleKeyDown(event: KeyboardEvent, file: FileItem) {
		// Handle panel-specific keys first
		if (panelFocused) {
			handlePanelKeydown(event);
		}

		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			handleFileDoubleClick(file); // Treat Enter/Space like double-click
		}
	}

	// New SelectAllControl handler
	function handleSelect(detail: { mode: 'all' | 'folders' | 'files' | 'none' }) {
		const { mode } = detail;
		console.log('[FileViewPanel] Select mode:', mode);

		if (!selection || !$selection) {
			console.warn('[FileViewPanel] No selection store available');
			return;
		}

		const allPaths = files.map((file) => file.path);
		const folderPaths = files.filter((file) => file.is_directory).map((file) => file.path);
		const filePaths = files.filter((file) => !file.is_directory).map((file) => file.path);

		if (mode === 'all') {
			selection.addKeys(allPaths);
		} else if (mode === 'folders') {
			selection.removeKeys(filePaths); // Clear files first
			selection.addKeys(folderPaths); // Then select folders
		} else if (mode === 'files') {
			selection.removeKeys(folderPaths); // Clear folders first
			selection.addKeys(filePaths); // Then select files
		} else if (mode === 'none') {
			selection.removeKeys(allPaths);
		}

		// Update panel-specific tracking
		panelSelectedItems = new Set($selection.selected);
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="fileview-panel h-full bg-base-100"
	role="region"
	aria-label="File View Panel"
	tabindex="0"
	onfocus={() => {
		panelFocused = true;
		console.log('[FileViewPanel] Panel focused');
	}}
	onblur={() => {
		panelFocused = false;
		console.log('[FileViewPanel] Panel blurred');
	}}
	onkeydown={handlePanelKeydown}
>
	<div class="panel-header p-2 border-b border-base-content/10">
		<div class="flex items-center justify-between">
			<!-- Left side: Selection control -->
			<div class="flex items-center gap-3">
				<SelectAllControl
					{totalFolders}
					{totalFiles}
					{selectedFolders}
					{selectedFiles}
					disabled={loading}
					onselect={handleSelect}
				/>
			</div>

			<!-- Right side: Panel title and path -->
			<div class="flex-1 text-right">
				<h3 class="text-sm font-semibold">
					{#if viewType === 'explorer'}
						File Explorer - {folderName || 'No Folder Selected'}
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
		</div>
	</div>

	<div id="fileview-container" class="panel-content flex-1 overflow-auto">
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
		{:else if files.length > 0}
			<!-- File list table view (like Windows Explorer Details view) -->
			<div id="file-list" class="file-list">
				<div
					class="file-list-header grid grid-cols-10 gap-2 p-2 border-b border-base-content/10 text-xs font-semibold text-base-content/70"
				>
					<div class="col-span-6">Name</div>
					<div class="col-span-2">Size</div>
					<div class="col-span-2">Type</div>
				</div>

				<div class="file-items">
					{#each files as file (file.path)}
						<div
							class="file-item grid grid-cols-10 gap-2 p-2 hover:bg-base-200 cursor-pointer transition-colors border-b border-base-content/5"
							class:selected={selection && $selection && $selection.selected.has(file.path)}
							onclick={(e) => handleFileClick(file, e)}
							ondblclick={() => handleFileDoubleClick(file)}
							onkeydown={(e) => handleKeyDown(e, file)}
							role="button"
							tabindex="0"
						>
							<!-- Name column with icon -->
							<div class="col-span-6 flex items-center gap-2 min-w-0">
								<div class="file-icon flex-shrink-0">
									<IconForFileSVG
										item={file}
										size={16}
										preferThumbnail={false}
										className="flex-shrink-0"
										folderColor="text-yellow-500"
										fileColor="text-base-content/60"
									/>
								</div>
								<span class="file-name text-sm truncate" title={file.name}>
									{file.name}
								</span>
							</div>

							<!-- Size column -->
							<div class="col-span-2 text-sm text-base-content/70 truncate">
								{file.is_directory ? '' : formatFileSize(file.size || 0)}
							</div>

							<!-- Type column -->
							<div class="col-span-2 text-sm text-base-content/70 truncate">
								{file.is_directory ? 'Folder' : 'File'}
							</div>
						</div>
					{/each}
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	.file-item:hover {
		background-color: hsl(var(--b2));
	}

	.file-item.selected {
		background-color: hsl(var(--p) / 0.15);
		border-color: cyan;
		border-style: solid;
		border-width: 1px;
		padding-top: 0.6rem;
		padding-bottom: 0.6rem;
	}

	.file-item.selected:hover {
		background-color: hsl(var(--p) / 0.25);
	}

	.file-list-header {
		position: sticky;
		top: 0;
		background-color: hsl(var(--b1));
		z-index: 1;
	}

	.panel-content {
		display: flex;
		flex-direction: column;
		padding-bottom: 24px; /* Added minimum 24px bottom padding */
	}
</style>
