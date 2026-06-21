<!--
  FileView Panel with Preview (P3 Split)
  Left side: File list with navigation
  Right side: File preview with our enhanced preview system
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
	import P3Preview from '../../P3/Preview/P3-preview.svelte';
	import SimpleFileRow from '../../P3/Preview/simple-file-row.svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	// Create logger for this component
	const log = createDebugLogger('FileViewPreview');
	const SCOPE = 'ui' as const;

	// Component props
	export const viewType: string = 'explorer';
	let { folderPath = '', folderName = '', previewFilePath = '', onfolderNavigate, onfileOpen }: {
		folderPath?: string; folderName?: string; previewFilePath?: string;
		onfolderNavigate?: (detail: { path: string; name: string }) => void;
		onfileOpen?: (detail: { path: string; name: string }) => void;
	} = $props();

	// Component state
	let containerRef: HTMLElement;
	let files = $state<FileItem[]>([]);
	let loading = $state(false);
	let error = $state('');
	let screenReaderText = $state('');

	// Preview state
	let selectedFilePath = $state<string | null>(null);
	let previewVisible = $state(true); // Can be toggled by user

	// Debug: Track preview state changes
	$effect(() => {
		log.debug(SCOPE, 'preview.state', 'Preview state changed', {
			selectedFilePath,
			previewVisible,
			previewFilePath,
			folderPath,
			timestamp: new Date().toISOString()
		});
	});

	// Additional debug for template rendering
	$effect(() => {
		log.debug(SCOPE, 'render.state', 'Template render state', {
			willShowPreview: previewVisible,
			hasSelectedFile: !!selectedFilePath,
			willRenderP3Preview: previewVisible && !!selectedFilePath,
			selectedFilePath
		});
	});

	// Enhanced selection store
	const selection = createSelection();

	// Selection controller for Windows-like behavior
	const selectionController = createSelectionController({
		panelId: 'P3',
		selection,
		getVisibleKeys: () => files.map((f) => f.path)
	});

	// Navigation controller setup
	const navigation = new NavigationController<FileItem>({
		items: [],
		multiSelect: true,
		onActiveChange: handleActiveChange,
		onSelectionChange: handleSelectionChange,
		onOpen: handleItemOpen
	});

	// Panel focus management
	let panelFocused = $state(false);
	const panelId = 'file-view-preview-panel';

	// Reactive updates
	$effect(() => {
		navigation.updateItems(files);
	});

	$effect(() => {
		if (folderPath && folderPath !== '' && folderPath !== 'This PC') {
			log.debug(SCOPE, 'folder.load', 'Loading contents for folder', { folderPath });
			loadFolderContents(folderPath);
		} else if (folderPath === 'This PC') {
			log.debug(SCOPE, 'folder.thispc', 'This PC detected, clearing file list');
			files = [];
		} else {
			log.debug(SCOPE, 'folder.empty', 'No folder path, clearing files');
			files = [];
		}
	});

	// NEW: React to preview file path changes from P2
	$effect(() => {
		if (previewFilePath && previewFilePath !== '') {
			log.debug(SCOPE, 'preview.request', 'Preview request from P2', { previewFilePath });
			selectedFilePath = previewFilePath;
			log.debug(SCOPE, 'preview.set', 'Preview set', { selectedFilePath });

			// Ensure preview pane is visible when file is selected
			if (!previewVisible) {
				previewVisible = true;
				log.debug(SCOPE, 'preview.auto', 'Preview pane auto-enabled for file preview');
			}
		} else {
			log.debug(SCOPE, 'preview.clear', 'Preview path cleared or empty', { previewFilePath });
		}
	});

	// Log preview visibility changes
	$effect(() => {
		log.debug(SCOPE, 'preview.visibility', 'Preview visibility changed', {
			previewVisible,
			selectedFilePath,
			hasPreviewFile: !!selectedFilePath && selectedFilePath !== '',
			willRenderPreview: previewVisible && selectedFilePath && selectedFilePath !== ''
		});
	});

	// Event handlers
	function handleActiveChange(index: number, item: FileItem | null): void {
		if (item) {
			announceActiveItem(item, index);

			// Update selection store and preview for single files
			if (selection) {
				selection.setAnchor(item.path);
			}

			// Show preview for files (not folders)
			if (!item.is_directory) {
				selectedFilePath = item.path;
			}
		}
	}

	function handleSelectionChange(indices: Set<number>, items: FileItem[]): void {
		log.debug(SCOPE, 'selection.change', 'Selection changed', { indices: Array.from(indices) });
		const paths = items.map((item) => item.path);

		if (selection) {
			selection.replace(paths);
		}
	}

	function handleItemOpen(item: FileItem, index: number): void {
		log.debug(SCOPE, 'item.open', 'Item opened', { name: item.name });

		if (item.is_directory) {
			// Navigate to folder
			onfolderNavigate?.({ path: item.path, name: item.name });
		} else {
			// Open file - could dispatch to MDI system
			onfileOpen?.({ path: item.path, name: item.name });
		}
	}

	// File row event handlers
	function handleFilePreview(detail: { path: string; item: any }) {
		const { path, item } = detail;
		log.debug(SCOPE, 'file.preview', 'File preview requested', { path, item });

		// Only set preview for actual files
		if (!item.is_directory) {
			selectedFilePath = path;
			log.debug(SCOPE, 'file.set', 'Preview set for file', { path });
		} else {
			console.warn('[FileViewPreview] Attempted to preview directory as file:', path);
		}
	}

	function handleFolderClick(detail: { path: string; item: any }) {
		const { path, item } = detail;
		log.debug(SCOPE, 'folder.navigate', 'Navigate to folder', { path });
		onfolderNavigate?.({ path, name: item.name });
	}

	// Load folder contents
	async function loadFolderContents(path: string): Promise<void> {
		if (!globalIsTauri) {
			log.debug(SCOPE, 'load.notauri', 'Not in Tauri context, skipping load');
			return;
		}

		// SAFETY CHECK: Don't try to load file paths as directories
		if (
			path.match(
				/\.(jpg|jpeg|png|gif|webp|txt|md|js|ts|py|rs|css|html|pdf|mp4|mp3|wav|json|log|csv)$/i
			)
		) {
			console.warn('[FileViewPreview] Attempted to load file as directory, ignoring:', path);
			return;
		}

		loading = true;
		error = '';

		try {
			console.log('📅 [CONVERTED] FileViewPreview using list_dir for:', path);
			const result = await invoke<FileItem[]>('list_dir', { path });
			console.log(
				'📅 [CONVERTED] FileViewPreview received:',
				result?.length || 0,
				'items, first dates:',
				result?.[0] ? { mtime: result[0].mtime, ctime: result[0].ctime } : 'no items'
			);
			files = result || [];

			// Update panel state using actions
			panelStateActions.setCurrentFolder('P3', path, 'folder', { persistSession: false });

			log.debug(SCOPE, 'load.complete', 'Loaded items', { count: files.length, path });
		} catch (err: any) {
			error = err.message || 'Failed to load folder contents';
			files = [];
			console.error('[FileViewPreview] Error loading folder:', err);
		} finally {
			loading = false;
		}
	}

	function announceActiveItem(item: FileItem, index: number): void {
		const type = item.is_directory ? 'folder' : 'file';
		screenReaderText = `${type} ${item.name}, ${index + 1} of ${files.length}`;
	}

	// Panel focus handlers
	function handlePanelFocus(): void {
		panelFocused = true;
		panelFocusManager.setActivePanel(panelId);
	}

	function handlePanelBlur(): void {
		panelFocused = false;
	}

	// Keyboard event handler
	function handleKeyDown(event: KeyboardEvent): void {
		if (!panelFocused) return;

		log.debug(SCOPE, 'keydown', 'Keydown event', {
			key: event.key,
			ctrlKey: event.ctrlKey,
			shiftKey: event.shiftKey,
			panelFocused
		});

		// Handle basic navigation
		const modifiers = {
			ctrl: event.ctrlKey,
			shift: event.shiftKey,
			alt: event.altKey,
			meta: event.metaKey
		};

		let handled = false;

		switch (event.key) {
			case 'ArrowUp':
				event.preventDefault();
				navigation.move(-1, modifiers);
				handled = true;
				break;
			case 'ArrowDown':
				event.preventDefault();
				navigation.move(1, modifiers);
				handled = true;
				break;
			case 'ArrowLeft':
				event.preventDefault();
				navigation.move(-1, modifiers);
				handled = true;
				break;
			case 'ArrowRight':
				event.preventDefault();
				navigation.move(1, modifiers);
				handled = true;
				break;
			case 'Home':
				event.preventDefault();
				navigation.setActiveIndex(0);
				if (!modifiers.ctrl) {
					navigation.clearSelectionExceptActive();
				}
				handled = true;
				break;
			case 'End':
				event.preventDefault();
				navigation.setActiveIndex(files.length - 1);
				if (!modifiers.ctrl) {
					navigation.clearSelectionExceptActive();
				}
				handled = true;
				break;
			case 'Enter':
			case ' ':
				event.preventDefault();
				navigation.openActiveItem();
				handled = true;
				break;
			case 'Escape':
				event.preventDefault();
				navigation.escape();
				handled = true;
				break;
		}

		if (handled) {
			event.stopPropagation();
		}
	}

	// Lifecycle
	onMount(() => {
		panelFocusManager.registerPanel({
			id: panelId,
			element: containerRef,
			navigation: navigation,
			isVisible: true
		});

		// Load initial content if path is provided
		if (folderPath && folderPath !== 'This PC') {
			loadFolderContents(folderPath);
		}
	});

	onDestroy(() => {
		panelFocusManager.unregisterPanel(panelId);
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={containerRef}
	class="file-view-preview-panel h-full flex"
	class:focused={panelFocused}
	onfocus={handlePanelFocus}
	onblur={handlePanelBlur}
	onkeydown={handleKeyDown}
	tabindex="0"
	role="region"
	aria-label="File view with preview panel"
	aria-live="polite"
>
	<!-- Left side: File list -->
	<div
		id="P3-folderTreeView"
		class="file-list-container {previewVisible ? 'w-1/2' : 'w-full'} border-r border-base-300"
	>
		<!-- Header with controls -->
		<div class="flex items-center justify-between p-2 border-b border-base-300 bg-base-100">
			<div class="text-sm font-medium">
				{folderName || 'Files'}
				{#if files.length > 0}
					<span class="text-xs opacity-60 ml-2">({files.length} items)</span>
				{/if}
			</div>
			<div class="flex items-center gap-2">
				<button
					class="btn btn-xs btn-ghost"
					onclick={() => (previewVisible = !previewVisible)}
					title={previewVisible ? 'Hide preview' : 'Show preview'}
				>
					{previewVisible ? '📱' : '👁️'}
				</button>
			</div>
		</div>

		<!-- File list content -->
		<div class="file-list-content flex-1 overflow-y-auto">
			{#if loading}
				<div class="flex items-center justify-center h-32">
					<span class="loading loading-spinner loading-md"></span>
					<span class="ml-2">Loading...</span>
				</div>
			{:else if error}
				<div class="p-4 text-error">
					<div class="font-medium">Error loading folder</div>
					<div class="text-sm opacity-80">{error}</div>
				</div>
			{:else if files.length === 0}
				<div class="p-4 text-base-content/60 text-center">
					<div class="text-4xl mb-2">📂</div>
					<div>This folder is empty</div>
				</div>
			{:else}
				{#each files as item (item.path)}
					<SimpleFileRow
						{item}
						onfolderClick={handleFolderClick}
						onfilePreview={handleFilePreview}
					/>
				{/each}
			{/if}
		</div>
	</div>

	<!-- Right side: Preview panel -->
	{#if previewVisible}
		<div id="P3-filePreview" class="preview-container w-1/2">
			<div class="p-2 bg-base-200 border-b text-xs">
				📋 Preview: {selectedFilePath || 'No file selected'}
			</div>
			{#if selectedFilePath}
				<P3Preview path={selectedFilePath} />
			{:else}
				<div class="p-4 text-center text-gray-500">Select a file to preview</div>
			{/if}
		</div>
	{:else}
		<div class="preview-container w-0">
			<!-- Preview hidden -->
		</div>
	{/if}

	<!-- Focus indicator for accessibility -->
	<FocusIndicator focused={panelFocused} />

	<!-- Screen reader announcements -->
	<ScreenReaderText text={screenReaderText} />
</div>

<style>
	.file-view-preview-panel {
		outline: none;
	}

	.file-view-preview-panel.focused {
		box-shadow: inset 0 0 0 2px hsl(var(--p));
	}

	.file-list-container {
		display: flex;
		flex-direction: column;
		min-width: 250px;
	}

	.file-list-content {
		overflow-y: auto;
		scrollbar-width: thin;
		scrollbar-color: hsl(var(--bc) / 0.3) hsl(var(--b2));
	}

	/* Enhanced scrollbar styling */
	.file-list-content::-webkit-scrollbar {
		width: 6px;
	}

	.file-list-content::-webkit-scrollbar-track {
		background: hsl(var(--b2));
		border-radius: 4px;
		margin: 4px 0;
	}

	.file-list-content::-webkit-scrollbar-thumb {
		background-color: hsl(var(--bc) / 0.3);
		border-radius: 4px;
		border: 1px solid hsl(var(--b2));
		transition: background-color 0.2s ease;
	}

	.file-list-content::-webkit-scrollbar-thumb:hover {
		background-color: hsl(var(--bc) / 0.5);
	}

	.file-list-content::-webkit-scrollbar-thumb:active {
		background-color: hsl(var(--bc) / 0.7);
	}

	.preview-container {
		display: flex;
		flex-direction: column;
		min-width: 300px;
	}
</style>
