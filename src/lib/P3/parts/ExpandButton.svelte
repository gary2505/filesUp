<!-- Pure Expand/Collapse Button Component - Simplified Production Version -->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	import { onMount, onDestroy } from 'svelte';

	type ToggleDetail = {
		node: TreeNode;
		path?: string;
		expanded: boolean;
		mode?: 'single' | 'double' | 'ctrl';
		collapseSiblings?: boolean;
		toggleAllSiblings?: boolean;
	};

	let { node, showFiles = true, disabled = false, folderSizeLabel = '', chevronController = null, ontoggle = undefined }: { node: TreeNode; showFiles?: boolean; disabled?: boolean; folderSizeLabel?: string; chevronController?: any; ontoggle?: (detail: ToggleDetail) => void } = $props();

	// ✅ Spinner derives ONLY from node.loading (no local state!)
	let spinning = $derived(!!node?.loading);

	// Check if this node can expand
	let isFolder = $derived(node.isDrive || node.item.is_directory);
	let hasChildren = $derived(node.children && node.children.length > 0);

	// ✅ Check if folder has children (P3 shows all: files + folders)
	let hasRelevantChildren = $derived(hasChildren);

	// ✅ Show expand button for folders that:
	// 1. Are drives (always expandable) OR
	// 2. Are NOT empty (backend isEmpty flag OR scanned size "0 B") AND have potential children
	// Note: Rust is_empty → JSON isEmpty (camelCase serialization)
	// FIX: Check hasSubfolders - folder with subfolders should ALWAYS show chevron
	let canExpand = $derived.by(() => {
		const backendIsEmpty = (node.item as any).isEmpty === true; // Backend checked during readDir
		const backendHasSubfolders = (node.item as any).hasSubfolders === true; // Backend says it has subfolders
		const scannedIsEmpty = folderSizeLabel === '0 B'; // P3: Full recursive scan completed

		// ✅ FIX: A folder with subfolders should show chevron even if size is 0 B
		const isDefinitelyEmpty = backendIsEmpty && !backendHasSubfolders;
		const hideDueToSize = scannedIsEmpty && !backendHasSubfolders;

		return (
			isFolder &&
			(node.isDrive ||
				(!isDefinitelyEmpty &&
					!hideDueToSize && // Hide chevron if definitely empty with no subfolders
					((!node.expanded && !node.loading) ||
						(node.expanded && hasRelevantChildren) ||
						(node.loading && hasRelevantChildren))))
		);
	});

	// 🎯 Click detection for single/double/ctrl modes
	let clickCount = 0;
	let clickTimer: ReturnType<typeof setTimeout> | null = null;

	function onClick(e: MouseEvent) {
		// DON'T stopPropagation OR preventDefault - let clicks bubble naturally for dblclick detection
		// Browser needs clean click events to form native dblclick
		console.log('[P2 ExpandButton] onClick:', {
			name: node.item.name,
			clickCount,
			target: e.target
		});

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
		ontoggle?.({ node, path: node.item.path, expanded: !node.expanded, mode: 'single' });
	}

	function handleDoubleClick() {
		const eventId = `double-${Date.now()}`;
		console.log(`📤📤 [${eventId}] DOUBLE-CLICK dispatched:`, node.item.name);
		// Toggle + collapse siblings (focus mode)
		ontoggle?.({ node, path: node.item.path, expanded: !node.expanded, mode: 'double', collapseSiblings: true });
	}

	function handleCtrlClick() {
		const eventId = `ctrl-${Date.now()}`;
		console.log(`📤 [${eventId}] CTRL-CLICK dispatched:`, node.item.name);
		// Toggle + expand/collapse all siblings
		ontoggle?.({ node, path: node.item.path, expanded: !node.expanded, mode: 'ctrl', toggleAllSiblings: true });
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
		data-hit-zone="chevron"
		data-item-path={node.item.path}
		data-is-folder={node.item.is_directory}
		aria-expanded={node?.expanded}
		aria-busy={spinning}
		aria-label={node.expanded ? 'Collapse' : 'Expand'}
		onclick={onClick}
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
		flex-shrink: 0; /* Prevent collapse in flex containers */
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
		display: inline-block;
		width: 16px;
		height: 16px;
		margin-right: 4px;
		flex-shrink: 0; /* Prevent collapse in flex containers */
	}

	/* 🗑️ REMOVED: .animate-spin and @keyframes spin - NO SPINNER ANYMORE! */
</style>
