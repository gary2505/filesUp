// src/lib/stores/thumbnails.store.ts

// 🚨 MASTER THUMBNAIL TOGGLE - Set to false to immediately disable thumbnails and unfreeze UI
export const THUMBNAILS_ENABLED = (() => {
	// Re-enabled now that Phase 4+5 performance improvements are in place
	return true; // Performance issues have been resolved with queue management
})();

import { writable, type Readable } from 'svelte/store';
import {
	type GridSize,
	type ThumbnailResultWire,
	type ThumbnailMetadata,
	type ThumbnailCacheEntry,
	THUMBNAIL_DEFAULTS,
	makeCacheKey,
	composeAbortSignal,
	DEBUG_THUMBS
} from '$lib/folderTree/thumbnail/thumbnail.types';
import {
	createThumbnailCache,
	type ThumbnailCachedValue,
	upsertThumbnailFromWire
} from '$lib/folderTree/thumbnail/thumbnail.cache';
import { ThumbnailError, ThumbnailErrorCode } from '$lib/folderTree/thumbnail/thumbnail.types';
import { thumbnailQueue } from '$lib/folderTree/thumbnail/thumbnail.queue';
import { setThumbnailUrlCacheOptions } from '$lib/folderTree/thumbnail/thumbnail.utils';

// Gated logging helpers to prevent console spam
const tlog = (...a: any[]) => {
	if (DEBUG_THUMBS) console.log(...a);
};
const twarn = (...a: any[]) => {
	if (DEBUG_THUMBS) console.warn(...a);
};
const terr = (...a: any[]) => {
	if (DEBUG_THUMBS) console.error(...a);
};

export type ThumbnailsState = {
	/** Number of cached entries. */
	size: number;
	/** Bumps when cache mutates, useful for selective reactions. */
	version: number;
};

export type ThumbnailsReadable = Readable<ThumbnailsState>;

export type EnsureOptions = {
	/** How long to keep the in-memory ObjectURL (not disk cache). */
	ttlMs?: number;
	/** Timeout for the producer (composed with external signal). */
	timeoutMs?: number;
	/** External abort signal (e.g., route change, component destroy). */
	signal?: AbortSignal;
};

export interface ThumbnailsStore extends ThumbnailsReadable {
	/** Return raw cached value by composite key. */
	get(key: string): ThumbnailCachedValue | undefined;

	/** Convenience getter using path/size/maxSide. */
	getByPath(path: string, size: GridSize, maxSide: number): ThumbnailCachedValue | undefined;

	/**
	 * Upsert an entry from a wire result (already produced by your backend).
	 * Creates an ObjectURL and stores revoke() for safe cleanup.
	 */
	upsertFromWire(
		path: string,
		size: GridSize,
		maxSide: number,
		wire: ThumbnailResultWire,
		opts?: { ttlMs?: number }
	): ThumbnailCachedValue;

	/**
	 * Ensure a thumbnail is present; call `producer(signal)` to fetch if missing.
	 * The producer must resolve a `ThumbnailResultWire` (e.g., tauri `invoke`).
	 */
	ensure(
		path: string,
		size: GridSize,
		maxSide: number,
		producer: (signal: AbortSignal) => Promise<ThumbnailResultWire>,
		opts?: EnsureOptions
	): Promise<ThumbnailCachedValue>;

	/** Remove one entry by key (revokes its ObjectURL). */
	delete(key: string): boolean;

	/** Purge expired entries; returns the number removed. */
	purgeExpired(limit?: number): number;

	/** Change LRU capacity (evicts if currently over capacity). */
	resize(newCapacity: number): void;

	/** Clear all entries (revokes all ObjectURLs). */
	clear(): void;

	/** Build the composite cache key your app uses. */
	makeKey(path: string, size: GridSize, maxSide: number): string;
}

export function createThumbnailsStore(capacity = THUMBNAIL_DEFAULTS.cacheLimit): ThumbnailsStore {
	const cache = createThumbnailCache(capacity);

	// Bind ObjectURL LRU to store capacity to prevent over-creation/revocation
	setThumbnailUrlCacheOptions({ maxEntries: capacity });

	// Lightweight observable state (don't mirror the full cache).
	let version = 0;
	const { subscribe, set } = writable<ThumbnailsState>({ size: cache.size, version });

	const bump = () => set({ size: cache.size, version: ++version });

	const api: ThumbnailsStore = {
		subscribe,

		get(key) {
			return cache.get(key);
		},

		getByPath(path, size, maxSide) {
			const key = makeCacheKey(path, size, maxSide);
			return cache.get(key);
		},

		upsertFromWire(path, size, maxSide, wire, opts) {
			const key = makeCacheKey(path, size, maxSide);
			const val = upsertThumbnailFromWire(cache, key, wire, path, size, { ttlMs: opts?.ttlMs });
			bump();
			return val;
		},

		async ensure(path, size, maxSide, producer, opts) {
			// 🚨 Master thumbnail toggle - return empty result if thumbnails disabled
			if (!THUMBNAILS_ENABLED) {
				tlog('🖼️ [ThumbnailStore] 🔴 Thumbnails disabled - returning empty result');
				return {
					url: '',
					timestamp: Date.now(),
					path,
					size,
					width: 0,
					height: 0,
					is_video: false,
					from_cache: true
				};
			}

			const startTime = performance.now();
			const key = makeCacheKey(path, size, maxSide);

			const existing = cache.get(key);
			if (existing) {
				return existing; // Silent cache hit
			}

			// Silent - only errors are logged

			const timeoutMs = opts?.timeoutMs ?? THUMBNAIL_DEFAULTS.timeoutMs;
			const { signal, cleanup } = composeAbortSignal(timeoutMs, opts?.signal);

			try {
				// Use the new generation-based queue
				const adaptedProducer = (
					queuePath: string,
					queueMaxSide: number,
					queueSignal: AbortSignal
				) => {
					return producer(queueSignal);
				};
				const wire = await thumbnailQueue.enqueue_legacy(
					path,
					size,
					maxSide,
					signal,
					adaptedProducer
				);

				const val = upsertThumbnailFromWire(cache, key, wire, path, size, { ttlMs: opts?.ttlMs });

				bump();
				return val;
			} catch (err) {
				const errorTime = performance.now();
				const errorDuration = errorTime - startTime;

				// 🔧 FIX: Check if this is a benign/expected error (check both ThumbnailError AND raw error messages)
				const errorMessage = (err as any)?.message || String(err);

				const isBenignError =
					// Check ThumbnailError codes
					(err instanceof ThumbnailError &&
						(err.code === ThumbnailErrorCode.UNSUPPORTED_FORMAT ||
							err.code === ThumbnailErrorCode.FILE_NOT_FOUND ||
							err.code === ThumbnailErrorCode.ABORTED ||
							err.code === ThumbnailErrorCode.TIMEOUT)) ||
					// 🔧 FIX: AppError with UNKNOWN_ERROR is what Tauri returns for folders/unsupported formats
					((err as any)?.code === 'UNKNOWN_ERROR' && (err as any)?.name === 'AppError') ||
					// Check raw error messages for benign patterns
					errorMessage.includes('Unsupported file format') ||
					errorMessage.includes('Unsupported format') ||
					errorMessage.includes('File not found') ||
					String(err).includes('Unsupported format');

				if (!isBenignError) {
					terr('🖼️ [ThumbnailStore] ❌ Unexpected thumbnail error:', {
						path,
						key,
						error: err,
						errorType: err?.constructor?.name,
						errorCode: err instanceof ThumbnailError ? err.code : 'not-a-ThumbnailError',
						duration: `${errorDuration.toFixed(2)}ms`,
						errorMessage: errorMessage
					});
				}

				// Normalize abort/timeout errors
				if ((err as any)?.name === 'AbortError') {
					throw ThumbnailError.aborted(err);
				}

				// Pass through existing ThumbnailErrors (preserve their error codes)
				if (err instanceof ThumbnailError) {
					throw err;
				}

				// 🔧 FIX: Convert AppError UNKNOWN_ERROR (folders/unsupported) to proper ThumbnailError
				if ((err as any)?.code === 'UNKNOWN_ERROR' && (err as any)?.name === 'AppError') {
					throw new ThumbnailError(
						'Unsupported format: folder or unsupported file type',
						ThumbnailErrorCode.UNSUPPORTED_FORMAT,
						err
					);
				}

				// Check message patterns for other benign cases
				if (
					errorMessage.includes('Unsupported file format') ||
					errorMessage.includes('Unsupported format')
				) {
					throw new ThumbnailError(errorMessage, ThumbnailErrorCode.UNSUPPORTED_FORMAT, err);
				}
				if (errorMessage.includes('File not found')) {
					throw new ThumbnailError(errorMessage, ThumbnailErrorCode.FILE_NOT_FOUND, err);
				}

				// Only wrap truly unexpected errors
				throw ThumbnailError.fromUnknown(ThumbnailErrorCode.IMAGE_PROCESSING_ERROR, err);
			} finally {
				cleanup();
			}
		},

		delete(key) {
			const removed = cache.delete(key);
			if (removed) bump();
			return removed;
		},

		purgeExpired(limit) {
			const n = cache.purgeExpired(limit);
			if (n > 0) bump();
			return n;
		},

		resize(newCapacity) {
			cache.resize(newCapacity);
			bump();
		},

		clear() {
			cache.clear();
			bump();
		},

		makeKey(path, size, maxSide) {
			return makeCacheKey(path, size, maxSide);
		}
	};

	return api;
}

// Export a singleton store for most apps; or create per-view instances as needed.
export const thumbnails = createThumbnailsStore();
