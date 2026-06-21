/**
 * Stable Node Registry - maintains object identity for tree nodes
 * Prevents DOM reuse issues and excessive re-renders
 *
 * Class-based to support multiple panel instances (P1, P2, P3, P4)
 */

import type { TreeNode, FileItem } from '$lib/shared/core-types';
import { llog } from '$lib/system/logging/llog';

export type IdRegistry = {
	idFor: (path: string) => string;
	reset: () => void;
};

export function makeIdRegistry(prefix = 'node'): IdRegistry {
	const map = new Map<string, string>();
	let counter = 0;
	return {
		idFor(path: string) {
			if (!map.has(path)) {
				map.set(path, `${prefix}-${++counter}`);
			}
			return map.get(path)!;
		},
		reset() {
			map.clear();
			counter = 0;
		}
	};
}

/**
 * NodeRegistry - per-panel instance
 * Each FolderTreePanel should create its own registry
 */
export class NodeRegistry {
	private uidByPath = new Map<string, string>();
	private stableNodeRegistry = new Map<string, TreeNode>();
	private uidCounter = 0;
	private panelId: string;

	constructor(panelId: string) {
		this.panelId = panelId;
	}

	/**
	 * Generate or retrieve stable UID for a path
	 */
	uidFor(path: string): string {
		if (!this.uidByPath.has(path)) {
			this.uidByPath.set(path, `${this.panelId}-${++this.uidCounter}`);
		}
		return this.uidByPath.get(path)!;
	}

	/**
	 * Get or create stable node object (same object identity per UID)
	 * CRITICAL: Preserves ALL fields from source item (mtime, ctime, hidden, system, etc.)
	 */
	getStableNode(item: any, existingNode?: TreeNode): TreeNode {
		const path = item.path || item.item?.path;
		const uid = this.uidFor(path);

		if (!this.stableNodeRegistry.has(uid)) {
			// Create new stable node object
			const sourceItem = item.item || item;
			const newNode: TreeNode = {
				item: {
					...sourceItem, // Spread ALL fields from source
					path: path,
					name: item.name || item.item?.name || 'Unknown',
					is_directory:
						item.kind === 'folder' || item.is_directory || item.item?.is_directory || false,
					// Explicitly preserve date fields (they may be lost in type narrowing)
					mtime: sourceItem.mtime,
					ctime: sourceItem.ctime,
					modified: sourceItem.modified
				},
				children: existingNode?.children || [],
				expanded: existingNode?.expanded || false,
				loading: existingNode?.loading || false,
				isDrive: path?.match(/^([A-Z]):\\?$/i) !== null,
				uid: uid
			};
			this.stableNodeRegistry.set(uid, newNode);
		}

		// Update properties but maintain same object identity
		const node = this.stableNodeRegistry.get(uid)!;

		// Update ALL properties from source item (including mtime/ctime/hidden/system/etc)
		const sourceItem = item.item || item;
		Object.assign(node.item, sourceItem);

		// Ensure critical properties are set correctly
		node.item.name = item.name || item.item?.name || node.item.name;
		node.item.path = path;
		node.item.is_directory =
			item.kind === 'folder' || item.is_directory || item.item?.is_directory || false;

		// Explicitly preserve date fields from source (they may be lost in type narrowing)
		if (sourceItem.mtime !== undefined) (node.item as any).mtime = sourceItem.mtime;
		if (sourceItem.ctime !== undefined) (node.item as any).ctime = sourceItem.ctime;
		if (sourceItem.modified !== undefined) (node.item as any).modified = sourceItem.modified;

		// Preserve existing state
		if (existingNode) {
			node.children = existingNode.children;
			node.expanded = existingNode.expanded;
			node.loading = existingNode.loading;
		} else {
			// No existingNode = node appeared as a plain list item (not expanded).
			// Clear stale children from previous navigation to avoid wrong tri-state logic.
			if (node.children.length > 0) {
			}
			node.children = [];
			node.expanded = false;
			node.loading = false;
		}

		return node;
	}

	/**
	 * Ensure node has a UID (generates one if missing)
	 */
	ensureUID(node: TreeNode): TreeNode {
		if (!node.uid) {
			console.warn('[Registry] Node missing UID, generating:', node.item?.path);
			node.uid = this.uidFor(node.item?.path || `fallback-${Date.now()}`);
		}
		return node;
	}

	/**
	 * Clear registry (for testing or panel unmount)
	 */
	clear() {
		this.uidByPath.clear();
		this.stableNodeRegistry.clear();
		this.uidCounter = 0;
	}

	/**
	 * Get registry stats (for debugging)
	 */
	getStats() {
		return {
			paths: this.uidByPath.size,
			nodes: this.stableNodeRegistry.size,
			panelId: this.panelId
		};
	}
}

// ========================================
// Global convenience exports (for backward compatibility and simple cases)
// ========================================

const defaultRegistry = new NodeRegistry('default');

export function uidFor(path: string): string {
	return defaultRegistry.uidFor(path);
}

export function getStableNode(item: any, existingNode?: TreeNode): TreeNode {
	return defaultRegistry.getStableNode(item, existingNode);
}

export function ensureUID(node: TreeNode): TreeNode {
	return defaultRegistry.ensureUID(node);
}

export function clearRegistry() {
	defaultRegistry.clear();
}

export function getRegistryStats() {
	return defaultRegistry.getStats();
}
