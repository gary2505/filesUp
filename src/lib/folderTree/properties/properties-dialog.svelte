<!--
  src/lib/folderTree/properties/properties-dialog.svelte - File/Folder Properties Modal Dialog
  
  Used by: src/lib/P2/FolderTreePanel.svelte (via showPropertiesDialog function)
  
  Purpose: Draggable modal dialog displaying file/folder properties with recursive size calculation.
    Shows metadata (size, dates, attributes) for files and folders. For folders, initiates background
    recursive scanning via folderPropertiesStore with cache-first strategy using folderStatsCache.
  
  Trigger: User clicks size column in details view, right-click context menu "Properties", or TreeRowDets
    dispatches 'openProperties' event. Opens when `visible` prop becomes true with path/name/isDirectory.
  
  Event Flow:
    1. Parent sets visible=true with path/name/isDirectory props
    2. loadProperties() checks cache first (getCached), shows cached data if available
    3. For folders without cache: calls openFolderProperties() to start background scan
    4. folderPropertiesStore emits progress events, updates displayedFolderStats on completion
    5. User can click "🔄 Recalculate" to force rescan (forceRescan with cache bypass)
    6. Draggable via mouse (handleMouseDown/Move/Up) with position state (dialogX/dialogY)
    7. Close via X button, Escape key, or backdrop click - dispatches 'close' event to parent
  
  Functions:
    - loadProperties(forceRescanFlag): Load file/folder metadata, check cache, start scan if needed
    - forceRescan(): Bypass cache and reload properties (user-triggered recalculation)
    - close(): Close dialog, cancel active scans, restore focus, dispatch 'close' event
    - handleApply(): Apply attribute changes (readonly/hidden) - TODO: implement Tauri command
    - handleCancel(): Alias for close()
    - handleCancelScan(): Cancel ongoing folder scan via cancelFolderPropertiesScan()
    - handleRefreshFolderTree(): Dispatch filesup:refresh-folders event to update parent folder
    - handleMouseDown/Move/Up(): Drag dialog functionality with position tracking
    - handleDialogKeydown(): Keyboard navigation (Escape to close, Tab focus trap)
    - formatBytes/formatBytesLong/formatDate(): Formatting utilities for display
    - getIcon(): Return emoji icon based on file extension
  
  Summary: Draggable properties dialog with cache-first folder size calculation, metadata display, and attribute editing for files/folders in P2 details view.
-->
<script lang="ts">
	import { invoke } from '@tauri-apps/api/core';
	import { onMount, onDestroy, tick } from 'svelte';
	import { llog } from '$lib/system/logging/llog';
	import {
		folderPropertiesStore,
		openFolderProperties,
		closeFolderProperties,
		cancelFolderPropertiesScan,
		showCachedFolderProperties,
		restartFolderScanInPlace
	} from '$lib/folderTree/properties/folder-properties-store';
	import { getCached, setCached } from '$lib/folderTree/properties/folder-stats-cache';
	import type { FolderStats } from '$lib/folderTree/properties/folder-scan-service';
	import { renameFolder, renameItem } from '$lib/services/file-ops.service';

	let { visible = $bindable(false), path = '', name = '', isDirectory = false, onclose = undefined as (() => void) | undefined }: { visible: boolean; path: string; name: string; isDirectory: boolean; onclose?: () => void } = $props();

	interface FileStats {
		size: number;
		created: number | null;
		modified: number | null;
		accessed: number | null;
		isReadonly: boolean;
		isHidden: boolean;
		isSystem: boolean;
	}

	let fileStats: FileStats | null = $state(null);
	let loading = $state(false);
	let error: string | null = $state(null);
	let showMoreData = $state(false);
	let isWindows = $state(false);

	// Editable attributes
	let editableReadonly = $state(false);
	let editableHidden = $state(false);
	let hasChanges = $state(false);
	let scanStartTime = $state(0);
	let scanDuration = $state(0);

	// Name editing
	let isEditingName = $state(false);
	let editedName = $state('');
	let renameError = $state('');

	// Cache status
	let cacheStatus: 'none' | 'cached' | 'scanning' | 'current' | 'completed' = $state('none');
	let cachedFolderStats: FolderStats | null = $state(null);

	// Displayed stats (final cached result, not live updates)
	let displayedFolderStats: FolderStats | null = $state(null);

	// Folder not found state
	let folderNotFound = $state(false);

	// Draggable state
	let isDragging = $state(false);
	let dragStartX = $state(0);
	let dragStartY = $state(0);
	let dialogX = $state(0);
	let dialogY = $state(0);
	let initialX = $state(0);
	let initialY = $state(0);

	// Focus management
	let dialogElement: HTMLDivElement | null = $state(null);
	let lastFocusedElement: HTMLElement | null = $state(null);

	// Track which path we already loaded for this open dialog
	let lastLoadedPath: string | null = $state(null);

	$effect(() => { if (visible && path && lastLoadedPath !== path) {
		console.log('[Properties] 🔵 Reactive block: visible && path changed', {
			visible,
			path,
			lastLoadedPath
		});
		lastLoadedPath = path;
		loadProperties();
		// Reset name editing state when dialog opens for a new path
		editedName = name;
		isEditingName = false;
	} });

	$effect(() => { if (!visible) {
		lastLoadedPath = null;
	} });

	let folderScanActive = $derived(
		isDirectory && $folderPropertiesStore.visible && $folderPropertiesStore.path === path);
	let folderLoading = $derived(folderScanActive && $folderPropertiesStore.loading);
	let folderError = $derived(folderScanActive ? $folderPropertiesStore.error : null);

	// Update displayed stats only when scan completes (no live updates)
	// 1) If scan just finished successfully, persist to cache
	// 🔥 FIX: Don't require folderScanActive (which needs visible=true).
	// Check the store's path matches our path, and scan completed successfully.
	// This ensures cache is written even if dialog closes quickly after scan completes.
	$effect(() => { if (
		isDirectory &&
		$folderPropertiesStore.path === path && // 🔥 Check path match directly
		$folderPropertiesStore.done &&
		!$folderPropertiesStore.cancelled &&
		!$folderPropertiesStore.error
	) {
		const stats = $folderPropertiesStore.stats;

		if (stats) {
			const statsChanged =
				!cachedFolderStats ||
				cachedFolderStats.size_bytes !== stats.size_bytes ||
				cachedFolderStats.file_count !== stats.file_count ||
				cachedFolderStats.folder_count !== stats.folder_count;

			if (statsChanged) {
				// ✅ Persist latest stats into FolderStatsCache
				const mtime = fileStats?.modified ?? 0;

				console.log('[Properties] 💾 WRITING TO CACHE:', {
					path,
					prevStats: cachedFolderStats,
					newStats: stats,
					mtime,
					delta: {
						files: stats.file_count - (cachedFolderStats?.file_count ?? 0),
						folders: stats.folder_count - (cachedFolderStats?.folder_count ?? 0),
						bytes: stats.size_bytes - (cachedFolderStats?.size_bytes ?? 0)
					}
				});

				setCached(path, stats, mtime);

				// ✅ Update local view
				displayedFolderStats = stats;
				cachedFolderStats = stats;
			}

			// ⚡ Always show "Completed" for 2 seconds after scan finishes (even if stats unchanged)
			if (cacheStatus === 'scanning') {
				cacheStatus = 'completed';
				setTimeout(() => {
					if (cacheStatus === 'completed') {
						cacheStatus = 'current';
					}
				}, 2000);
			} else {
				cacheStatus = 'current';
			}
			// Don't set loading = false here - it causes dialog to jump/reload
		}
	} });

	// 2) When there is no active scan, restore from cache if present (only if we don't already have data)
	$effect(() => { if (
		isDirectory &&
		!folderScanActive &&
		!folderLoading &&
		!folderError &&
		!displayedFolderStats
	) {
		const cached = getCached(path);
		if (cached) {
			displayedFolderStats = cached.stats;
			cachedFolderStats = cached.stats;
			if (cacheStatus === 'none') {
				cacheStatus = 'cached';
			}
		}
	} });

	// ✅ Detect when folder doesn't exist from scan error
	$effect(() => { if (folderError) {
		const errMsg = folderError.toLowerCase();
		if (
			errMsg.includes('not found') ||
			errMsg.includes('does not exist') ||
			errMsg.includes('no such file')
		) {
			folderNotFound = true;
			error = `The folder "${name}" is no longer at this location.`;
		}
	} });

	// Track changes for Apply button
	$effect(() => { if (fileStats) {
		hasChanges = editableReadonly !== fileStats.isReadonly || editableHidden !== fileStats.isHidden;
	} });

	// Monitor scan completion for performance logging ONLY (status handled by reactive block above)
	$effect(() => { if (folderScanActive && !folderLoading && scanStartTime > 0 && displayedFolderStats) {
		scanDuration = Date.now() - scanStartTime;
		console.log(`[Properties] ⏱️ Folder scan completed in ${scanDuration}ms`, {
			path,
			files: displayedFolderStats.file_count,
			folders: displayedFolderStats.folder_count,
			size: displayedFolderStats.size_bytes
		});

		// ⚡ Don't set cacheStatus here - it's handled by the reactive block above (lines 170-178)
		// which shows "✓ Completed" for 2 seconds before switching to checkmark
		scanStartTime = 0; // Reset
	} });

	onMount(() => {
		document.addEventListener('mousemove', handleMouseMove);
		document.addEventListener('mouseup', handleMouseUp);

		// Detect Windows
		if (typeof navigator !== 'undefined') {
			isWindows = navigator.userAgent.toLowerCase().includes('win');
		}

		return () => {
			console.log('[Properties] 🔴 Component cleanup function called');
			document.removeEventListener('mousemove', handleMouseMove);
			document.removeEventListener('mouseup', handleMouseUp);
		};
	});

	onDestroy(() => {
		// Verbose destroy log removed
		// Cancel any ongoing scan when dialog is destroyed
		if (isDirectory && $folderPropertiesStore.visible) {
			closeFolderProperties();
		}
	});

	async function loadProperties(forceRescanFlag = false) {
		if (loading && !forceRescanFlag) {
			console.log('[Properties] ⏭️ loadProperties skipped - already loading');
			return;
		}

		loading = true;
		error = null;
		// Don't reset fileStats - preserve dates for directories
		showMoreData = false;
		hasChanges = false;
		scanDuration = 0;
		// Don't reset stats - reactive blocks will update when ready (prevents jump)
		folderNotFound = false; // Reset on load

		if (isDirectory) {
			// Check cache first (unless force rescan) BEFORE starting any scan
			if (!forceRescanFlag) {
				const cached = getCached(path);
				if (cached) {
					console.log('[Properties] 📦 Using cached data (no scan started)');

					// Show cached data immediately
					cachedFolderStats = cached.stats;
					displayedFolderStats = cached.stats;
					loading = false;
					cacheStatus = 'cached';

					// Get folder metadata for mtime check
					try {
						const result = await invoke<FileStats>('get_file_properties', { path });
						fileStats = result;
						editableReadonly = result.isReadonly;
						editableHidden = result.isHidden;

						console.log('[Properties] 📅 Folder metadata loaded (cached path):', {
							path,
							created: result.created,
							modified: result.modified,
							accessed: result.accessed,
							hasCreated: !!result.created,
							hasModified: !!result.modified,
							hasAccessed: !!result.accessed
						});

						const folderMtime = result.modified;
						if (folderMtime && cached.mtime && folderMtime === cached.mtime) {
							console.log('[Properties] ✅ Cache is fresh (mtime match)');
							cacheStatus = 'current';
						}
					} catch (err: any) {
						console.error('[Properties] Failed to load folder metadata:', err);
					}

					return; // Exit early - don't start scan
				}
			}

			// Force rescan OR no cache found - start scan
			if (forceRescanFlag) {
				console.log('[Properties] 🔄 Force rescan requested');
			} else {
				console.log('[Properties] ❌ No cache found');
			}

			// Get folder metadata (always load to show dates)
			let folderMtime: number | null = null;
			try {
				const result = await invoke<FileStats>('get_file_properties', { path });
				fileStats = result; // Always set fileStats to show dates block
				editableReadonly = result.isReadonly;
				editableHidden = result.isHidden;
				folderMtime = result.modified;
				loading = false; // ✅ Metadata loaded, can show dates even if folder scan is pending
				console.log('[Properties] 📅 Loaded folder metadata with dates:', {
					path,
					created: result.created,
					modified: result.modified,
					accessed: result.accessed,
					hasCreated: !!result.created,
					hasModified: !!result.modified,
					hasAccessed: !!result.accessed,
					isWindows
				});
			} catch (err: any) {
				console.error('[Properties] ❌ Failed to load folder metadata:', err, { path });

				const errMsg = err?.message || String(err || '');
				if (
					errMsg.includes('not found') ||
					errMsg.includes('does not exist') ||
					errMsg.includes('No such file')
				) {
					folderNotFound = true;
					error = `The folder "${name}" is no longer at this location.`;
					loading = false;
					return;
				}
			}

			// Start scan
			cacheStatus = 'scanning';
			scanStartTime = Date.now();
			console.log('[Properties] 🚀 Starting folder scan:', path);
			await openFolderProperties(path);
		} else {
			// Regular file properties
			try {
				const result = await invoke<FileStats>('get_file_properties', { path });
				fileStats = result;
				editableReadonly = result.isReadonly;
				editableHidden = result.isHidden;
				console.log('[Properties] 📄 Loaded file metadata:', {
					path,
					size: result.size,
					created: result.created,
					modified: result.modified,
					accessed: result.accessed,
					hasCreated: !!result.created,
					hasModified: !!result.modified,
					hasAccessed: !!result.accessed,
					isWindows
				});
			} catch (err: any) {
				console.error('[Properties] ❌ Failed to load file metadata:', err, { path });
				error = err?.message || 'Failed to load properties';
			} finally {
				loading = false;
			}
		}
	}

	function close() {
		console.log('[Properties] 🚪 Closing dialog');
		if (isDirectory && $folderPropertiesStore.visible) {
			console.log('[Properties] 🛑 Cancelling folder scan');
			closeFolderProperties();
		}
		visible = false;
		onclose?.();

		// Restore focus to whatever had it before dialog opened
		if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
			lastFocusedElement.focus();
		}
	}

	function startEditName() {
		isEditingName = true;
		editedName = name;
		renameError = ''; // Clear previous error
		// Focus input and select all text after DOM update
		setTimeout(() => {
			const input = dialogElement?.querySelector('input[type="text"]') as HTMLInputElement;
			if (input) {
				input.focus();
				input.select(); // Select all text for easy replacement
			}
		}, 0);
	}

	function cancelEditName() {
		isEditingName = false;
		editedName = name;
		renameError = '';
	}

	function handleNameKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			submitRename();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			cancelEditName();
		}
	}

	async function submitRename() {
		const newNameRaw = editedName.trim();

		// No change -> just close edit mode
		if (!newNameRaw || newNameRaw === name) {
			isEditingName = false;
			editedName = name;
			return;
		}

		// Parent folder path
		const segments = path.split(/[\\/]/);
		const parentPath = segments
			.slice(0, -1)
			.join(segments.some((s) => s.includes('/')) ? '/' : '\\');
		const separator = path.includes('\\') ? '\\' : '/';
		const destinationPath = parentPath ? `${parentPath}${separator}${newNameRaw}` : newNameRaw;

		// 1) Check for duplicate (skip if case-only change on same path)
		if (path !== destinationPath) {
			try {
				const exists = await invoke<boolean>('path_exists', { path: destinationPath });
				if (exists) {
					renameError =
						'A file or folder with this name already exists in this location. Please use a different name.';
					return;
				}
			} catch (err) { 
				console.warn(
					'[Properties] Could not check if destination exists, proceeding with rename',
					err
				);
			}
		}

		// 2) Perform rename using appropriate service method
		try {
			const result = isDirectory
				? await renameFolder(path, newNameRaw, { validateName: true })
				: await renameItem(path, newNameRaw, { validateName: true });

			if (!result?.success) {
				renameError =
					result?.message ||
					'Rename failed. The name may contain invalid characters or be reserved by the system.';
				return;
			}

			// Update local state with new path from result
			const newPath = result.new_path || destinationPath;
			const oldPath = path;
			path = newPath;
			name = newNameRaw;
			editedName = newNameRaw;
			isEditingName = false;

			console.log('[Properties] ✅ Renamed successfully:', {
				oldPath,
				newPath,
				newName: newNameRaw
			});

			// Dispatch efficient rename event (updates tree without reload)
			if (typeof window !== 'undefined') {
				window.dispatchEvent(
					new CustomEvent('filesup:item-renamed', {
						detail: { oldPath, newPath, newName: newNameRaw, isDirectory }
					})
				);
			}
		} catch (err: any) {
			console.error('[Properties] Failed to rename:', err);
			renameError = err?.message || 'Rename failed. Please try again.';
		}
	}

	function handleCancel() {
		close();
	}

	async function handleApply() {
		if (!hasChanges || !fileStats) return;

		console.log('[Properties] 💾 Applying changes:', {
			path,
			readonly: editableReadonly,
			hidden: editableHidden
		});

		// TODO: Implement set_file_attributes Tauri command
		// await invoke('set_file_attributes', { path, readonly: editableReadonly, hidden: editableHidden });

		// Update fileStats to reflect changes
		fileStats.isReadonly = editableReadonly;
		fileStats.isHidden = editableHidden;
		hasChanges = false;
	}

	function formatBytes(bytes: number): string {
		if (bytes === 0) return '0 B';
		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	function formatBytesLong(bytes: number): string {
		return bytes.toLocaleString() + ' bytes';
	}

	function formatDate(timestamp: number | null, long: boolean = false): string {
		if (!timestamp) return '—';
		const date = new Date(timestamp);

		if (long) {
			// Saturday, October 14, 2021, 3:40:14 PM
			return date.toLocaleString(undefined, {
				weekday: 'long',
				year: 'numeric',
				month: 'long',
				day: 'numeric',
				hour: 'numeric',
				minute: '2-digit',
				second: '2-digit',
				hour12: true
			});
		} else {
			// Nov 18, 2025  11:45 AM
			return date.toLocaleString(undefined, {
				year: 'numeric',
				month: 'short',
				day: 'numeric',
				hour: 'numeric',
				minute: '2-digit',
				hour12: true
			});
		}
	}

	function getIcon(): string {
		if (isDirectory) return '📁';
		const ext = name.split('.').pop()?.toLowerCase();
		switch (ext) {
			case 'jpg':
			case 'jpeg':
			case 'png':
			case 'gif':
			case 'webp':
				return '🖼️';
			case 'mp4':
			case 'avi':
			case 'mkv':
			case 'mov':
				return '🎬';
			case 'mp3':
			case 'wav':
			case 'flac':
				return '🎵';
			case 'pdf':
				return '📄';
			case 'zip':
			case 'rar':
			case '7z':
				return '📦';
			case 'exe':
				return '⚙️';
			case 'txt':
				return '📝';
			default:
				return '📄';
		}
	}

	function handleDialogKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.stopPropagation();
			event.preventDefault();
			close();
			return;
		}

		if (event.key === 'Tab' && dialogElement) {
			// Simple focus trap
			const focusableSelectors = [
				'button',
				'[href]',
				'input',
				'select',
				'textarea',
				'[tabindex]:not([tabindex="-1"])'
			].join(',');

			const focusable = Array.from(
				dialogElement.querySelectorAll<HTMLElement>(focusableSelectors)
			).filter((el) => !el.hasAttribute('disabled') && !el.getAttribute('aria-hidden'));

			if (focusable.length === 0) return;

			const first = focusable[0];
			const last = focusable[focusable.length - 1];

			const current = document.activeElement as HTMLElement | null;

			if (!event.shiftKey) {
				// Tab forward
				if (current === last) {
					event.preventDefault();
					first.focus();
				}
			} else {
				// Shift+Tab backward
				if (current === first || current === dialogElement) {
					event.preventDefault();
					last.focus();
				}
			}
		}
	}

	// Auto-focus dialog when it opens
	$effect(() => { if (visible && dialogElement) {
		// Remember where focus was
		lastFocusedElement = document.activeElement as HTMLElement | null;
		// Move focus into dialog for accessibility
		dialogElement.focus();
	} });

	// Dragging handlers
	function handleMouseDown(event: MouseEvent) {
		if ((event.target as HTMLElement).closest('.dialog-header')) {
			isDragging = true;
			dragStartX = event.clientX;
			dragStartY = event.clientY;
			initialX = dialogX;
			initialY = dialogY;
			event.preventDefault();
		}
	}

	function handleMouseMove(event: MouseEvent) {
		if (!isDragging) return;

		const deltaX = event.clientX - dragStartX;
		const deltaY = event.clientY - dragStartY;

		dialogX = initialX + deltaX;
		dialogY = initialY + deltaY;
	}

	function handleMouseUp() {
		isDragging = false;
	}

	function toggleMoreData() {
		showMoreData = !showMoreData;
	}

	async function handleCancelScan() {
		await cancelFolderPropertiesScan();
	}

	async function forceRescan() {
		if (!isDirectory) return;
		if (folderLoading) return; // ⚡ Prevent double-click

		console.log('[Properties] 🔄 Recalculate button clicked for:', path);

		// ⚡ Set visual state BEFORE starting scan to prevent race conditions
		cacheStatus = 'scanning';
		scanStartTime = Date.now();

		// ⚡ Keep current cachedFolderStats visible during rescan (no UI jump)
		// The store will reset its stats, but we display cachedFolderStats which stays

		// Restart scan in-place, no dialog reopen/mount
		await restartFolderScanInPlace(path);
	}

	function handleRefreshFolderTree() {
		console.log('[Properties] 🔄 Refreshing folder tree');

		// Get parent folder path
		const parentPath = path.split(/[\\/]/).slice(0, -1).join('\\');

		// Dispatch event to refresh folder tree
		if (typeof window !== 'undefined') {
			window.dispatchEvent(
				new CustomEvent('filesup:refresh-folders', {
					detail: { folders: [parentPath] }
				})
			);
		}

		// Close dialog
		close();
	}
</script>

{#if visible}
	<!-- Backdrop to close on outside click -->
	<button
		class="fixed inset-0 z-[72] bg-transparent border-0 p-0 cursor-default"
		onclick={close}
		aria-label="Close dialog"
		type="button"
	></button>

	<!-- Modal draggable dialog -->
	<div
		bind:this={dialogElement}
		class="properties-popup bg-base-100 shadow-2xl max-w-md w-full"
		style="transform: translate(calc(-50% + {dialogX}px), calc(-50% + {dialogY}px)); cursor: {isDragging
			? 'grabbing'
			: 'default'}; min-height: 400px;"
		role="dialog"
		aria-modal="true"
		aria-labelledby="properties-title"
		tabindex="-1"
		onkeydown={handleDialogKeydown}
	>
		<!-- Header (draggable area) -->
		<div class="dialog-header flex items-center gap-3 mb-4 pb-3 border-b border-base-300 w-full">
			<!-- Drag handle (mouse only, not a button) -->
			<div
				class="flex items-center gap-3 flex-1 min-w-0 cursor-grab select-none"
				onmousedown={handleMouseDown}
				aria-label="Drag to move dialog"
				role="presentation"
			>
				<span class="text-4xl">{getIcon()}</span>
				<h3 id="properties-title" class="font-semibold text-lg truncate">
					{name}
				</h3>
			</div>

			<!-- Real close button -->
			<button
				class="btn btn-ghost btn-sm btn-circle"
				onclick={close}
				aria-label="Close"
				type="button"
			>
				✕
			</button>
		</div>

		<!-- Content -->
		<div class="space-y-2">
			{#if loading && !isDirectory}
				<div class="flex items-center justify-center py-8">
					<span class="loading loading-spinner loading-md"></span>
					<span class="ml-3 text-sm text-base-content/60">Loading properties...</span>
				</div>
			{:else if error}
				<div class="alert {folderNotFound ? 'alert-warning' : 'alert-error'}">
					<span>{folderNotFound ? '📁' : '⚠️'} {error}</span>
				</div>
			{:else}
				<!-- Compact layout -->
				<div class="space-y-1 text-sm select-text">
					<!-- Name -->
					<div class="flex flex-col gap-1">
						<div class="flex gap-2 items-center">
							<span class="font-semibold min-w-[80px]">Name:</span>

							{#if isEditingName}
								<input
									class="input input-xs input-bordered flex-1"
									bind:value={editedName}
									onkeydown={handleNameKeydown}
									oninput={() => (renameError = '')}
								/>

								<button class="btn btn-xs btn-primary ml-2" type="button" onclick={submitRename}>
									OK
								</button>

								<button class="btn btn-xs btn-ghost ml-1" type="button" onclick={cancelEditName}>
									Cancel
								</button>
							{:else}
								<span class="flex-1 select-text break-all">{name}</span>

								<button class="btn btn-xs btn-ghost ml-2" type="button" onclick={startEditName}>
									Edit
								</button>
							{/if}
						</div>

						<!-- Error message -->
						{#if renameError}
							<div
								class="ml-[88px] text-xs text-error bg-error/10 p-2 rounded flex items-start gap-2"
							>
								<svg
									xmlns="http://www.w3.org/2000/svg"
									class="h-4 w-4 shrink-0 mt-0.5"
									viewBox="0 0 20 20"
									fill="currentColor"
								>
									<path
										fill-rule="evenodd"
										d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z"
										clip-rule="evenodd"
									/>
								</svg>
								<span>{renameError}</span>
							</div>
						{/if}
					</div>

					<!-- Type -->
					<div class="flex gap-2">
						<span class="font-semibold min-w-[80px]">Type:</span>
						<span class="select-text"
							>{isDirectory ? 'File Folder' : name.split('.').pop()?.toUpperCase() || 'File'}</span
						>
					</div>

					<!-- Location -->
					<div class="flex gap-2">
						<span class="font-semibold min-w-[80px]">Location:</span>
						<span class="break-all flex-1 select-text"
							>{path.split(/[\\/]/).slice(0, -1).join('/')}</span
						>
					</div>

					<!-- Contains (for folders) -->
					{#if isDirectory}
						<div class="flex gap-2 items-center">
							<span class="font-semibold min-w-[80px]">Contains:</span>
							{#if cachedFolderStats}
								<span class="select-text">
									{cachedFolderStats.file_count}
									{cachedFolderStats.file_count === 1 ? 'File' : 'Files'},
									{cachedFolderStats.folder_count}
									{cachedFolderStats.folder_count === 1 ? 'Folder' : 'Folders'}
								</span>
								<button
									class="btn btn-ghost btn-xs opacity-60 hover:opacity-100"
									onclick={forceRescan}
									disabled={folderLoading}
									title="Recalculate folder size (ignoring cache)"
								>
									🔄
								</button>
								{#if cacheStatus === 'cached'}
									<span class="badge badge-xs badge-ghost opacity-60">Cached</span>
								{:else if cacheStatus === 'scanning'}
									<span class="loading loading-spinner loading-xs opacity-60"></span>
								{:else if cacheStatus === 'completed'}
									<span class="text-success text-xs">✓ Completed</span>
								{:else if cacheStatus === 'current'}
									<span class="text-success text-xs opacity-60">✓</span>
								{/if}
							{:else if folderLoading}
								<span class="text-base-content/60">
									<span class="loading loading-spinner loading-xs mr-1"></span>
									Calculating...
								</span>
							{:else}
								<span>—</span>
							{/if}
						</div>
					{/if}

					<!-- Size -->
					<div class="flex gap-2 items-center">
						<span class="font-semibold min-w-[80px]">Size:</span>
						{#if isDirectory && cachedFolderStats}
							<span class="select-text">{formatBytes(cachedFolderStats.size_bytes)}</span>
						{:else if fileStats}
							<span class="select-text">{formatBytes(fileStats.size)}</span>
						{:else}
							<span>—</span>
						{/if}

						<!-- Button for more data -->
						<button
							class="btn btn-ghost btn-xs"
							aria-label="More data"
							title="More data"
							onclick={toggleMoreData}
							type="button"
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								class="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
							>
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									stroke-width="2"
									d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z"
								/>
							</svg>
						</button>
					</div>

					<!-- Expanded size details -->
					{#if showMoreData}
						<div
							class="ml-[88px] space-y-1 text-xs text-base-content/70 bg-base-200 p-2 rounded select-text"
						>
							{#if isDirectory && cachedFolderStats}
								<div>Size: {formatBytesLong(cachedFolderStats.size_bytes)}</div>
								<div>Size on disk: {formatBytesLong(cachedFolderStats.size_on_disk_bytes)}</div>
								{#if cachedFolderStats.max_depth > 0}
									<div>
										Max depth: {cachedFolderStats.max_depth} level{cachedFolderStats.max_depth !== 1
											? 's'
											: ''}
									</div>
								{/if}
							{:else if fileStats}
								<div>Size: {formatBytesLong(fileStats.size)}</div>
							{/if}
						</div>
					{/if}
				</div>

				<div class="divider my-3"></div>

				<!-- Dates (always visible) -->
				<div class="space-y-2 text-sm select-text">
					<div>
						<div class="font-semibold mb-1">Created:</div>
						<div class="text-xs text-base-content/80 select-text">
							{#if fileStats?.created}
								{formatDate(fileStats.created, true)}
							{:else}
								—
							{/if}
						</div>
					</div>

					<div>
						<div class="font-semibold mb-1">Modified:</div>
						<div class="text-xs text-base-content/80 select-text">
							{#if fileStats?.modified}
								{formatDate(fileStats.modified, true)}
							{:else}
								—
							{/if}
						</div>
					</div>

					{#if isWindows}
						<div>
							<div class="font-semibold mb-1">Accessed:</div>
							<div class="text-xs text-base-content/80 select-text">
								{#if fileStats?.accessed}
									{formatDate(fileStats.accessed, true)}
								{:else}
									—
								{/if}
							</div>
						</div>
					{/if}
				</div>

				<div class="divider my-3"></div>

				<!-- Attributes -->
				<div>
					<div class="font-semibold text-sm mb-2">Attributes:</div>
					<div class="space-y-1">
						<!-- Read-only: ONLY for files (not folders), all OS -->
						{#if !isDirectory}
							<label class="flex items-center gap-2 cursor-pointer">
								<input
									type="checkbox"
									bind:checked={editableReadonly}
									class="checkbox checkbox-sm"
								/>
								<span class="text-sm">Read-only</span>
							</label>
						{/if}

						<!-- Hidden: for both files and folders -->
						<label class="flex items-center gap-2 cursor-pointer">
							<input type="checkbox" bind:checked={editableHidden} class="checkbox checkbox-sm" />
							<span class="text-sm">Hidden</span>
						</label>

						<!-- System: read-only display if present -->
						{#if fileStats?.isSystem}
							<label class="flex items-center gap-2 cursor-pointer opacity-60">
								<input type="checkbox" checked={true} disabled class="checkbox checkbox-sm" />
								<span class="text-sm">System</span>
							</label>
						{/if}
					</div>
				</div>

				{#if folderError && !folderNotFound}
					<div class="alert alert-warning text-xs mt-2">
						<span>⚠️ {folderError}</span>
					</div>
				{/if}
			{/if}
		</div>

		<!-- Footer -->
		<div class="modal-action mt-6 flex justify-end gap-2">
			{#if folderNotFound}
				<!-- Show Refresh button when folder doesn't exist -->
				<button class="btn btn-primary btn-sm" onclick={handleRefreshFolderTree}>
					🔄 Refresh Folder Tree
				</button>
			{:else}
				<!-- Normal action buttons -->
				<button class="btn btn-sm" onclick={handleCancel}>Cancel</button>
				<button class="btn btn-sm" onclick={handleApply} disabled={!hasChanges}> Apply </button>
				<button class="btn btn-primary btn-sm" onclick={close}>OK</button>
			{/if}
		</div>
	</div>
{/if}

<style>
	.properties-popup {
		position: fixed;
		top: 50%;
		left: 50%;
		max-height: 90vh;
		overflow-y: auto;
		border-radius: 0.75rem;
		border: 1px solid oklch(var(--bc) / 0.2);
		padding: 1.5rem;
		z-index: 80; /* Modal dialog - 70-84 range */
		user-select: none;
	}

	.dialog-header {
		user-select: none;
		cursor: grab;
	}

	.dialog-header:active {
		cursor: grabbing !important;
	}
</style>
