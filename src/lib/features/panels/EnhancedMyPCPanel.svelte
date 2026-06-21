<!--
 * ====================================================================
 * FilesUP - Enhanced MyPC Panel (Type-ahead Search Demo)
 * ====================================================================
 * 
 * USED BY: [NOT CURRENTLY USED] - Demo/Reference Component
 * STATUS: ⚠️ Prototype - Not integrated into production app
 * 
 * PURPOSE:
 * Demonstration component showcasing Phase 2 keyboard navigation features
 * including type-ahead search, multi-selection, and tree navigation patterns.
 * Serves as a reference implementation for future MyPC panel enhancements.
 * 
 * TRIGGER: Would be mounted in main layout if integrated (not currently used)
 * 
 * EVENT FLOW:
 * 1. User focuses panel (Tab/click) → Panel registered with panelFocusManager
 * 2. User types characters → Type-ahead search activates, highlights matches
 * 3. User presses F3 → Cycles to next match
 * 4. User presses Arrow keys → Navigates items (Up/Down), expands/collapses groups (Left/Right)
 * 5. User presses Enter/Space → Opens folder/drive or toggles group expansion
 * 6. User presses Ctrl+Click → Multi-select items
 * 7. User presses Esc → Clears type-ahead search query
 * 8. Component emits 'navigate' or 'select' events to parent
 * 
 * FEATURES:
 * - Type-ahead search with 2-second timeout
 * - Visual search query indicator (top-right overlay)
 * - Multi-selection support (Ctrl+Space, Ctrl+Click)
 * - Tree navigation (expand/collapse groups with Arrow keys)
 * - Mock data for Quick Access, Drives, Network locations
 * - Keyboard-first interaction model
 * - FocusIndicator integration for accessibility
 * 
 * FUNCTIONS:
 * - handleKeyDown(event): Main keyboard event handler, delegates to keyHandler
 * - handleItemClick(item, event): Mouse click handler with Ctrl/Shift modifiers
 * - formatFileSize(bytes): Converts bytes to human-readable format (KB, MB, GB)
 * - Navigation callbacks:
 *   - onActiveChange: Updates active item state
 *   - onSelectionChange: Updates selected items array, dispatches 'select' event
 *   - onOpen: Handles Enter/Space, dispatches 'navigate' event or toggles groups
 * - Type-ahead callbacks:
 *   - onMatch(index): Sets active index when search matches
 * 
 * KEYBOARD SHORTCUTS:
 * - Type characters: Activate type-ahead search
 * - F3: Next match in search results
 * - Esc: Clear search query
 * - ArrowUp/Down: Navigate items
 * - ArrowLeft: Collapse group
 * - ArrowRight: Expand group
 * - Enter: Open item or toggle group
 * - Space: Open item
 * - Ctrl+Space: Toggle selection
 * - Ctrl+Click: Add/remove from selection
 * 
 * EVENTS DISPATCHED:
 * - navigate: { path: string, item: MyPCItem } - When user opens folder/drive
 * - select: { items: MyPCItem[] } - When selection changes
 * 
 * DEPENDENCIES:
 * - NavigationController: Core keyboard navigation logic
 * - TypeAheadSearch: Search matching and highlighting
 * - panelFocusManager: Cross-panel focus coordination
 * - FocusIndicator: Accessibility wrapper for active/selected states
 * - TypeAheadSearch component: Visual search indicator overlay
 * 
 * DATA STRUCTURE:
 * MyPCItem: {
 *   id: string,
 *   label: string,
 *   path: string | null,
 *   kind: 'group' | 'pinned' | 'drive' | 'network',
 *   expanded?: boolean,
 *   icon?: string,
 *   freeSpace?: number
 * }
 * 
 * FUTURE INTEGRATION:
 * To use this component in production:
 * 1. Replace mockItems with real data from Tauri backend
 * 2. Import in Tab1Layout.svelte or MyPCPanel.svelte
 * 3. Connect 'navigate' event to actual folder navigation
 * 4. Add persistence for expanded groups
 * 5. Integrate with real drive/network detection
 * 
 * NOTES:
 * - Mock data includes Quick Access, This PC (C:, D:, E:), and Network locations
 * - Groups can be expanded/collapsed to show/hide children
 * - Type-ahead search is case-insensitive and matches from start of label
 * - Search timeout resets after 2 seconds of no typing
 * - Multi-selection state persists across navigation
 * 
 * RELATED FILES:
 * - MyPCPanel.svelte: Production MyPC panel (without type-ahead)
 * - NavigationController.ts: Core navigation logic
 * - type-ahead-search.ts: Search implementation
 * - panel-focus-manager.ts: Cross-panel focus coordination
 * ====================================================================
 -->
<script lang="ts">

	let { onnavigate, onselect }: { onnavigate?: (detail: { path: string; item: MyPCItem }) => void;
	onselect?: (detail: { items: MyPCItem[] }) => void; } = $props();
	import { onMount, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import FocusIndicator from '$lib/components/accessibility/FocusIndicator.svelte';
	import TypeAheadSearch from '$lib/features/navigation/TypeAheadSearch.svelte';
	import { NavigationController } from '$lib/keyboard/navigation-core';
	import { createKeyHandler } from '$lib/keyboard/key-handler';
	import { createTypeAheadSearch } from '$lib/keyboard/type-ahead-search';
	import { panelFocusManager } from '$lib/keyboard/panel-focus-manager';
	import type { MyPCItem } from '$lib/shared/core-types';

	// Mock MyPC data for demo
	const mockItems: MyPCItem[] = [
		// Quick Access Group
		{ id: 'grp-pinned', label: '📌 Quick Access', path: null, kind: 'group', expanded: true },
		{
			id: 'pin-desktop',
			label: 'Desktop',
			path: 'C:\\Users\\User\\Desktop',
			kind: 'pinned',
			icon: 'desktop'
		},
		{
			id: 'pin-docs',
			label: 'Documents',
			path: 'C:\\Users\\User\\Documents',
			kind: 'pinned',
			icon: 'documents'
		},
		{
			id: 'pin-downloads',
			label: 'Downloads',
			path: 'C:\\Users\\User\\Downloads',
			kind: 'pinned',
			icon: 'downloads'
		},
		{
			id: 'pin-music',
			label: 'Music',
			path: 'C:\\Users\\User\\Music',
			kind: 'pinned',
			icon: 'music'
		},
		{
			id: 'pin-pictures',
			label: 'Pictures',
			path: 'C:\\Users\\User\\Pictures',
			kind: 'pinned',
			icon: 'pictures'
		},

		// This PC Group
		{ id: 'grp-thispc', label: '💻 This PC', path: null, kind: 'group', expanded: true },
		{
			id: 'drive-c',
			label: 'Local Disk (C:)',
			path: 'C:\\',
			kind: 'drive',
			icon: 'drive',
			freeSpace: 1024 * 1024 * 1024 * 500
		},
		{
			id: 'drive-d',
			label: 'Data Drive (D:)',
			path: 'D:\\',
			kind: 'drive',
			icon: 'drive',
			freeSpace: 1024 * 1024 * 1024 * 200
		},
		{
			id: 'drive-usb',
			label: 'USB Drive (E:)',
			path: 'E:\\',
			kind: 'drive',
			icon: 'drive',
			freeSpace: 1024 * 1024 * 1024 * 8
		},

		// Network Group
		{ id: 'grp-network', label: '🌐 Network', path: null, kind: 'group', expanded: false },
		{
			id: 'net-homeserver',
			label: 'Home Server',
			path: '\\\\homeserver',
			kind: 'network',
			icon: 'network'
		},
		{ id: 'net-nas', label: 'NAS Storage', path: '\\\\nas', kind: 'network', icon: 'network' }
	];

	let panelElement: HTMLElement;
	let items = $state(mockItems);
	let selectedItems: MyPCItem[] = $state([]);

	// Navigation and search controllers
	const navigation = new NavigationController<MyPCItem>(untrack(() => ({
		items,
		multiSelect: true,
		getItemId: (item: MyPCItem) => item.id,
		onActiveChange: (index: number, item: MyPCItem | null) => {
			// Active item changed
		},
		onSelectionChange: (indices: Set<number>, items: MyPCItem[]) => {
			selectedItems = items;
			onselect?.({ items });
		},
		onOpen: (item: MyPCItem, index: number) => {
			if (item.path) {
				onnavigate?.({ path: item.path, item });
			} else if (item.kind === 'group') {
				// Toggle group expansion
				const itemIndex = items.findIndex((i) => i.id === item.id);
				if (itemIndex !== -1) {
					items[itemIndex] = { ...items[itemIndex], expanded: !items[itemIndex].expanded };
					items = [...items]; // Trigger reactivity
					navigation.updateItems(items);
				}
			}
		}
	})));

	// Type-ahead search
	const typeAheadSearch = createTypeAheadSearch({
		timeout: 2000,
		caseSensitive: false,
		matchStart: true,
		highlightMatches: true
	});

	// Get reactive state from search
	let searchStateStore = $derived(typeAheadSearch.state);

	// Update searchable items when items change
	$effect(() => {
		const searchableLabels = items.map((item) => item.label);
		typeAheadSearch.setSearchableItems(searchableLabels);
	});

	// Set up search callbacks
	typeAheadSearch.onMatch((index: number) => {
		navigation.setActiveIndex(index);
	});

	// Keyboard handler with type-ahead integration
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
			ArrowLeft: () => {
				const activeItem = navigation.activeItem;
				if (activeItem?.kind === 'group' && activeItem.expanded) {
					// Collapse group
					const index = items.findIndex((i) => i.id === activeItem.id);
					if (index !== -1) {
						items[index] = { ...items[index], expanded: false };
						items = [...items];
						navigation.updateItems(items);
					}
					return true;
				}
				return false;
			},
			ArrowRight: () => {
				const activeItem = navigation.activeItem;
				if (activeItem?.kind === 'group' && !activeItem.expanded) {
					// Expand group
					const index = items.findIndex((i) => i.id === activeItem.id);
					if (index !== -1) {
						items[index] = { ...items[index], expanded: true };
						items = [...items];
						navigation.updateItems(items);
					}
					return true;
				}
				return false;
			}
		}
	});

	function handleKeyDown(event: KeyboardEvent) {
		keyHandler(event);
	}

	function handleItemClick(item: MyPCItem, event: MouseEvent) {
		const index = items.findIndex((i) => i.id === item.id);
		navigation.setActiveIndex(index);

		if (event.ctrlKey) {
			navigation.toggleSelection(index);
		} else if (event.shiftKey) {
			// TODO: Range selection in Phase 2
			navigation.openActiveItem();
		} else {
			navigation.clearSelection();
			navigation.openActiveItem();
		}
	}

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
			id: 'mypc-enhanced',
			element: panelElement,
			navigation: navigation,
			isVisible: true
		});

		return () => {
			panelFocusManager.unregisterPanel('mypc-enhanced');
			typeAheadSearch.destroy();
		};
	});
</script>

<div
	bind:this={panelElement}
	class="mypc-panel h-full bg-base-100 rounded border border-base-content/10 relative overflow-hidden"
	tabindex="-1"
	onkeydown={handleKeyDown}
	role="tree"
	aria-label="MyPC navigation panel with type-ahead search"
>
	<!-- Type-ahead search indicator -->
	<TypeAheadSearch searchState={$searchStateStore} position="top-right" />
	<!-- Panel Header -->
	<div class="panel-header p-2 bg-base-200 border-b border-base-content/10">
		<h3 class="text-sm font-medium text-base-content">Enhanced MyPC Panel</h3>
		<p class="text-xs text-base-content/60">With Type-ahead Search</p>
	</div>

	<!-- Items List -->
	<div class="panel-content overflow-y-auto" style="height: calc(100% - 4rem);">
		{#each items as item, index (item.id)}
			{@const isActive = index === navigation.activeIndex}
			{@const isSelected = selectedItems.some((selected) => selected.id === item.id)}
			{@const isGroup = item.kind === 'group'}
			{@const isIndented = !isGroup}

			<FocusIndicator
				active={isActive}
				selected={isSelected}
				role={isGroup ? 'treeitem' : 'option'}
				onclick={(event) => handleItemClick(item, event)}
			>
				<div
					class="item-content flex items-center gap-2 px-2 py-1 text-sm"
					class:pl-6={isIndented}
					class:font-medium={isGroup}
					class:text-base-content={!isGroup}
					class:opacity-80={isGroup}
				>
					<!-- Expand/Collapse Icon for Groups -->
					{#if isGroup}
						<div class="expand-icon w-4 h-4 flex items-center justify-center">
							{#if item.expanded}
								<svg
									width="12"
									height="12"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
								>
									<polyline points="6,9 12,15 18,9"></polyline>
								</svg>
							{:else}
								<svg
									width="12"
									height="12"
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									stroke-width="2"
								>
									<polyline points="9,18 15,12 9,6"></polyline>
								</svg>
							{/if}
						</div>
					{:else}
						<div class="item-icon w-4 h-4 flex items-center justify-center text-base-content/60">
							{#if item.icon === 'desktop'}
								🖥️
							{:else if item.icon === 'documents'}
								📁
							{:else if item.icon === 'downloads'}
								⬇️
							{:else if item.icon === 'music'}
								🎵
							{:else if item.icon === 'pictures'}
								🖼️
							{:else if item.icon === 'drive'}
								💽
							{:else if item.icon === 'network'}
								🌐
							{:else}
								📄
							{/if}
						</div>
					{/if}

					<!-- Item Label with Type-ahead Highlighting -->
					<div class="item-label flex-1 truncate">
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

					<!-- Drive Free Space -->
					{#if item.kind === 'drive' && item.freeSpace}
						<div class="free-space text-xs text-base-content/50">
							{formatFileSize(item.freeSpace)} free
						</div>
					{/if}
				</div>
			</FocusIndicator>
		{/each}
	</div>

	<!-- Status Bar -->
	<div
		class="panel-status p-1 bg-base-200 border-t border-base-content/10 text-xs text-base-content/60"
	>
		{selectedItems.length} selected • Type to search • F3 next • Esc clear
	</div>
</div>

<style>
	/* .mypc-panel focus styles handled by Tailwind at build time; removed locally */

	.item-content {
		transition: all 0.1s ease;
	}

	/* Type-ahead search highlighting */
	mark {
		font-weight: 600;
	}

	/* Smooth expand/collapse animation */
	.expand-icon {
		transition: transform 0.15s ease;
	}

	/* High contrast mode support */
	@media (prefers-contrast: high) {
		/* High contrast and mark styles are applied via Tailwind in the real build pipeline. */
	}
</style>
