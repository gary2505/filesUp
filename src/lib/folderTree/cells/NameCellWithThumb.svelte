<script lang="ts">
	import InlineThumb from './InlineThumb.svelte';
	// TEMPORARILY DISABLED: Hover preview for performance
	// import { useHoverPreview } from '../thumbnail/useHoverPreview';
	import { tick, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import type { FolderBadge } from '$lib/P2/parts/folderBadges';
	import {
		showRowInlineActions,
		smartPrimaryRowAction,
		fontSize as fontSizeSetting,
		showP2AutoExpandMenu
	} from '$lib/features/settings/settings-store';
	import { p3PreviewPath } from '$lib/P3/Preview/stores/p3.store';
	import { historyBias, type HistoryKind } from '$lib/P2/services/history.service';
	import {
		getBaseFontSize,
		getAdjustedFontSize,
		fontSizeToString,
		type FontSizeSetting
	} from '$lib/shared/fontSizeUtils';
	import {
		primaryInlineToolbarAction,
		clearPrimaryInlineToolbarAction,
		recordInlineToolbarAction,
		type InlineToolbarAction
	} from '$lib/stores/inlineToolbar.store';

	let {
		path,
		name,
		isDir = false,
		isDrive = false,
		size = 'sm' as 'xs' | 'sm' | 'md' | 'lg',
		secondaryText = null as string | null,
		highlightedRanges = [] as Array<[number, number]>,
		disabled = false,
		badge = undefined as FolderBadge | undefined,
		isRenaming = false,
		renameToken = 0,
		showInlineActions = true,
		renderOnlyKebab = false,
		autoExpandWhenNoPrimary = true,
		collapseKebabInPreview = false,
		title = '',
		iconSize = 'medium' as 'small' | 'medium' | 'large' | 'xlarge',
		oninlineAction = undefined as ((detail: { action: ToolbarAction; path: string; name: string; isDir: boolean }) => void) | undefined,
		onclick = undefined as ((detail: { event: MouseEvent }) => void) | undefined,
		ondblclick = undefined as ((detail: { event: MouseEvent }) => void) | undefined,
		onrequestRename = undefined as ((detail: { reason: 'button' | 'keyboard' }) => void) | undefined,
		onsubmitRename = undefined as ((detail: { newName: string }) => void) | undefined,
		oncancelRename = undefined as ((detail: { reason: 'empty' | 'unchanged' | 'manual' }) => void) | undefined,
	}: {
		path: string;
		name: string;
		isDir?: boolean;
		isDrive?: boolean;
		size?: 'xs' | 'sm' | 'md' | 'lg';
		secondaryText?: string | null;
		highlightedRanges?: Array<[number, number]>;
		disabled?: boolean;
		badge?: FolderBadge | undefined;
		isRenaming?: boolean;
		renameToken?: number;
		showInlineActions?: boolean;
		renderOnlyKebab?: boolean;
		autoExpandWhenNoPrimary?: boolean;
		collapseKebabInPreview?: boolean;
		title?: string;
		iconSize?: 'small' | 'medium' | 'large' | 'xlarge';
		oninlineAction?: (detail: { action: ToolbarAction; path: string; name: string; isDir: boolean }) => void;
		onclick?: (detail: { event: MouseEvent }) => void;
		ondblclick?: (detail: { event: MouseEvent }) => void;
		onrequestRename?: (detail: { reason: 'button' | 'keyboard' }) => void;
		onsubmitRename?: (detail: { newName: string }) => void;
		oncancelRename?: (detail: { reason: 'empty' | 'unchanged' | 'manual' }) => void;
	} = $props();

	// Dynamic font sizes based on fontSize setting and iconSize
	let nameFontSize: string = $state('');
	let secondaryFontSize: string = $state('');
	$effect(() => {
		// Get base font size from settings
		const baseFontSize = getBaseFontSize($fontSizeSetting as unknown as FontSizeSetting);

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
		secondaryFontSize = fontSizeToString(sizes.secondary);
	});

	type ToolbarAction = InlineToolbarAction;
	type OverflowAction = ToolbarAction | 'hide';

	const baseOverflowButtons: Array<{ action: OverflowAction; icon: string; label: string }> = [
		{ action: 'copy', icon: '📋', label: 'Copy' },
		{ action: 'cut', icon: '✂️', label: 'Cut' },
		{ action: 'rename', icon: '✏️', label: 'Rename' },
		{ action: 'delete', icon: '🗑️', label: 'Delete' },
		{ action: 'bookmark', icon: '⭐', label: 'Add to Bookmarks' }
	];

	const hideOverflowButton = { action: 'hide' as const, icon: 'x', label: 'Hide primary icon' };

	let overflowButtons: Array<{ action: OverflowAction; icon: string; label: string }> =
		$state(baseOverflowButtons);

	function handleClick(event: MouseEvent) {
		if (editing) return;
		onclick?.({ event });
	}

	function handleDoubleClick(event: MouseEvent) {
		if (editing) return;
		ondblclick?.({ event });
	}

	function handleContainerKeydown(event: KeyboardEvent) {
		if (editing) {
			if (event.key === 'Escape') {
				event.preventDefault();
				oncancelRename?.({ reason: 'manual' });
				}
			return;
		}

		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			const mouseEvent = new MouseEvent('click', {
				bubbles: true,
				cancelable: true,
				view: window
			});
			onclick?.({ event: mouseEvent });
			return;
		}

		if (event.key === 'F2' && allowRename) {
			event.preventDefault();
			onrequestRename?.({ reason: 'keyboard' });
			primaryOverride = 'rename';
			logInline('primary override set', {
				primaryOverride,
				globalPrimaryAction,
				reason: 'keyboard'
			});
		}
	}

	let renameValue = $state('');
	let renameInput: HTMLInputElement | null = $state(null);
	let editing = $state(false);
	let lastRenameToken = 0;

	let allowRename = $derived(
		!isDrive &&
		!disabled &&
		(() => {
			if (path.match(/^[A-Z]:\\?$/i)) return false;
			if (path.startsWith('\\\\')) {
				const parts = path.split('\\').filter(Boolean);
				if (parts.length <= 2) return false;
			}
			if (path === '/') return false;
			return true;
		})()
	);

	let menuOpen = $state(false);
	let isHovering = $state(false); // Track hover state
	let menuEl: HTMLDivElement = $state(null as unknown as HTMLDivElement);
	let kebabBtnEl: HTMLButtonElement = $state(null as unknown as HTMLButtonElement);
	let primaryAction: ToolbarAction = $state<ToolbarAction>('rename');
	let primaryOverride: ToolbarAction | null = null;
	let globalPrimaryAction: ToolbarAction | null = null;
	let showPrimaryInlineIcon = $derived(Boolean(primaryOverride || globalPrimaryAction));
	let lastPrimarySnapshot = '';
	let lastMenuState = false;
	let wasPreviewOpen = false;

	function logInline(message: string, extra: Record<string, unknown> = {}) {
		// Silenced for clean console - only log errors
		// Uncomment for debugging:
		// console.log('[NameCellWithThumb inline]', message, { path, name, ...extra });
	}

	const handleOutsideClick = (event: PointerEvent) => {
		if (!menuOpen) return;
		// Check if clicking the kebab button itself - let toggleMenu handle it
		if (kebabBtnEl && kebabBtnEl.contains(event.target as Node)) {
			// Don't close here - let the click handler toggle it
			return;
		}
		// Also check if clicking anywhere in the menu container
		if (menuEl && menuEl.contains(event.target as Node)) {
			// Clicking inside menu (but not kebab button) - don't auto-close
			return;
		}
		// Clicking outside - close the menu
		menuOpen = false;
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
		const nextGlobal = $primaryInlineToolbarAction;
		if (nextGlobal !== globalPrimaryAction) {
			logInline('global primary action changed', {
				previous: globalPrimaryAction ?? 'none',
				next: nextGlobal ?? 'none'
			});
		}
		globalPrimaryAction = nextGlobal;
	});

	$effect(() => {
		const buttons = showPrimaryInlineIcon
			? [...baseOverflowButtons, hideOverflowButton]
			: baseOverflowButtons;
		overflowButtons = allowRename ? buttons : buttons.filter((btn) => btn.action !== 'rename');
	});

	$effect(() => {
		if (isRenaming && (!editing || renameToken !== lastRenameToken)) {
			editing = true;
			renameValue = name;
			lastRenameToken = renameToken;
			menuOpen = false;
			primaryOverride = 'rename';
			logInline('primary override set', {
				primaryOverride,
				globalPrimaryAction,
				reason: 'external-rename'
			});
			tick().then(() => {
				if (!renameInput) return;
				renameInput.focus();

				// Select only filename without extension (for files)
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

	// optional simple highlighter
	function highlight(text: string, ranges: Array<[number, number]>) {
		if (!ranges?.length) return [{ t: text, h: false }];
		const out: Array<{ t: string; h: boolean }> = [];
		let i = 0;
		for (const [start, end] of ranges) {
			if (start > i) out.push({ t: text.slice(i, start), h: false });
			out.push({ t: text.slice(start, end), h: true });
			i = end;
		}
		if (i < text.length) out.push({ t: text.slice(i), h: false });
		return out;
	}
	let parts = $derived(highlight(name, highlightedRanges));

	function mapHistoryToAction(kind: HistoryKind | null): ToolbarAction {
		if (!kind) {
			return allowRename ? 'rename' : 'copy';
		}
		switch (kind) {
			case 'delete':
				return 'delete';
			case 'copy':
				return 'copy';
			case 'move':
				return 'cut';
			case 'rename':
				return allowRename ? 'rename' : 'copy';
			default:
				return allowRename ? 'rename' : 'copy';
		}
	}

	function getActionIcon(action: ToolbarAction): string {
		switch (action) {
			case 'rename':
				return '✏️';
			case 'copy':
				return '📋';
			case 'cut':
				return '✂️';
			case 'paste':
				return '📥';
			case 'delete':
				return '🗑️';
			case 'bookmark':
				return '⭐';
		}
	}

	function getActionTitle(action: ToolbarAction): string {
		switch (action) {
			case 'rename':
				return 'Rename (F2)';
			case 'copy':
				return 'Copy';
			case 'cut':
				return 'Cut';
			case 'paste':
				return 'Paste';
			case 'delete':
				return 'Delete';
			case 'bookmark':
				return 'Add to Bookmarks';
		}
	}

	function computeDefaultPrimaryAction(): ToolbarAction {
		if (!$showRowInlineActions) {
			return allowRename ? 'rename' : 'copy';
		}
		if (!$smartPrimaryRowAction) {
			return allowRename ? 'rename' : 'copy';
		}
		const preferred = mapHistoryToAction($historyBias ?? null);
		if (preferred === 'rename' && !allowRename) {
			return 'copy';
		}
		return preferred;
	}

	$effect(() => {
		primaryAction = (() => {
			if (globalPrimaryAction) {
				logInline('using global primary action', { globalPrimaryAction });
				return globalPrimaryAction;
			}
			if (primaryOverride) {
				if (primaryOverride === 'rename' && !allowRename) {
					primaryOverride = null;
				} else {
					logInline('using primary override', {
						primaryOverride,
						globalPrimaryAction
					});
					return primaryOverride;
				}
			}
			return computeDefaultPrimaryAction();
		})();
	});

	$effect(() => {
		if (!$showRowInlineActions) {
			menuOpen = false;
			if (primaryOverride || globalPrimaryAction) {
				logInline('hiding primary icon because inline actions disabled');
			}
			primaryOverride = null;
			// 🔥 FIX: Don't clear global store when hiding UI - store should persist
			// User may re-enable inline actions and expect primary icon to remain
		}
	});

	$effect(() => {
		const snapshot = `${primaryAction}|${primaryOverride ?? 'auto'}|${showPrimaryInlineIcon ? '1' : '0'}`;
		if (snapshot !== lastPrimarySnapshot) {
			lastPrimarySnapshot = snapshot;
			logInline('primary state snapshot', {
				primaryAction,
				primaryOverride,
				showPrimaryInlineIcon
			});
		}
	});

	$effect(() => {
		if (menuOpen !== lastMenuState) {
			lastMenuState = menuOpen;
			logInline(menuOpen ? 'menu open (reactive)' : 'menu closed (reactive)');
		}
	});

	$effect(() => {
		if (!collapseKebabInPreview) return;
		const previewOpen = $p3PreviewPath != null;
		if (previewOpen && !wasPreviewOpen && $showP2AutoExpandMenu) {
			showP2AutoExpandMenu.set(false);
			menuOpen = false;
		}
		wasPreviewOpen = previewOpen;
	});

	function toggleMenu(event: MouseEvent) {
		event.stopPropagation();
		if (!$showRowInlineActions) return;

		// Toggle the global flag
		showP2AutoExpandMenu.set(!$showP2AutoExpandMenu);
		logInline(
			$showP2AutoExpandMenu ? 'P2 auto-expand enabled globally' : 'P2 auto-expand disabled globally'
		);
	}

	function triggerToolbarAction(action: ToolbarAction) {
		menuOpen = false;
		logInline('toolbar action triggered', { action });

		// 🔥 FIX: Collapse expanded menu globally after action
		// So other rows show only primary icon + kebab button
		if ($showP2AutoExpandMenu) {
			showP2AutoExpandMenu.set(false);
		}

		if (action === 'rename') {
			if (!allowRename || editing) return;

			onrequestRename?.({ reason: 'button' });
			recordInlineToolbarAction(action);
			primaryOverride = get(primaryInlineToolbarAction) ?? action;

			logInline('primary override set (rename)', {
				primaryOverride,
				globalPrimaryAction,
				showPrimaryInlineIcon
			});
			return;
		}

		oninlineAction?.({ action, path, name, isDir });

		recordInlineToolbarAction(action);
		primaryOverride = get(primaryInlineToolbarAction) ?? action;

		logInline('global primary override set', {
			action,
			globalPrimaryAction,
			primaryOverride
		});

		logInline('primary override set', {
			primaryOverride,
			globalPrimaryAction,
			showPrimaryInlineIcon
		});
	}

	function handlePrimaryClick(event: MouseEvent) {
		event.stopPropagation();
		logInline('primary button clicked', { primaryAction });
		triggerToolbarAction(primaryAction);
	}

	function handleOverflowAction(action: OverflowAction) {
		logInline('overflow action invoked', { action });
		if (action === 'hide') {
			menuOpen = false;
			primaryOverride = null;
			if (globalPrimaryAction) {
				clearPrimaryInlineToolbarAction();
			}
			logInline('primary icon hidden via x', {
				menuOpen,
				primaryOverride,
				globalPrimaryAction
			});
			return;
		}
		triggerToolbarAction(action);
	}
</script>

<!-- TEMPORARILY DISABLED: Hover preview for performance -->
<!-- use:useHoverPreview={{ 
  path, 
  size: 'L', 
  lazy: true,
  rootMargin: '50px'
}} -->
<div
	class="inline-container flex items-center gap-2 min-w-0 relative"
	class:folder-updated={badge && isDir}
	class:renaming={editing}
	data-hit-zone="name"
	data-item-path={path}
	data-is-folder={isDir}
	data-name-cell="true"
	{title}
	onclick={handleClick}
	ondblclick={handleDoubleClick}
	onkeydown={handleContainerKeydown}
	onmouseenter={() => (isHovering = true)}
	onmouseleave={() => {
		isHovering = false;
		if (!menuOpen) menuOpen = false;
	}}
	role="button"
	tabindex="0"
>
	<!-- Only show inline thumbnail for files, not directories -->
	<!-- Directories already have their icon in IconSelect component -->
	{#if !renderOnlyKebab}
		{#if !isDir}
			<!-- Always use InlineThumb for all sizes - it handles OS icons, thumbnails, and fallbacks -->
			<InlineThumb {path} {isDir} {size} />
		{/if}
		<div class="name-text min-w-0">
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
					<span data-name-text="true">
						{#each parts as p}
							{#if p.h}<mark class="px-0.5 rounded bg-warning/30">{p.t}</mark>{:else}{p.t}{/if}
						{/each}
					</span>
				</div>
				{#if secondaryText}
					<div
						class="name-secondary truncate text-base-content/60"
						style="font-size: {secondaryFontSize}"
					>
						{secondaryText}
					</div>
				{/if}
			{/if}
		</div>
	{/if}

	{#if !editing && $showRowInlineActions && showInlineActions}
		<div class="kebab-menu" class:always-show={isHovering}>
			{#if showPrimaryInlineIcon && !(collapseKebabInPreview && $p3PreviewPath != null)}
				<button
					type="button"
					class="inline-btn"
					class:danger={primaryAction === 'delete'}
					onclick={(e) => { e.stopPropagation(); handlePrimaryClick(e); }}
					title={getActionTitle(primaryAction)}
					aria-label={getActionTitle(primaryAction)}
				>
					{getActionIcon(primaryAction)}
				</button>
			{/if}
			<div class="inline-menu" bind:this={menuEl}>
				<button
					bind:this={kebabBtnEl}
					type="button"
					class="overflow-btn"
					onclick={(e) => { e.stopPropagation(); toggleMenu(e); }}
					aria-haspopup="true"
					aria-expanded={$showP2AutoExpandMenu}
					title="More actions"
					aria-label="More actions"
				>
					⋮
				</button>
				{#if autoExpandWhenNoPrimary && $showP2AutoExpandMenu && !(collapseKebabInPreview && $p3PreviewPath != null)}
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

	<!-- Folder Badge: Shows "+N" after paste -->
	{#if badge && isDir}
		<div class="folder-badge" class:fade-out={badge.fadeOut}>
			+{badge.count}
		</div>
	{/if}
</div>

<style>
	.folder-updated {
		animation: pulse-grow 0.6s ease-out;
	}

	@keyframes pulse-grow {
		0% {
			transform: scale(1);
		}
		50% {
			transform: scale(1.08);
		}
		100% {
			transform: scale(1);
		}
	}

	.folder-badge {
		position: absolute;
		right: -8px;
		top: -4px;
		background: linear-gradient(135deg, #22c55e 0%, #16a34a 100%);
		color: white;
		font-size: 10px;
		font-weight: 600;
		padding: 1px 5px;
		border-radius: 10px;
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
		z-index: 10;
		pointer-events: none;
		animation: badge-appear 0.3s ease-out;
	}

	.folder-badge.fade-out {
		animation: badge-fade 0.5s ease-out forwards;
	}

	@keyframes badge-appear {
		from {
			opacity: 0;
			transform: scale(0.5) translateY(-4px);
		}
		to {
			opacity: 1;
			transform: scale(1) translateY(0);
		}
	}

	@keyframes badge-fade {
		from {
			opacity: 1;
			transform: scale(1);
		}
		to {
			opacity: 0;
			transform: scale(0.8);
		}
	}

	.renaming {
		background: oklch(var(--b2));
		border-radius: 4px;
	}

	.inline-container {
		position: relative;
		width: 100%;
		min-width: 0;
	}

	/* 🔥 FIX: When only rendering kebab menu, make container minimal */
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

	.name-secondary {
		line-height: 1.2;
		margin-top: 1px;
	}

	.kebab-menu {
		/* 🔥 FIX: Full height, flush right, overlays text */
		position: absolute;
		top: 0;
		bottom: 0;
		right: 0;
		display: flex;
		align-items: center;
		gap: 4px;
		justify-content: flex-end;
		padding: 0 4px;
		border-radius: 3px;
		/* SOLID background using DaisyUI tokens */
		background-color: oklch(var(--b2)) !important;
		color: oklch(var(--bc));
		/* no transparency / blur */
		opacity: 1 !important;
		backdrop-filter: none !important;
		background-image: none !important;
		/* small shadow like Win Explorer */
		box-shadow: 0 1px 3px oklch(var(--bc) / 0.18);
		/* Hidden by default, show on hover or when always-show class */
		opacity: 0;
		pointer-events: none;
	}

	/* Show on row hover or container hover */
	/* For list view (P1/P2 list): show on container hover */
	.inline-container:hover .kebab-menu,
  /* For details view Type column: show only on Type column hover */
  :global(.type-column:hover) .kebab-menu,
  .kebab-menu.always-show {
		opacity: 1;
		pointer-events: auto;
	}

	/* 🔥 FIX: In Type column, position kebab-menu differently */
	:global(.type-column-content) .kebab-menu {
		position: static;
		padding: 0 4px;
		background-color: oklch(var(--b2)) !important;
		box-shadow: 0 1px 3px oklch(var(--bc) / 0.18);
	}

	/* Dark theme: slightly darker solid chip */
	:root[data-theme='dark'] .kebab-menu {
		background-color: oklch(var(--b3)) !important;
	}

	/* Dark theme for Type column */
	:global(:root[data-theme='dark'] .type-column-content) .kebab-menu {
		background-color: oklch(var(--b3)) !important;
	}

	.inline-btn,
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

	.inline-btn:hover,
	.overflow-btn:hover,
	.row-mini-toolbar-btn:hover {
		background: hsl(var(--b2));
	}

	.inline-btn.danger,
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
		/* SOLID background - no transparency */
		background-color: oklch(var(--b2)) !important;
		opacity: 1 !important;
		backdrop-filter: none !important;
		background-image: none !important;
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

	.row-mini-toolbar-btn:last-child {
		margin-left: 4px;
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
