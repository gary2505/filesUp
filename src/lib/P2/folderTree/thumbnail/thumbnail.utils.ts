// =============================================================================
// Thumbnail Utilities – Hardened + LRU-Cached ObjectURLs
// - Safe base64/dataURL parsing → Uint8Array/Blob/ObjectURL
// - Consistent ThumbnailError wrapping
// - LRU cache for ObjectURLs with TTL + max entries + max bytes
// - Auto-revoke URLs on eviction/clear
// =============================================================================

import { ThumbnailError, ThumbnailErrorCode } from './thumbnail.types';
import type { ThumbnailMetadata, ThumbnailResultWire } from './thumbnail.types';

/** Parsed result of a base64 or data URL string. */
interface ParsedBase64 {
	mime: string;
	base64: string;
}

/** Cache config + item types */
export interface ThumbnailUrlCacheOptions {
	/** Max cached items (default 256) */
	maxEntries: number;
	/** Max total bytes across items (approx blob size; default 64 MiB) */
	maxBytes: number;
	/** Time-to-live per item in ms (0 = no TTL; default 0) */
	ttlMs: number;
}
interface CachedUrl {
	url: string;
	blob: Blob;
	/** Approx bytes used (from Uint8Array length) */
	size: number;
	createdAt: number;
	lastUsedAt: number;
	revoke: () => void;
}

/** ======== Base utilities ======== */

/** Parse a base64 string or data URL into { mime, base64 }. */
function parseBase64OrDataUrl(input: string, mimeFallback = 'image/png'): ParsedBase64 {
	const trimmed = input.trim();

	if (trimmed.startsWith('data:')) {
		// Format: data:[<mime>][;base64],<data>
		const commaIdx = trimmed.indexOf(',');
		if (commaIdx === -1) {
			throw new ThumbnailError(
				'Invalid data URL: missing comma separator',
				ThumbnailErrorCode.IMAGE_PROCESSING_ERROR
			);
		}

		const header = trimmed.slice(5, commaIdx); // after "data:"
		const base64 = trimmed.slice(commaIdx + 1);
		const [mime] = header.split(';');

		return { mime: mime || mimeFallback, base64 };
	}

	// Already raw base64
	return { mime: mimeFallback, base64: trimmed };
}

/** Convert base64 (or data URL) → Uint8Array. */
export function base64ToUint8Array(input: string, mimeFallback = 'image/png'): Uint8Array {
	try {
		const { base64 } = parseBase64OrDataUrl(input, mimeFallback);

		if (typeof atob === 'function') {
			// Browser-safe decode
			const bin = atob(base64);
			const bytes = new Uint8Array(bin.length);
			for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
			return bytes;
		}

		// Node/Tauri fallback
		if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
			return new Uint8Array(Buffer.from(base64, 'base64'));
		}

		throw new Error('No available base64 decoder in this environment');
	} catch (err) {
		throw ThumbnailError.fromUnknown(
			ThumbnailErrorCode.IMAGE_PROCESSING_ERROR,
			err,
			'Failed to decode base64 input'
		);
	}
}

/** Convert base64 (or data URL) → Blob. */
export function base64ToBlob(input: string, mimeFallback = 'image/png'): Blob {
	try {
		const { mime } = parseBase64OrDataUrl(input, mimeFallback);
		const bytes = base64ToUint8Array(input, mimeFallback);
		// Create a new Uint8Array with ArrayBuffer to ensure compatibility
		const compatibleBytes = new Uint8Array(bytes);
		return new Blob([compatibleBytes], { type: mime });
	} catch (err) {
		throw ThumbnailError.fromUnknown(
			ThumbnailErrorCode.IMAGE_PROCESSING_ERROR,
			err,
			'Failed to create Blob from base64 input'
		);
	}
}

/** Convert base64 (or data URL) → ObjectURL, with cleanup handle. */
export function base64ToObjectURL(
	input: string,
	mimeFallback = 'image/png'
): { url: string; revoke: () => void; blob: Blob } {
	try {
		const blob = base64ToBlob(input, mimeFallback);
		const url = URL.createObjectURL(blob);

		return {
			url,
			blob,
			revoke: () => {
				try {
					URL.revokeObjectURL(url);
				} catch {
					/* no-op */
				}
			}
		};
	} catch (err) {
		throw ThumbnailError.fromUnknown(
			ThumbnailErrorCode.IMAGE_PROCESSING_ERROR,
			err,
			'Failed to create ObjectURL from base64 input'
		);
	}
}

/** Safely revoke an ObjectURL (no-throw). */
export function revokeObjectURLSafe(url?: string) {
	if (!url) return;
	try {
		URL.revokeObjectURL(url);
	} catch {
		/* no-op */
	}
}

/** Build a data URL from raw base64 + mime. */
export function toDataUrl(base64: string, mime = 'image/png'): string {
	return `data:${mime};base64,${base64}`;
}

/** Convert wire result (with base64_png) → runtime ThumbnailMetadata. */
export function wireToThumbnailMetadata(
	wire: ThumbnailResultWire
): ThumbnailMetadata & { revoke: () => void } {
	const { url, revoke } = base64ToObjectURL(wire.base64_png, 'image/png');
	return {
		url,
		cached_path: wire.cached_path,
		width: wire.width,
		height: wire.height,
		is_video: wire.is_video,
		revoke
	};
}

/** ======== LRU cache for ObjectURLs ========
 * Keys are caller-provided (e.g., absolute file path + size/mtime + thumbSize).
 * - Map maintains insertion order; we move used items to the end = most-recent.
 * - On put/get we enforce TTL, maxEntries, and maxBytes (evict LRU first).
 */

const DEFAULT_CACHE_OPTIONS: ThumbnailUrlCacheOptions = {
	maxEntries: 256,
	maxBytes: 64 * 1024 * 1024, // 64 MiB
	ttlMs: 0 // disabled by default
};

let cacheOpts: ThumbnailUrlCacheOptions = { ...DEFAULT_CACHE_OPTIONS };
const lru = new Map<string, CachedUrl>();
let totalBytes = 0;

/** Replace global cache options (applies to future inserts). */
export function setThumbnailUrlCacheOptions(opts: Partial<ThumbnailUrlCacheOptions>) {
	cacheOpts = { ...cacheOpts, ...opts };
	enforceLimits(); // in case new limits are stricter
}

/** Clear entire cache, revoking all ObjectURLs. */
export function clearThumbnailUrlCache() {
	for (const [, item] of lru) {
		try {
			item.revoke();
		} catch {
			/* no-op */
		}
	}
	lru.clear();
	totalBytes = 0;
}

/** Cache stats for diagnostics/telemetry. */
export function getThumbnailUrlCacheStats() {
	return {
		entries: lru.size,
		totalBytes,
		maxEntries: cacheOpts.maxEntries,
		maxBytes: cacheOpts.maxBytes,
		ttlMs: cacheOpts.ttlMs
	};
}

/** Get cached item if present and not expired; promotes to MRU. */
function cacheGet(key: string): CachedUrl | undefined {
	const hit = lru.get(key);
	if (!hit) return undefined;

	// TTL check
	if (cacheOpts.ttlMs > 0 && Date.now() - hit.createdAt > cacheOpts.ttlMs) {
		// expired → evict
		evictKey(key, hit);
		return undefined;
	}

	// promote to MRU: delete + set to end
	lru.delete(key);
	hit.lastUsedAt = Date.now();
	lru.set(key, hit);
	return hit;
}

/** Insert or replace an item, enforcing caps. */
function cachePut(key: string, item: CachedUrl) {
	// If replacing, remove old first for accurate byte tracking
	const existing = lru.get(key);
	if (existing) evictKey(key, existing);

	lru.set(key, item);
	totalBytes += item.size;

	enforceLimits();
}

/** Enforce size/entry limits by evicting LRU first. */
function enforceLimits() {
	// Evict by TTL first (cheap sweep)
	if (cacheOpts.ttlMs > 0) {
		const now = Date.now();
		for (const [key, item] of lru) {
			if (now - item.createdAt > cacheOpts.ttlMs) {
				evictKey(key, item);
			}
		}
	}

	// Then maxEntries
	while (lru.size > cacheOpts.maxEntries) {
		const [key, item] = lru.entries().next().value as [string, CachedUrl];
		evictKey(key, item);
	}

	// Then maxBytes
	while (totalBytes > cacheOpts.maxBytes && lru.size > 0) {
		const [key, item] = lru.entries().next().value as [string, CachedUrl];
		evictKey(key, item);
	}
}

/** Remove a key and revoke its URL. */
function evictKey(key: string, item: CachedUrl) {
	lru.delete(key);
	totalBytes -= item.size;
	try {
		item.revoke();
	} catch {
		/* no-op */
	}
}

/** Create or get cached ObjectURL for a given key + base64/dataURL.
 * The key should uniquely represent the thumbnail variant (e.g., `${absPath}|${mtime}|${size}|${thumbSide}`).
 */
export function getOrCreateCachedObjectURL(
	cacheKey: string,
	base64OrDataUrl: string,
	mimeFallback = 'image/png'
): CachedUrl {
	// Fast path: hit
	const hit = cacheGet(cacheKey);
	if (hit) return hit;

	// Miss: create from base64
	try {
		const bytes = base64ToUint8Array(base64OrDataUrl, mimeFallback); // also gives us size
		const compatibleBytes = new Uint8Array(bytes);
		const blob = new Blob([compatibleBytes], {
			type: parseBase64OrDataUrl(base64OrDataUrl, mimeFallback).mime
		});
		const url = URL.createObjectURL(blob);

		const item: CachedUrl = {
			url,
			blob,
			size: bytes.byteLength,
			createdAt: Date.now(),
			lastUsedAt: Date.now(),
			revoke: () => {
				try {
					URL.revokeObjectURL(url);
				} catch {
					/* no-op */
				}
			}
		};

		cachePut(cacheKey, item);
		return item;
	} catch (err) {
		throw ThumbnailError.fromUnknown(
			ThumbnailErrorCode.IMAGE_PROCESSING_ERROR,
			err,
			'Failed to create cached ObjectURL'
		);
	}
}

/** Cached version of wire → runtime conversion.
 * Provide a stable cacheKey for the image variant.
 */
export function wireToThumbnailMetadataCached(
	cacheKey: string,
	wire: ThumbnailResultWire
): ThumbnailMetadata & { revoke: () => void } {
	const item = getOrCreateCachedObjectURL(cacheKey, wire.base64_png, 'image/png');
	// note: return a *proxy* revoke that only revokes this specific item's URL;
	// it does not remove from cache (use clearThumbnailUrlCache for that).
	return {
		url: item.url,
		cached_path: wire.cached_path,
		width: wire.width,
		height: wire.height,
		is_video: wire.is_video,
		revoke: item.revoke
	};
}
