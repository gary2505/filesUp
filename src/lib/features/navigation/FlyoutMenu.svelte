<!--
  Flyout Menu Component
  Dropdown menu for breadcrumb chevron buttons showing subfolders
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';

	// Props
	let {
		anchorEl = null,
		items = [],
		open = false,
		onselect,
		onclose,
	}: {
		anchorEl: HTMLElement | null;
		items: { name: string; path: string }[];
		open: boolean;
		onselect?: (detail: string) => void;
		onclose?: () => void;
	} = $props();

	// Events

	// State
	let menuEl: HTMLElement = $state(undefined as any);
	let resizeObs: ResizeObserver;

	/**
	 * Position menu below anchor element
	 */
	function positionMenu() {
		if (!anchorEl || !menuEl || !open) return;

		const anchorRect = anchorEl.getBoundingClientRect();
		const menuRect = menuEl.getBoundingClientRect();
		const viewportWidth = window.innerWidth;
		const viewportHeight = window.innerHeight;

		// Calculate position
		let top = anchorRect.bottom + 4; // 4px gap
		let left = anchorRect.left;

		// Adjust if menu would overflow right edge
		if (left + menuRect.width > viewportWidth - 8) {
			left = Math.max(8, viewportWidth - menuRect.width - 8);
		}

		// Adjust if menu would overflow bottom edge
		if (top + menuRect.height > viewportHeight - 8) {
			// Try positioning above anchor instead
			const aboveTop = anchorRect.top - menuRect.height - 4;
			if (aboveTop >= 8) {
				top = aboveTop;
			} else {
				// Keep below but constrain height
				top = anchorRect.bottom + 4;
				menuEl.style.maxHeight = `${viewportHeight - top - 8}px`;
			}
		}

		Object.assign(menuEl.style, {
			position: 'fixed',
			top: `${Math.round(top)}px`,
			left: `${Math.round(left)}px`,
			minWidth: `${Math.max(160, anchorRect.width)}px`,
			zIndex: '60'
		});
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
				'button[role="menuitem"]'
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
		if (anchorEl && anchorEl.contains(target)) return;

		onclose?.();
	}

	/**
	 * Handle item selection
	 */
	function selectItem(path: string) {
		onselect?.(path);
	}

	onMount(() => {
		document.addEventListener('click', handleDocumentClick, true);
		document.addEventListener('keydown', handleKeyDown, true);

		// Position menu
		positionMenu();

		// Watch for resize/scroll to reposition
		resizeObs = new ResizeObserver(positionMenu);
		if (anchorEl) resizeObs.observe(anchorEl);

		// Focus first item
		queueMicrotask(() => {
			const firstButton = menuEl?.querySelector('button[role="menuitem"]') as HTMLButtonElement;
			firstButton?.focus();
		});
	});

	onDestroy(() => {
		document.removeEventListener('click', handleDocumentClick, true);
		document.removeEventListener('keydown', handleKeyDown, true);
		resizeObs?.disconnect();
	});

	// Reposition when items change
	$effect(() => {
		if (items && menuEl && open) {
			queueMicrotask(positionMenu);
		}
	});
</script>

{#if open}
	<div bind:this={menuEl} role="menu" aria-label="Subfolders" class="flyout-menu">
		{#if items.length === 0}
			<div class="empty-state">
				<span class="empty-icon">📁</span>
				<span class="empty-text">No subfolders</span>
			</div>
		{:else}
			{#each items as item, idx}
				<button
					role="menuitem"
					class="menu-item"
					tabindex={idx === 0 ? 0 : -1}
					onclick={() => selectItem(item.path)}
					title={item.path}
				>
					<svg
						class="item-icon"
						width="16"
						height="16"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
					>
						<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"
						></path>
					</svg>
					<span class="item-name">{item.name}</span>
				</button>
			{/each}
		{/if}
	</div>
{/if}

<style>
	.flyout-menu {
		background: oklch(var(--b1));
		border: 1px solid hsl(var(--b3));
		border-radius: 8px;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
		overflow-y: auto;
		max-height: 320px;
		min-width: 160px;
		padding: 4px;
		opacity: 1;
		backdrop-filter: blur(0); /* Ensure no transparency */
	}

	.empty-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 24px 16px;
		color: hsl(var(--bc) / 0.5);
	}

	.empty-icon {
		font-size: 32px;
		opacity: 0.5;
	}

	.empty-text {
		font-size: 13px;
	}

	.menu-item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 6px 12px;
		background: oklch(var(--b1)); /* Solid background */
		border: none;
		border-radius: 4px;
		font-size: 13px;
		color: hsl(var(--bc));
		text-align: left;
		cursor: pointer;
		transition: background-color 0.15s ease;
		white-space: nowrap;
		overflow: hidden;
	}

	.menu-item:hover {
		background: oklch(var(--b3));
	}

	.menu-item:focus {
		background: oklch(var(--b3));
		outline: 2px solid hsl(var(--p) / 0.5);
		outline-offset: -2px;
	}

	.menu-item:active {
		background: oklch(var(--bc) / 0.15);
	}

	.item-icon {
		width: 16px;
		height: 16px;
		flex-shrink: 0;
		color: hsl(var(--wa)); /* Folder yellow color */
	}

	.item-name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* Scrollbar styling */
	.flyout-menu::-webkit-scrollbar {
		width: 8px;
	}

	.flyout-menu::-webkit-scrollbar-track {
		background: transparent;
	}

	.flyout-menu::-webkit-scrollbar-thumb {
		background: hsl(var(--bc) / 0.2);
		border-radius: 4px;
	}

	.flyout-menu::-webkit-scrollbar-thumb:hover {
		background: hsl(var(--bc) / 0.3);
	}
</style>
