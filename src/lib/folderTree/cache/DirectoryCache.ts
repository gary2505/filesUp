/**
 * This is DirectoryCache.ts
 * Used by: $lib/cache/dirCache.ts
 * Purpose: Generic LRU cache class with TTL for directory listings, implementing Windows Explorer-style caching with automatic eviction
 * Trigger: Instantiated by dirCache.ts singleton; updated via settings changes
 * Event Flow: set(path, data) → LRU eviction if at capacity → store with timestamp → get(path) → TTL check → return or invalidate → updateConfig() → adjust limits/evict excess
 * Functions: set(path, data), get(path), has(path), invalidate(path), clear(), updateConfig(maxSize, ttlMs), setMaxSize(size), setTTL(ms), getStats()
 */

// src/lib/cache/DirectoryCache.ts
// LRU + TTL cache for directory listings (Windows Explorer pattern)
export interface CacheEntry<T> {
	path: string;
	data: T;
	loadedAt: number;
	version: number;
}

export class DirectoryCache<T = unknown> {
	private cache = new Map<string, CacheEntry<T>>();
	private maxSize: number;
	private ttlMs: number;

	constructor(maxSize = 50, ttlMs = 30_000) {
		this.maxSize = maxSize;
		this.ttlMs = ttlMs;
	}

	/**
	 * Update cache configuration (called when settings change)
	 */
	updateConfig(maxSize?: number, ttlMs?: number): void {
		if (maxSize !== undefined && maxSize !== this.maxSize) {
			console.log(`[DirectoryCache] Updating maxSize: ${this.maxSize} → ${maxSize}`);
			this.maxSize = maxSize;

			// Evict excess entries if new size is smaller
			if (this.cache.size > maxSize) {
				const entries = Array.from(this.cache.entries());
				entries.sort((a, b) => a[1].loadedAt - b[1].loadedAt);
				const toRemove = entries.slice(0, this.cache.size - maxSize);
				toRemove.forEach(([key]) => this.cache.delete(key));
			}
		}

		if (ttlMs !== undefined && ttlMs !== this.ttlMs) {
			console.log(`[DirectoryCache] Updating TTL: ${this.ttlMs}ms → ${ttlMs}ms`);
			this.ttlMs = ttlMs;
		}
	}

	set(path: string, data: T) {
		// LRU eviction: remove oldest if at capacity
		if (this.cache.size >= this.maxSize) {
			let oldestKey = '';
			let oldestTime = Number.POSITIVE_INFINITY;
			for (const [k, v] of this.cache.entries()) {
				if (v.loadedAt < oldestTime) {
					oldestTime = v.loadedAt;
					oldestKey = k;
				}
			}
			if (oldestKey) this.cache.delete(oldestKey);
		}

		this.cache.set(path, {
			path,
			data,
			loadedAt: Date.now(),
			version: Date.now()
		});
	}

	get(path: string): T | null {
		const e = this.cache.get(path);
		if (!e) return null;

		// TTL check
		if (Date.now() - e.loadedAt > this.ttlMs) {
			this.cache.delete(path);
			return null;
		}

		return e.data;
	}

	has(path: string): boolean {
		return !!this.get(path);
	}

	invalidate(path: string) {
		this.cache.delete(path);
	}

	clear() {
		this.cache.clear();
	}

	// For settings integration
	setMaxSize(size: number) {
		this.maxSize = size;
	}

	setTTL(ms: number) {
		this.ttlMs = ms;
	}

	getStats() {
		return {
			size: this.cache.size,
			maxSize: this.maxSize,
			ttlMs: this.ttlMs
		};
	}
}
