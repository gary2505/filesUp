import { writable } from 'svelte/store';

/**
 * Normalize path for consistent comparison
 */
function normalize(path: string): string {
	// Remove extended path prefix and normalize to lowercase
	return path.replace(/^\\\\\?\\/, '').toLowerCase();
}

/**
 * SHARED Deleted Items Store - used by P1, P2, and P3 panels
 *
 * Tracks paths of items that have been deleted but not yet permanently removed.
 * Used for optimistic delete overlay - items stay in tree but are visually marked as deleted.
 * Undo simply removes paths from this set.
 *
 * Cross-panel sync: When P2 deletes a file, P3 sees it removed immediately (and vice versa).
 */
const _store = writable<Set<string>>(new Set());

export const deletedItems = {
	subscribe: _store.subscribe,

	/**
	 * Mark paths as deleted (optimistic delete)
	 */
	add: (paths: string[]) => {
		_store.update((set) => {
			const next = new Set(set); // IMPORTANT: Always create new Set for reactivity
			for (const p of paths) {
				next.add(normalize(p));
			}
			console.log('[DeletedItems:SHARED] ➕ Added:', paths, '→ size', next.size);
			return next;
		});
	},

	/**
	 * Remove paths from deleted overlay (undo restore)
	 */
	remove: (paths: string[]) => {
		_store.update((set) => {
			const next = new Set(set); // IMPORTANT: Always create new Set for reactivity
			for (const p of paths) {
				next.delete(normalize(p));
			}
			console.log('[DeletedItems:SHARED] ➖ Removed:', paths, '→ size', next.size);
			return next;
		});
	},

	/**
	 * Check if a path is marked as deleted
	 */
	isDeleted: (path: string, set: Set<string>): boolean => {
		const normalized = normalize(path);
		return set.has(normalized);
	},

	/**
	 * Clear all deleted items (e.g., on folder navigation)
	 */
	clear: () => {
		_store.set(new Set());
	}
};
