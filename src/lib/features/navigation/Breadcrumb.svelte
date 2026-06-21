<!--
  Breadcrumb Navigation Component
  Windows 11-style breadcrumb with clickable segments and chevron flyouts
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { splitSegments, type BreadcrumbSegment } from '$lib/P2/utils/breadcrumbPath';
	import FlyoutMenu from './FlyoutMenu.svelte';
	import CopyPathMenu from './CopyPathMenu.svelte';
	import { copyToClipboard, formatPath } from '$lib/shared/copyPathUtils';
	import { addToast } from '$lib/features/toast/toast-store';
	import { getDrives } from '$lib/shared/fs.wrapped';
	import type { DriveInfo } from '$lib/shared/core-types';
	import { notifyHint } from '$lib/shared/ui/notify';

	// Props
	let {
		currentPath = '',
		disabled = false,
		selectedPaths = [],
		onnavigate,
		onback,
		onforward,
		onup,
		onselect,
	}: {
		currentPath?: string;
		disabled?: boolean;
		selectedPaths?: string[];
		onnavigate?: (detail: string) => void;
		onback?: () => void;
		onforward?: () => void;
		onup?: () => void;
		onselect?: (detail: { mode: string }) => void;
	} = $props();

	// Events

	// State
	let segments: BreadcrumbSegment[] = $derived(currentPath ? splitSegments(currentPath) : []);
	let container: HTMLElement;
	let flyoutOpenIdx: number = $state(-1);
	let flyoutItems: { name: string; path: string }[] = $state([]);
	let flyAnchor: HTMLElement | null = $state(null);
	let aborter: AbortController | null = null;

	// Drives state
	let drives: DriveInfo[] = $state([]);
	let drivesLoaded = false;
	let driveFlyoutOpen = $state(false);
	let driveFlyoutAnchor: HTMLElement | null = $state(null);

	// Copy menu state
	let copyMenuOpen = $state(false);
	let copyMenuX = $state(0);
	let copyMenuY = $state(0);

	// Show drives button only if multiple drives exist
	let showDrivesButton = $derived(drives.length > 1);

	// Track previous path to detect actual changes
	let prevPath = '';

	// Close flyouts and scroll when path changes (read-then-write guards against infinite loop)
	$effect(() => {
		const path = currentPath;
		if (path !== prevPath) {
			prevPath = path;
			// Use untrack to avoid re-triggering this effect from state writes
			flyoutOpenIdx = -1;
			flyoutItems = [];
			flyAnchor = null;
			driveFlyoutOpen = false;
			driveFlyoutAnchor = null;
			cancelOutstanding();
			if (container && segments.length > 0) {
				queueMicrotask(() => ensureLastVisible());
			}
		}
	});

	// Load drives on mount
	async function loadDrives() {
		if (drivesLoaded) return;
		try {
			drives = await getDrives(5000);
			drivesLoaded = true;
		} catch (e) {
			console.warn('[Breadcrumb] Failed to load drives:', e);
			const { showWarningDrivesLoadFailed } = await import('$lib/features/ui/warning-modals');
			showWarningDrivesLoadFailed(e);
			drives = [];
		}
	}

	/**
	 * Scroll container to show the last segment
	 */
	function ensureLastVisible() {
		if (!container) return;
		const last = container.querySelector('[data-seg-last="true"]') as HTMLElement | null;
		if (last) {
			last.scrollIntoView({ behavior: 'smooth', inline: 'end', block: 'nearest' });
		}
	}

	/**
	 * Navigate to a segment
	 */
	function navigateToSegment(path: string) {
		if (disabled) return;
		onnavigate?.(path);
	}

	/**
	 * Open flyout menu for a segment (show immediate subfolders)
	 */
	async function openFlyout(idx: number, buttonEl: HTMLElement) {
		if (disabled) return;

		// Toggle: if already open, close it
		if (flyoutOpenIdx === idx) {
			closeFlyout();
			return;
		}

		// Cancel any pending requests
		cancelOutstanding();

		// Start loading subfolders
		aborter = new AbortController();
		const segmentPath = segments[idx].path;

		try {
			// Call backend to list immediate children (folders only)
			const { invoke } = await import('$lib/tauri/ipc');
			const timeout = new Promise<never>((_, reject) => {
				setTimeout(() => reject(new Error('Timeout')), 2000);
			});

			const fetchFolders = (async () => {
				const items = await invoke<any[]>('list_dir', { path: segmentPath });
				// Filter to folders only
				return items
					.filter((item) => item.is_directory || item.kind === 'folder')
					.map((item) => ({
						name: item.name,
						path: item.path
					}))
					.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
			})();

			const folders = await Promise.race([fetchFolders, timeout]);

			// Check if still relevant (user might have navigated away)
			if (aborter.signal.aborted) return;

			flyoutItems = folders;
			flyoutOpenIdx = idx;
			flyAnchor = buttonEl;
		} catch (error: any) {
			console.warn('[Breadcrumb] Failed to load subfolders:', error.message || error);
			const { showWarningFolderSubfoldersFailed } = await import('$lib/features/ui/warning-modals');
			showWarningFolderSubfoldersFailed(currentPath, error);
			closeFlyout();
		}
	}

	/**
	 * Close flyout menu
	 */
	function closeFlyout() {
		flyoutOpenIdx = -1;
		flyoutItems = [];
		flyAnchor = null;
		cancelOutstanding();
	}

	/**
	 * Open drives flyout
	 */
	function openDriveFlyout(buttonEl: HTMLElement) {
		if (disabled) return;
		closeFlyout(); // Close folder flyout first
		driveFlyoutOpen = !driveFlyoutOpen;
		driveFlyoutAnchor = buttonEl;
	}

	/**
	 * Close drives flyout
	 */
	function closeDriveFlyout() {
		driveFlyoutOpen = false;
		driveFlyoutAnchor = null;
	}

	/**
	 * Handle drive selection
	 */
	function handleDriveSelect(drivePath: string) {
		closeDriveFlyout();
		navigateToSegment(drivePath);
	}

	/**
	 * Cancel outstanding async operations
	 */
	function cancelOutstanding() {
		if (aborter) {
			aborter.abort();
			aborter = null;
		}
	}

	/**
	 * Handle flyout item selection
	 */
	function handleFlyoutSelect(path: string) {
		closeFlyout();
		navigateToSegment(path);
	}

	/**
	 * Handle right-click on breadcrumb container
	 */
	function handleContextMenu(e: MouseEvent) {
		if (disabled || !currentPath) return;

		e.preventDefault();
		e.stopPropagation();

		// Close flyout if open
		closeFlyout();

		// Open copy menu at cursor position
		copyMenuX = e.clientX;
		copyMenuY = e.clientY;
		copyMenuOpen = true;
	}

	/**
	 * Close copy menu
	 */
	function handleCopyMenuClose() {
		copyMenuOpen = false;
	}

	/**
	 * Handle keyboard shortcuts
	 */
	function handleKeyDown(e: KeyboardEvent) {
		// Ctrl+Shift+C - Copy address (plain format)
		if (e.ctrlKey && e.shiftKey && (e.key === 'C' || e.key === 'c')) {
			e.preventDefault();
			if (currentPath && !disabled) {
				handleQuickCopy();
			}
		}
	}

	/**
	 * Quick copy (Ctrl+Shift+C) - copies plain format
	 */
	async function handleQuickCopy() {
		try {
			await copyToClipboard(currentPath);
			addToast('success', 'Address copied', 1500);
		} catch (error) {
			console.error('Quick copy failed:', error);
			addToast('error', 'Failed to copy', 2000);
		}
	}

	onMount(() => {
		// Register keyboard shortcut
		document.addEventListener('keydown', handleKeyDown);
		// Load drives for dropdown
		loadDrives();
	});

	// Cleanup on destroy
	onDestroy(() => {
		cancelOutstanding();
		document.removeEventListener('keydown', handleKeyDown);
	});
</script>

<nav
	bind:this={container}
	aria-label="Breadcrumb"
	class="breadcrumb-container"
	class:disabled
	oncontextmenu={handleContextMenu}
>
	<div class="breadcrumb-scroll">
		<!-- Drives dropdown (shown only when multiple drives exist) -->
		{#if showDrivesButton}
			<div class="breadcrumb-segment drives-segment">
				<button
					class="chevron-button drives-button"
					class:open={driveFlyoutOpen}
					aria-label="Switch drive"
					aria-haspopup="menu"
					aria-expanded={driveFlyoutOpen}
					{disabled}
					onclick={(e) => openDriveFlyout(e.currentTarget)}
					title="Switch drive"
				>
					<svg
						class="chevron-icon"
						width="14"
						height="14"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2.5"
					>
						<polyline points="9 18 15 12 9 6"></polyline>
					</svg>
				</button>
			</div>
		{/if}

		{#each segments as seg, i}
			<div class="breadcrumb-segment" data-segment-index={i}>
				<!-- Segment button -->
				<button
					class="segment-button"
					class:current={i === segments.length - 1}
					aria-current={i === segments.length - 1 ? 'page' : undefined}
					disabled={disabled || i === segments.length - 1}
					onclick={() => navigateToSegment(seg.path)}
					title={seg.path}
					data-seg-last={i === segments.length - 1}
				>
					{seg.name}
				</button>

				{#if i < segments.length - 1}
					<!-- Chevron dropdown button (> when closed, ∨ when open) -->
					<button
						class="chevron-button"
						class:open={flyoutOpenIdx === i}
						aria-label="Show subfolders of {seg.name}"
						aria-haspopup="menu"
						aria-expanded={flyoutOpenIdx === i}
						{disabled}
						onclick={(e) => openFlyout(i, e.currentTarget)}
					>
						<svg
							class="chevron-icon"
							width="14"
							height="14"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2.5"
						>
							<polyline points="9 18 15 12 9 6"></polyline>
						</svg>
					</button>
				{/if}
			</div>
		{/each}
	</div>

	<!-- Flyout menu -->
	{#if flyoutOpenIdx !== -1}
		<FlyoutMenu
			open={true}
			items={flyoutItems}
			anchorEl={flyAnchor}
			onselect={(detail) => handleFlyoutSelect(detail)}
			onclose={closeFlyout}
		/>
	{/if}

	<!-- Drives flyout menu -->
	{#if driveFlyoutOpen}
		<FlyoutMenu
			open={true}
			items={drives.map((d) => ({ name: d.name || d.path, path: d.path }))}
			anchorEl={driveFlyoutAnchor}
			onselect={(detail) => handleDriveSelect(detail)}
			onclose={closeDriveFlyout}
		/>
	{/if}

	<!-- Copy path context menu -->
	{#if copyMenuOpen}
		<CopyPathMenu
			open={true}
			path={currentPath}
			{selectedPaths}
			x={copyMenuX}
			y={copyMenuY}
			onclose={handleCopyMenuClose}
		/>
	{/if}
</nav>

<style>
	.breadcrumb-container {
		position: relative;
		display: flex;
		align-items: center;
		width: 100%;
		max-width: 100%;
		min-width: 0;
		min-height: 32px;
		background: oklch(var(--b2) / 0.2); /* Gray-20 */
		border: 1px solid oklch(var(--bc) / 0.1); /* Light border */
		border-radius: 6px;
		padding: 3px 6px;
		overflow: hidden;
	}

	.breadcrumb-container.disabled {
		opacity: 0.6;
		pointer-events: none;
	}

	.breadcrumb-scroll {
		display: flex;
		align-items: center;
		gap: 0px;
		overflow-x: auto;
		overflow-y: hidden;
		white-space: nowrap;
		width: 100%;
		max-width: 100%;
		min-width: 0;
		padding: 2px 0;

		/* Hide scrollbar but keep functionality */
		scrollbar-width: none;
		-ms-overflow-style: none;
	}

	.breadcrumb-scroll::-webkit-scrollbar {
		display: none;
	}

	/* Fade mask effect at edges */
	.breadcrumb-scroll {
		mask-image: linear-gradient(
			90deg,
			transparent 0,
			black 16px,
			black calc(100% - 16px),
			transparent 100%
		);
		-webkit-mask-image: linear-gradient(
			90deg,
			transparent 0,
			black 16px,
			black calc(100% - 16px),
			transparent 100%
		);
	}

	.breadcrumb-segment {
		display: inline-flex;
		align-items: center;
		gap: 0;
		flex-shrink: 0;
		min-width: 0;
	}

	/* Drives segment - first chevron for drive switching */
	.drives-segment {
		margin-right: 2px;
	}

	.drives-button {
		color: oklch(from oklch(var(--su)) calc(l * 0.9) c h); /* Green tint to distinguish */
	}

	.drives-button:hover:not(:disabled) {
		color: oklch(var(--su));
	}

	.segment-button {
		display: inline-flex;
		align-items: center;
		padding: 3px 2px;
		min-height: 22px;
		background: transparent;
		border: none;
		border-radius: 4px;
		font-size: 13px;
		font-weight: 400;
		color: hsl(var(--bc));
		cursor: pointer;
		transition:
			background-color 0.15s ease,
			font-weight 0.15s ease;
		white-space: nowrap;
		max-width: 100%;
	}

	.segment-button:hover:not(:disabled) {
		background: hsl(var(--b3));
	}

	.segment-button:active:not(:disabled) {
		background: hsl(var(--bc) / 0.1);
	}

	.segment-button.current {
		font-weight: 600;
		cursor: default;
	}

	.segment-button:disabled:not(.current) {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.chevron-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 14px;
		height: 20px;
		padding: 0;
		margin: 0;
		background: transparent;
		border: none;
		border-radius: 2px;
		color: oklch(from oklch(var(--in)) calc(l * 0.85) c h); /* cyan-100 */
		cursor: pointer;
		transition: all 0.2s ease;
	}

	.chevron-button:hover:not(:disabled) {
		background: transparent;
		color: oklch(var(--in)); /* Brighter cyan on hover */
		transform: scale(1.1);
	}

	.chevron-button:active:not(:disabled) {
		transform: scale(0.95);
	}

	.chevron-button:disabled {
		opacity: 0.3;
		cursor: not-allowed;
	}

	/* Rotate chevron when dropdown is open: > becomes ∨ */
	.chevron-button.open {
		color: oklch(var(--in));
	}

	.chevron-button.open .chevron-icon {
		transform: rotate(90deg);
	}

	.chevron-icon {
		width: 14px;
		height: 14px;
		transition: transform 0.2s ease;
	}

	/* Responsive: slightly smaller on narrow screens */
	@media (max-width: 640px) {
		.segment-button {
			padding: 2px 1px;
			font-size: 12px;
		}

		.chevron-button {
			width: 12px;
			height: 16px;
		}

		.chevron-icon {
			width: 12px;
			height: 12px;
		}
	}
</style>
