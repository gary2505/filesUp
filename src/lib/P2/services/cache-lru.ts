/**
 * Simple LRU cache for children lists and computed columns
 * Reduces redundant FS reads and sort calculations
 */

export function makeLRU<K, V>(max = 128) {
	const m = new Map<K, V>();
	return {
		get: (k: K) => m.get(k),
		set: (k: K, v: V) => {
			if (m.has(k)) m.delete(k);
			m.set(k, v);
			if (m.size > max) {
				const firstKey = m.keys().next().value;
				if (firstKey !== undefined) m.delete(firstKey);
			}
		},
		has: (k: K) => m.has(k),
		delete: (k: K) => m.delete(k),
		clear: () => m.clear(),
		get size() {
			return m.size;
		}
	};
}

export const lru = {
	children: makeLRU<string, any[]>(128), // path -> children
	keyCols: makeLRU<string, number[]>(128) // (path|sort) -> column key cache
};

// Alias for backward compatibility with old FolderTreePanel
export const createLRU = makeLRU;
