<!-- P1 Version: Click-to-open kebab menu only, no auto-expand -->
<script lang="ts">
	import InlineThumb from './InlineThumb.svelte';
	import { tick, onDestroy } from 'svelte';
	import {
		showRowInlineActions,
		fontSize as fontSizeSetting
	} from '$lib/features/settings/settings-store';
	import type { InlineToolbarAction } from '$lib/stores/inlineToolbar.store';
	import {
		getBaseFontSize,
		getAdjustedFontSize,
		fontSizeToString,
		type FontSizeSetting
	} from '$lib/shared/fontSizeUtils';
	// P1 uses separate store (but doesn't actually use it - no primary action in P1)

	let {
		path,
		name,
		isDir = false,
		size = 'sm',
		disabled = false,
		isRenaming = false,
		renameToken = 0,
		showInlineActions = true,
		renderOnlyKebab = false,
		title = '',
		onclick,
		ondblclick,
		onrequestRename,
		onsubmitRename,
		oncancelRename,
		oninlineAction,
	}: {
		path: string;
		name: string;
		isDir?: boolean;
		size?: 'xs' | 'sm' | 'md' | 'lg';
		disabled?: boolean;
		isRenaming?: boolean;
		renameToken?: number;
		showInlineActions?: boolean;
		renderOnlyKebab?: boolean;
		title?: string;
		onclick?: (detail: { event: MouseEvent }) => void;
		ondblclick?: (detail: { event: MouseEvent }) => void;
		onrequestRename?: (detail: { reason: 'button' | 'keyboard' }) => void;
		onsubmitRename?: (detail: { newName: string }) => void;
		oncancelRename?: (detail: { reason: 'empty' | 'unchanged' | 'manual' }) => void;
		oninlineAction?: (detail: { action: ToolbarAction; path: string; name: string; isDir: boolean }) => void;
	} = $props();

	// Dynamic font sizes based on fontSize setting and iconSize
	let nameFontSize = $state('');
	$effect(() => {
		// Get base font size from settings
		const baseFontSize = getBaseFontSize($fontSizeSetting as FontSizeSetting);

		// Map size prop to icon size for adjustment calculation
		let iconSizeKey: 'small' | 'medium' | 'large' | 'xlarge';
		switch (size) {
			case 'xs':
				iconSizeKey = 'small';
				break;
			case 'md':
				iconSizeKey = 'large';
				break;
			case 'lg':
				iconSizeKey = 'xlarge';
				break;
			default:
				iconSizeKey = 'medium';
		}

		// Get adjusted sizes based on icon size
		const sizes = getAdjustedFontSize(baseFontSize, iconSizeKey);
		nameFontSize = fontSizeToString(sizes.name);
	});

	type ToolbarAction = InlineToolbarAction;

	const overflowButtons: Array<{ action: ToolbarAction; icon: string; label: string }> = [
		{ action: 'copy', icon: '📋', label: 'Copy' },
		{ action: 'cut', icon: '✂️', label: 'Cut' },
		{ action: 'rename', icon: '✏️', label: 'Rename' },
		{ action: 'delete', icon: '🗑️', label: 'Delete' },
		{ action: 'bookmark', icon: '⭐', label: 'Add to Bookmarks' }
	];

	function handleClick(event: MouseEvent) {
		if (editing) return;
		onclick?.({ event });
	}

	function handleDoubleClick(event: MouseEvent) {
		if (editing) return;
		ondblclick?.({ event });
	}

	let renameValue = $state('');
	let renameInput = $state<HTMLInputElement | null>(null);
	let editing = $state(false);
	let lastRenameToken = $state(0);
	let menuOpen = $state(false);
	let menuEl = $state<HTMLDivElement | null>(null);
	let containerEl: HTMLDivElement | null = null;

	const handleOutsideClick = (event: PointerEvent) => {
		if (!menuOpen) return;
		if (menuEl && !menuEl.contains(event.target as Node)) {
			menuOpen = false;
		}
	};

	const handleMouseLeave = () => {
		if (menuOpen) {
			menuOpen = false;
		}
	};

	const handleMenuKeydown = (event: KeyboardEvent) => {
		if (event.key === 'Escape') {
			menuOpen = false;
		}
	};

	$effect(() => {
		if (menuOpen) {
			document.addEventListener('pointerdown', handleOutsideClick, true);
			document.addEventListener('keydown', handleMenuKeydown, true);
		} else {
			document.removeEventListener('pointerdown', handleOutsideClick, true);
			document.removeEventListener('keydown', handleMenuKeydown, true);
		}
	});

	onDestroy(() => {
		document.removeEventListener('pointerdown', handleOutsideClick, true);
		document.removeEventListener('keydown', handleMenuKeydown, true);
	});

	$effect(() => {
		if (isRenaming && (!editing || renameToken !== lastRenameToken)) {
			editing = true;
			renameValue = name;
			lastRenameToken = renameToken;
			menuOpen = false;
			tick().then(() => {
				if (!renameInput) return;
				renameInput.focus();
				if (!isDir) {
					const lastDotIndex = renameInput.value.lastIndexOf('.');
					if (lastDotIndex > 0) {
						renameInput.setSelectionRange(0, lastDotIndex);
					} else {
						renameInput.select();
					}
				} else {
					renameInput.select();
				}
			});
		} else if (!isRenaming && editing) {
			editing = false;
		}
	});

	function handleRenameKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			submitRename();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			oncancelRename?.({ reason: 'manual' });
		}
	}

	function submitRename() {
		const trimmed = renameValue.trim();
		if (!trimmed) {
			oncancelRename?.({ reason: 'empty' });
			return;
		}
		if (trimmed === name) {
			oncancelRename?.({ reason: 'unchanged' });
			return;
		}
		onsubmitRename?.({ newName: trimmed });
	}

	function toggleMenu(event: MouseEvent) {
		event.stopPropagation();
		if (!$showRowInlineActions) return;
		menuOpen = !menuOpen;
		console.log('[P1 NameCell] Menu toggled:', {
			path,
			name,
			menuOpen,
			showInlineActions
		});
	}

	function handleOverflowAction(action: ToolbarAction) {
		console.log('[P1 NameCell] Action triggered:', {
			path,
			name,
			action,
			menuOpen
		});
		menuOpen = false;
		if (action === 'rename') {
			onrequestRename?.({ reason: 'button' });
			return;
		}
		oninlineAction?.({ action, path, name, isDir });
	}

	function handleKeydown(event: KeyboardEvent) {
		if (editing) return;
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			const mouseEvent = new MouseEvent('click', {
				bubbles: true,
				cancelable: true,
				view: window
			});
			handleClick(mouseEvent);
		}
	}
</script>

<div
	bind:this={containerEl}
	class="inline-container flex items-center gap-2 min-w-0 relative"
	class:renaming={editing}
	data-hit-zone="name"
	data-item-path={path}
	data-is-folder={isDir}
	data-name-cell="true"
	{title}
	onclick={handleClick}
	ondblclick={handleDoubleClick}
	onkeydown={handleKeydown}
	onmouseleave={handleMouseLeave}
	role="button"
	tabindex="0"
>
	{#if !renderOnlyKebab}
		{#if !isDir}
			<InlineThumb {path} {isDir} {size} />
		{/if}
		<div class="name-text min-w-0" data-name-text="true">
			{#if editing}
				<input
					class="rename-input"
					bind:this={renameInput}
					bind:value={renameValue}
					onkeydown={handleRenameKeydown}
					autocomplete="off"
					spellcheck={false}
					data-rename-input="true"
					onmousedown={(e) => e.stopPropagation()}
					onclick={(e) => e.stopPropagation()}
				/>
			{:else}
				<div
					class={`name-main truncate ${disabled ? 'text-base-content/50' : 'text-base-content'}`}
					style="font-size: {nameFontSize}"
				>
					{name}
				</div>
			{/if}
		</div>
	{/if}

	{#if !editing && $showRowInlineActions && showInlineActions}
		<div class="kebab-menu" class:visible={menuOpen}>
			<div class="inline-menu" bind:this={menuEl}>
				<button
					type="button"
					class="overflow-btn"
					onclick={(e) => { e.stopPropagation(); toggleMenu(e); }}
					aria-haspopup="true"
					aria-expanded={menuOpen}
					title="More actions"
					aria-label="More actions"
				>
					⋮
				</button>
				{#if menuOpen}
					<div class="row-mini-toolbar" role="menu">
						{#each overflowButtons as item (item.action)}
							<button
								type="button"
								class="row-mini-toolbar-btn"
								class:danger={item.action === 'delete'}
								onclick={(e) => { e.stopPropagation(); handleOverflowAction(item.action); }}
								title={item.label}
								aria-label={item.label}
								role="menuitem"
							>
								{item.icon}
							</button>
						{/each}
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.renaming {
		background: oklch(var(--b2));
		border-radius: 4px;
	}

	.inline-container {
		position: relative;
		width: 100%;
		min-width: 0;
	}

	:global(.type-column-content) .inline-container {
		width: auto;
		position: static;
	}

	.name-text {
		flex: 1;
		min-width: 0;
	}

	.name-main {
		line-height: 1.3;
	}

	.kebab-menu {
		position: absolute;
		top: 0;
		bottom: 0;
		right: 0;
		display: flex;
		align-items: center;
		gap: 4px;
		justify-content: flex-end;
		visibility: hidden;
		padding: 0 4px;
		border-radius: 3px;
		background-color: oklch(var(--b2)) !important;
		color: oklch(var(--bc));
		opacity: 1 !important;
		box-shadow: 0 1px 3px oklch(var(--bc) / 0.18);
	}

	:global(.type-column-content) .kebab-menu {
		position: static;
		padding: 0;
		background-color: transparent !important;
		box-shadow: none;
	}

	:global(.type-column-content) .kebab-menu.visible {
		background-color: oklch(var(--b2)) !important;
		padding: 0 4px;
		box-shadow: 0 1px 3px oklch(var(--bc) / 0.18);
	}

	:root[data-theme='dark'] .kebab-menu {
		background-color: oklch(var(--b3)) !important;
	}

	:global(:root[data-theme='dark'] .type-column-content) .kebab-menu.visible {
		background-color: oklch(var(--b3)) !important;
	}

	/* P1: Kebab ICON shows on hover (so user knows where to click) */
	:global(.tree-row:hover) .kebab-menu,
	.inline-container:hover .kebab-menu {
		visibility: visible;
	}

	/* P1: But selected rows hide kebab unless hovering */
	:global(.tree-row.selected) .kebab-menu {
		visibility: hidden;
	}

	:global(.tree-row.selected:hover) .kebab-menu {
		visibility: visible;
	}

	/* P1: Menu dropdown (toolbar) ONLY shows when explicitly opened (menuOpen=true) */
	.kebab-menu.visible {
		visibility: visible !important;
	}

	.overflow-btn {
		width: 22px;
		height: 22px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: inherit;
		font-size: 12px;
		cursor: pointer;
		transition: background-color 120ms ease;
	}

	.overflow-btn:hover,
	.row-mini-toolbar-btn:hover {
		background: hsl(var(--b2));
	}

	.row-mini-toolbar-btn.danger {
		color: hsl(var(--er));
	}

	.inline-menu {
		position: relative;
		display: flex;
		align-items: center;
	}

	.row-mini-toolbar {
		position: absolute;
		top: 50%;
		right: calc(100% + 8px);
		transform: translateY(-50%);
		display: flex;
		gap: 4px;
		padding: 6px;
		border-radius: 8px;
		background-color: oklch(var(--b2)) !important;
		opacity: 1 !important;
		box-shadow: 0 8px 24px rgba(15, 23, 42, 0.25);
		border: 1px solid rgba(148, 163, 184, 0.35);
		z-index: 25;
	}

	:root[data-theme='dark'] .row-mini-toolbar {
		background-color: oklch(var(--b3)) !important;
	}

	.row-mini-toolbar-btn {
		width: 22px;
		height: 22px;
		border: none;
		border-radius: 6px;
		background: transparent;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 12px;
		cursor: pointer;
		transition: background-color 120ms ease;
	}

	.rename-input {
		width: 100%;
		padding: 2px 4px;
		font-size: 13px;
		border-radius: 4px;
		border: none;
		background: oklch(var(--b1));
		color: oklch(var(--bc));
		outline: none;
	}
</style>
