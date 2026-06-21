<!-- (Svelte)
====================================================================
FILE: src/lib/features/panels/TreeNodeViewWithMDI.svelte
LINES: ~187
USED BY: NOT USED (dead/legacy) - documented but never imported
PURPOSE: MDI-enhanced wrapper around TreeNodeView adding single-click preview, Quick Look, and windowed file opening for rich file exploration.
TRIGGER: Optional wrapper component for tree views requiring integrated file preview and multi-document support.
EVENT FLOW: UI (click/dblclick/keypress) → handleSelect/handleOpen/handleKeyDown → MDI actions (openPreview/openWindowed/showQuickLook) → dispatch events
FUNCTIONS: handleSelect, handleOpen, handleKeyDown, cleanup timer on destroy
CRITICAL:
- 180ms click delay allows users to cancel preview by double-clicking before preview opens.
- Timer must be cleared on destroy to prevent memory leaks.
- Currently documented with examples but not actively integrated into any panels; marked for future adoption.
====================================================================
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import TreeNodeView from '$lib/folderTree/parts/tree-node-view.svelte';
	import {
		openPreview,
		openWindowed,
		openInNewNativeWindow,
		showQuickLook
	} from '$lib/stores/openDocs';

	// Pass through all TreeNodeView props + MDI-specific props
	let {
		node,
		level = 1,
		selectedPath = '',
		mode = 'mypc' as 'mypc' | 'foldertree' | 'fileview',
		showFiles = true,
		showContextMenu = true,
		allowInlineCreate = true,
		maxDepth = 10,
		selection = null as any,
		visibleKeys = new Set<string>(),
		visibleOrder = [] as string[],
		parentKey = null as string | null,
		enableMDI = true,
		enableQuickLook = true,
		enablePreview = true,
		ondoubleClick,
		onopen,
		onkeydown,
		onselect,
	}: {
		node: any;
		level: number;
		selectedPath: string;
		mode: 'mypc' | 'foldertree' | 'fileview';
		showFiles: boolean;
		showContextMenu: boolean;
		allowInlineCreate: boolean;
		maxDepth: number;
		selection: any;
		visibleKeys: Set<string>;
		visibleOrder: string[];
		parentKey: string | null;
		enableMDI: boolean;
		enableQuickLook: boolean;
		enablePreview: boolean;
		ondoubleClick?: (detail: { path: string; node: any; item: any }) => void;
		onopen?: (detail: any) => void;
		onkeydown?: (detail: any) => void;
		onselect?: (detail: any) => void;
	} = $props();

	let clickTimer: any;
	const clickDelay = 180; // ms - proven timing from FileRowExample

	// Enhanced event handlers for MDI integration
	function handleSelect(event: CustomEvent) {
		const { node: selectedNode, item } = event.detail;

		// For files, implement single-click preview with proper timing
		if (!item.is_directory && enableMDI && enablePreview) {
			// Clear any existing timer to prevent double execution
			clearTimeout(clickTimer);

			// Delay preview to allow double-click to cancel it
			clickTimer = setTimeout(() => {
				console.log(`[MDI] Preview file: ${item.path}`);
				openPreview(item.path);
			}, clickDelay);
		}

		// Pass through the event
		onselect?.(event.detail);
	}

	function handleOpen(event: CustomEvent) {
		const { node: selectedNode, item } = event.detail;

		// For files, open in MDI window (this is triggered by double-click)
		if (!item.is_directory && enableMDI) {
			// Cancel the pending preview since we're opening the file
			clearTimeout(clickTimer);

			console.log(`[MDI] Opening file in windowed view: ${item.path}`);
			openWindowed(item.path);

			// Dispatch custom doubleClick event for parent components
			ondoubleClick?.({ path: item.path, node: selectedNode, item });
		}

		// Pass through the event
		onopen?.(event.detail);
	}

	function handleKeyDown(event: CustomEvent) {
		const { keyEvent, item } = event.detail;

		// Only apply MDI shortcuts to files
		if (item && !item.is_directory && enableMDI) {
			const key = keyEvent.key;
			const ctrlKey = keyEvent.ctrlKey || keyEvent.metaKey;
			const shiftKey = keyEvent.shiftKey;

			if (key === ' ' && enableQuickLook) {
				keyEvent.preventDefault();
				console.log(`[MDI] Quick Look: ${item.path}`);
				showQuickLook(item.path);
				return;
			}

			if (key === 'Enter' && (ctrlKey || shiftKey)) {
				keyEvent.preventDefault();
				console.log(`[MDI] Open in native window: ${item.path}`);
				openInNewNativeWindow(item.path);
				return;
			}

			if (key === 'Enter') {
				keyEvent.preventDefault();
				// Cancel any pending preview
				clearTimeout(clickTimer);
				console.log(`[MDI] Open in MDI window: ${item.path}`);
				openWindowed(item.path);
				return;
			}
		}

		// Pass through the event
		onkeydown?.(event.detail);
	}

	// Cleanup timer on component destroy
	onDestroy(() => {
		clearTimeout(clickTimer);
	});
</script>

<!-- Wrap the original TreeNodeView with enhanced event handling -->
<TreeNodeView
	{...{
		nodes: [node],
		level,
		selectedPath,
		mode,
		showFiles,
		showContextMenu,
		allowInlineCreate,
		maxDepth,
		selection,
		visibleKeys,
		visibleOrder,
		parentKey
	} as any}
	onselect={handleSelect}
	onopen={handleOpen}
	onkeydown={handleKeyDown}

/>

<!-- 
  Usage Instructions:
  
  1. Replace TreeNodeView imports with TreeNodeViewWithMDI:
     - import TreeNodeView from './TreeNodeView.svelte';
     + import TreeNodeViewWithMDI from './TreeNodeViewWithMDI.svelte';
  
  2. Use the enhanced component:
     <TreeNodeViewWithMDI 
       {node} 
       {level}
       {selectedPath}
       mode="foldertree"
       {selection}
       enableMDI={true}
       enableQuickLook={true}
       enablePreview={true}
       onselect={handleSelect}
       onopen={handleOpen}
       ondoubleClick={handleDoubleClick}
     />
  
  3. File interactions will now include:
     - Single click: Preview in current view (180ms delay, cancellable by double-click)
     - Double click: Open in MDI window (triggers 'open' and 'doubleClick' events)
     - Space: Quick Look overlay
     - Enter: Open in MDI window (cancels any pending preview)
     - Ctrl+Enter/Shift+Enter: Open in native window
  
  4. Events dispatched:
     - 'select': Normal tree selection (enhanced with delayed preview)
     - 'open': Tree expansion/file opening (enhanced with MDI, cancels preview)
     - 'doubleClick': Custom event for MDI double-click actions
     - All other TreeNodeView events pass through unchanged
  
  5. Improvements over basic implementation:
     - Uses proven 180ms click delay from FileRowExample.svelte
     - Proper timer cleanup to prevent memory leaks
     - Reliable cancellation of single-click preview when double-clicking
     - Consistent with existing MDI patterns in the codebase
-->
