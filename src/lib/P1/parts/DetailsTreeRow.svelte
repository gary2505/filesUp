<!-- Details Tree Row - Table row with hierarchy and columns -->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import ExpandButton from '../../folderTree/parts/expand-button.svelte';
	import IconSelect from '../../folderTree/parts/IconSelect.svelte';
	import NameCellWithThumbP1 from '$lib/folderTree/cells/NameCellWithThumbP1.svelte';
	import Self from './DetailsTreeRow.svelte';
	import { onMount } from 'svelte';
	import { fontSize as fontSizeSetting } from '$lib/features/settings/settings-store';
	import {
		getBaseFontSize,
		getAdjustedFontSize,
		type FontSizeSetting
	} from '$lib/shared/fontSizeUtils';
	import { folderTree } from '$lib/settings/registry';

	let {
		node,
		level = 1,
		selection = null,
		showFiles = true,
		chevronController = null,
		iconSize = 'medium',
		onselectNode,
		ondoubleClick,
		onkeydown,
		ontoggle,
		onopenProperties,
		oncontextmenu,
	}: {
		node: TreeNode;
		level: number;
		selection: any;
		showFiles: boolean;
		chevronController: any;
		iconSize: 'small' | 'medium' | 'large' | 'xlarge';
		onselectNode?: (detail: { node: TreeNode; event: MouseEvent }) => void;
		ondoubleClick?: (detail: { node: TreeNode; event: MouseEvent }) => void;
		onkeydown?: (detail: { key: string; node: TreeNode; event: KeyboardEvent }) => void;
		ontoggle?: (detail: { node: TreeNode; path?: string; expanded: boolean }) => void;
		onopenProperties?: (detail: { path: string; name: string; isDirectory: boolean }) => void;
		oncontextmenu?: (detail: { node: TreeNode; x: number; y: number; event: MouseEvent }) => void;
	} = $props();

	// ✅ NOW REACTIVE: Icon size prop for responsive sizing
	export const viewMode: 'list' | 'grid' | 'gallery' | 'details' = 'details'; // External reference only (currently unused)

	// Selection snapshot (store auto-subscription)
	let selectionValue = $derived(selection ? $selection : null);

	// Row selected state
	let isSelected = $derived.by(() => {
		if (!selectionValue) return false;
		if (typeof selection?.isSelected === 'function') return !!selection.isSelected(node.item.path);
		return !!selectionValue.selected?.has?.(node.item.path);
	});

	// ✅ NEW: Column widths (sync with TableHeaders)
	const DEFAULT_WIDTHS = {
		name: 600,
		dateModified: 180,
		size: 120,
		type: 120
	};

	let columnWidths = $state({ ...DEFAULT_WIDTHS });

	onMount(async () => {
		// Load saved widths
		try {
			const sf = await folderTree.loadSession();
			const saved = (sf.p1ColumnWidths as Record<string, number>) ?? {};
			if (saved && Object.keys(saved).length > 0) {
				columnWidths = { ...DEFAULT_WIDTHS, ...saved };
			}
		} catch (e) {
			// Use defaults
		}
	});

	// Map iconSize to InlineThumb size format
	let thumbnailSize: 'xs' | 'sm' | 'md' | 'lg' = $derived(
		iconSize === 'small'
			? 'xs'
			: iconSize === 'medium'
				? 'sm'
				: iconSize === 'large'
					? 'md'
					: 'lg');

	// Dynamic font sizes based on fontSize setting and iconSize: name and secondary
	let fontClass: string = $state('');
	let secondaryFontClass: string = $state('');
	$effect(() => {
		const baseFontSize = getBaseFontSize($fontSizeSetting as FontSizeSetting);
		const sizes = getAdjustedFontSize(baseFontSize, iconSize);
		fontClass = `text-[${sizes.name}px]`;
		secondaryFontClass = `text-[${sizes.secondary}px]`;
	});
	let paddingClass = $derived(
		iconSize === 'small'
			? 'py-[2px] px-1'
			: iconSize === 'medium'
				? 'py-0.5 px-2'
				: iconSize === 'large'
					? 'py-1 px-2'
					: 'py-1.5 px-2');
	let isSmall = $derived(iconSize === 'small');

	// ✅ LOGGING: Monitor size changes
	$effect(() => {
		console.log('📊 [DetailsTreeRow] Size changed:', {
			nodeName: node.item.name,
			iconSize,
			isSmall,
			fontClass,
			paddingClass
		});
	});

	function handleClick(event: MouseEvent) {
		onselectNode?.({ node, event });
	}

	function handleSizeClick(event: MouseEvent) {
		event.stopPropagation();
		onopenProperties?.({
			path: node.item.path,
			name: node.item.name,
			isDirectory: node.item.is_directory
		});
	}

	function handleDoubleClick(event: MouseEvent) {
		ondoubleClick?.({ node, event });
	}

	function handleContextMenu(event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		oncontextmenu?.({ node, x: event.clientX, y: event.clientY, event });
	}

	function handleKeydown(event: KeyboardEvent) {
		onkeydown?.({ key: event.key, node, event });
	}

	function handleExpandClick(
		detail: { node: TreeNode; path?: string; expanded: boolean }
	) {
		// ✅ SAFE: Check if stopPropagation exists before calling
		if (event && typeof event.stopPropagation === 'function') {
			event.stopPropagation();
		}

		const { node: toggledNode, expanded } = detail;
		const eventPath = detail.path;
		const rowNodePath = node.item.path;

		console.log('🌳 DetailsTreeRow handleExpandClick received:', {
			nodeName: node.item.name,
			path: node.item.path,
			expanded,
			nodeExpanded: node.expanded,
			isDrive: node.isDrive,
			childrenBefore: node.children?.length
		});

		// 🔍 PATH FORWARDING DEBUG: Track path sources and potential staleness
		console.log('🔄 [DetailsTreeRow] handleExpandClick path analysis:', {
			eventPath,
			rowNodePath,
			pathsMatch: eventPath === rowNodePath,
			eventHasPath: !!eventPath,
			toggledNodePath: toggledNode.item.path,
			allPathsMatch: eventPath === rowNodePath && eventPath === toggledNode.item.path,
			potentialStale: eventPath !== rowNodePath ? 'ROW_NODE_STALE' : null
		});

		// Preserve exact path from ExpandButton, don't use potentially stale node.item.path
		const toggledPath = eventPath ?? toggledNode.item.path;

		console.log('🔄 [DetailsTreeRow] Path forwarding decision:', {
			finalPath: toggledPath,
			source: eventPath ? 'preserved_from_event' : 'fallback_to_toggled_node',
			forwardingTo: 'parent_via_dispatch'
		});

		console.log('🌳 DetailsTreeRow dispatching toggle to parent:', { path: toggledPath, expanded });

		// Dispatch toggle event - parent will handle immutable update
		ontoggle?.({ node: toggledNode, path: toggledPath, expanded });
	}

	function handleIconClick(detail: { node: TreeNode; action: string }) {
		// Handle icon selection - this updates the selection state
		console.log('🌳 DetailsTreeRow handleIconClick received:', {
			nodeName: node.item.name,
			action: detail.action
		});
	}

	function handleNameClick(detail: { event: MouseEvent }) {
		handleClick(detail.event);
	}

	function handleNameDoubleClick(detail: { event: MouseEvent }) {
		handleDoubleClick(detail.event);
	}

	// Format functions (copied from DetailsView.svelte)
	function formatBytes(bytes?: number): string {
		if (!bytes || bytes === 0) return '0 B';
		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	function formatDate(timestamp?: number): string {
		if (!timestamp) return '—';
		const date = new Date(timestamp);
		const month = date.getMonth() + 1;
		const day = date.getDate();
		const year = date.getFullYear();
		const hours = date.getHours().toString().padStart(2, '0');
		const minutes = date.getMinutes().toString().padStart(2, '0');
		return `${month}/${day}/${year} ${hours}:${minutes}`;
	}

	function getFileType(): string {
		if (node.item.is_directory) return 'Folder';
		const name = node.item.name;
		const ext = name.split('.').pop()?.toLowerCase();
		if (!ext) return 'File';
		return ext.toUpperCase() + ' file';
	}

	// 📅 DEBUG: Counter for logging first few files
	let dateDebugCount = 0;

	// Get modified date - check multiple field names
	function getModifiedDate(): string {
		const item = node.item as any;
		// ✅ FIXED: Check mtime (milliseconds), modified (milliseconds or seconds), or fallback
		const timestamp = item.mtime || item.modified || item.modifiedAt || item.dateModified;

		// 📅 DEBUG: Disabled (use convertTreeNodesToFileItems log instead)
		// if (dateDebugCount < 3) {
		//   dateDebugCount++;
		//   console.log('📅 [DATE-DEBUG] DetailsTreeRow getModifiedDate:', {
		//     fileName: node.item.name,
		//     mtime: item.mtime,
		//     modified: item.modified,
		//     modifiedAt: item.modifiedAt,
		//     timestamp: timestamp,
		//     result: timestamp ? formatDate(timestamp < 1e11 ? timestamp * 1000 : timestamp) : '—'
		//   });
		// }

		if (timestamp) {
			// Handle both milliseconds and seconds timestamps
			const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
			return formatDate(ms);
		}
		return '—';
	}
</script>

<!-- Table row with hierarchy indentation -->
<tr
	class="tree-row hover"
	class:selected={isSelected}
	data-node-path={node.item.path}
	onclick={handleClick}
	ondblclick={handleDoubleClick}
	oncontextmenu={handleContextMenu}
	onkeydown={handleKeydown}
>
	<!-- Name Column with hierarchy indentation -->
	<td
		class="name-column {fontClass} {paddingClass} border-r border-base-300"
		style="width: {columnWidths.name}px; max-width: {columnWidths.name}px;"
	>
		<div
			class="name-column-content"
			style="padding-left: {(level - 1) *
				(isSmall ? 12 : 20)}px; display: flex; align-items: center; gap: 0px; overflow: hidden;"
		>
			<!-- Reuse existing working components -->
			<ExpandButton {node} {showFiles} {chevronController} ontoggle={handleExpandClick} />
			<IconSelect {node} {selection} />
			<NameCellWithThumbP1
				path={node.item.path}
				name={node.item.name}
				isDir={node.item.is_directory}
				size={thumbnailSize}
				showInlineActions={false}
				onclick={handleNameClick}
				ondblclick={handleNameDoubleClick}
			/>
		</div>
	</td>

	<!-- Date Modified Column -->
	<td
		class="date-column {secondaryFontClass} {paddingClass} border-r border-base-300"
		style="width: {columnWidths.dateModified}px; max-width: {columnWidths.dateModified}px;"
	>
		{getModifiedDate()}
	</td>

	<!-- Size Column -->
	<td
		class="size-column text-right {secondaryFontClass} opacity-80 {paddingClass} border-r border-base-300 cursor-pointer hover:text-primary transition-colors"
		style="width: {columnWidths.size}px; max-width: {columnWidths.size}px;"
		onclick={handleSizeClick}
		title="Click to open properties"
	>
		<!-- P1 only shows folders, no size needed. Click to see properties. -->
	</td>

	<!-- Type Column with Kebab Menu -->
	<td
		class="type-column {secondaryFontClass} opacity-80 {paddingClass}"
		style="width: {columnWidths.type}px; max-width: {columnWidths.type}px;"
	>
		<div
			class="type-column-content"
			style="display: flex; align-items: center; justify-content: space-between;"
		>
			<span class="type-text">{getFileType()}</span>
			<!-- Kebab menu only (no name/thumb) -->
			<NameCellWithThumbP1
				path={node.item.path}
				name={node.item.name}
				isDir={node.item.is_directory}
				size="xs"
				showInlineActions={true}
				renderOnlyKebab={true}
				onclick={handleNameClick}
				ondblclick={handleNameDoubleClick}
			/>
		</div>
	</td>
</tr>

<!-- Recursive children rendering (for expanded folders) -->
{#if node.expanded && node.children && node.children.length > 0}
	{#key 'children:' + node.uid}
		{#each node.children as child (child.uid)}
			{#key 'row:' + child.uid}
				<Self
					node={child}
					level={level + 1}
					{selection}
					{iconSize}
					{showFiles}
					{chevronController}
					onselectNode={onselectNode}
					ondoubleClick={ondoubleClick}
					onkeydown={onkeydown}
					ontoggle={ontoggle}
					oncontextmenu={oncontextmenu}
				/>
			{/key}
		{/each}
	{/key}
{/if}

<style>
	/* 🔥 FIX: Constrain name column content so kebab-menu doesn't overflow to last column */
	.name-column {
		position: relative;
		min-width: 0;
	}

	.name-column-content {
		position: relative;
		width: 100%;
		min-width: 0;
	}

	/* 🔥 FIX: Type column with kebab-menu on right */
	.type-column {
		position: relative;
	}

	.type-column-content {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		position: relative;
		width: 100%;
	}

	.type-text {
		flex: 0 0 auto;
	}

	/* Row hover/selected styling (match sort-group control) */
	:global(tr.tree-row) {
		transition: background-color 0.15s;
	}
	:global(tr.tree-row:hover) {
		background: oklch(var(--b2));
	}
	:global(tr.tree-row.selected) {
		background: oklch(var(--p) / 0.1);
	}
	:global(tr.tree-row.selected:hover) {
		background: oklch(var(--p) / 0.1);
	}
</style>
