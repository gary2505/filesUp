/**
 * Generic keyboard event handler for navigation components
 * Maps keyboard events to navigation actions with modifier support
 */

import type { NavigationController, KeyModifiers } from './navigation-core';
import type { TypeAheadSearch } from './type-ahead-search';

export interface KeyHandlerOptions<T> {
	navigation: NavigationController<T>;
	typeAheadSearch?: TypeAheadSearch;
	onTypeAhead?: (char: string) => void;
	customKeyMap?: Record<string, (modifiers: KeyModifiers) => boolean>;
	pageSize?: number; // For PageUp/PageDown
}

export function createKeyHandler<T>(options: KeyHandlerOptions<T>) {
	const { navigation, typeAheadSearch, onTypeAhead, customKeyMap = {}, pageSize = 10 } = options;

	return (event: KeyboardEvent): boolean => {
		const { key, ctrlKey, metaKey, shiftKey, altKey } = event;
		const modifiers: KeyModifiers = {
			ctrl: ctrlKey || metaKey, // Mac support
			shift: shiftKey,
			alt: altKey,
			meta: metaKey
		};

		// Handle type-ahead search first (if enabled)
		if (typeAheadSearch) {
			// Handle special type-ahead keys
			if (typeAheadSearch.handleSpecialKey(key)) {
				event.preventDefault();
				return true;
			}

			// Handle printable characters for type-ahead
			if (key.length === 1 && !modifiers.ctrl && !modifiers.alt && !modifiers.meta) {
				if (typeAheadSearch.handleCharacter(key)) {
					event.preventDefault();
					return true;
				}
			}
		}

		// Fallback to legacy onTypeAhead callback
		if (
			!typeAheadSearch &&
			onTypeAhead &&
			key.length === 1 &&
			!modifiers.ctrl &&
			!modifiers.alt &&
			!modifiers.meta
		) {
			onTypeAhead(key);
			event.preventDefault();
			return true;
		}

		// Check custom key mappings
		const customHandler = customKeyMap[key];
		if (customHandler && customHandler(modifiers)) {
			event.preventDefault();
			return true;
		}

		// Handle standard navigation keys
		let handled = false;

		switch (key) {
			case 'ArrowDown':
				navigation.move(1, modifiers);
				handled = true;
				break;

			case 'ArrowUp':
				navigation.move(-1, modifiers);
				handled = true;
				break;

			case 'Home':
				if (modifiers.ctrl) {
					navigation.setActiveIndex(0);
					if (modifiers.shift) {
						navigation.selectRange(0, navigation.activeIndex);
					} else {
						navigation.clearSelectionExceptActive();
					}
				} else {
					navigation.setActiveIndex(0);
					if (!modifiers.shift) {
						navigation.clearSelectionExceptActive();
					}
				}
				handled = true;
				break;

			case 'End':
				const lastIndex = navigation.isEmpty ? -1 : options.navigation.updateItems.length - 1;
				if (modifiers.ctrl) {
					navigation.setActiveIndex(lastIndex);
					if (modifiers.shift) {
						navigation.selectRange(navigation.activeIndex, lastIndex);
					} else {
						navigation.clearSelectionExceptActive();
					}
				} else {
					navigation.setActiveIndex(lastIndex);
					if (!modifiers.shift) {
						navigation.clearSelectionExceptActive();
					}
				}
				handled = true;
				break;

			case 'PageDown':
				navigation.move(pageSize, modifiers);
				handled = true;
				break;

			case 'PageUp':
				navigation.move(-pageSize, modifiers);
				handled = true;
				break;

			case ' ': // Space
				if (modifiers.ctrl) {
					navigation.toggleSelection(navigation.activeIndex);
				} else {
					navigation.openActiveItem();
				}
				handled = true;
				break;

			case 'Enter':
				navigation.openActiveItem();
				handled = true;
				break;

			case 'Escape':
				navigation.escape();
				handled = true;
				break;

			case 'a':
			case 'A':
				if (modifiers.ctrl) {
					navigation.selectAll();
					handled = true;
				}
				break;

			case 'Delete':
			case 'Backspace':
				// Let components handle these via custom key mappings
				break;

			default:
				// Handle type-ahead for printable characters
				if (onTypeAhead && isPrintableChar(key)) {
					onTypeAhead(key.toLowerCase());
					handled = true;
				}
				break;
		}

		if (handled) {
			event.preventDefault();
			event.stopPropagation();
		}

		return handled;
	};
}

// Helper function to check if a key represents a printable character
function isPrintableChar(key: string): boolean {
	return key.length === 1 && key >= ' ' && key <= '~';
}

// Utility function for creating key handlers with common patterns
export function createListKeyHandler<T>(options: KeyHandlerOptions<T>) {
	return createKeyHandler({
		...options,
		pageSize: options.pageSize || 10
	});
}

// Key combinations helper
export function createKeyCombo(key: string, modifiers: Partial<KeyModifiers> = {}): string {
	const parts: string[] = [];

	if (modifiers.ctrl) parts.push('Ctrl');
	if (modifiers.alt) parts.push('Alt');
	if (modifiers.shift) parts.push('Shift');
	if (modifiers.meta) parts.push('Meta');

	parts.push(key);

	return parts.join('+');
}

// Common key handler presets
export const CommonKeyMaps = {
	// File operations
	fileOperations: {
		F2: () => {
			/* Rename */ return true;
		},
		Delete: () => {
			/* Delete */ return true;
		},
		F5: () => {
			/* Refresh */ return true;
		}
	},

	// Selection operations
	selectionOperations: {
		Escape: () => {
			/* Clear selection */ return true;
		}
	},

	// Navigation shortcuts
	navigationShortcuts: {
		Backspace: () => {
			/* Go to parent */ return true;
		}
	}
} as const;

// Debounced key handler for rapid key presses
export function createDebouncedKeyHandler<T>(
	options: KeyHandlerOptions<T>,
	debounceMs: number = 50
) {
	let timeoutId: ReturnType<typeof setTimeout> | null = null;
	const handler = createKeyHandler(options);

	return (event: KeyboardEvent): boolean => {
		// Don't debounce navigation keys - they should be immediate
		const immediateKeys = [
			'ArrowUp',
			'ArrowDown',
			'ArrowLeft',
			'ArrowRight',
			'Enter',
			'Escape',
			' '
		];
		if (immediateKeys.includes(event.key)) {
			return handler(event);
		}

		// Debounce other keys (like type-ahead)
		if (timeoutId !== null) {
			clearTimeout(timeoutId);
		}

		timeoutId = setTimeout(() => {
			handler(event);
			timeoutId = null;
		}, debounceMs);

		return true;
	};
}
