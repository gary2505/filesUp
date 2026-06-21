/**
 * Tree-specific navigation for hierarchical data structures
 * Handles expand/collapse with arrow keys and parent/child relationships
 */

import { createKeyHandler, type KeyHandlerOptions } from './key-handler';
import type { NavigationController, KeyModifiers } from './navigation-core';

export interface TreeItem {
	id: string;
	children?: TreeItem[];
	expanded?: boolean;
	parent?: TreeItem;
}

export interface TreeNavOptions<T extends TreeItem> extends KeyHandlerOptions<T> {
	getParent: (item: T) => T | null;
	getChildren: (item: T) => T[];
	isExpanded: (item: T) => boolean;
	onExpand: (item: T) => void;
	onCollapse: (item: T) => void;
	flattenedItems: () => T[]; // Function to get current flattened view
}

export function createTreeKeyHandler<T extends TreeItem>(options: TreeNavOptions<T>) {
	const baseHandler = createKeyHandler(options);

	return (event: KeyboardEvent): boolean => {
		// Handle tree-specific keys first
		if (handleTreeSpecificKeys(event, options)) {
			return true;
		}

		// Fallback to base navigation
		return baseHandler(event);
	};
}

function handleTreeSpecificKeys<T extends TreeItem>(
	event: KeyboardEvent,
	options: TreeNavOptions<T>
): boolean {
	const { key, shiftKey, ctrlKey, metaKey } = event;
	const navigation = options.navigation;
	const activeItem = navigation.activeItem;

	if (!activeItem) return false;

	const modifiers: KeyModifiers = {
		ctrl: ctrlKey || metaKey,
		shift: shiftKey,
		alt: event.altKey,
		meta: metaKey
	};

	switch (key) {
		case 'ArrowRight':
			return handleArrowRight(activeItem, options, modifiers);

		case 'ArrowLeft':
			return handleArrowLeft(activeItem, options, modifiers);

		case '*':
			// Expand all children (Windows Explorer behavior)
			if (ctrlKey || metaKey) {
				expandAll(activeItem, options);
				return true;
			}
			break;

		case '+':
		case '=':
			// Expand current item
			if (!options.isExpanded(activeItem)) {
				options.onExpand(activeItem);
				return true;
			}
			break;

		case '-':
			// Collapse current item
			if (options.isExpanded(activeItem)) {
				options.onCollapse(activeItem);
				return true;
			}
			break;
	}

	return false;
}

function handleArrowRight<T extends TreeItem>(
	activeItem: T,
	options: TreeNavOptions<T>,
	modifiers: KeyModifiers
): boolean {
	// If item is collapsed and has children, expand it
	if (!options.isExpanded(activeItem)) {
		const children = options.getChildren(activeItem);
		if (children.length > 0) {
			options.onExpand(activeItem);
			return true;
		}
	} else {
		// If item is expanded, move to first child
		const children = options.getChildren(activeItem);
		if (children.length > 0) {
			const flatItems = options.flattenedItems();
			const currentIndex = flatItems.indexOf(activeItem);
			const firstChildIndex = currentIndex + 1;

			if (firstChildIndex < flatItems.length && flatItems[firstChildIndex] === children[0]) {
				options.navigation.move(1, modifiers);
				return true;
			}
		}
	}

	return false;
}

function handleArrowLeft<T extends TreeItem>(
	activeItem: T,
	options: TreeNavOptions<T>,
	modifiers: KeyModifiers
): boolean {
	// If item is expanded, collapse it
	if (options.isExpanded(activeItem)) {
		const children = options.getChildren(activeItem);
		if (children.length > 0) {
			options.onCollapse(activeItem);
			return true;
		}
	} else {
		// If item is collapsed, move to parent
		const parent = options.getParent(activeItem);
		if (parent) {
			const flatItems = options.flattenedItems();
			const parentIndex = flatItems.indexOf(parent);

			if (parentIndex >= 0) {
				const currentIndex = options.navigation.activeIndex;
				const delta = parentIndex - currentIndex;
				options.navigation.move(delta, modifiers);
				return true;
			}
		}
	}

	return false;
}

function expandAll<T extends TreeItem>(item: T, options: TreeNavOptions<T>): void {
	if (!options.isExpanded(item)) {
		options.onExpand(item);
	}

	const children = options.getChildren(item);
	for (const child of children) {
		expandAll(child, options);
	}
}

// Utility function to flatten tree structure for linear navigation
export function flattenTree<T extends TreeItem>(
	items: T[],
	isExpanded: (item: T) => boolean,
	getChildren: (item: T) => T[]
): T[] {
	const result: T[] = [];

	function traverse(nodes: T[], depth = 0) {
		for (const node of nodes) {
			result.push(node);

			if (isExpanded(node)) {
				const children = getChildren(node);
				if (children.length > 0) {
					traverse(children, depth + 1);
				}
			}
		}
	}

	traverse(items);
	return result;
}

// Helper to build parent relationships in tree data
export function buildParentRelationships<T extends TreeItem>(
	items: T[],
	getChildren: (item: T) => T[]
): void {
	function traverse(nodes: T[], parent?: T) {
		for (const node of nodes) {
			if (parent) {
				node.parent = parent;
			}

			const children = getChildren(node);
			if (children.length > 0) {
				traverse(children, node);
			}
		}
	}

	traverse(items);
}

// Get the visible depth of an item in the tree
export function getItemDepth<T extends TreeItem>(item: T): number {
	let depth = 0;
	let current = item.parent;

	while (current) {
		depth++;
		current = current.parent;
	}

	return depth;
}

// Find next/previous sibling of an item
export function getNextSibling<T extends TreeItem>(
	item: T,
	getChildren: (item: T) => T[]
): T | null {
	const parent = item.parent as T;
	if (!parent) {
		// Root level item - can't determine siblings without root collection
		return null;
	}

	const siblings = getChildren(parent);
	const currentIndex = siblings.indexOf(item);

	return currentIndex >= 0 && currentIndex < siblings.length - 1
		? siblings[currentIndex + 1]
		: null;
}

export function getPreviousSibling<T extends TreeItem>(
	item: T,
	getChildren: (item: T) => T[]
): T | null {
	const parent = item.parent as T;
	if (!parent) {
		return null;
	}

	const siblings = getChildren(parent);
	const currentIndex = siblings.indexOf(item);

	return currentIndex > 0 ? siblings[currentIndex - 1] : null;
}

// Type-ahead search in tree structures
export class TreeTypeAheadSearch<T extends TreeItem> {
	private searchBuffer = '';
	private searchTimeout: ReturnType<typeof setTimeout> | null = null;
	private readonly SEARCH_TIMEOUT = 500;

	constructor(
		private getItemLabel: (item: T) => string,
		private flattenedItems: () => T[]
	) {}

	handleCharacter(char: string, startIndex: number = 0): number | null {
		// Build search buffer
		this.searchBuffer += char.toLowerCase();
		this.resetTimeout();

		// Find matching item starting from current position
		const items = this.flattenedItems();
		const searchFrom = Math.max(0, startIndex);

		// Search forward from current position
		for (let i = searchFrom; i < items.length; i++) {
			if (this.matchesSearch(items[i])) {
				return i;
			}
		}

		// Search from beginning if not found
		for (let i = 0; i < searchFrom; i++) {
			if (this.matchesSearch(items[i])) {
				return i;
			}
		}

		return null;
	}

	private matchesSearch(item: T): boolean {
		const label = this.getItemLabel(item).toLowerCase();
		return label.startsWith(this.searchBuffer);
	}

	private resetTimeout(): void {
		if (this.searchTimeout) {
			clearTimeout(this.searchTimeout);
		}

		this.searchTimeout = setTimeout(() => {
			this.searchBuffer = '';
		}, this.SEARCH_TIMEOUT);
	}

	clearSearch(): void {
		this.searchBuffer = '';
		if (this.searchTimeout) {
			clearTimeout(this.searchTimeout);
			this.searchTimeout = null;
		}
	}

	get currentSearch(): string {
		return this.searchBuffer;
	}
}
