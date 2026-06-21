// Keyboard navigation utilities for TreeNodeView
import type { TreeNode } from '$lib/shared/core-types';

export interface UseTreeKeyboardOptions {
	node: TreeNode;
	visibleOrder: string[];
	parentKey: string | null;
	selection: any;
}

export function useTreeKeyboard({
	node,
	visibleOrder,
	parentKey,
	selection
}: UseTreeKeyboardOptions) {
	function focusByKey(key: string) {
		const element = document.querySelector(
			`[data-node="${CSS?.escape?.(key) ?? key}"]`
		) as HTMLElement | null;
		element?.focus?.();
	}

	function setFocus(key: string) {
		if (selection?.setAnchor) {
			selection.setAnchor(key);
		} else if (selection?.focus) {
			selection.focus(key);
		} else if (selection?.update) {
			selection.update((s: any) => ({ ...s, anchorId: key, focusedId: key }));
		}
	}

	function move(delta: number) {
		const currentIndex = visibleOrder.indexOf(node.item.path);
		if (currentIndex < 0) return;

		const nextIndex = Math.max(0, Math.min(currentIndex + delta, visibleOrder.length - 1));
		const nextKey = visibleOrder[nextIndex];

		setFocus(nextKey);
		focusByKey(nextKey);
	}

	function onKeydown(event: KeyboardEvent) {
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				move(1);
				break;

			case 'ArrowUp':
				event.preventDefault();
				move(-1);
				break;

			case 'Home':
				event.preventDefault();
				const firstKey = visibleOrder[0];
				if (firstKey) {
					setFocus(firstKey);
					focusByKey(firstKey);
				}
				break;

			case 'End':
				event.preventDefault();
				const lastKey = visibleOrder[visibleOrder.length - 1];
				if (lastKey) {
					setFocus(lastKey);
					focusByKey(lastKey);
				}
				break;

			case 'ArrowRight':
				event.preventDefault();
				const isFolder = node.isDrive || node.item.is_directory;
				if (isFolder && !node.expanded) {
					// Expand folder - parent will handle via store update
					node.expanded = true;
				} else {
					move(1);
				}
				break;

			case 'ArrowLeft':
				event.preventDefault();
				const isFolderExpanded = (node.isDrive || node.item.is_directory) && node.expanded;
				if (isFolderExpanded) {
					// Collapse folder
					node.expanded = false;
				} else if (parentKey) {
					// Move to parent
					setFocus(parentKey);
					focusByKey(parentKey);
				}
				break;

			case 'F2':
				event.preventDefault();
				// Custom rename event can be dispatched by parent component
				break;
		}
	}

	return {
		onKeydown
	};
}
