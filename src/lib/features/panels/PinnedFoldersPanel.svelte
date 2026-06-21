<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import {
		pinnedRaw,
		pinnedVisible,
		getOSKey,
		type StorePinnedItem
	} from '$lib/stores/pinned.store';
	import {
		initPinnedValidationListeners,
		refreshPinnedValidation
	} from '$lib/shared/pinnedValidation';
	import { invoke } from '@tauri-apps/api/core';
	import { notifyHint } from '$lib/shared/ui/notify';
	import type { PinnedListV1 } from '$lib/shared/core-types';

	// Props
	let { onFolderSelected = () => {} }: { onFolderSelected?: (detail: {
		path: string;
		name: string;
		isDirectory: boolean;
	}) => void } = $props();

	let cleanup: (() => void) | null = null;
	let isLoading = $state(true);

	// Reactive store values
	let visibleItems = $derived($pinnedVisible);

	onMount(async () => {
		console.log('[PinnedFoldersPanel] Initializing...');

		try {
			// Load pinned list from backend
			const osKey = getOSKey();
			console.log('[PinnedFoldersPanel] Loading pinned list for OS:', osKey);

			const pinnedList = await invoke<PinnedListV1>('load_pinned_list', { osKey });
			console.log('[PinnedFoldersPanel] Loaded pinned list:', pinnedList);

			if (pinnedList && Array.isArray(pinnedList.items)) {
				pinnedRaw.set(pinnedList.items);
			}

			// Initialize validation listeners
			cleanup = initPinnedValidationListeners();

			// Run initial validation
			await refreshPinnedValidation();
		} catch (error) {
			console.error('[PinnedFoldersPanel] Error loading pinned list:', error);
			notifyHint({ messageKey: 'pinned.panel.load_failed' });
		} finally {
			isLoading = false;
		}
	});

	onDestroy(() => {
		cleanup?.();
	});

	function handlePinnedClick(item: StorePinnedItem) {
		console.log('[PinnedFoldersPanel] Pinned item clicked:', item);

		// Check if path has issues
		if (item._missingPath) {
			notifyHint({ messageKey: 'pinned.panel.path_not_found' });
			return;
		}

		if (item._inaccessible) {
			notifyHint({ messageKey: 'pinned.panel.cannot_access' });
			return;
		}

		// Navigate to the pinned folder
		onFolderSelected({
			path: item.path,
			name: item.name,
			isDirectory: true
		});
	}

	function getIconClass(icon: string): string {
		// Map icon names to CSS classes or return a default
		const iconMap: Record<string, string> = {
			desktop: '🖥️',
			documents: '📄',
			downloads: '⬇️',
			music: '🎵',
			pictures: '🖼️',
			videos: '🎬',
			folder: '📁'
		};
		return iconMap[icon] || '📁';
	}
</script>

<div class="h-full flex flex-col bg-base-100">
	<!-- Header -->
	<div class="flex items-center justify-between p-2 border-b border-base-300">
		<h3 class="text-sm font-medium">Pinned</h3>
		<button class="btn btn-ghost btn-xs" title="Manage pinned list"> ⚙️ </button>
	</div>

	<!-- Content -->
	<div class="flex-1 overflow-y-auto">
		{#if isLoading}
			<div class="flex items-center justify-center h-16">
				<span class="loading loading-spinner loading-sm"></span>
				<span class="ml-2 text-sm">Loading...</span>
			</div>
		{:else if visibleItems.length === 0}
			<div class="p-4 text-center text-sm text-base-content/60">No pinned folders</div>
		{:else}
			<ul class="menu menu-sm px-2">
				{#each visibleItems as item (item.id)}
					<li class="mb-1">
						<button
							class="flex items-center gap-2 p-2 w-full text-left hover:bg-base-200 rounded
                     {item._pendingRemoval ? 'opacity-60' : ''}
                     {item._missingPath ? 'text-error' : ''}
                     {item._inaccessible && !item._missingPath ? 'text-warning' : ''}"
							onclick={() => handlePinnedClick(item)}
							title={item._missingPath
								? 'Missing path'
								: item._inaccessible
									? item._lastError || 'No access'
									: item.path}
						>
							<span class="text-base">{getIconClass(item.icon)}</span>
							<span class="truncate flex-1">{item.name}</span>

							{#if item._missingPath}
								<span class="badge badge-error badge-xs">Missing</span>
							{:else if item._inaccessible}
								<span class="badge badge-warning badge-xs">No access</span>
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</div>
