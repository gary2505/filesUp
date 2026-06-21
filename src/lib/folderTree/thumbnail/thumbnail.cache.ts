// thumbnail.cache.ts
import { THUMBNAIL_DEFAULTS, DEBUG_THUMBS } from './thumbnail.types';
import type { GridSize, ThumbnailCacheEntry, ThumbnailResultWire } from './thumbnail.types';
import { base64ToObjectURL, revokeObjectURLSafe } from './thumbnail.utils';

/** Internal entry wrapper to track TTL and per-entry onEvict. */
type Entry<K, V> = {
	value: V;
	expiresAt?: number;
	onEvict?: (value: V, key: K) => void;
};

/** Simple, fast Map-based LRU (by entry count) with optional TTL and eviction hooks. */
export class LRU<K, V> {
	private map = new Map<K, Entry<K, V>>();

	constructor(
		private capacity: number,
		private onEvictGlobal?: (value: V, key: K) => void
	) {
		if (capacity <= 0) throw new Error('LRU capacity must be > 0');
	}

	get size(): number {
		return this.map.size;
	}

	getCapacity(): number {
		return this.capacity;
	}

	resize(newCapacity: number) {
		if (newCapacity <= 0) throw new Error('LRU capacity must be > 0');
		this.capacity = newCapacity;
		this.evictIfNeeded();
	}

	has(key: K): boolean {
		const entry = this.map.get(key);
		if (!entry) return false;
		if (this.isExpired(entry)) {
			this.delete(key);
			return false;
		}
		return true;
	}

	get(key: K): V | undefined {
		const entry = this.map.get(key);
		if (!entry) return undefined;
		if (this.isExpired(entry)) {
			this.delete(key);
			return undefined;
		}
		// mark as recently used: delete + set to push to end
		this.map.delete(key);
		this.map.set(key, entry);
		return entry.value;
	}

	/** Check a value without updating its recency. */
	peek(key: K): V | undefined {
		const entry = this.map.get(key);
		return entry && !this.isExpired(entry) ? entry.value : undefined;
	}

	set(key: K, value: V, opts?: { ttlMs?: number; onEvict?: (value: V, key: K) => void }): V {
		const expiresAt = opts?.ttlMs ? Date.now() + opts.ttlMs : undefined;
		const entry: Entry<K, V> = { value, expiresAt, onEvict: opts?.onEvict };

		const existing = this.map.get(key);
		if (existing) {
			// Ensure URL revocation / cleanup happens when replacing a value
			this.map.delete(key);
			this.runEvictionHooks(existing, key);
		}

		this.map.set(key, entry);
		this.evictIfNeeded();
		return value;
	}

	delete(key: K): boolean {
		const entry = this.map.get(key);
		if (!entry) return false;
		this.map.delete(key);
		this.runEvictionHooks(entry, key);
		return true;
	}

	clear() {
		// Evict all (in insertion order)
		for (const [key, entry] of this.map) {
			this.runEvictionHooks(entry, key);
		}
		this.map.clear();
	}

	/** Remove expired entries (optionally limit work). */
	purgeExpired(limit = Infinity): number {
		let removed = 0;
		for (const [key, entry] of this.map) {
			if (removed >= limit) break;
			if (this.isExpired(entry)) {
				this.map.delete(key);
				this.runEvictionHooks(entry, key);
				removed++;
			}
		}
		return removed;
	}

	/** Add optional background sweeper (opt-in). Returns cleanup function. */
	startAutoPurge(intervalMs = 60000): () => void {
		const handle = setInterval(() => this.purgeExpired(100), intervalMs);
		return () => clearInterval(handle);
	}

	/** Iterate over all keys */
	*keys(): IterableIterator<K> {
		yield* this.map.keys();
	}

	/** Iterate over all non-expired keys */
	*nonExpiredKeys(): IterableIterator<K> {
		for (const [key, entry] of this.map) {
			if (!this.isExpired(entry)) yield key;
		}
	}

	/** Iterate over all non-expired values */
	*values(): IterableIterator<V> {
		for (const entry of this.map.values()) {
			if (!this.isExpired(entry)) yield entry.value;
		}
	}

	private isExpired(entry: Entry<K, V>): boolean {
		return entry.expiresAt !== undefined && entry.expiresAt <= Date.now();
	}

	private evictIfNeeded() {
		while (this.map.size > this.capacity) {
			// least recently used = first Map entry
			const first = this.map.keys().next();
			if (first.done) break;
			const lruKey = first.value;
			const entry = this.map.get(lruKey)!;
			this.map.delete(lruKey);
			this.runEvictionHooks(entry, lruKey);
		}
	}

	private runEvictionHooks(entry: Entry<K, V>, key: K) {
		try {
			entry.onEvict?.(entry.value, key);
		} catch {
			/* ignore */
		}

		try {
			this.onEvictGlobal?.(entry.value, key);
		} catch {
			/* ignore */
		}
	}
}

// -------------------- Thumbnail-specialized helpers --------------------

/** Cache value that can clean up its own object URL with additional metadata. */
export type ThumbnailCachedValue = ThumbnailCacheEntry & {
	revoke?: () => void;
	/** Optional debug metadata */
	lastAccessed?: number;
	hitCount?: number;
	/** Mirrors LRU TTL for debugging (not used for eviction logic) */
	expiresAt?: number;
};

/** Create a thumbnail cache with a sensible default capacity and auto-revocation. */
export function createThumbnailCache(capacity = THUMBNAIL_DEFAULTS.cacheLimit) {
	return new LRU<string, ThumbnailCachedValue>(
		capacity,
		// global onEvict: make sure we revoke any dangling URL
		(val) => {
			try {
				// Idempotent: either the per-entry revoke OR utils' global registry will handle it
				if (val?.revoke) val.revoke();
				else revokeObjectURLSafe(val?.url);
			} catch {
				/* ignore */
			}
		}
	);
}

/** Enhanced get with hit count tracking */
export function getThumbnailWithStats(
	cache: LRU<string, ThumbnailCachedValue>,
	key: string
): ThumbnailCachedValue | undefined {
	const value = cache.get(key);
	if (value) {
		value.lastAccessed = Date.now();
		value.hitCount = (value.hitCount || 0) + 1;
	}
	return value;
}

/**
 * Upsert a wire thumbnail into the cache.
 * - Creates an Object URL from base64.
 * - Stores revoke() callback so eviction/clear() releases memory.
 * - Initializes debug metadata for cache behavior analysis.
 */
export function upsertThumbnailFromWire(
	cache: LRU<string, ThumbnailCachedValue>,
	key: string, // typically makeCacheKey(originalPath, size, maxSide)
	wire: ThumbnailResultWire,
	originalPath: string,
	size: GridSize,
	opts?: { ttlMs?: number }
): ThumbnailCachedValue {
	const now = Date.now();
	// Create/register ObjectURL via shared utils (centralized LRU + safe revoke)
	const { url, revoke } = base64ToObjectURL(wire.base64_png, 'image/png');

	const clog = (...a: any[]) => {
		if (DEBUG_THUMBS) console.log(...a);
	};
	const cerr = (...a: any[]) => {
		if (DEBUG_THUMBS) console.error(...a);
	};

	const value: ThumbnailCachedValue = {
		url,
		timestamp: now,
		path: originalPath,
		size,
		cached_path: wire.cached_path,
		width: wire.width,
		height: wire.height,
		is_video: wire.is_video,
		revoke,
		// optional expiry just for memory-side URL; disk file remains available by path
		expiresAt: opts?.ttlMs ? now + opts.ttlMs : undefined,
		// debug metadata
		lastAccessed: now,
		hitCount: 0
	};

	cache.set(key, value, {
		ttlMs: opts?.ttlMs,
		onEvict: (v) => {
			try {
				if (v?.revoke) v.revoke();
				else revokeObjectURLSafe(v?.url);
			} catch {
				/* ignore */
			}
		}
	});

	// --- Optional: warm the decoder off the main thread (reduces first paint jank) ---
	// Edge/WebView2 supports createImageBitmap; guard to keep it safe everywhere.
	// This is non-blocking; failures are ignored.
	if (typeof window !== 'undefined' && 'createImageBitmap' in window) {
		(async () => {
			try {
				const res = await fetch(url);
				const blob = await res.blob();
				await (createImageBitmap as any)(blob);
				// Warm-decoded - silent (too noisy for 149 files)
			} catch (e) {
				// Quiet unless debugging
				cerr('🖼️ [ThumbCache] Warm-decode skipped', e);
			}
		})();
	}

	return value;
}
