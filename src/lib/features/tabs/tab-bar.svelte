<script lang="ts">
	import { tFallback } from '$lib/features/languages/i18n';
	import {
		tabs as tabsStore,
		activeTabId as activeTabIdStore
	} from '$lib/features/tabs/active-tab-store';
	import { onMount, onDestroy } from 'svelte';
	import { writable } from 'svelte/store';
	import {
		activeTabId as activeTabIdSetting,
		updateActiveTab,
		initializeSettings
	} from '$lib/features/settings/settings-store';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	const log = createDebugLogger('TabBar');
	const SCOPE = 'ui' as const;

	// Tauri window controls - Use global platform detection
	import { globalIsTauri } from '$lib/stores/platform-store';
	import {
		initializeWindow,
		minimizeWindow,
		toggleMaximize,
		checkIsMaximized,
		isWindowMaximized,
		startDragging
	} from '$lib/tauri/window';
	import { safeCloseWindow } from '$lib/tauri/safe-close-window';

	// Use global Tauri detection

	let isMaximized = $state(false);
	let mounted = false;
	let checkInterval: ReturnType<typeof setInterval> | null = null;

	// Initialize window state monitoring when Tauri is available
	$effect(() => {
		if (globalIsTauri && mounted) {
			initializeWindowState();
		}
	});

	async function initializeWindowState() {
		try {
			// Initialize window first
			await initializeWindow();

			// Get initial state
			isMaximized = await checkIsMaximized();

			// Clear any existing interval
			if (checkInterval) {
				clearInterval(checkInterval);
			}

			// Poll for maximize state changes (needed for external window changes)
			checkInterval = setInterval(async () => {
				if (mounted && globalIsTauri) {
					try {
						isMaximized = await checkIsMaximized();
					} catch (error) {
						console.warn('[TabBar] Failed to check maximized state:', error);
					}
				}
			}, 500);
		} catch (error) {
			console.error('[TabBar] Failed to initialize window state:', error);
		}
	}

	// Tab interface definition
	interface TabData {
		id: string;
		title: string;
		layoutType: string;
		visible?: boolean;
	}

	// Create default tabs matching existing structure
	const tabTypes = [
		{ layoutType: 'explorer', labelKey: 'file_explorer', en: 'File Explorer' },
		{ layoutType: 'transfer', labelKey: 'file_transfer', en: 'Transfer' },
		{ layoutType: 'dbhub', labelKey: 'db_hub', en: 'DB1Hub' },
		{ layoutType: 'services', labelKey: 'services', en: 'Services' }
	];

	const defaultTabs: TabData[] = tabTypes.map((type, i) => ({
		id: String(i + 1),
		title: type.labelKey,
		layoutType: type.layoutType,
		visible: true
	}));

	// Initialize tabs
	let tabs: TabData[] = $state([...defaultTabs]);
	let activeTabId = $state('1'); // Start with first tab

	// Subscribe to settings store for reactive updates
	$effect(() => {
		activeTabId = $activeTabIdSetting;
	});

	// Customize popup state
	let showCustomize = $state(false);
	let popupRef: HTMLDivElement | null = $state(null);

	// Window control functions
	async function handleMinimize() {
		if (!globalIsTauri) {
			console.warn('[TabBar] Not in Tauri context, cannot minimize');
			return;
		}
		try {
			await minimizeWindow();
		} catch (error) {
			console.error('[TabBar] Failed to minimize window:', error);
		}
	}

	async function handleMaximize() {
		if (!globalIsTauri) {
			console.warn('[TabBar] Not in Tauri context, cannot maximize');
			return;
		}
		try {
			await toggleMaximize();
			isMaximized = await checkIsMaximized();
		} catch (error) {
			console.error('[TabBar] Failed to toggle maximize state:', error);
		}
	}

	async function handleClose() {
		log.debug(SCOPE, 'close', 'Close button clicked');
		if (!globalIsTauri) {
			log.warn(SCOPE, 'close.notauri', 'Not in Tauri context, cannot close');
			return;
		}
		try {
			log.debug(SCOPE, 'close.safe', 'Calling safeCloseWindow');
			await safeCloseWindow();
			log.debug(SCOPE, 'close.success', 'Window close initiated safely');
		} catch (error) {
			log.error(SCOPE, 'close.error', 'Failed to close window', { error: String(error) });
		}
	}

	// Window dragging functionality
	async function handleStartDrag(event: MouseEvent) {
		if (!globalIsTauri) return;

		// Don't start drag if clicking on buttons or interactive elements
		const target = event.target as HTMLElement;
		if (target.closest('button') || target.closest('input') || target.closest('select')) {
			return;
		}

		log.debug(SCOPE, 'drag', 'Starting window drag');

		try {
			await startDragging();
		} catch (error) {
			log.error(SCOPE, 'drag.error', 'Error starting drag', { error: String(error) });
		}
	}

	async function handleThemeChange(theme: string) {
		log.debug(SCOPE, 'theme.change', 'handleThemeChange called', { theme });

		document.documentElement.setAttribute('data-theme', theme);
		document.body.setAttribute('data-theme', theme);
		log.debug(SCOPE, 'theme.apply', 'Applied theme to HTML and body elements', { theme });
	}

	async function selectTab(tabId: string) {
		log.debug(SCOPE, 'tab.select', 'Selecting tab', { tabId });

		// Save to settings using the store system
		try {
			await updateActiveTab(tabId);
			log.debug(SCOPE, 'tab.save', 'Saved activeTabId to settings', { tabId });
		} catch (error) {
			log.warn(SCOPE, 'tab.error', 'Failed to save activeTabId to settings', {
				error: String(error)
			});
		}

		// Update the stores to trigger AppLayout changes
		tabsStore.set(tabs);
		activeTabIdStore.set(tabId);
	}

	function toggleCustomizePopup() {
		showCustomize = !showCustomize;
	}

	function toggleTab(layoutType: string, label: string) {
		const tabIndex = tabs.findIndex((tab) => tab.layoutType === layoutType && tab.title === label);
		if (tabIndex !== -1) {
			// Toggle visibility
			tabs[tabIndex].visible = !tabs[tabIndex].visible;

			// If we just hid the active tab, switch to first visible tab
			if (tabs[tabIndex].id === activeTabId && !tabs[tabIndex].visible) {
				const firstVisible = tabs.find((tab) => tab.visible);
				if (firstVisible) {
					activeTabId = firstVisible.id;
				}
			}

			// Update stores
			tabsStore.set(tabs);
			activeTabIdStore.set(activeTabId);

			// Force reactivity
			tabs = [...tabs];
		}
	}

	function addTab() {
		const newId = String(tabs.length + 1);
		const newTab: TabData = {
			id: newId,
			title: 'file_explorer',
			layoutType: 'explorer',
			visible: true
		};
		tabs = [...tabs, newTab];
		activeTabId = newId;

		// Update stores
		tabsStore.set(tabs);
		activeTabIdStore.set(activeTabId);
	}

	function duplicateTab(id: string) {
		const tab = tabs.find((t) => t.id === id);
		if (!tab) return;

		// Get the actual display name using translation
		const displayName = $tFallback(tab.title);

		// Extract base display name (remove existing number if present)
		const baseDisplayName = displayName.replace(/ \d+$/, '');

		// Find all tabs with the same base display name
		const sameTitleTabs = tabs.filter((t) => {
			const tDisplayName = $tFallback(t.title).replace(/ \d+$/, '');
			return tDisplayName === baseDisplayName;
		});

		// Calculate next number
		const existingNumbers = sameTitleTabs.map((t) => {
			const tDisplayName = $tFallback(t.title);
			const match = tDisplayName.match(/ (\d+)$/);
			return match ? parseInt(match[1], 10) : 1;
		});

		let nextNumber = 2;
		while (existingNumbers.includes(nextNumber)) {
			nextNumber++;
		}

		const newDisplayTitle = `${baseDisplayName} ${nextNumber}`;
		const newId = `${tab.id}.${Date.now()}`;

		const newTab: TabData = {
			...tab,
			id: newId,
			title: newDisplayTitle,
			visible: true
		};

		// Insert after the original tab
		const insertIndex = tabs.findIndex((t) => t.id === id) + 1;
		tabs.splice(insertIndex, 0, newTab);
		tabs = [...tabs];
		activeTabId = newId;

		// Update stores
		tabsStore.set(tabs);
		activeTabIdStore.set(activeTabId);
	}

	function closeTab(id: string) {
		// Prevent closing if it would leave no visible tabs
		const visibleTabs = tabs.filter((tab) => tab.visible);
		if (visibleTabs.length === 1) return;

		const tabToClose = tabs.find((tab) => tab.id === id);
		if (!tabToClose) return;

		// Check if this is a duplicate tab (has a number in the title)
		const displayName = $tFallback(tabToClose.title);
		const isDuplicateTab = / \d+$/.test(displayName);

		if (isDuplicateTab) {
			// For duplicate tabs: completely remove from tabs array
			tabs = tabs.filter((tab) => tab.id !== id);
		} else {
			// For basic tabs: hide the tab instead of removing it completely
			tabs = tabs.map((tab) => (tab.id === id ? { ...tab, visible: false } : tab));
		}

		// Switch to another visible tab if the closed tab was active
		if (activeTabId === id) {
			const remainingVisibleTabs = tabs.filter((tab) => tab.visible);
			if (remainingVisibleTabs.length > 0) {
				activeTabId = remainingVisibleTabs[0].id;
			}
		}

		// Update stores
		tabsStore.set(tabs);
		activeTabIdStore.set(activeTabId);

		// Force reactivity
		tabs = [...tabs];
	}

	// Make customizeList reactive to tabs and tabTypes
	let customizeList = $derived((() => {
		const orderedList: { layoutType: string; label: string }[] = [];
		const seen = new Set<string>();

		// Add all tabs in order
		tabs.forEach((tab) => {
			const key = tab.layoutType + '|' + tab.title;
			if (!seen.has(key)) {
				orderedList.push({ layoutType: tab.layoutType, label: tab.title });
				seen.add(key);
			}
		});

		return orderedList;
	})());

	function handleClickOutside(event: MouseEvent) {
		const customizeBtn = document.getElementById('customize-tabs-btn');
		if (
			showCustomize &&
			popupRef &&
			!popupRef.contains(event.target as Node) &&
			customizeBtn &&
			!customizeBtn.contains(event.target as Node)
		) {
			showCustomize = false;
		}
	}

	function handleEscape(event: KeyboardEvent) {
		if (showCustomize && event.key === 'Escape') {
			showCustomize = false;
		}
	}

	// ========================================================================
	// 🎹 Ctrl+T: New Tab Handler
	// ========================================================================
	function handleNewTab() {
		log.debug(SCOPE, 'new-tab', 'Ctrl+T triggered - duplicating active explorer tab');
		// Find the active tab
		const activeTab = tabs.find((t) => t.id === activeTabId);
		if (activeTab && activeTab.layoutType === 'explorer') {
			duplicateTab(activeTabId);
		} else {
			// If not on explorer tab, just add a new explorer tab
			addTab();
		}
	}

	// Initialize the stores on component mount
	onMount(async () => {
		log.debug(SCOPE, 'mount', 'onMount called - setting mounted = true');
		mounted = true;
		log.debug(SCOPE, 'mount.platform', 'globalIsTauri at mount', { globalIsTauri });

		// Settings are already initialized in App.svelte, just set initial values
		tabsStore.set(tabs);
		activeTabIdStore.set(activeTabId);
		// Use event registry to prevent duplicates
		import('$lib/shared/eventRegistry').then(({ on }) => {
			on(document, 'mousedown', 'tabBar:clickOutside', (e: Event) =>
				handleClickOutside(e as MouseEvent)
			);
			on(document, 'keydown', 'tabBar:escape', (e: Event) => handleEscape(e as KeyboardEvent));
		});

		// Listen for Ctrl+T new-tab event
		window.addEventListener('filesup:new-tab', handleNewTab);

		// Initialize window state if Tauri is available
		if (globalIsTauri) {
			log.debug(SCOPE, 'mount.tauri', 'Tauri is available, initializing window state');
			await initializeWindowState();
		} else {
			log.debug(SCOPE, 'mount.browser', 'Tauri not available - window controls will be disabled');
		}

		log.debug(SCOPE, 'mount.complete', 'Component initialized', { activeTabId });
	});

	onDestroy(() => {
		mounted = false;
		window.removeEventListener('filesup:new-tab', handleNewTab);
		if (checkInterval) {
			clearInterval(checkInterval);
			checkInterval = null;
		}
		document.removeEventListener('mousedown', handleClickOutside);
		document.removeEventListener('keydown', handleEscape);
	});
</script>

<div
	class="tab-bar bg-base-200 border-b border-base-content/10 px-4 py-2 flex items-center justify-between"
>
	<div class="flex items-center gap-2">
		<!-- Customize Tabs Button -->
		<button
			id="customize-tabs-btn"
			class="btn btn-xs btn-ghost mr-2 !rounded-none"
			aria-label="Customize tabs"
			title="Customize tabs"
			onclick={(e) => {
				e.stopPropagation();
				toggleCustomizePopup();
			}}
			aria-haspopup="dialog"
			aria-expanded={showCustomize}
			aria-controls="customize-popup"
		>
			<!-- 4 horizontal lines icon -->
			<svg
				width="16"
				height="16"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				<line x1="4" y1="6" x2="20" y2="6" />
				<line x1="4" y1="10" x2="20" y2="10" />
				<line x1="4" y1="14" x2="20" y2="14" />
				<line x1="4" y1="18" x2="20" y2="18" />
			</svg>
		</button>

		{#if showCustomize}
			<div
				bind:this={popupRef}
				id="customize-popup"
				class="absolute z-50 left-2 top-12 bg-base-100 border border-base-300 rounded shadow p-4 w-56"
				role="dialog"
				tabindex="-1"
			>
				<div class="flex justify-between items-center mb-2">
					<span class="font-bold">Customize Tabs</span>
					<button
						class="btn btn-xs btn-ghost"
						aria-label="Close"
						title="Close"
						onclick={() => {
							showCustomize = false;
						}}
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<line x1="18" y1="6" x2="6" y2="18"></line>
							<line x1="6" y1="6" x2="18" y2="18"></line>
						</svg>
					</button>
				</div>
				{#each customizeList as { layoutType, label }}
					<label class="flex items-center gap-2 mb-2">
						<input
							type="checkbox"
							checked={tabs.some(
								(tab) => tab.layoutType === layoutType && tab.title === label && tab.visible
							)}
							onchange={() => {
								log.debug(SCOPE, 'tab.toggle', 'Toggling tab', { label, layoutType });
								toggleTab(layoutType, label);
							}}
							disabled={tabs.filter((tab) => tab.visible).length === 1 &&
								tabs.some(
									(tab) => tab.layoutType === layoutType && tab.title === label && tab.visible
								)}
						/>
						{$tFallback(label)}
					</label>
				{/each}
			</div>
		{/if}

		{#each tabs.filter((tab) => tab.visible) as tab}
			<div class="relative flex items-center group">
				<button
					class="tab-btn fu-tab-btn pr-20 {activeTabId === tab.id ? 'fu-tab-btn-active' : 'fu-tab-btn-inactive'}"
					onclick={() => selectTab(tab.id)}
				>
					{$tFallback(tab.title)}
				</button>

				<!-- Close button (X) — visible on hover only -->
				{#if tabs.filter((tab) => tab.visible).length > 1}
					<button
						type="button"
						class="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-500 btn btn-ghost btn-xs p-0 z-[90] hover:text-red-600 hover:bg-transparent opacity-0 group-hover:opacity-100 transition-opacity"
						style="font-size: 1.1em; font-weight: bold;"
						aria-label="Close tab"
						title="Close tab. Use 'Customize' to re-open."
						onclick={(e) => { e.stopPropagation(); closeTab(tab.id); }}>&times;</button
					>
				{:else}
					<!-- Disabled close button for the last visible tab -->
					<button
						type="button"
						class="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-300 btn btn-ghost btn-xs p-0 z-[85] cursor-not-allowed opacity-0 group-hover:opacity-50 transition-opacity"
						style="font-size: 1.1em; font-weight: bold;"
						aria-label="Cannot close the last visible tab"
						disabled
						title="Cannot close the last visible tab">&times;</button
					>
				{/if}

				<!-- Duplicate button (+) — visible on hover only -->
				<button
					type="button"
					class="absolute right-8 top-1/2 -translate-y-[45%] text-xs text-gray-500 btn btn-ghost btn-xs p-0 z-[85] hover:text-blue-600 hover:bg-transparent flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
					aria-label="Duplicate tab"
					onclick={(e) => { e.stopPropagation(); duplicateTab(tab.id); }}
					title="Duplicate tab"
				>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"
						><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" /></svg
					>
				</button>
			</div>
		{/each}

		<!-- Add new tab button -->
		<button
			class="btn btn-sm btn-ghost ml-2 hover:bg-gray-200 hover:text-gray-700"
			onclick={addTab}
			aria-label="Add tab">+</button
		>
	</div>

	<!-- Right Side Controls -->
	<div class="flex items-center gap-2">
		<!-- Window Controls -->
		{#if globalIsTauri || import.meta.env.DEV}
			<div class="flex items-center gap-1 mr-2 select-none">
				<button
					class="w-8 h-8 flex items-center justify-center hover:bg-base-300 transition-colors border-none bg-transparent"
					aria-label="Minimize"
					title="Minimize"
					onclick={handleMinimize}
				>
					<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
						><rect y="9" width="12" height="2" rx="1" fill="currentColor" /></svg
					>
				</button>
				<button
					class="w-8 h-8 flex items-center justify-center hover:bg-base-300 transition-colors border-none bg-transparent"
					aria-label={isMaximized ? 'Restore' : 'Maximize'}
					title={isMaximized ? 'Restore' : 'Maximize'}
					onclick={handleMaximize}
				>
					{#if isMaximized}
						<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
							<rect
								x="2"
								y="2"
								width="8"
								height="8"
								rx="1"
								fill="none"
								stroke="currentColor"
								stroke-width="1.5"
							/>
							<rect
								x="1"
								y="1"
								width="8"
								height="8"
								rx="1"
								fill="none"
								stroke="currentColor"
								stroke-width="1.5"
							/>
						</svg>
					{:else}
						<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
							><rect
								x="1"
								y="1"
								width="10"
								height="10"
								rx="1"
								fill="none"
								stroke="currentColor"
								stroke-width="1.5"
							/></svg
						>
					{/if}
				</button>
				<button
					class="w-8 h-8 flex items-center justify-center hover:bg-error hover:text-error-content transition-colors border-none bg-transparent"
					aria-label="Close"
					title="Close"
					onclick={handleClose}
				>
					<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
						><line x1="2" y1="2" x2="10" y2="10" stroke="currentColor" stroke-width="1.5" /><line
							x1="10"
							y1="2"
							x2="2"
							y2="10"
							stroke="currentColor"
							stroke-width="1.5"
						/></svg
					>
				</button>
			</div>
		{:else}
			<div style="background-color: yellow; color: black; padding: 4px; margin-right: 8px;">
				NO TAURI: {globalIsTauri} | DEV: {import.meta.env.DEV}
			</div>
		{/if}
	</div>
</div>

<style>
	.tab-btn:hover {
		transform: translateY(-1px);
	}

	.tab-btn:active {
		transform: translateY(0);
	}

	/* Make tab bar draggable for window control */
	.tab-bar {
		-webkit-app-region: drag;
	}

	/* Make interactive elements non-draggable */
	.tab-bar button,
	.tab-bar input {
		-webkit-app-region: no-drag;
	}
</style>
