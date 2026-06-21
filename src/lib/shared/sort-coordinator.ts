/**
 * This is src/lib/utils/sort-coordinator.ts
 * Used by: not used
 * Purpose: Coordinates tree sorting without replacing array refs
 * Trigger: Called to update tree order efficiently
 * Event Flow: Updates stores with new order, increments version
 * List of functions: setTreeOrder, updateTreeOrder, getTreeOrder
 */

/**
 * Sort Coordinator - Stable Reference + Order Signal Pattern
 *
 * CORE PRINCIPLE: Never replace the treeNodes array reference.
 * Instead, mutate nodes in-place and drive rendering with a separate order signal.
 *
 * PATTERN:
 * - treeNodes: stable array of TreeNode objects (mutate .viewIndex in place)
 * - treeOrder: Uint32Array of indices (cheap to replace)
 * - orderVersion: monotonic counter (pings reactive blocks)
 *
 * WHY: Replacing array refs triggers massive Svelte reactivity cascade.
 * Updating a typed array + counter is ~1000x cheaper.
 */

import { writable } from 'svelte/store';
import type { TreeNode } from '$lib/shared/core-types';

/**
 * Stable array of TreeNode objects - NEVER REPLACE THIS REFERENCE
 * Mutate .viewIndex or swap elements in-place only
 */
export const treeNodes = writable<TreeNode[]>([]);

/**
 * Order signal: Uint32Array of indices into treeNodes
 * Cheap to replace, drives rendering
 */
export const treeOrder = writable<Uint32Array>(new Uint32Array(0));

/**
 * Monotonic version counter - increment to ping reactive blocks
 * Tie expensive reactive work to this, not to treeNodes
 */
export const orderVersion = writable(0);

/**
 * Update tree order without triggering reactive cascade
 * Call this after sorting instead of reassigning treeNodes
 */
export function setTreeOrder(nodes: TreeNode[]) {
	treeNodes.update((current) => {
		// Reuse array ref, just update contents
		current.length = nodes.length;
		for (let i = 0; i < nodes.length; i++) {
			current[i] = nodes[i];
		}
		return current; // same ref
	});

	// Create order array (cheap)
	const indices = new Uint32Array(nodes.length);
	for (let i = 0; i < nodes.length; i++) indices[i] = i;

	treeOrder.set(indices);
	orderVersion.update((v) => v + 1);
}
