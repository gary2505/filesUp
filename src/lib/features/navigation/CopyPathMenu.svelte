<!--
  Copy Path Context Menu
  Shows comprehensive path copy options with 3 sections
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import {
		copyToClipboard,
		formatPath,
		getFormatLabel,
		getFormatExample,
		type CopyFormat
	} from '$lib/shared/copyPathUtils';
	import { addToast } from '$lib/features/toast/toast-store';

	// Props
	let {
		path = '',
		selectedPaths = [] as string[],
		open = false,
		x = 0,
		y = 0,
		onclose,
	}: {
		path: string;
		selectedPaths: string[];
		open: boolean;
		x: number;
		y: number;
		onclose?: () => void;
	} = $props();

	// Events

	let menuEl: HTMLDivElement = $state(undefined as any);

	// Menu items structure
	const basicFormats: CopyFormat[] = ['plain', 'quoted', 'escaped', 'json'];
	const platformFormats: CopyFormat[] = ['url', 'posix', 'wsl', 'unc'];

	/**
	 * Extract filename from full path
	 */
	function getFileName(fullPath: string): string {
		return fullPath.split(/[/\\]/).pop() || '';
	}

	/**
	 * Get the path to copy (folder path + first selected file if exists)
	 */
	function getPathToCopy(): string {
		// If there are selected files, append the first file name to the folder path
		if (selectedPaths.length > 0) {
			const firstFilePath = selectedPaths[0];
			const fileName = getFileName(firstFilePath);

			// Join folder path with file name
			const separator = path.includes('\\') ? '\\' : '/';
			return path.endsWith(separator) ? path + fileName : path + separator + fileName;
		}

		// No selected files, return folder path
		return path;
	}

	/**
	 * Handle copy action
	 */
	async function handleCopy(format: CopyFormat) {
		try {
			const pathToCopy = getPathToCopy();
			const formatted = formatPath(pathToCopy, format);
			await copyToClipboard(formatted);

			const label = getFormatLabel(format);
			addToast('success', `${label.replace('Copy ', '')} copied`, 1500);

			onclose?.();
		} catch (error) {
			console.error('Copy failed:', error);
			addToast('error', 'Failed to copy to clipboard', 2000);
		}
	}

	/**
	 * Handle copy all selected paths
	 */
	async function handleCopyAll() {
		try {
			const allPaths = selectedPaths.length > 0 ? selectedPaths : [path];
			const text = allPaths.join('\n');
			await copyToClipboard(text);

			addToast('success', `${allPaths.length} path(s) copied`, 1500);

			onclose?.();
		} catch (error) {
			console.error('Copy all failed:', error);
			addToast('error', 'Failed to copy to clipboard', 2000);
		}
	}

	/**
	 * Position menu at cursor
	 */
	function positionMenu() {
		if (!menuEl || !open) return;

		const menuRect = menuEl.getBoundingClientRect();
		const viewportWidth = window.innerWidth;
		const viewportHeight = window.innerHeight;

		let finalX = x;
		let finalY = y;

		// Adjust if menu would overflow right edge
		if (x + menuRect.width > viewportWidth - 8) {
			finalX = Math.max(8, viewportWidth - menuRect.width - 8);
		}

		// Adjust if menu would overflow bottom edge
		if (y + menuRect.height > viewportHeight - 8) {
			finalY = Math.max(8, viewportHeight - menuRect.height - 8);
		}

		menuEl.style.left = `${finalX}px`;
		menuEl.style.top = `${finalY}px`;
	}

	/**
	 * Handle keyboard navigation
	 */
	function handleKeyDown(e: KeyboardEvent) {
		if (!open) return;

		if (e.key === 'Escape') {
			e.preventDefault();
			onclose?.();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			// Focus management for menu items
			e.preventDefault();
			const buttons = menuEl?.querySelectorAll(
				'button:not(:disabled)'
			) as NodeListOf<HTMLButtonElement>;
			if (!buttons || buttons.length === 0) return;

			const activeEl = document.activeElement;
			const currentIdx = Array.from(buttons).indexOf(activeEl as HTMLButtonElement);

			let nextIdx = 0;
			if (e.key === 'ArrowDown') {
				nextIdx = currentIdx < buttons.length - 1 ? currentIdx + 1 : 0;
			} else {
				nextIdx = currentIdx > 0 ? currentIdx - 1 : buttons.length - 1;
			}

			buttons[nextIdx]?.focus();
		}
	}

	/**
	 * Handle clicks outside menu
	 */
	function handleDocumentClick(e: MouseEvent) {
		if (!menuEl || !open) return;

		const target = e.target as Node;
		if (menuEl.contains(target)) return;

		onclose?.();
	}

	onMount(() => {
		document.addEventListener('click', handleDocumentClick, true);
		document.addEventListener('keydown', handleKeyDown, true);

		// Position menu
		positionMenu();

		// Focus first item
		queueMicrotask(() => {
			const firstButton = menuEl?.querySelector('button') as HTMLButtonElement;
			firstButton?.focus();
		});
	});

	onDestroy(() => {
		document.removeEventListener('click', handleDocumentClick, true);
		document.removeEventListener('keydown', handleKeyDown, true);
	});

	// Reposition when coordinates change
	$effect(() => {
		if (x || y || open) {
			queueMicrotask(positionMenu);
		}
	});
</script>

{#if open}
	<div bind:this={menuEl} role="menu" aria-label="Copy Path Options" class="copy-path-menu">
		<!-- Title -->
		<div class="menu-title">📋 Copy Path Options</div>

		<!-- Section 1: Basic Formats -->
		<div class="menu-section">
			{#each basicFormats as format}
				<button
					role="menuitem"
					class="menu-item"
					onclick={() => handleCopy(format)}
					title={getFormatExample(format)}
				>
					<span class="item-label">{getFormatLabel(format)}</span>
					<span class="item-example">{getFormatExample(format)}</span>
				</button>
			{/each}
		</div>

		<!-- Divider -->
		<div class="menu-divider"></div>

		<!-- Section 2: Platform Formats -->
		<div class="menu-section">
			{#each platformFormats as format}
				<button
					role="menuitem"
					class="menu-item"
					onclick={() => handleCopy(format)}
					title={getFormatExample(format)}
				>
					<span class="item-label">{getFormatLabel(format)}</span>
					<span class="item-example">{getFormatExample(format)}</span>
				</button>
			{/each}
		</div>

		<!-- Divider -->
		<div class="menu-divider"></div>

		<!-- Section 3: Batch Action -->
		<div class="menu-section">
			<button
				role="menuitem"
				class="menu-item"
				onclick={handleCopyAll}
				title={selectedPaths.length > 0
					? `Copy ${selectedPaths.length} selected paths`
					: 'Copy current path'}
			>
				<span class="item-label">Copy All Selected Paths</span>
				<span class="item-example"
					>{selectedPaths.length > 0 ? `(${selectedPaths.length} items)` : '(current path)'}</span
				>
			</button>
		</div>
	</div>
{/if}

<style>
	.copy-path-menu {
		position: fixed;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--b3));
		border-radius: 8px;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
		min-width: 280px;
		max-width: 450px;
		padding: 2px;
		z-index: 60;
		opacity: 1;
	}

	.menu-title {
		padding: 6px 10px 4px 10px;
		font-size: 11px;
		font-weight: 400;
		color: oklch(var(--bc) / 0.6);
		text-transform: uppercase;
		letter-spacing: 0.3px;
	}

	.menu-section {
		display: flex;
		flex-direction: column;
	}

	.menu-divider {
		height: 1px;
		background: oklch(var(--b3));
		margin: 2px 6px;
	}

	.menu-item {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		width: 100%;
		padding: 5px 10px;
		background: oklch(var(--b1));
		border: none;
		border-radius: 4px;
		text-align: left;
		cursor: pointer;
		transition: background-color 0.15s ease;
		gap: 1px;
	}

	.menu-item:hover {
		background: oklch(var(--b3));
	}

	.menu-item:focus {
		background: oklch(var(--b3));
		outline: 2px solid oklch(var(--p) / 0.5);
		outline-offset: -2px;
	}

	.menu-item:active {
		background: oklch(var(--bc) / 0.15);
	}

	.item-label {
		font-size: 12px;
		font-weight: 400;
		color: oklch(var(--bc));
	}

	.item-example {
		font-size: 10px;
		font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
		color: oklch(var(--bc) / 0.5);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}

	/* Scrollbar styling for overflow */
	.copy-path-menu {
		max-height: 80vh;
		overflow-y: auto;
	}

	.copy-path-menu::-webkit-scrollbar {
		width: 8px;
	}

	.copy-path-menu::-webkit-scrollbar-track {
		background: transparent;
	}

	.copy-path-menu::-webkit-scrollbar-thumb {
		background: oklch(var(--bc) / 0.2);
		border-radius: 4px;
	}

	.copy-path-menu::-webkit-scrollbar-thumb:hover {
		background: oklch(var(--bc) / 0.3);
	}
</style>
