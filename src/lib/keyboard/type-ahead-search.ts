// src/lib/keyboard/type-ahead-search.ts
/**
 * Type-ahead Search Controller
 * Provides incremental search functionality for keyboard navigation
 */

import { writable, get } from 'svelte/store';

export interface TypeAheadSearchState {
	isActive: boolean;
	query: string;
	matches: number[];
	currentMatch: number;
	lastUpdate: number;
}

export interface TypeAheadSearchOptions {
	timeout: number; // Time in ms before search clears
	caseSensitive: boolean; // Case-sensitive matching
	matchStart: boolean; // Match only at start of strings
	highlightMatches: boolean; // Whether to highlight matched text
}

const DEFAULT_OPTIONS: TypeAheadSearchOptions = {
	timeout: 2000,
	caseSensitive: false,
	matchStart: true,
	highlightMatches: true
};

export class TypeAheadSearch {
	private searchState = writable<TypeAheadSearchState>({
		isActive: false,
		query: '',
		matches: [],
		currentMatch: -1,
		lastUpdate: 0
	});

	private timeoutId: number | null = null;
	private options: TypeAheadSearchOptions;
	private searchableItems: string[] = [];
	private onMatchCallback?: (index: number) => void;
	private onStateChangeCallback?: (state: TypeAheadSearchState) => void;

	constructor(options: Partial<TypeAheadSearchOptions> = {}) {
		this.options = { ...DEFAULT_OPTIONS, ...options };

		// Subscribe to state changes for callbacks
		this.searchState.subscribe((state) => {
			this.onStateChangeCallback?.(state);
		});
	}

	/**
	 * Set the items to search through
	 */
	setSearchableItems(items: string[]): void {
		this.searchableItems = items;
		this.clearSearch();
	}

	/**
	 * Process a character input for type-ahead search
	 */
	handleCharacter(char: string): boolean {
		// Only handle printable characters
		if (char.length !== 1 || char < ' ') {
			return false;
		}

		const currentState = get(this.searchState);
		const now = Date.now();

		// Clear existing timeout
		if (this.timeoutId) {
			clearTimeout(this.timeoutId);
		}

		// Determine if this is a new search or continuation
		const isNewSearch =
			!currentState.isActive || now - currentState.lastUpdate > this.options.timeout;

		const newQuery = isNewSearch ? char : currentState.query + char;

		// Find matches
		const matches = this.findMatches(newQuery);

		// Update state
		const newState: TypeAheadSearchState = {
			isActive: true,
			query: newQuery,
			matches,
			currentMatch: matches.length > 0 ? matches[0] : -1,
			lastUpdate: now
		};

		this.searchState.set(newState);

		// Navigate to first match if found
		if (matches.length > 0) {
			this.onMatchCallback?.(matches[0]);
		}

		// Set timeout to clear search
		this.timeoutId = window.setTimeout(() => {
			this.clearSearch();
		}, this.options.timeout);

		return matches.length > 0;
	}

	/**
	 * Handle special keys (F3 for next match, Escape to clear)
	 */
	handleSpecialKey(key: string): boolean {
		const currentState = get(this.searchState);

		if (!currentState.isActive) {
			return false;
		}

		switch (key) {
			case 'F3':
				return this.nextMatch();

			case 'Escape':
				this.clearSearch();
				return true;

			case 'Backspace':
				return this.backspace();

			default:
				return false;
		}
	}

	/**
	 * Move to next match (F3 or repeated character)
	 */
	nextMatch(): boolean {
		const currentState = get(this.searchState);

		if (!currentState.isActive || currentState.matches.length === 0) {
			return false;
		}

		const currentIndex = currentState.matches.indexOf(currentState.currentMatch);
		const nextIndex = (currentIndex + 1) % currentState.matches.length;
		const nextMatch = currentState.matches[nextIndex];

		this.searchState.update((state) => ({
			...state,
			currentMatch: nextMatch,
			lastUpdate: Date.now()
		}));

		this.onMatchCallback?.(nextMatch);
		return true;
	}

	/**
	 * Handle backspace in search query
	 */
	backspace(): boolean {
		const currentState = get(this.searchState);

		if (!currentState.isActive || currentState.query.length === 0) {
			return false;
		}

		const newQuery = currentState.query.slice(0, -1);

		if (newQuery.length === 0) {
			this.clearSearch();
			return true;
		}

		// Find matches for shortened query
		const matches = this.findMatches(newQuery);

		this.searchState.update((state) => ({
			...state,
			query: newQuery,
			matches,
			currentMatch: matches.length > 0 ? matches[0] : -1,
			lastUpdate: Date.now()
		}));

		// Navigate to first match
		if (matches.length > 0) {
			this.onMatchCallback?.(matches[0]);
		}

		return true;
	}

	/**
	 * Clear the search state
	 */
	clearSearch(): void {
		if (this.timeoutId) {
			clearTimeout(this.timeoutId);
			this.timeoutId = null;
		}

		this.searchState.set({
			isActive: false,
			query: '',
			matches: [],
			currentMatch: -1,
			lastUpdate: 0
		});
	}

	/**
	 * Find matches in searchable items
	 */
	private findMatches(query: string): number[] {
		if (!query || this.searchableItems.length === 0) {
			return [];
		}

		const searchQuery = this.options.caseSensitive ? query : query.toLowerCase();
		const matches: number[] = [];

		for (let i = 0; i < this.searchableItems.length; i++) {
			const item = this.options.caseSensitive
				? this.searchableItems[i]
				: this.searchableItems[i].toLowerCase();

			const isMatch = this.options.matchStart
				? item.startsWith(searchQuery)
				: item.includes(searchQuery);

			if (isMatch) {
				matches.push(i);
			}
		}

		return matches;
	}

	/**
	 * Get highlight positions for matched text
	 */
	getHighlightPositions(text: string): { start: number; end: number } | null {
		const currentState = get(this.searchState);

		if (!currentState.isActive || !currentState.query || !this.options.highlightMatches) {
			return null;
		}

		const searchQuery = this.options.caseSensitive
			? currentState.query
			: currentState.query.toLowerCase();
		const searchText = this.options.caseSensitive ? text : text.toLowerCase();

		const index = this.options.matchStart
			? searchText.startsWith(searchQuery)
				? 0
				: -1
			: searchText.indexOf(searchQuery);

		if (index === -1) {
			return null;
		}

		return {
			start: index,
			end: index + currentState.query.length
		};
	}

	/**
	 * Set callback for when a match is selected
	 */
	onMatch(callback: (index: number) => void): void {
		this.onMatchCallback = callback;
	}

	/**
	 * Set callback for when search state changes
	 */
	onStateChange(callback: (state: TypeAheadSearchState) => void): void {
		this.onStateChangeCallback = callback;
	}

	/**
	 * Get the current search state (reactive store)
	 */
	get state() {
		return this.searchState;
	}

	/**
	 * Check if search is currently active
	 */
	get isActive(): boolean {
		return get(this.searchState).isActive;
	}

	/**
	 * Get current search query
	 */
	get query(): string {
		return get(this.searchState).query;
	}

	/**
	 * Destroy the search instance and clean up
	 */
	destroy(): void {
		this.clearSearch();
		this.onMatchCallback = undefined;
		this.onStateChangeCallback = undefined;
	}
}

/**
 * Factory function to create a TypeAheadSearch instance
 */
export function createTypeAheadSearch(options?: Partial<TypeAheadSearchOptions>): TypeAheadSearch {
	return new TypeAheadSearch(options);
}
