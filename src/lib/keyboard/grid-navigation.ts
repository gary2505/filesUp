/**
 * Grid Navigation Controller
 * Advanced navigation for grid/list views with column-aware movement
 */

import { writable, type Writable } from 'svelte/store';

export interface GridDimensions {
	columns: number;
	rows: number;
	totalItems: number;
}

export interface GridPosition {
	row: number;
	column: number;
	index: number;
}

export interface GridNavigationState {
	position: GridPosition;
	dimensions: GridDimensions;
	viewMode: 'list' | 'grid' | 'gallery';
	itemsPerPage: number;
	isActive: boolean;
}

export interface GridNavigationOptions {
	columns?: number;
	itemsPerPage?: number;
	viewMode?: 'list' | 'grid' | 'gallery';
	onPositionChange?: (position: GridPosition) => void;
	onPageChange?: (page: number, direction: 'up' | 'down') => void;
	onViewModeChange?: (mode: 'list' | 'grid' | 'gallery') => void;
}

export class GridNavigation {
	private state: Writable<GridNavigationState>;
	private options: GridNavigationOptions;

	constructor(options: GridNavigationOptions = {}) {
		this.options = {
			columns: 1,
			itemsPerPage: 20,
			viewMode: 'list',
			...options
		};

		this.state = writable<GridNavigationState>({
			position: { row: 0, column: 0, index: 0 },
			dimensions: { columns: this.options.columns!, rows: 0, totalItems: 0 },
			viewMode: this.options.viewMode!,
			itemsPerPage: this.options.itemsPerPage!,
			isActive: false
		});
	}

	/**
	 * Update grid dimensions based on items and container size
	 */
	updateDimensions(totalItems: number, columns?: number): void {
		const cols = columns || this.options.columns || 1;
		const rows = Math.ceil(totalItems / cols);

		this.state.update((state) => ({
			...state,
			dimensions: {
				columns: cols,
				rows,
				totalItems
			}
		}));
	}

	/**
	 * Set active position by index
	 */
	setPosition(index: number): void {
		this.state.update((state) => {
			const { columns } = state.dimensions;
			const clampedIndex = Math.max(0, Math.min(index, state.dimensions.totalItems - 1));
			const row = Math.floor(clampedIndex / columns);
			const column = clampedIndex % columns;

			const newPosition: GridPosition = {
				row,
				column,
				index: clampedIndex
			};

			if (this.options.onPositionChange) {
				this.options.onPositionChange(newPosition);
			}

			return {
				...state,
				position: newPosition,
				isActive: true
			};
		});
	}

	/**
	 * Move by delta (for linear navigation)
	 */
	move(delta: number): boolean {
		const currentState = this.getCurrentState();
		const newIndex = currentState.position.index + delta;

		if (newIndex >= 0 && newIndex < currentState.dimensions.totalItems) {
			this.setPosition(newIndex);
			return true;
		}

		return false;
	}

	/**
	 * Move by grid coordinates
	 */
	moveByGrid(deltaRow: number, deltaColumn: number): boolean {
		const currentState = this.getCurrentState();
		const { position, dimensions } = currentState;

		const newRow = Math.max(0, Math.min(position.row + deltaRow, dimensions.rows - 1));
		const newColumn = Math.max(0, Math.min(position.column + deltaColumn, dimensions.columns - 1));
		const newIndex = newRow * dimensions.columns + newColumn;

		// Ensure we don't go beyond available items
		if (newIndex < dimensions.totalItems) {
			this.setPosition(newIndex);
			return true;
		}

		return false;
	}

	/**
	 * Navigate to start of row
	 */
	moveToRowStart(): boolean {
		const currentState = this.getCurrentState();
		const startIndex = currentState.position.row * currentState.dimensions.columns;
		this.setPosition(startIndex);
		return true;
	}

	/**
	 * Navigate to end of row
	 */
	moveToRowEnd(): boolean {
		const currentState = this.getCurrentState();
		const { position, dimensions } = currentState;
		const endIndex = Math.min(
			(position.row + 1) * dimensions.columns - 1,
			dimensions.totalItems - 1
		);
		this.setPosition(endIndex);
		return true;
	}

	/**
	 * Navigate to first item
	 */
	moveToFirst(): boolean {
		this.setPosition(0);
		return true;
	}

	/**
	 * Navigate to last item
	 */
	moveToLast(): boolean {
		const currentState = this.getCurrentState();
		this.setPosition(currentState.dimensions.totalItems - 1);
		return true;
	}

	/**
	 * Page up navigation
	 */
	pageUp(): boolean {
		const currentState = this.getCurrentState();
		const newIndex = Math.max(0, currentState.position.index - currentState.itemsPerPage);

		if (newIndex !== currentState.position.index) {
			this.setPosition(newIndex);
			if (this.options.onPageChange) {
				this.options.onPageChange(Math.floor(newIndex / currentState.itemsPerPage), 'up');
			}
			return true;
		}

		return false;
	}

	/**
	 * Page down navigation
	 */
	pageDown(): boolean {
		const currentState = this.getCurrentState();
		const newIndex = Math.min(
			currentState.dimensions.totalItems - 1,
			currentState.position.index + currentState.itemsPerPage
		);

		if (newIndex !== currentState.position.index) {
			this.setPosition(newIndex);
			if (this.options.onPageChange) {
				this.options.onPageChange(Math.floor(newIndex / currentState.itemsPerPage), 'down');
			}
			return true;
		}

		return false;
	}

	/**
	 * Toggle between list and grid view modes
	 */
	toggleViewMode(): void {
		this.state.update((state) => {
			const newMode = state.viewMode === 'list' ? 'grid' : 'list';
			const newColumns = newMode === 'grid' ? 4 : 1; // Default grid columns

			// Recalculate dimensions for new view mode
			const rows = Math.ceil(state.dimensions.totalItems / newColumns);

			if (this.options.onViewModeChange) {
				this.options.onViewModeChange(newMode);
			}

			return {
				...state,
				viewMode: newMode,
				dimensions: {
					...state.dimensions,
					columns: newColumns,
					rows
				}
			};
		});
	}

	/**
	 * Set view mode explicitly
	 */
	setViewMode(mode: 'list' | 'grid' | 'gallery', columns?: number): void {
		this.state.update((state) => {
			const cols = columns || (mode === 'grid' || mode === 'gallery' ? 4 : 1);
			const rows = Math.ceil(state.dimensions.totalItems / cols);

			if (this.options.onViewModeChange) {
				this.options.onViewModeChange(mode);
			}

			return {
				...state,
				viewMode: mode,
				dimensions: {
					...state.dimensions,
					columns: cols,
					rows
				}
			};
		});
	}

	/**
	 * Get current state snapshot
	 */
	getCurrentState(): GridNavigationState {
		let currentState: GridNavigationState;
		this.state.subscribe((state) => (currentState = state))();
		return currentState!;
	}

	/**
	 * Get reactive state store
	 */
	get navigationState(): Writable<GridNavigationState> {
		return this.state;
	}

	/**
	 * Check if navigation is active
	 */
	get isActive(): boolean {
		return this.getCurrentState().isActive;
	}

	/**
	 * Get current position
	 */
	get position(): GridPosition {
		return this.getCurrentState().position;
	}

	/**
	 * Get current dimensions
	 */
	get dimensions(): GridDimensions {
		return this.getCurrentState().dimensions;
	}

	/**
	 * Activate grid navigation
	 */
	activate(): void {
		this.state.update((state) => ({
			...state,
			isActive: true
		}));
	}

	/**
	 * Deactivate grid navigation
	 */
	deactivate(): void {
		this.state.update((state) => ({
			...state,
			isActive: false
		}));
	}

	/**
	 * Reset navigation state
	 */
	reset(): void {
		this.state.update((state) => ({
			...state,
			position: { row: 0, column: 0, index: 0 },
			isActive: false
		}));
	}

	/**
	 * Destroy the navigation instance
	 */
	destroy(): void {
		this.deactivate();
	}
}

/**
 * Factory function to create GridNavigation instance
 */
export function createGridNavigation(options?: GridNavigationOptions): GridNavigation {
	return new GridNavigation(options);
}
