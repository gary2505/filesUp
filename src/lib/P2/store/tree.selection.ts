/**
 * Pure selection logic (tri-state, hierarchical)
 * Extracted from component for testability
 */

import type { TreeState, NodeID } from './tree.store';
import type { TreeNode } from '$lib/shared/core-types';

/**
 * Get tri-state for a parent node based on children selection
 */
export function getParentTriState(
	state: TreeState,
	node: TreeNode
): 'checked' | 'mixed' | 'unchecked' {
	if (!node.children || node.children.length === 0) {
		return state.selection.selected.has(node.item.path) ? 'checked' : 'unchecked';
	}

	let checkedCount = 0;
	let totalCount = node.children.length;

	for (const child of node.children) {
		if (state.selection.selected.has(child.item.path)) {
			checkedCount++;
		}
	}

	if (checkedCount === 0) return 'unchecked';
	if (checkedCount === totalCount) return 'checked';
	return 'mixed';
}

/**
 * Toggle hierarchical selection (parent + all children)
 */
export function toggleHierarchicalSelection(state: TreeState, nodePath: string) {
	const isSelected = state.selection.selected.has(nodePath);

	if (isSelected) {
		// Deselect node and all descendants
		state.selection.selected.delete(nodePath);
		deselectDescendants(state, nodePath);
	} else {
		// Select node and all descendants
		state.selection.selected.add(nodePath);
		selectDescendants(state, nodePath);
	}
}

/**
 * Update parent states upward after child selection change
 */
export function updateParentStatesUpward(state: TreeState, childPath: string) {
	// Find parent and update its tri-state
	// This is a simplified version - full implementation would traverse up the tree
	// For now, just ensure the parent's selection state is consistent
}

/**
 * Select all descendants recursively
 */
function selectDescendants(state: TreeState, nodePath: string) {
	const node = findNodeByPath(state, nodePath);
	if (!node || !node.children) return;

	for (const child of node.children) {
		state.selection.selected.add(child.item.path);
		if (child.children && child.children.length > 0) {
			selectDescendants(state, child.item.path);
		}
	}
}

/**
 * Deselect all descendants recursively
 */
function deselectDescendants(state: TreeState, nodePath: string) {
	const node = findNodeByPath(state, nodePath);
	if (!node || !node.children) return;

	for (const child of node.children) {
		state.selection.selected.delete(child.item.path);
		if (child.children && child.children.length > 0) {
			deselectDescendants(state, child.item.path);
		}
	}
}

/**
 * Find node by path (helper)
 */
function findNodeByPath(state: TreeState, path: string): TreeNode | null {
	for (const node of Object.values(state.nodes)) {
		if (node.item.path === path) return node;
	}
	return null;
}
