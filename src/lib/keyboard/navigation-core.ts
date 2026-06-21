/**
 * Core navigation controller for keyboard-driven list/tree navigation
 * Provides unified state management and navigation logic across all panels
 */

export interface KeyModifiers {
	ctrl: boolean;
	shift: boolean;
	alt: boolean;
	meta: boolean;
}

export interface NavigationState {
	activeIndex: number;
	selectedIndices: Set<number>;
	anchorIndex: number | null;
	focusedPanelId: string | null;
}

export interface NavigationOptions<T> {
	items: T[];
	multiSelect: boolean;
	onActiveChange: (index: number, item: T | null) => void;
	onSelectionChange: (indices: Set<number>, items: T[]) => void;
	onOpen: (item: T, index: number) => void;
	onEscape?: () => void;
	getItemId?: (item: T, index: number) => string;
}

export class NavigationController<T> {
	private state: NavigationState;
	private options: NavigationOptions<T>;

	constructor(options: NavigationOptions<T>) {
		this.options = options;
		this.state = {
			activeIndex: -1,
			selectedIndices: new Set(),
			anchorIndex: null,
			focusedPanelId: null
		};
	}

	// Core navigation methods
	move(
		delta: number,
		modifiers: KeyModifiers = { ctrl: false, shift: false, alt: false, meta: false }
	): void {
		const items = this.options.items;
		if (items.length === 0) return;

		const newIndex = this.clampIndex(this.state.activeIndex + delta);

		if (modifiers.shift && this.options.multiSelect) {
			this.handleShiftSelection(newIndex);
		} else if (modifiers.ctrl && this.options.multiSelect) {
			this.setActiveIndex(newIndex);
		} else {
			this.setActiveIndex(newIndex);
			if (!modifiers.ctrl) {
				this.clearSelectionExceptActive();
			}
		}

		this.ensureVisible(newIndex);
	}

	setActiveIndex(index: number): void {
		const items = this.options.items;
		if (items.length === 0) {
			this.state.activeIndex = -1;
			this.options.onActiveChange(-1, null);
			return;
		}

		const clampedIndex = this.clampIndex(index);
		if (clampedIndex !== this.state.activeIndex) {
			this.state.activeIndex = clampedIndex;
			const activeItem = items[clampedIndex] || null;
			this.options.onActiveChange(clampedIndex, activeItem);
		}
	}

	selectRange(from: number, to: number): void {
		if (!this.options.multiSelect) return;

		const start = Math.min(from, to);
		const end = Math.max(from, to);
		const newSelection = new Set<number>();

		for (let i = start; i <= end; i++) {
			if (i >= 0 && i < this.options.items.length) {
				newSelection.add(i);
			}
		}

		this.state.selectedIndices = newSelection;
		this.notifySelectionChange();
	}

	toggleSelection(index: number): void {
		if (!this.options.multiSelect) return;

		const clampedIndex = this.clampIndex(index);
		if (this.state.selectedIndices.has(clampedIndex)) {
			this.state.selectedIndices.delete(clampedIndex);
		} else {
			this.state.selectedIndices.add(clampedIndex);
		}

		this.notifySelectionChange();
	}

	selectAll(): void {
		if (!this.options.multiSelect) return;

		this.state.selectedIndices = new Set(
			Array.from({ length: this.options.items.length }, (_, i) => i)
		);
		this.notifySelectionChange();
	}

	clearSelection(): void {
		if (this.state.selectedIndices.size > 0) {
			this.state.selectedIndices.clear();
			this.notifySelectionChange();
		}
	}

	clearSelectionExceptActive(): void {
		const hadSelection = this.state.selectedIndices.size > 0;
		this.state.selectedIndices.clear();

		if (this.state.activeIndex >= 0) {
			this.state.selectedIndices.add(this.state.activeIndex);
		}

		if (hadSelection) {
			this.notifySelectionChange();
		}
	}

	ensureVisible(index: number): void {
		// This will be implemented by individual components
		// that know about their scrolling containers
		const event = new CustomEvent('navigation:ensureVisible', {
			detail: { index, item: this.options.items[index] }
		});
		document.dispatchEvent(event);
	}

	openActiveItem(): void {
		if (this.state.activeIndex >= 0) {
			const item = this.options.items[this.state.activeIndex];
			this.options.onOpen(item, this.state.activeIndex);
		}
	}

	escape(): void {
		if (this.options.onEscape) {
			this.options.onEscape();
		}
	}

	// Handle Shift+Arrow selection
	private handleShiftSelection(newIndex: number): void {
		if (this.state.anchorIndex === null) {
			this.state.anchorIndex = this.state.activeIndex >= 0 ? this.state.activeIndex : 0;
		}

		this.setActiveIndex(newIndex);
		this.selectRange(this.state.anchorIndex, newIndex);
	}

	private clampIndex(index: number): number {
		const length = this.options.items.length;
		if (length === 0) return -1;
		return Math.max(0, Math.min(length - 1, index));
	}

	private notifySelectionChange(): void {
		const selectedItems = Array.from(this.state.selectedIndices)
			.map((index) => this.options.items[index])
			.filter(Boolean);

		this.options.onSelectionChange(this.state.selectedIndices, selectedItems);
	}

	// Getters
	get activeIndex(): number {
		return this.state.activeIndex;
	}

	get activeItem(): T | null {
		return this.state.activeIndex >= 0 ? this.options.items[this.state.activeIndex] : null;
	}

	get selectedIndices(): Set<number> {
		return new Set(this.state.selectedIndices);
	}

	get selectedItems(): T[] {
		return Array.from(this.state.selectedIndices)
			.map((index) => this.options.items[index])
			.filter(Boolean);
	}

	get isEmpty(): boolean {
		return this.options.items.length === 0;
	}

	get hasSelection(): boolean {
		return this.state.selectedIndices.size > 0;
	}

	// Update items (when data changes)
	updateItems(newItems: T[]): void {
		const oldLength = this.options.items.length;
		this.options.items = newItems;

		// Adjust active index if items changed
		if (this.state.activeIndex >= newItems.length) {
			this.setActiveIndex(Math.max(0, newItems.length - 1));
		}

		// Clean up selection indices that are now out of bounds
		const validIndices = new Set<number>();
		for (const index of this.state.selectedIndices) {
			if (index < newItems.length) {
				validIndices.add(index);
			}
		}

		if (validIndices.size !== this.state.selectedIndices.size) {
			this.state.selectedIndices = validIndices;
			this.notifySelectionChange();
		}
	}

	// Reset to initial state
	reset(): void {
		this.state.activeIndex = -1;
		this.state.selectedIndices.clear();
		this.state.anchorIndex = null;
		this.options.onActiveChange(-1, null);
		this.notifySelectionChange();
	}
}
