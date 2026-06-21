// =============================================================================
// Thumbnail Types & Utilities — Phase 2 (production-tuned+hardened)
// Preserves snake_case wire shape for Rust ↔ TS IPC; adds guards, LRU cache,
// base64→Blob helpers, safer AbortSignal composition, and small UI helpers.
// =============================================================================

// 🚨 DEBUG THUMBNAIL LOGGING - Set to false to prevent console spam
export const DEBUG_THUMBS = false; // Disabled for production performance

// ⚡ FIX 1: Lazy-load convertFileSrc for disk-cached thumbnails (avoid base64 decode)
let convertFileSrcSafe: ((p: string) => string) | null = null;
(async () => {
	try {
		const mod = await import('@tauri-apps/api/core');
		convertFileSrcSafe = (mod as any).convertFileSrc ?? null;
	} catch {
		/* web build / not tauri */
	}
})();

/** Literal grid sizes used throughout the UI. */
export type GridSize = 'S' | 'M' | 'L' | 'XL';

/** CSS-ish size string (e.g., '10rem', '160px'). */
export type CSSSize = `${number}${'px' | 'rem' | 'em' | 'vh' | 'vw' | '%'}` | string;

/** Allowed image/video extensions (lowercase, without dot). */
export const SUPPORTED_IMAGE_FORMATS = [
	'png',
	'jpg',
	'jpeg',
	'gif',
	'webp',
	'bmp',
	'ico',
	'tiff',
	'tif',
	'pnm',
	'pbm',
	'pgm',
	'ppm',
	'tga',
	'dds',
	'hdr'
] as const;
export type ImageExt = (typeof SUPPORTED_IMAGE_FORMATS)[number];

export const SUPPORTED_VIDEO_FORMATS = [
	'mp4',
	'm4v',
	'mov',
	'webm',
	'mkv',
	'avi',
	'wmv',
	'flv',
	'mpeg',
	'mpg'
] as const;
export type VideoExt = (typeof SUPPORTED_VIDEO_FORMATS)[number];

export type SupportedExt = ImageExt | VideoExt;

// =============================================================================
// Configuration
// =============================================================================

export interface GridSizeConfig {
	/** Square thumbnail render size (px). */
	thumbnailSize: number;
	/** Suggested tile size for layout. */
	tileSize: CSSSize;
	/** Container spacing class (e.g., Tailwind gap-*). */
	containerClass: string;
	/** Optional: columns hint for responsive layout. */
	minColWidth?: CSSSize;
}

// ✅ OPTIMIZED: All modes use 96px from backend for instant size changes + reasonable memory
// - S mode: 96→48 downscale (compact, 48px tiles, 7+ per row)
// - M mode: 96→112 1.16x upscale (excellent quality, default mode)
// - L mode: 96→288 3x upscale (acceptable for preview grid)
// - XL mode: 96→384 4x upscale (large gallery focus)
// Result: NO regeneration on size change = instant + no freeze
export const GRID_SIZE_CONFIG = {
	S: { thumbnailSize: 96, tileSize: '3rem', containerClass: 'gap-1', minColWidth: '48px' },
	M: { thumbnailSize: 96, tileSize: '7rem', containerClass: 'gap-2', minColWidth: '100px' },
	L: { thumbnailSize: 96, tileSize: '18rem', containerClass: 'gap-3', minColWidth: '260px' },
	XL: { thumbnailSize: 96, tileSize: '24rem', containerClass: 'gap-4', minColWidth: '340px' }
} as const satisfies Record<GridSize, Readonly<GridSizeConfig>>;

export const THUMBNAIL_DEFAULTS = {
	maxSide: 96 as number, // Default to M mode (most common)
	timeoutMs: 25000 as number, // give the backend room on large folders / HDDs
	cacheLimit: 300 as number,
	retryDelay: 1000 as number,
	/** Optional TTL (ms) for in-memory entries. 0 = no TTL. */
	cacheTtlMs: 0 as number
} as const;

// =============================================================================
// Options & Cache
// =============================================================================

export interface ThumbnailOptions {
	/** Max width/height for the generated thumbnail. */
	maxSide?: number; // default: 256
	/** Abort after this many ms (also composes with external AbortSignal). */
	timeoutMs?: number; // default: 25000
	/** External abort signal (from UI or caller). */
	signal?: AbortSignal;
	/** Optional: reject files larger than this many bytes (frontend guard). */
	maxBytes?: number;
}

export interface ThumbnailCacheEntry {
	/** Blob URL for quick display (caller should revoke when purging). */
	url: string;
	/** Cache timestamp (ms since epoch). */
	timestamp: number;
	/** Original absolute path. */
	path: string;
	/** Which UI size variant this entry corresponds to. */
	size: GridSize;
	/** Disk cache location (absolute). */
	cached_path?: string;
	/** Image width in pixels. */
	width: number;
	/** Image height in pixels. */
	height: number;
	/** Whether this is a video thumbnail. */
	is_video: boolean;
	/** Optional: when this entry becomes stale. */
	expiresAt?: number;
}

export interface ThumbnailMetadata {
	/** Blob URL for immediate use (UI). */
	url: string;
	/** Disk cache location (absolute). */
	cached_path: string;
	/** Actual thumbnail dimensions. */
	width: number;
	height: number;
	/** Video vs image indicator. */
	is_video: boolean;
}

// =============================================================================
// Wire (snake_case) result from backend + normalized discriminated union
// =============================================================================

/** Keep wire shape as-is to match Rust JSON (snake_case). */
export interface ThumbnailResultWire {
	cached_path: string; // Absolute path to cached PNG
	base64_png: string; // Base64 PNG for immediate display
	width: number; // Thumbnail dimensions
	height: number;
	is_video: boolean; // Video vs image indicator
	/** Optional: backend may provide timing for chosen frame. */
	frame_time_ms?: number;
	/** Optional: backend may provide duration for videos. */
	duration_ms?: number;
}

/** Friendly camelCase discriminated union for app/internal use. */
export type NormalizedThumbnail =
	| (ThumbnailCommon & { kind: 'image' })
	| (ThumbnailCommon & { kind: 'video'; durationMs?: number; frameTimeMs?: number });

interface ThumbnailCommon {
	cachedPath: string;
	base64Png: string;
	width: number;
	height: number;
	/** Derived flag maintained for easy migration. */
	is_video: boolean;
}

// =============================================================================
// Errors
// =============================================================================

export enum ThumbnailErrorCode {
	FILE_NOT_FOUND = 'FILE_NOT_FOUND',
	UNSUPPORTED_FORMAT = 'UNSUPPORTED_FORMAT',
	IMAGE_PROCESSING_ERROR = 'IMAGE_PROCESSING_ERROR',
	IO_ERROR = 'IO_ERROR',
	CACHE_ERROR = 'CACHE_ERROR',
	FILE_TOO_LARGE = 'FILE_TOO_LARGE',
	TIMEOUT = 'TIMEOUT',
	ABORTED = 'ABORTED',
	TAURI_UNAVAILABLE = 'TAURI_UNAVAILABLE',
	BASE64_DECODE_ERROR = 'BASE64_DECODE_ERROR'
}

/** Uniform error object with machine-readable code. */
export class ThumbnailError extends Error {
	constructor(
		message: string,
		public code: ThumbnailErrorCode,
		public originalError?: unknown
	) {
		super(message);
		this.name = 'ThumbnailError';
	}
	static fromUnknown(
		code: ThumbnailErrorCode,
		err: unknown,
		fallback = 'Thumbnail operation failed'
	) {
		// 🔧 FIX: Provide more informative error messages for non-Error objects
		let message: string;
		if (err instanceof Error) {
			message = err.message;
		} else if (typeof err === 'string') {
			message = err;
		} else if (err && typeof err === 'object') {
			// Try to extract useful info from object errors
			const errorObj = err as any;
			message = errorObj.message || errorObj.error || errorObj.toString?.() || fallback;
		} else {
			message = fallback;
		}
		return new ThumbnailError(message, code, err);
	}
	static timeout(ms: number, err?: unknown) {
		return new ThumbnailError(
			`Thumbnail operation timed out after ${ms}ms`,
			ThumbnailErrorCode.TIMEOUT,
			err
		);
	}
	static aborted(err?: unknown) {
		return new ThumbnailError('Thumbnail operation aborted', ThumbnailErrorCode.ABORTED, err);
	}
}

// =============================================================================
// Guards & Helpers
// =============================================================================

/** Extract a lowercase extension (without dot) from a file path or URL. */
export function extFromPath(path: string): string | null {
	// strip query/hash, handle URLs and Windows backslashes
	const clean = path.split('?')[0].split('#')[0].replace(/\\/g, '/');
	const lastSlash = clean.lastIndexOf('/');
	const fname = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
	const idx = fname.lastIndexOf('.');
	if (idx < 0 || idx === fname.length - 1) return null; // no ext or trailing dot
	return fname.slice(idx + 1).toLowerCase();
}

export function isImageExt(ext: string | null | undefined): ext is ImageExt {
	return !!ext && (SUPPORTED_IMAGE_FORMATS as readonly string[]).includes(ext);
}

export function isVideoExt(ext: string | null | undefined): ext is VideoExt {
	return !!ext && (SUPPORTED_VIDEO_FORMATS as readonly string[]).includes(ext);
}

export function isSupportedExt(ext: string | null | undefined): ext is SupportedExt {
	return isImageExt(ext) || isVideoExt(ext);
}

/** Assert a supported extension or throw a ThumbnailError. */
export function assertSupportedExt(ext: string | null | undefined): asserts ext is SupportedExt {
	if (!isSupportedExt(ext ?? null)) {
		throw new ThumbnailError('Unsupported file format', ThumbnailErrorCode.UNSUPPORTED_FORMAT);
	}
}

/** Type guard for GridSize. */
export function isGridSize(x: unknown): x is GridSize {
	return x === 'S' || x === 'M' || x === 'L' || x === 'XL';
}

/** Safe accessor with optional overrides for a size. */
export function getGridSizeConfig(
	size: GridSize,
	overrides?: Partial<GridSizeConfig>
): GridSizeConfig {
	const base = GRID_SIZE_CONFIG[size];
	return overrides ? { ...base, ...overrides } : { ...base };
}

/** Compute fit within a square max side while preserving aspect ratio. */
export function fitWithinMaxSide(
	width: number,
	height: number,
	maxSide: number
): { width: number; height: number } {
	const maxDim = Math.max(width, height);
	if (maxDim <= maxSide) return { width, height };
	const scale = maxSide / maxDim;
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale))
	};
}

/** Simple clamp. */
export const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

/** Compose an AbortSignal that fires on timeout AND/OR external abort. */
export function composeAbortSignal(
	timeoutMs = THUMBNAIL_DEFAULTS.timeoutMs,
	external?: AbortSignal
) {
	const controller = new AbortController();
	const timer = setTimeout(() => {
		const reason = ThumbnailError.timeout(timeoutMs);
		// pass the reason if supported; fall back otherwise
		(controller as any).abort?.(reason) ?? controller.abort();
	}, timeoutMs);

	const onAbort = () => {
		const reason = (external as any)?.reason ?? ThumbnailError.aborted();
		(controller as any).abort?.(reason) ?? controller.abort();
	};

	if (external) {
		if (external.aborted) onAbort();
		else external.addEventListener('abort', onAbort, { once: true });
	}

	const cleanup = () => {
		clearTimeout(timer);
		if (external) external.removeEventListener('abort', onAbort as EventListener);
	};

	return { signal: controller.signal, cleanup };
}

/** Race a promise with a timeout (keeps external AbortSignal support). */
export async function withTimeout<T>(
	p: Promise<T>,
	timeoutMs = THUMBNAIL_DEFAULTS.timeoutMs,
	signal?: AbortSignal
): Promise<T> {
	if (signal?.aborted) throw ThumbnailError.aborted(signal.reason);
	const { signal: composed, cleanup } = composeAbortSignal(timeoutMs, signal);
	try {
		const winner = await Promise.race([
			p,
			new Promise<never>((_, reject) => {
				composed.addEventListener(
					'abort',
					() => reject(composed.reason ?? ThumbnailError.timeout(timeoutMs)),
					{ once: true }
				);
			})
		]);
		return winner as T;
	} finally {
		cleanup();
	}
}

/** Convert snake_case wire result to camelCase discriminated union (keeps is_video). */
export function normalizeWireResult(wire: ThumbnailResultWire): NormalizedThumbnail {
	const base = {
		cachedPath: wire.cached_path,
		base64Png: wire.base64_png,
		width: wire.width,
		height: wire.height,
		is_video: wire.is_video
	} satisfies ThumbnailCommon;

	if (wire.is_video) {
		return {
			...base,
			kind: 'video',
			durationMs: wire.duration_ms,
			frameTimeMs: wire.frame_time_ms
		};
	}
	return { ...base, kind: 'image' };
}

/** Convenience predicate for normalized results. */
export const isVideoResult = (
	r: NormalizedThumbnail
): r is Extract<NormalizedThumbnail, { kind: 'video' }> => r.kind === 'video';

// =============================================================================
// Base64/Blob/URL helpers — avoids repeated atob, ensures easy cleanup
// =============================================================================

/** Decode base64 (raw, no data: prefix) to Uint8Array; works in browser/Node/Tauri. */
export function base64ToBytes(b64: string): Uint8Array {
	try {
		const clean0 = b64.trim().replace(/\s+/g, '');
		const clean = clean0.startsWith('data:') ? clean0.slice(clean0.indexOf(',') + 1) : clean0;

		if (typeof atob === 'function') {
			const bin = atob(clean);
			const len = bin.length;
			const buf = new Uint8Array(len);
			for (let i = 0; i < len; i++) buf[i] = bin.charCodeAt(i);
			return buf;
		}
		// Node/Tauri fallback (only if Buffer exists)
		const nodeBuf: Uint8Array =
			typeof Buffer !== 'undefined'
				? Buffer.from(clean, 'base64')
				: (() => {
						throw new Error('No base64 decoder');
					})();
		return nodeBuf;
	} catch (err) {
		throw ThumbnailError.fromUnknown(
			ThumbnailErrorCode.BASE64_DECODE_ERROR,
			err,
			'Failed to decode base64'
		);
	}
}

export function bytesToBlob(bytes: Uint8Array, mime = 'image/png'): Blob {
	// Create a new Uint8Array with ArrayBuffer to ensure compatibility
	const compatibleBytes = new Uint8Array(bytes);
	return new Blob([compatibleBytes], { type: mime });
}

/** Build a Blob URL from a base64 PNG string. Call revokeObjectURL on cleanup. */
export function base64PngToObjectUrl(b64: string): string {
	const bytes = base64ToBytes(b64);
	const blob = bytesToBlob(bytes, 'image/png');
	return URL.createObjectURL(blob);
}

/** Convert a wire result into UI-ready metadata with Blob URL. */
export function wireToMetadata(wire: ThumbnailResultWire): ThumbnailMetadata {
	return {
		url: base64PngToObjectUrl(wire.base64_png),
		cached_path: wire.cached_path,
		width: wire.width,
		height: wire.height,
		is_video: wire.is_video
	};
}

// =============================================================================
// Tiny in-memory LRU cache for thumbnail URLs (caller can opt-in)
// =============================================================================

const _thumbCache = new Map<string, ThumbnailCacheEntry>();

/** Stable cache key from path + size + maxSide (caller may add more factors). */
// ✅ OPTIMIZED: Cache key is just path (all modes use 96px = instant size changes)
export function makeCacheKey(path: string, _size?: GridSize, _maxSide?: number): string {
	return path;
}

/** Get an entry and refresh its LRU position. */
export function cacheGet(key: string): ThumbnailCacheEntry | undefined {
	const v = _thumbCache.get(key);
	if (!v) return undefined;
	// TTL check
	if (v.expiresAt && Date.now() > v.expiresAt) {
		try {
			URL.revokeObjectURL(v.url);
		} catch {}
		_thumbCache.delete(key);
		return undefined;
	}
	_thumbCache.delete(key);
	_thumbCache.set(key, v);
	return v;
}

/** Insert, evict oldest if capacity reached. Ensures URL cleanup on eviction. */
export function cacheSet(key: string, entry: ThumbnailCacheEntry): void {
	const limit = Math.max(1, THUMBNAIL_DEFAULTS.cacheLimit);
	// Evict if over capacity
	while (_thumbCache.size >= limit) {
		// Oldest = first inserted key
		const oldestKey = _thumbCache.keys().next().value as string | undefined;
		if (oldestKey == null) break;
		const oldest = _thumbCache.get(oldestKey);
		if (oldest) {
			try {
				URL.revokeObjectURL(oldest.url);
			} catch {}
		}
		_thumbCache.delete(oldestKey);
	}
	_thumbCache.set(key, entry);
}

/** Remove and revoke a single entry by key. */
export function cacheDelete(key: string): void {
	const v = _thumbCache.get(key);
	if (v) {
		try {
			URL.revokeObjectURL(v.url);
		} catch {}
	}
	_thumbCache.delete(key);
}

/** Purge everything (revokes all Blob URLs). */
export function cacheClear(): void {
	for (const v of _thumbCache.values()) {
		try {
			URL.revokeObjectURL(v.url);
		} catch {}
	}
	_thumbCache.clear();
}

/** Optional: purge stale entries by TTL, returns removed count. */
export function cachePurgeExpired(): number {
	let removed = 0;
	const now = Date.now();
	for (const [k, v] of _thumbCache.entries()) {
		if (v.expiresAt && now > v.expiresAt) {
			try {
				URL.revokeObjectURL(v.url);
			} catch {}
			_thumbCache.delete(k);
			removed++;
		}
	}
	return removed;
}

// =============================================================================
// UI helpers
// =============================================================================

/** Grid style for auto-fill based on minColWidth. */
export function gridTemplateColumns(size: GridSize, overrides?: Partial<GridSizeConfig>): string {
	const { minColWidth } = getGridSizeConfig(size, overrides);
	const width = minColWidth ?? GRID_SIZE_CONFIG[size].minColWidth ?? '12rem';
	return `repeat(auto-fill, minmax(${width}, 1fr))`;
}

/** Cycle grid sizes S → M → L → S (handy for a single "resize" button). */
export function nextGridSize(s: GridSize): GridSize {
	return s === 'S' ? 'M' : s === 'M' ? 'L' : s === 'L' ? 'XL' : 'S';
}

/** Build a ready-to-store cache entry from wire result. */
export function wireToCacheEntry(
	wire: ThumbnailResultWire,
	path: string,
	size: GridSize,
	maxSide: number,
	ttlMs = THUMBNAIL_DEFAULTS.cacheTtlMs
): ThumbnailCacheEntry & { key: string } {
	// ⚡ FIX 1: Prefer disk-cached file (no base64 decode) when available
	const url =
		convertFileSrcSafe && wire.cached_path
			? convertFileSrcSafe(wire.cached_path)
			: base64PngToObjectUrl(wire.base64_png);
	const key = makeCacheKey(path, size, maxSide);
	const now = Date.now();
	return {
		key,
		url,
		timestamp: now,
		path,
		size,
		cached_path: wire.cached_path,
		width: wire.width,
		height: wire.height,
		is_video: wire.is_video,
		...(ttlMs > 0 ? { expiresAt: now + ttlMs } : {})
	};
}

/** Convenience: store a wire result into the LRU cache. Returns the key used. */
export function cacheStoreWire(
	wire: ThumbnailResultWire,
	path: string,
	size: GridSize,
	maxSide: number,
	ttlMs = THUMBNAIL_DEFAULTS.cacheTtlMs
): string {
	const entry = wireToCacheEntry(wire, path, size, maxSide, ttlMs);
	cacheSet(entry.key, entry);
	return entry.key;
}

/** Convenience mapper: is the given path likely video? */
export function looksLikeVideo(path: string): boolean {
	const ext = extFromPath(path);
	return isVideoExt(ext);
}

/** Convenience mapper: is the given path likely image? */
export function looksLikeImage(path: string): boolean {
	const ext = extFromPath(path);
	return isImageExt(ext);
}

// =============================================================================
// Cache Management
// =============================================================================

/** Optional: Update cache limit with safe clamping (useful for runtime config). */
export function setCacheLimit(n: number): void {
	(THUMBNAIL_DEFAULTS as any).cacheLimit = Math.max(1, Math.floor(n || 1));
}
