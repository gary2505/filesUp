<!-- Icon with Selection Checkbox Component -->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import { tri } from './tri';
	import { fade } from 'svelte/transition';
	import { llog } from '$lib/system/logging/llog';
	import { get } from 'svelte/store';
	import { getClipboard, removeClipboardItem } from '$lib/features/clipboard/clipboard.store';
	import { showClipboardUpdateModal } from '$lib/features/clipboard/ClipboardUpdateModal.svelte';
	import { appSettings } from '$lib/features/settings/settings-store';

	let { node, selection = null, triState = 'unchecked', toggleHierarchicalSelection = null, updateParentStatesUpward = null, clipUnselectCb = null, title = '', onselectionChange = undefined }: {
		node: TreeNode;
		selection?: any;
		triState?: 'checked' | 'mixed' | 'unchecked';
		toggleHierarchicalSelection?: ((nodePath: string) => void) | null;
		updateParentStatesUpward?: ((childPath: string) => void) | null;
		clipUnselectCb?: ((path: string, kind: 'folder' | 'file') => void) | null;
		title?: string;
		onselectionChange?: (detail: { selection: any; action: string; keys: string[] }) => void;
	} = $props();

	let nodeKey = $derived(node.item.path);
	let isDrive = $derived(!!node.isDrive);
	let isDirectory = $derived(node.item.is_directory || (node.item as any).kind === 'folder');
	let hasSelection = $derived(!!selection);
	let isHovered = $state(false);

	// Get selection state if available
	let sel = $derived(hasSelection ? $selection : null);

	// 🔍 SEARCH: "directory checkbox overlay state" - folders must keep checkbox visible from
	// tri-state alone so first-expand and mixed-state updates do not wait on child mount timing.
	let isSelected = $derived(
		isDirectory
			? triState === 'checked' || triState === 'mixed'
			: sel?.selected?.has?.(nodeKey) || false);

	// Get all descendant keys for tri-state logic
	function getAllDescendantKeys(treeNode: TreeNode, accumulator: string[] = []): string[] {
		accumulator.push(treeNode.item.path);
		if (treeNode.children) {
			treeNode.children.forEach((child) => getAllDescendantKeys(child, accumulator));
		}
		return accumulator;
	}

	function toggleSelection(event: MouseEvent | KeyboardEvent) {
		if (!selection || isDrive) return;
		event.stopPropagation();

		const nodePath = node.item.path;

		// ✅ Use hierarchical selection for ALL directories (mirrors P2 version — don't require loaded children)
		if (toggleHierarchicalSelection && isDirectory) {
			toggleHierarchicalSelection(nodePath);
			const scDetail1 = { selection, action: 'toggle', keys: [nodePath] };
			onselectionChange?.(scDetail1);
		} else {
			// If currently selected and being toggled off, check clipboard
			const _inSel = sel?.selected?.has?.(nodeKey) ?? false;
			if (_inSel) {
				const clip = getClipboard();
				const clipPathsLower = new Set(clip.items.map((i) => i.path.toLowerCase()));
				if (clip.items.length && clipPathsLower.has(nodePath.toLowerCase())) {
					const pref = get(appSettings).clipboardUpdateOnUnselect ?? 'ask';
					if (pref === 'remove') {
						removeClipboardItem(nodePath);
					} else if (pref === 'ask') {
						showClipboardUpdateModal([{ path: nodePath, kind: isDirectory ? 'folder' : 'file' }]);
					}
				}
			}
			// Leaf node - toggle normally
			// console.log('📄 [IconSelect] Leaf node toggle:', nodePath);
			selection.toggle(nodePath, true);
			// Update parent states if needed
			if (updateParentStatesUpward) {
				updateParentStatesUpward(nodePath);
			}
			const scDetail2 = { selection, action: 'toggle', keys: [nodePath] };
			onselectionChange?.(scDetail2);
		}
	}

	function getDriveIcon(): string {
		return 'M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z';
	}

	function getFolderIcon(): string {
		return 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z';
	}

	function getFileIcon(): string {
		return 'M14,2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18A2,2 0 0,0 20,20V8L14,2M18,20H6V4H13V9H18V20Z';
	}
</script>

<div
	class="icon-btn"
	class:disabled={isDrive}
	class:selection-enabled={hasSelection && !isDrive}
	data-hit-zone="icon"
	data-item-path={node.item.path}
	data-is-folder={node.item.is_directory}
	role="button"
	tabindex="0"
	aria-label={isDrive ? 'Drive' : isDirectory ? 'Folder' : 'File'}
	{title}
	onclick={(e) => { e.stopPropagation(); toggleSelection(e); }}
	onmouseenter={() => (isHovered = true)}
	onmouseleave={() => (isHovered = false)}
	onkeydown={(e) => {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			toggleSelection({ currentTarget: e.currentTarget, button: 0 } as unknown as MouseEvent);
		}
	}}
>
	<div class="item-icon" class:dimmed={hasSelection && !isDrive && isSelected}>
		{#if isDrive}
			<svg class="icon drive-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path d={getDriveIcon()} />
			</svg>
		{:else if isDirectory}
			<svg class="icon folder-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path d={getFolderIcon()} />
			</svg>
		{:else}
			<svg class="icon file-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
				<path d={getFileIcon()} />
			</svg>
		{/if}
	</div>

	{#if hasSelection && !isDrive && (isSelected || isHovered)}
		<div
			class="checkbox-overlay"
			role="checkbox"
			tabindex="0"
			aria-checked={triState === 'mixed' ? 'mixed' : triState === 'checked' ? 'true' : 'false'}
			aria-label={triState === 'checked'
				? 'Selected'
				: triState === 'mixed'
					? 'Partially selected'
					: 'Not selected'}
			in:fade={{ duration: 140 }}
			out:fade={{ duration: 110 }}
			onclick={(e) => { e.stopPropagation(); toggleSelection(e); }}
			onkeydown={(e) => {
				if (e.key === ' ' || e.key === 'Enter') {
					e.preventDefault();
					e.stopPropagation();
					toggleSelection(e);
				}
				// allow Ctrl+C/X/V and other shortcuts to bubble to panel
			}}
		>
			<!-- Custom tri-state checkbox matching SelectAllControl -->
			<div
				class="w-4 h-4 border border-base-content/30 flex items-center justify-center text-sm font-bold rounded-sm"
				style:background-color={isDirectory ? '#fef08a' : 'oklch(var(--b1))'}
			>
				{#if triState === 'checked'}
					<span class="text-success">✓</span>
				{:else if triState === 'mixed'}
					<span class="text-warning">–</span>
				{:else}
					<span class="sr-only">Not selected</span>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.icon-btn {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 20px;
		height: 20px;
		margin-right: 6px;
		border-radius: 3px;
		cursor: pointer;
		transition: background-color 150ms ease;
	}

	.icon-btn.selection-enabled:hover {
		background-color: oklch(var(--b3));
	}

	.icon-btn.disabled {
		cursor: default;
	}

	.item-icon {
		transition: opacity 150ms ease;
		margin: 0;
	}

	.item-icon.dimmed {
		opacity: 0.3;
	}

	.icon {
		color: oklch(var(--bc) / 0.8);
	}

	.icon path {
		fill: currentColor !important;
	}

	.drive-icon {
		color: var(--icon-drive, oklch(var(--wa, 67% 0.19 88))) !important;
	}

	.folder-icon {
		color: var(--icon-folder, oklch(var(--wa, 67% 0.19 88))) !important;
	}

	.file-icon {
		color: var(--icon-file, oklch(var(--bc) / 0.6)) !important;
	}

	.checkbox-overlay {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border-width: 0;
	}
</style>
