<!--
====================================================================
FILE: src/lib/folderTree/parts/tree-item.svelte
LINES: 177
USED BY: src/lib/folderTree/parts/tree-node-view.svelte | NOT USED (dead/legacy)
PURPOSE: Renders a single item (file/folder/drive) in legacy TreeNodeView tree (P1)
TRIGGER: Imported by TreeNodeView.svelte, rendered for each node/item
EVENT FLOW: UI → TreeNodeView → TreeItem → events/selection → parent
FUNCTIONS: (component, no exports)
CRITICAL: Legacy only, not used in P2/P3, safe to delete if TreeNodeView unused
====================================================================
-->
<script lang="ts">
		import { createDebugLogger } from '$lib/system/logging/unified-logger';

	const log = createDebugLogger('TreeItem');
	const SCOPE = 'ui' as const;

	// ——— Shared types ———
	interface DriveInfo {
		name: string;
		path: string;
		drive_type: string; // e.g., "fixed", "removable", etc.
	}

	interface FileItem {
		name: string;
		path: string;
		is_directory: boolean;
		size?: number;
	}

	// Unified item type used by this component
	interface TreeItem {
		name: string;
		path: string;
		// Optional props so we can pass either DriveInfo or FileItem safely
		is_directory?: boolean;
		size?: number;
		drive_type?: string;
	}

	type AnyItem = DriveInfo | FileItem | TreeItem;

	// ——— Props ———
	let { item, level = 1, selected = false, expanded = false, hasChildren = false, disabled = false, ontoggle, onselect, onopen }: {
		item: AnyItem;
		level: number;
		selected: boolean;
		expanded: boolean;
		hasChildren: boolean;
		disabled: boolean;
		ontoggle?: (detail: { item: AnyItem; expanded: boolean }) => void;
		onselect?: (detail: { item: AnyItem }) => void;
		onopen?: (detail: { item: AnyItem }) => void;
	} = $props();

	// Type guard for DriveInfo
	function isDrive(i: AnyItem): i is DriveInfo {
		return !!i && 'drive_type' in i && typeof (i as any).drive_type === 'string';
	}

	function onToggle(e: MouseEvent) {
		log.debug(SCOPE, 'toggle', 'Expand button clicked', {
			name: item?.name,
			path: item?.path,
			expanded,
			hasChildren,
			disabled
		});
		e.stopPropagation();
		if (disabled || !hasChildren) {
			log.debug(SCOPE, 'toggle', 'Expand button: disabled or no children');
			return;
		}
		const next = !expanded;
		log.debug(SCOPE, 'toggle', 'Dispatching toggle event', { item, expanded: next });
		ontoggle?.({ item, expanded: next });
	}

	function onSelect() {
		if (disabled) return;
		onselect?.({ item });
	}

	function onOpen(e: MouseEvent) {
		e.stopPropagation();
		if (disabled) return;
		onopen?.({ item });
	}

	// aria-expanded must be boolean, null, or undefined
	// If no children, omit it with null
	let ariaExpanded = $derived(hasChildren ? (expanded ? true : false) : null);

	// aria-selected must be boolean, null, or undefined
	let ariaSelected = $derived(selected ? true : null);
</script>

<li
	role="treeitem"
	class="tree-item group flex items-center gap-1 select-none"
	style={`padding-left: ${Math.max(0, level - 1) * 1.0}rem`}
	aria-selected={ariaSelected}
	aria-expanded={ariaExpanded}
	data-drive-type={item ? (isDrive(item) ? item.drive_type : undefined) : undefined}
	data-path={item ? item.path : undefined}
>
	<!-- Expand / collapse button (shown only if hasChildren) -->
	{#if hasChildren}
		<button
			type="button"
			class="expand-btn w-4 h-4 inline-flex items-center justify-center rounded hover:bg-base-300 focus:outline-none focus:ring transition-colors duration-150"
			aria-label={expanded ? 'Collapse' : 'Expand'}
			title={expanded ? 'Collapse' : 'Expand'}
			onclick={onToggle}
		>
			<!-- v (expanded) or > (collapsed) icons -->
			<svg
				viewBox="0 0 24 24"
				class="w-3 h-3"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				aria-hidden="true"
			>
				{#if expanded}
					<path d="M19 9l-7 7-7-7" />
				{:else}
					<path d="M9 5l7 7-7 7" />
				{/if}
			</svg>
		</button>
	{:else}
		<!-- spacer to align with items that have a button -->
		<span class="w-4 h-4 inline-block"></span>
	{/if}

	<!-- Icon -->
	<span class="icon w-5 h-5 inline-flex items-center justify-center">
		{#if isDrive(item)}
			<!-- Drive icon -->
			<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor" aria-hidden="true">
				<path d="M3 6h18v10H3zM5 4h14v2H5zM7 18h10v2H7z" />
			</svg>
		{:else if item && item.is_directory}
			<!-- Folder icon -->
			<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor" aria-hidden="true">
				<path
					d="M10 4H4a2 2 0 0 0-2 2v2h20V8a2 2 0 0 0-2-2h-8l-2-2zM22 10H2v8a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-8z"
				/>
			</svg>
		{:else}
			<!-- File icon -->
			<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor" aria-hidden="true">
				<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6" />
			</svg>
		{/if}
	</span>

	<!-- Label -->
	<button
		type="button"
		class="label text-left truncate flex-1 px-1 py-0.5 rounded hover:bg-base-200 focus:outline-none focus:ring"
		title={item ? `${item.name} (${item.path})` : ''}
		onclick={() => {
			log.debug(SCOPE, 'select', 'Label clicked, dispatching select event', { item });
			onSelect();
		}}
	>
		{item ? item.name : ''}{#if item && isDrive(item)}
			<span class="opacity-60">({item.drive_type})</span>{/if}
	</button>
</li>

<style>
	.tree-item[aria-selected='true'] .label {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}
	/* Removed empty ruleset for .tree-item[aria-selected="true"] */
	.expand-btn:disabled {
		opacity: 0.5;
		cursor: default;
	}
</style>
