<!--
====================================================================
FILE: src/lib/folderTree/parts/name-cell.svelte
LINES: 717
USED BY: src/lib/folderTree/parts/TreeRow.svelte, src/lib/folderTree/parts/TreeNodeView.svelte | NOT USED (dead/legacy)
PURPOSE: Renders the name cell for a tree row, with click/rename/toolbar logic (legacy TreeNodeView)
TRIGGER: Imported by TreeRow.svelte, TreeNodeView.svelte; rendered for each node
EVENT FLOW: UI → TreeRow/TreeNodeView → name-cell → events/rename/toolbar → parent
FUNCTIONS: (component, no exports)
CRITICAL: Handles inline rename, toolbar, legacy only, not used in P2/P3
====================================================================
-->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import { tick, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import {
		showRowInlineActions,
		smartPrimaryRowAction,
		showP2AutoExpandMenu
	} from '$lib/features/settings/settings-store';
	import { historyBias, type HistoryKind } from '$lib/P2/services/history.service';
	import { onDocument, DisposableBin } from '$lib/shared/eventRegistry';
	import {
		primaryInlineToolbarAction,
		clearPrimaryInlineToolbarAction,
		recordInlineToolbarAction,
		type InlineToolbarAction
	} from '$lib/stores/inlineToolbar.store';

	let {
		node,
		mode = 'mypc' as const,
		onclick,
		ondblclick,
		onrename,
		oninlineAction,
	}: {
		node: TreeNode;
		mode?: 'mypc' | 'foldertree' | 'fileview';
		onclick?: (detail: { event: MouseEvent }) => void;
		ondblclick?: (detail: { event: MouseEvent }) => void;
		onrename?: (detail: { node: TreeNode; oldName: string; newName: string }) => void;
		oninlineAction?: (detail: { action: ToolbarAction; path: string; name: string; isDir: boolean }) => void;
	} = $props();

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

	let isRenaming = $state(false);
	let newName = $state('');
	let menuOpen = $state(false);
	let menuEl = $state<HTMLDivElement | null>(null);
	let primaryAction = $state<ToolbarAction>('rename');
	let primaryOverride = $state<ToolbarAction | null>(null);
	let globalPrimaryAction = $state<ToolbarAction | null>(null);
	let lastPrimarySnapshot = $state('');
	let lastMenuState = $state(false);
	let menuListeners = $state<DisposableBin | null>(null);

	function logInline(message: string, extra: Record<string, unknown> = {}) {
		// Reduced logging noise - only log state changes, not snapshots
		if (message === 'primary state snapshot') return;
		console.log('[NameCell inline]', message, {
			path: node?.item?.path,
			name: node?.item?.name,
			...extra
		});
	}

	const handleOutsideClick = (event: PointerEvent) => {
		if (!menuOpen) return;
		if (menuEl && !menuEl.contains(event.target as Node)) {
			menuOpen = false;
			logInline('menu closed via outside click');
		}
	};

	const handleMenuKeydown = (event: KeyboardEvent) => {
		if (event.key === 'Escape') {
			menuOpen = false;
			logInline('menu closed via Escape');
		}
	};

	$effect(() => {
		if (menuOpen) {
			if (!menuListeners) {
				menuListeners = new DisposableBin();
				menuListeners.add(
					onDocument('pointerdown', handleOutsideClick, { ns: 'NameCell.inline', capture: true })
				);
				menuListeners.add(
					onDocument('keydown', handleMenuKeydown, { ns: 'NameCell.inline', capture: true })
				);
			}
		} else if (menuListeners) {
			menuListeners.dispose();
			menuListeners = null;
		}
	});

	onDestroy(() => {
		menuListeners?.dispose();
		menuListeners = null;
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

	let showPrimaryInlineIcon = $derived(Boolean(primaryOverride || globalPrimaryAction));

	// 🔥 FIX: Harden rename gating - block for drives, disabled nodes, and root paths
	let allowRename = $derived(
		!node.isDrive &&
		(() => {
			const path = node?.item?.path;
			if (!path) return false;
			// Block rename for drive roots (e.g., C:\, D:\)
			if (path.match(/^[A-Z]:\\?$/i)) return false;
			// Block rename for network paths (\\server\share)
			if (path.startsWith('\\\\')) {
				const parts = path.split('\\').filter(Boolean);
				if (parts.length <= 2) return false; // Root share
			}
			// Block rename for Unix-style root
			if (path === '/') return false;
			return true;
		})()
	);

	let overflowButtons = $derived((() => {
		const buttons = showPrimaryInlineIcon
			? [...baseOverflowButtons, hideOverflowButton]
			: baseOverflowButtons;
		return allowRename ? buttons : buttons.filter((btn) => btn.action !== 'rename');
	})());

	function handleSingleClick(event: MouseEvent) {
		onclick?.({ event });
	}

	function handleDoubleClick(event: MouseEvent) {
		ondblclick?.({ event });
	}

	function onClick(event: MouseEvent) {
		event.stopPropagation();

		// Don't handle clicks when in rename mode
		if (isRenaming) return;

		handleSingleClick(event);
	}

	function onDoubleClick(event: MouseEvent) {
		event.stopPropagation();
		event.preventDefault();

		// Don't handle double-clicks when in rename mode
		if (isRenaming) return;

		handleDoubleClick(event);
	}

	function startRename() {
		if (node.isDrive) return;

		isRenaming = true;
		menuOpen = false;
		newName = node.item.name;

		tick().then(() => {
			const input = document.querySelector<HTMLInputElement>(`[data-rename="${node.item.path}"]`);
			if (input) {
				input.focus();

				// Select only filename without extension (for files)
				if (!node.item.is_directory) {
					const lastDotIndex = input.value.lastIndexOf('.');
					if (lastDotIndex > 0) {
						input.setSelectionRange(0, lastDotIndex);
					} else {
						input.select();
					}
				} else {
					input.select();
				}

				// Add click outside handler
				const handleClickOutside = (e: MouseEvent) => {
					if (!input.contains(e.target as Node)) {
						submitRename();
						document.removeEventListener('click', handleClickOutside);
					}
				};

				// Add the event listener after a short delay to avoid immediate trigger
				setTimeout(() => {
					document.addEventListener('click', handleClickOutside);
				}, 100);
			}
		});
	}

	function submitRename() {
		if (!isRenaming) return;

		const trimmedName = newName.trim();
		if (trimmedName && trimmedName !== node.item.name) {
			onrename?.({
				node,
				oldName: node.item.name,
				newName: trimmedName
			});
		}

		isRenaming = false;
	}

	function cancelRename() {
		isRenaming = false;
		newName = '';
	}

	function onRenameKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			submitRename();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			cancelRename();
		}
	}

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
			if (menuOpen) {
				logInline('closing menu because inline actions disabled');
			}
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
		if (isRenaming) {
			menuOpen = false;
		}
	});

	function toggleMenu(event: MouseEvent) {
		event.stopPropagation();
		if (!$showRowInlineActions) return;
		menuOpen = !menuOpen;
		logInline(menuOpen ? 'overflow menu opened' : 'overflow menu closed');
	}

	function triggerToolbarAction(action: ToolbarAction) {
		menuOpen = false;
		logInline('toolbar action triggered', { action });

		// 🔥 FIX: Collapse expanded menu globally after action
		// So other rows show only primary icon + kebab button
		if ($showP2AutoExpandMenu) {
			showP2AutoExpandMenu.set(false);
		}

		const path = node.item.path;
		const name = node.item.name;
		const isDir = !!node.item.is_directory;
		if (!path) return;

		if (action === 'rename') {
			if (!allowRename || isRenaming) return;
			startRename();
			oninlineAction?.({ action, path, name, isDir });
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

	function handleCellPointerLeave() {
		if (!menuOpen) return;
		menuOpen = false;
		logInline('menu closed due to pointer leave');
	}

	function handleCellFocusOut(event: FocusEvent) {
		const next = event.relatedTarget as Node | null;
		if (next && (event.currentTarget as HTMLElement | null)?.contains(next)) {
			return;
		}
		if (!menuOpen) return;
		menuOpen = false;
		logInline('menu closed due to focus out');
	}
</script>

<div
	class="name-btn"
	class:renaming={isRenaming}
	role="button"
	tabindex="0"
	aria-label={`${node.item.name} - ${node.item.is_directory ? 'folder' : 'file'}`}
	data-name-cell="true"
	onclick={onClick}
	ondblclick={onDoubleClick}
	onpointerleave={handleCellPointerLeave}
	onfocusout={handleCellFocusOut}
	onkeydown={(e) => {
		if (e.key === 'Enter') {
			e.preventDefault();
			onClick({ currentTarget: e.currentTarget, button: 0 } as unknown as MouseEvent);
		} else if (e.key === 'F2') {
			e.preventDefault();
			startRename();
		}
	}}
>
	{#if isRenaming}
		<input
			class="rename-input"
			bind:value={newName}
			data-rename={node.item.path}
			onkeydown={onRenameKeydown}
			data-rename-input="true"
			onmousedown={(e) => e.stopPropagation()}
			onclick={(e) => e.stopPropagation()}
		/>
	{:else}
		<span class="item-name" data-name-text="true" title={node.item.name}>{node.item.name}</span>
		{#if $showRowInlineActions}
			<div class="kebab-menu" class:visible={menuOpen}>
				{#if showPrimaryInlineIcon}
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
	{/if}
</div>

<style>
	.name-btn {
		position: relative;
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: flex-start;
		width: 100%;
		min-width: 0;
		padding: 2px 4px;
		border-radius: 3px;
		cursor: pointer;
		transition: background-color 150ms ease;
		overflow: hidden;
	}

	.name-btn:hover {
		background-color: color-mix(in oklab, var(--row-hover-bg, oklch(var(--b2))) 50%, transparent);
	}

	.name-btn.renaming {
		background-color: var(--row-bg, oklch(var(--b1)));
		border: none;
		padding: 2px 3px;
	}

	.item-name {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: 0.875rem;
		flex: 1;
		min-width: 0;
	}

	.rename-input {
		font-size: 13px;
		border: none;
		background: transparent;
		color: oklch(var(--bc));
		width: 100%;
		padding: 0;
		outline: none;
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
		visibility: hidden;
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
	}

	/* Dark theme: slightly darker solid chip */
	:root[data-theme='dark'] .kebab-menu {
		background-color: oklch(var(--b3)) !important;
	}

	/* 🔥 FIX: Hide kebab-menu on selected rows when NOT hovering */
	:global(.tree-row.selected) .kebab-menu {
		visibility: hidden;
	}

	/* 🔥 FIX: Show on hover (including selected rows) */
	:global(.tree-row.selected:hover) .kebab-menu,
	:global(.tree-row.selected) .name-btn:hover .kebab-menu,
	:global(.tree-row.selected) .name-btn:focus-within .kebab-menu,
	.name-btn:hover .kebab-menu,
	.name-btn:focus-within .kebab-menu {
		visibility: visible;
	}

	/* Show when menu is open (always, even on selected rows) */
	.kebab-menu.visible {
		visibility: visible !important;
	}

	.inline-btn,
	.overflow-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 18px;
		min-height: 18px;
		height: 18px;
		padding: 0;
		border-radius: 4px;
		border: none;
		background: transparent;
		color: inherit;
		cursor: pointer;
		transition: background-color 120ms ease;
		font-size: 12px;
		line-height: 1;
	}

	.inline-btn:hover,
	.overflow-btn:hover,
	.inline-btn:focus-visible,
	.overflow-btn:focus-visible {
		background-color: color-mix(in oklab, var(--row-hover-bg, oklch(var(--b2))) 65%, transparent);
		outline: none;
	}

	.inline-btn.danger,
	.row-mini-toolbar-btn.danger {
		color: var(--error, oklch(var(--er)));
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
		/* SOLID background - no transparency */
		background-color: oklch(var(--b2)) !important;
		opacity: 1 !important;
		backdrop-filter: none !important;
		background-image: none !important;
		transform-origin: center right;
		border-radius: 6px;
		box-shadow: 0 8px 18px rgba(15, 23, 42, 0.25);
		border: 1px solid rgba(148, 163, 184, 0.35);
		z-index: 5;
	}

	:root[data-theme='dark'] .row-mini-toolbar {
		background-color: oklch(var(--b3)) !important;
	}

	.row-mini-toolbar-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 20px;
		min-height: 20px;
		padding: 2px;
		border-radius: 4px;
		border: none;
		background: transparent;
		cursor: pointer;
		font-size: 14px;
		line-height: 1;
		transition: background-color 120ms ease;
	}

	.row-mini-toolbar-btn:last-child {
		margin-left: 4px;
	}

	.row-mini-toolbar-btn:hover,
	.row-mini-toolbar-btn:focus-visible {
		background-color: color-mix(in oklab, var(--row-hover-bg, oklch(var(--b2))) 65%, transparent);
		outline: none;
	}
</style>
