<!--
====================================================================
FILE: src/lib/folderTree/parts/expand-button.svelte
LINES: 265
USED BY: src/lib/folderTree/parts/TreeRow.svelte, src/lib/folderTree/parts/TreeNodeView.svelte | NOT USED (dead/legacy)
PURPOSE: Renders expand/collapse chevron button for legacy TreeNodeView (P1)
TRIGGER: Imported by TreeRow.svelte, TreeNodeView.svelte; rendered for each node
EVENT FLOW: UI → TreeRow/TreeNodeView → expand-button → toggle event → parent
FUNCTIONS: (component, no exports)
CRITICAL: Handles chevron logic, legacy only, not used in P2/P3
====================================================================
-->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import { onMount, onDestroy } from 'svelte';

	let {
		node,
		showFiles = false,
		disabled = false,
		chevronController = null,
		ontoggle,
		onnode,
		onexpanded,
	}: {
		node: TreeNode;
		showFiles?: boolean;
		disabled?: boolean;
		chevronController?: any;
		ontoggle?: (detail: { node: TreeNode; path?: string; expanded: boolean; mode?: string; collapseSiblings?: boolean; toggleAllSiblings?: boolean }) => void;
		onnode?: (detail: TreeNode) => void;
		onexpanded?: (detail: boolean) => void;
	} = $props();

	// ✅ Spinner derives ONLY from node.loading (no local state!)
	let spinning = $derived(!!node?.loading);

	// Check if this node can expand
	let isFolder = $derived(node.isDrive || node.item.is_directory);
	let hasChildren = $derived(node.children && node.children.length > 0);

	// 🔍 SEARCH: "chevron visibility logic" - determines when to show expand/collapse chevron
	// ✅ Backend provides isEmpty field for folders (camelCase from Rust serde)
	let backendIsEmpty = $derived((node.item as any).isEmpty);
	// ✅ Backend provides hasSubfolders for P1 mode (camelCase from Rust serde)
	let backendHasSubfolders = $derived((node.item as any).hasSubfolders);

	// ✅ P1 mode: check if folder has subfolder children (ignore files)
	let hasSubfolderChildren = $derived(hasChildren && node.children?.some((c) => c.item.is_directory));

	// ✅ Check if folder has relevant children based on showFiles mode
	let hasRelevantChildren = $derived(
		hasChildren &&
		(showFiles
			? true // P2/P3 mode: any children count (files + folders)
			: hasSubfolderChildren)); // P1 mode: only subfolder children count

	// 🔍 SEARCH: "canExpand chevron" - final chevron visibility decision
	// P1 RULE: Hide chevron if folder has no subfolders (even if has files)
	// P2/P3 RULE: Hide chevron only if folder is completely empty
	let canExpand = $derived(
		isFolder &&
		(node.isDrive ||
			(node.expanded && hasRelevantChildren) ||
			node.loading ||
			// P1 mode: use hasSubfolders field if available, else check loaded children
			(!showFiles && !node.expanded && backendHasSubfolders === true) ||
			(!showFiles &&
				!node.expanded &&
				backendHasSubfolders === undefined &&
				backendIsEmpty !== true) ||
			(!showFiles && node.expanded && hasSubfolderChildren) ||
			// P2/P3 mode: show if not empty
			(showFiles && !node.expanded && backendIsEmpty !== true) ||
			(showFiles && node.expanded && hasChildren)));

	// 🎯 Click detection for single/double/ctrl modes
	let clickCount = 0;
	let clickTimer: ReturnType<typeof setTimeout> | null = null;

	function onClick(e: MouseEvent) {
		e.stopPropagation();
		e.preventDefault();

		if (disabled || node?.loading || !canExpand) {
			return;
		}

		// 🎯 Detect Ctrl+Click (highest priority)
		if (e.ctrlKey || e.metaKey) {
			console.log('🎯 [ExpandButton] Ctrl+Click detected:', node.item.name);
			handleCtrlClick();
			return;
		}

		// 🎯 Detect double-click with timer
		clickCount++;

		if (clickCount === 1) {
			// Start timer for double-click detection
			clickTimer = setTimeout(() => {
				// Single click confirmed (no second click within 300ms)
				console.log('✅ [ExpandButton] Single-click:', node.item.name);
				handleSingleClick();
				clickCount = 0;
			}, 300);
		} else if (clickCount === 2) {
			// Double click detected
			console.log('🎯🎯 [ExpandButton] DOUBLE-CLICK:', node.item.name);
			if (clickTimer) {
				clearTimeout(clickTimer);
				clickTimer = null;
			}
			handleDoubleClick();
			clickCount = 0;
		} else if (clickCount > 2) {
			// Triple+ click - ignore, reset counter
			console.warn('⚠️ [ExpandButton] Triple-click ignored:', node.item.name);
			clickCount = 0;
			if (clickTimer) {
				clearTimeout(clickTimer);
				clickTimer = null;
			}
		}
	}

	function handleSingleClick() {
		const eventId = `single-${Date.now()}`;
		console.log(`📤 [${eventId}] SINGLE-CLICK dispatched:`, node.item.name);
		// Normal toggle
		ontoggle?.({
			node,
			path: node.item.path,
			expanded: !node.expanded,
			mode: 'single'
		});
	}

	function handleDoubleClick() {
		const eventId = `double-${Date.now()}`;
		console.log(`📤📤 [${eventId}] DOUBLE-CLICK dispatched:`, node.item.name);
		// Toggle + collapse siblings (focus mode)
		ontoggle?.({
			node,
			path: node.item.path,
			expanded: !node.expanded,
			mode: 'double',
			collapseSiblings: true
		});
	}

	function handleCtrlClick() {
		const eventId = `ctrl-${Date.now()}`;
		console.log(`📤 [${eventId}] CTRL-CLICK dispatched:`, node.item.name);
		// Toggle + expand/collapse all siblings
		ontoggle?.({
			node,
			path: node.item.path,
			expanded: !node.expanded,
			mode: 'ctrl',
			toggleAllSiblings: true
		});
	}

	// ✅ FIX #3: Handle keyboard events (Space/Enter) with stopPropagation
	function onKeydown(e: KeyboardEvent) {
		if (e.key === ' ' || e.key === 'Enter') {
			e.stopPropagation();
			e.preventDefault();
			onClick(e as any);
		}
	}

	// 🎯 CRITICAL: Prevent native double-click event from bubbling to TreeRow
	function onDblClick(e: MouseEvent) {
		e.stopPropagation();
		e.preventDefault();
		console.log('🛑 [ExpandButton] Blocked native dblclick from bubbling to row');
		// Don't call onClick - it's already handled by our custom double-click detection
	}

	// Cleanup timer on destroy
	onDestroy(() => {
		if (clickTimer) {
			clearTimeout(clickTimer);
		}
	});
</script>

{#if canExpand}
	<button
		type="button"
		class="expand-btn"
		data-node-path={node.item.path}
		aria-expanded={node?.expanded}
		aria-busy={spinning}
		aria-label={node.expanded ? 'Collapse' : 'Expand'}
		onclick={onClick}
		ondblclick={onDblClick}
		onkeydown={onKeydown}
		{disabled}
		title={node?.expanded ? 'Collapse' : 'Expand'}
	>
		<!-- ✅ PHASE 1: Always show chevron, never show spinner (optimistic UI) -->
		<!-- 🚨 IF YOU SEE A SPINNING ANIMATION, YOUR BROWSER CACHED THE OLD CODE! -->
		<!-- ⚡ This should ONLY show chevron arrow (▶ / ▼), NEVER a spinning circle! -->
		<svg
			class="expand-icon"
			class:expanded={node.expanded}
			class:loading={spinning}
			width="12"
			height="12"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			data-test="chevron-only-no-spinner"
		>
			<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
		</svg>
		<!-- 🔍 DEBUG: Verify this element in DevTools - should be SVG with path, NOT spinning circle! -->
	</button>
{:else}
	<span class="expand-spacer"></span>
{/if}

<style>
	.expand-btn {
		width: 16px;
		height: 16px;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 3px;
		background: transparent;
		border: none;
		cursor: pointer;
		margin-right: 4px;
		transition: background-color 150ms ease;
	}

	.expand-btn:hover:not(:disabled) {
		background: oklch(var(--b3));
	}

	.expand-btn:disabled {
		cursor: default; /* ❌ NO spinning cursor! Just normal arrow */
		opacity: 0.7;
	}

	.expand-btn[aria-busy='true'] {
		cursor: default; /* ❌ NO spinning cursor! Just normal arrow */
	}

	.expand-icon {
		transition: transform 0.2s ease;
		color: oklch(var(--bc) / 0.7);
		transform: rotate(0deg); /* Default: pointing right (collapsed) */
	}

	.expand-icon.expanded {
		transform: rotate(90deg); /* Expanded: pointing down */
	}

	/* ✅ PHASE 1: Subtle opacity when loading (optional visual feedback) */
	.expand-icon.loading {
		opacity: 0.6;
		/* ❌ NO ANIMATION! Just opacity change for subtle feedback */
	}

	.expand-spacer {
		width: 16px;
		height: 16px;
		margin-right: 4px;
	}

	/* 🗑️ REMOVED: .animate-spin and @keyframes spin - NO SPINNER ANYMORE! */
</style>
