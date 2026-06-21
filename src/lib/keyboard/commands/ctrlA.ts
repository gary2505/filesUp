import type { Writable } from 'svelte/store';

export interface CtrlAContext {
	panelId: 'P1' | 'P2' | 'P3';
	panelName: string;
	getCurrentFolderChildren: () => string[];
	panelSelectedItems: Set<string>;
	globalSelection: {
		toggle: (item: string, selected: boolean) => void;
		selected: Set<string>;
	};
}

export interface CtrlAResult {
	action: 'SELECTED_ALL' | 'DESELECTED_ALL' | 'NO_EFFECT';
	affectedItems: string[];
	childrenCount: number;
}

/**
 * Windows Explorer-style Ctrl+A handler for file manager panels
 *
 * Behavior:
 * - Selects only immediate children of currently opened folder
 * - If all children selected → deselect all
 * - If not all children selected → select all
 * - If no children → no effect
 * - Panel-scoped (no cross-panel interference)
 */
export function handlePanelCtrlA(context: CtrlAContext): CtrlAResult {
	const { panelId, panelName, getCurrentFolderChildren, panelSelectedItems, globalSelection } =
		context;

	try {
		console.log(`[${panelId}] 🔥 Ctrl+A detected - Windows Explorer behavior mode`);

		// Get ONLY the immediate children of the currently opened folder
		const immediateChildren = getCurrentFolderChildren();

		console.log(`[${panelId}] 📁 ${panelName} Ctrl+A - Current folder context:`, {
			panelId,
			panelName,
			currentFolderChildren: immediateChildren,
			childrenCount: immediateChildren.length,
			panelSelectedCount: panelSelectedItems.size,
			globalSelectedCount: globalSelection.selected.size
		});

		// Windows Explorer behavior: if no children in current folder, do nothing
		if (immediateChildren.length === 0) {
			console.log(`[${panelId}] ❌ No children in current folder - Ctrl+A has no effect`);
			return {
				action: 'NO_EFFECT',
				affectedItems: [],
				childrenCount: 0
			};
		}

		// Check if ALL immediate children are already selected in this panel
		const allChildrenSelected = immediateChildren.every((childPath) =>
			panelSelectedItems.has(childPath)
		);

		console.log(`[${panelId}] 🎯 Selection state analysis:`, {
			allChildrenSelected,
			selectedChildren: immediateChildren.filter((path) => panelSelectedItems.has(path)),
			unselectedChildren: immediateChildren.filter((path) => !panelSelectedItems.has(path))
		});

		let action: CtrlAResult['action'];

		if (allChildrenSelected) {
			// Windows Explorer behavior: All children selected → Deselect ALL
			console.log(
				`[${panelId}] ❌ Deselecting all ${immediateChildren.length} children (all were selected)`
			);
			immediateChildren.forEach((childPath) => {
				panelSelectedItems.delete(childPath);
				globalSelection.toggle(childPath, false);
			});
			action = 'DESELECTED_ALL';
		} else {
			// Windows Explorer behavior: Not all children selected → Select ALL
			console.log(
				`[${panelId}] ✅ Selecting all ${immediateChildren.length} children (not all were selected)`
			);
			immediateChildren.forEach((childPath) => {
				panelSelectedItems.add(childPath);
				globalSelection.toggle(childPath, true);
			});
			action = 'SELECTED_ALL';
		}

		console.log(`[${panelId}] 🏁 Panel ${panelId} (${panelName}) Ctrl+A complete:`, {
			action,
			panelSelectedCount: panelSelectedItems.size,
			globalSelectedCount: globalSelection.selected.size,
			affectedItems: immediateChildren.length
		});

		return {
			action,
			affectedItems: immediateChildren,
			childrenCount: immediateChildren.length
		};
	} catch (error) {
		console.error(`[${panelId}] ❌ Error in Ctrl+A handler:`, error);
		return {
			action: 'NO_EFFECT',
			affectedItems: [],
			childrenCount: 0
		};
	}
}

/**
 * Helper to check if Ctrl+A should be ignored (when focus is on input/button/etc.)
 * Updated to be more specific about which elements should block file selection Ctrl+A
 */
export function shouldIgnoreCtrlA(event: KeyboardEvent, panelSelector: string): boolean {
	const target = event.target as HTMLElement;
	if (!target) return false;

	// Check if the event target is actually within this panel
	const panelElement = document.querySelector(panelSelector);
	const isWithinPanel = panelElement && panelElement.contains(target);

	if (!isWithinPanel) {
		console.log(`[CtrlA] Ctrl+A ignored - event target is outside panel ${panelSelector}`);
		return true;
	}

	const tagName = target.tagName.toLowerCase();
	const className = target.className || '';

	// More specific checks for when to ignore Ctrl+A
	const isTextInput =
		tagName === 'input' &&
		(target.getAttribute('type') === 'text' ||
			target.getAttribute('type') === 'search' ||
			target.getAttribute('type') === 'url' ||
			!target.getAttribute('type')); // default input type is text
	const isTextArea = tagName === 'textarea';
	const isContentEditable = target.contentEditable === 'true';
	const isPathInput = className.includes('path-input') || className.includes('rename-input');
	const isSearchInput =
		className.includes('search') ||
		(target.getAttribute('placeholder')?.toLowerCase().includes('search') ?? false);

	// Only ignore Ctrl+A for actual text input elements, not buttons/checkboxes/etc.
	const shouldIgnore =
		isTextInput || isTextArea || isContentEditable || isPathInput || isSearchInput;

	if (shouldIgnore) {
		console.log(`[CtrlA] Ctrl+A ignored - focus is on text input element:`, {
			tagName,
			type: target.getAttribute('type'),
			className,
			isTextInput,
			isTextArea,
			isContentEditable,
			isPathInput,
			isSearchInput
		});
	} else {
		console.log(`[CtrlA] Ctrl+A allowed - element is not a text input:`, {
			tagName,
			type: target.getAttribute('type'),
			className
		});
	}

	return shouldIgnore;
}

/**
 * Robust Ctrl+A key detection
 */
export function isCtrlAKey(event: KeyboardEvent): boolean {
	return (
		(event.ctrlKey || event.metaKey) &&
		(event.key === 'a' || event.key === 'A' || event.code === 'KeyA' || event.keyCode === 65)
	);
}

/**
 * Utility to create a standardized panel Ctrl+A handler
 * This reduces boilerplate in each panel component
 */
export function createPanelCtrlAHandler(
	panelId: 'P1' | 'P2' | 'P3',
	panelName: string,
	panelSelector: string,
	getCurrentFolderChildren: () => string[],
	panelSelectedItems: Set<string>,
	globalSelection: CtrlAContext['globalSelection']
) {
	return (event: KeyboardEvent): CtrlAResult | null => {
		const isCtrlA = isCtrlAKey(event);

		if (!isCtrlA) {
			return null; // Not a Ctrl+A event
		}

		// Check if we should ignore this Ctrl+A
		if (shouldIgnoreCtrlA(event, panelSelector)) {
			console.log(`[${panelId}] Ctrl+A ignored - focus is on input/button element`);
			return null;
		}

		// Prevent the default browser Ctrl+A behavior
		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();

		// Use the shared Ctrl+A handler
		return handlePanelCtrlA({
			panelId,
			panelName,
			getCurrentFolderChildren,
			panelSelectedItems,
			globalSelection
		});
	};
}
