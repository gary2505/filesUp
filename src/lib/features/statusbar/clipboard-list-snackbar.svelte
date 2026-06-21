<!--
====================================================================
FILE: src/lib/features/statusbar/clipboard-list-snackbar.svelte
PURPOSE: Draggable snackbar showing clipboard items list with clear option
TRIGGER: Global store (clipboardListSnackbarStore) - mounted in Tab1Layout
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import {
		globalClipboard,
		clearClipboard,
		removeClipboardItem
	} from '$lib/features/clipboard/clipboard.store';
	import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';
	import {
		folderStatsVersion,
		requestMultipleFolderStats
	} from '$lib/folderTree/properties/folder-stats-store';
	import { fade, fly } from 'svelte/transition';
	import { clipboardListSnackbarStore, closeClipboardListSnackbar } from './clipboard-list-snackbar.store';

	let visible = $derived($clipboardListSnackbarStore.visible);

	let snackbarEl: HTMLElement | null = $state(null);
	let isDragging = $state(false);
	let dragOffset = $state({ x: 0, y: 0 });
	let position = $state({ x: 100, y: 100 });

	// Extract filename from path
	function basename(path: string): string {
		return path.split(/[/\\]/).pop() || path;
	}

	// Format bytes to human readable size
	function formatSize(bytes: number | undefined): string {
		if (!bytes || bytes <= 0) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
		return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
	}

	// Format number with thousands separator
	function formatCount(n: number): string {
		return n.toLocaleString();
	}

	// Get folder stats (file/folder count) from cache (reactive via $folderStatsVersion)
	function getItemStats(
		path: string
	): { files: number; folders: number; totalSize: number } | null {
		// Reference $folderStatsVersion to trigger reactivity when stats update
		const _v = $folderStatsVersion;
		const cached = getFolderStatsCached(path);
		if (cached?.stats) {
			return {
				files: cached.stats.file_count,
				folders: cached.stats.folder_count,
				totalSize: cached.stats.size_bytes
			};
		}
		return null;
	}

	// Handle ESC key
	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && visible) {
			e.preventDefault();
			close();
		}
	}

	// Handle outside click (use mousedown to catch before tree panels consume event)
	function handleOutsideClick(e: MouseEvent) {
		if (visible && snackbarEl && !snackbarEl.contains(e.target as Node)) {
			close();
		}
	}

	function close() {
		closeClipboardListSnackbar();
	}

	// 🔍 SEARCH: "clipboard focus restore dispatch" | "filesup:clipboard-focus-restore"
	// CRITICAL for next agent:
	// 1) Removing/clearing clipboard items from this floating snackbar must hand keyboard focus back to the active file panel.
	// 2) The snackbar itself has interactive buttons, so focus otherwise stays on the snackbar/button and Ctrl+C no longer reaches panel shortcuts.
	// 3) Fire on the next frame after the clipboard mutation/close so DOM teardown finishes before panels re-focus themselves.
	function dispatchClipboardFocusRestore() {
		if (typeof window === 'undefined') return;
		window.dispatchEvent(new CustomEvent('filesup:clipboard-focus-restore'));
	}

	async function handleClear() {
		await clearClipboard();
		close();
		requestAnimationFrame(dispatchClipboardFocusRestore);
	}

	async function handleRemoveItem(path: string) {
		await removeClipboardItem(path);
		// Close if clipboard becomes empty
		if ($globalClipboard.items.length === 0) {
			close();
		}
		requestAnimationFrame(dispatchClipboardFocusRestore);
	}

	// Drag handlers
	function startDrag(e: MouseEvent) {
		if ((e.target as HTMLElement).closest('.action-btn')) return;
		isDragging = true;
		dragOffset = {
			x: e.clientX - position.x,
			y: e.clientY - position.y
		};
		document.addEventListener('mousemove', onDrag);
		document.addEventListener('mouseup', stopDrag);
	}

	function onDrag(e: MouseEvent) {
		if (!isDragging) return;
		position = {
			x: e.clientX - dragOffset.x,
			y: e.clientY - dragOffset.y
		};
	}

	function stopDrag() {
		isDragging = false;
		document.removeEventListener('mousemove', onDrag);
		document.removeEventListener('mouseup', stopDrag);
	}

	// Track outside click listener state
	let outsideClickListenerActive = false;

	function addOutsideClickListener() {
		if (!outsideClickListenerActive) {
			setTimeout(() => {
				document.addEventListener('mousedown', handleOutsideClick, true);
				outsideClickListenerActive = true;
			}, 100);
		}
	}

	function removeOutsideClickListener() {
		if (outsideClickListenerActive) {
			document.removeEventListener('mousedown', handleOutsideClick, true);
			outsideClickListenerActive = false;
		}
	}

	// Add/remove outside click listener when visibility changes
	$effect(() => {
		if (visible) {
			addOutsideClickListener();
		} else {
			removeOutsideClickListener();
		}
	});

	onMount(() => {
		// Center initially
		position = {
			x: Math.max(50, (window.innerWidth - 320) / 2),
			y: Math.max(50, (window.innerHeight - 300) / 2)
		};

		document.addEventListener('keydown', handleKeydown);
	});

	onDestroy(() => {
		removeOutsideClickListener();
		document.removeEventListener('keydown', handleKeydown);
		document.removeEventListener('mousemove', onDrag);
		document.removeEventListener('mouseup', stopDrag);
	});

	let items = $derived($globalClipboard.items || []);
	let kind = $derived($globalClipboard.kind);
	$effect(() => {
		console.log(
			'[ClipboardList] Items:',
			items.map((i) => ({ name: i.path.split(/[\\/]/).pop(), sizeBytes: i.sizeBytes }))
		);
	});

	// Trigger folder stats scan when snackbar becomes visible
	$effect(() => {
		if (visible && items.length > 0) {
			// Extract folder paths from clipboard items (folders don't have sizeBytes or have stats)
			const folderPaths = items
				.filter(
					(item) =>
						getFolderStatsCached(item.path) !== null ||
						item.sizeBytes === undefined ||
						item.sizeBytes === 0
				)
				.map((item) => item.path);
			if (folderPaths.length > 0) {
				requestMultipleFolderStats(folderPaths);
			}
		}
	});
</script>

{#if visible}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		bind:this={snackbarEl}
		class="card card-compact bg-base-100 shadow-xl border border-base-300 fixed z-[90] w-80 max-w-[90vw] cursor-move select-none"
		style="left: {position.x}px; top: {position.y}px;"
		in:fly={{ y: 20, duration: 200 }}
		onmousedown={startDrag}
	>
		<!-- Header -->
		<div class="card-title bg-base-200 px-3 py-2 text-sm font-medium flex justify-between">
			<span>Clipboard has {items.length} item{items.length !== 1 ? 's' : ''}</span>
			<div class="flex gap-1">
				<button
					class="btn btn-ghost btn-xs btn-square"
					title="Clear clipboard"
					onclick={(e) => { e.stopPropagation(); handleClear(); }}
				>
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M7 14l-3 8h4l1-4"/>
						<path d="M10 14l0 8"/>
						<path d="M13 14l0 8"/>
						<path d="M16 14l2 8"/>
						<rect x="5" y="12" width="13" height="3" rx="1"/>
						<line x1="11.5" y1="2" x2="11.5" y2="12"/>
					</svg>
				</button>
				<button
					class="btn btn-ghost btn-xs btn-square"
					title="Close (Esc)"
					onclick={(e) => { e.stopPropagation(); close(); }}
				>
					✕
				</button>
			</div>
		</div>

		<!-- Items list -->
		<ul class="menu menu-sm p-2 max-h-64 overflow-y-auto">
			{#each items as item, idx}
				{@const stats = getItemStats(item.path)}
				{@const isFolder = stats !== null}
				{@const sizeText = formatSize(stats?.totalSize || item.sizeBytes)}
				<li>
					<div class="flex items-center gap-2 py-1" title={item.path}>
						<span class="text-sm">{isFolder ? '📁' : '📄'}</span>
						<span class="flex-1 truncate text-xs">{basename(item.path)}</span>
						{#if sizeText}
							<span class="text-xs opacity-50 shrink-0 font-mono tabular-nums">{sizeText}</span>
						{/if}
						{#if stats && (stats.files > 0 || stats.folders > 0)}
							<span
								class="text-xs opacity-50 shrink-0 font-mono tabular-nums"
								title="{stats.files} files, {stats.folders} folders"
							>
								📄{formatCount(stats.files)} 📁{formatCount(stats.folders)}
							</span>
						{/if}
						{#if items.length > 1}
							<button
								class="btn btn-ghost btn-xs btn-square opacity-40 hover:opacity-100 hover:text-error"
								title="Remove from clipboard"
								onclick={(e) => { e.stopPropagation(); handleRemoveItem(item.path); }}>✕</button
							>
						{/if}
					</div>
				</li>
			{:else}
				<li class="text-center opacity-50 py-4 text-xs">Clipboard is empty</li>
			{/each}
		</ul>
	</div>
{/if}


