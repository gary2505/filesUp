// Icon cache service that extends existing thumbnail cache infrastructure
// Leverages proven patterns from thumbnails.store.ts

import { thumbnails } from '$lib/stores/thumbnails.store';

export interface IconCacheEntry {
	url: string;
	timestamp: number;
	size: number;
	type: 'builtin' | 'custom' | 'os' | 'thumbnail';
}

export class IconCache {
	private memoryCache = new Map<string, IconCacheEntry>();
	private maxSize = 256; // Same as thumbnail cache limit

	/**
	 * Get cached icon (returns full entry with type info)
	 */
	async get(key: string): Promise<IconCacheEntry | null> {
		const entry = this.memoryCache.get(key);
		if (!entry) return null;

		// Check if cache entry is still valid (24 hours)
		const now = Date.now();
		const maxAge = 24 * 60 * 60 * 1000; // 24 hours

		if (now - entry.timestamp > maxAge) {
			this.memoryCache.delete(key);
			return null;
		}

		return entry;
	}

	/**
	 * Set cached icon
	 */
	async set(
		key: string,
		url: string,
		type: IconCacheEntry['type'] = 'builtin',
		size: number = 32
	): Promise<void> {
		const entry: IconCacheEntry = {
			url,
			timestamp: Date.now(),
			size,
			type
		};

		this.memoryCache.set(key, entry);

		// LRU eviction - remove oldest entries if cache is full
		if (this.memoryCache.size > this.maxSize) {
			const entries = Array.from(this.memoryCache.entries());
			entries.sort((a, b) => a[1].timestamp - b[1].timestamp);

			// Remove oldest 25% of entries
			const toRemove = Math.floor(this.maxSize * 0.25);
			for (let i = 0; i < toRemove; i++) {
				this.memoryCache.delete(entries[i][0]);
			}
		}
	}

	/**
	 * Clear cache
	 */
	clear(): void {
		this.memoryCache.clear();
	}

	/**
	 * Get cache statistics
	 */
	getStats(): {
		size: number;
		maxSize: number;
		entries: Array<{ key: string; type: string; age: number }>;
	} {
		const now = Date.now();
		const entries = Array.from(this.memoryCache.entries()).map(([key, entry]) => ({
			key,
			type: entry.type,
			age: now - entry.timestamp
		}));

		return {
			size: this.memoryCache.size,
			maxSize: this.maxSize,
			entries
		};
	}

	/**
	 * Check if thumbnail is available for this path
	 * Leverages existing thumbnail system
	 */
	async hasThumbnail(path: string, size: 'S' | 'M' | 'L' = 'M'): Promise<boolean> {
		try {
			// Use existing thumbnail store to check if thumbnail exists
			const thumbnail = thumbnails.getByPath(path, size, 96); // Use maxSide 96 for M size
			return thumbnail !== undefined && !thumbnail.url.includes('placeholder');
		} catch (error) {
			return false;
		}
	}

	/**
	 * Get thumbnail URL if available
	 * Integrates with existing thumbnail system
	 */
	getThumbnailUrl(path: string, size: 'S' | 'M' | 'L' = 'M'): string | null {
		try {
			const maxSide = size === 'S' ? 32 : size === 'M' ? 96 : 256;
			const thumbnail = thumbnails.getByPath(path, size, maxSide);
			if (thumbnail && !thumbnail.url.includes('placeholder')) {
				return thumbnail.url;
			}
		} catch (error) {
			// Fall through to return null
		}
		return null;
	}
}

// Global icon cache instance
export const iconCache = new IconCache();
