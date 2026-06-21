// Thumbnail Service - Phase 2 Implementation (Enhanced)
// Frontend API client with caching, timeout, and abort support

import type {
	ThumbnailResultWire,
	ThumbnailOptions,
	ThumbnailMetadata,
	ThumbnailCacheEntry,
	GridSize,
	NormalizedThumbnail
} from './thumbnail.types';
import {
	ThumbnailError,
	ThumbnailErrorCode,
	THUMBNAIL_DEFAULTS,
	DEBUG_THUMBS,
	extFromPath,
	isSupportedExt,
	getGridSizeConfig,
	composeAbortSignal,
	makeCacheKey,
	normalizeWireResult,
	base64PngToObjectUrl,
	withTimeout
} from './thumbnail.types';

// --- Local, cheap log gates (no-ops when DEBUG_THUMBS is false) ---
const slog = (...args: any[]) => {
	if (DEBUG_THUMBS) console.log(...args);
};
const swarn = (...args: any[]) => {
	if (DEBUG_THUMBS) console.warn(...args);
};
const serr = (...args: any[]) => {
	if (DEBUG_THUMBS) console.error(...args);
};

// Cache configuration
const CACHE_CONFIG = {
	maxEntries: 300, // Maximum cached thumbnails
	cleanupThreshold: 350, // Start cleanup at this many entries
	maxAge: 1000 * 60 * 30, // 30 minutes cache lifetime
	gcInterval: 1000 * 60 * 5 // Garbage collect every 5 minutes
} as const;

// FIFO Cache for thumbnail URLs with automatic cleanup
class ThumbnailCache {
	private cache = new Map<string, ThumbnailCacheEntry>();
	private accessOrder: string[] = [];

	set(key: string, entry: ThumbnailCacheEntry): void {
		// Remove existing entry if present
		if (this.cache.has(key)) {
			this.remove(key);
		}

		// Add new entry
		this.cache.set(key, entry);
		this.accessOrder.push(key);

		// Cleanup if over threshold
		if (this.cache.size > CACHE_CONFIG.cleanupThreshold) {
			this.cleanup();
		}
	}

	get(key: string): ThumbnailCacheEntry | undefined {
		const entry = this.cache.get(key);
		if (!entry) return undefined;

		// Check if entry is expired
		const now = Date.now();
		if (now - entry.timestamp > CACHE_CONFIG.maxAge) {
			this.remove(key);
			return undefined;
		}

		// Move to end (most recently accessed)
		const index = this.accessOrder.indexOf(key);
		if (index > -1) {
			this.accessOrder.splice(index, 1);
			this.accessOrder.push(key);
		}

		return entry;
	}

	remove(key: string): boolean {
		const entry = this.cache.get(key);
		if (entry) {
			// Revoke blob URL to prevent memory leaks
			URL.revokeObjectURL(entry.url);
			this.cache.delete(key);

			// Remove from access order
			const index = this.accessOrder.indexOf(key);
			if (index > -1) {
				this.accessOrder.splice(index, 1);
			}
			return true;
		}
		return false;
	}

	private cleanup(): void {
		// Remove oldest entries until we're under max limit
		while (this.cache.size > CACHE_CONFIG.maxEntries && this.accessOrder.length > 0) {
			const oldestKey = this.accessOrder.shift();
			if (oldestKey) {
				const entry = this.cache.get(oldestKey);
				if (entry) {
					URL.revokeObjectURL(entry.url);
					this.cache.delete(oldestKey);
				}
			}
		}
	}

	clear(): void {
		// Revoke all blob URLs
		for (const entry of this.cache.values()) {
			URL.revokeObjectURL(entry.url);
		}
		this.cache.clear();
		this.accessOrder.length = 0;
	}

	size(): number {
		return this.cache.size;
	}

	/** Remove expired items by age; returns number removed */
	purgeExpired(maxAgeMs: number): number {
		const now = Date.now();
		let removed = 0;
		for (const [key, entry] of this.cache.entries()) {
			if (now - entry.timestamp > maxAgeMs) {
				URL.revokeObjectURL(entry.url);
				this.cache.delete(key);
				const idx = this.accessOrder.indexOf(key);
				if (idx > -1) this.accessOrder.splice(idx, 1);
				removed++;
			}
		}
		return removed;
	}
}

// Global cache instance
const thumbnailCache = new ThumbnailCache();

// Garbage collection interval
/**
 * Global cache state
 */
let gcInterval: ReturnType<typeof setInterval> | undefined;

/**
 * Start garbage collection for expired cache entries
 */
function startGarbageCollection(): void {
	if (gcInterval) return;

	gcInterval = setInterval(() => {
		thumbnailCache.purgeExpired(CACHE_CONFIG.maxAge);
	}, CACHE_CONFIG.gcInterval);
}

/**
 * Stop garbage collection
 */
function stopGarbageCollection(): void {
	if (gcInterval) {
		clearInterval(gcInterval);
		gcInterval = undefined;
	}
}

// composeAbortSignal is used by withTimeout internally (imported from types)

// Removed local base64 helper; we use base64PngToObjectUrl from types.

/**
 * Create SVG placeholder for unsupported files
 */
function createPlaceholderSVG(size: number = 256): string {
	const svg = `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${size}" height="${size}" fill="#f3f4f6" stroke="#d1d5db" stroke-width="2" rx="8"/>
      <text x="50%" y="50%" text-anchor="middle" dy="0.3em" font-family="system-ui, sans-serif" 
            font-size="${size * 0.1}" fill="#6b7280">No Preview</text>
    </svg>
  `;

	const blob = new Blob([svg], { type: 'image/svg+xml' });
	return URL.createObjectURL(blob);
}

/**
 * Invoke Tauri command with proper error handling
 */
async function invokeTauriCommand(
	filePath: string,
	options: ThumbnailOptions
): Promise<ThumbnailResultWire> {
	try {
		// Dynamic import to avoid SSR issues
		const { invoke } = await import('@tauri-apps/api/core');

		const result = await invoke<ThumbnailResultWire>('fs_get_thumbnail', {
			filePath,
			options: {
				maxSide: options.maxSide || THUMBNAIL_DEFAULTS.maxSide,
				timeoutMs: options.timeoutMs || THUMBNAIL_DEFAULTS.timeoutMs
			}
		});

		return result;
	} catch (error: any) {
		// Map Tauri errors to our error types
		const message = error?.message || String(error);

		if (message.includes('File not found')) {
			throw new ThumbnailError(message, ThumbnailErrorCode.FILE_NOT_FOUND, error);
		} else if (message.includes('Unsupported file format')) {
			throw new ThumbnailError(message, ThumbnailErrorCode.UNSUPPORTED_FORMAT, error);
		} else if (message.includes('Image processing error')) {
			throw new ThumbnailError(message, ThumbnailErrorCode.IMAGE_PROCESSING_ERROR, error);
		} else if (message.includes('IO error')) {
			throw new ThumbnailError(message, ThumbnailErrorCode.IO_ERROR, error);
		} else if (message.includes('Cache error')) {
			throw new ThumbnailError(message, ThumbnailErrorCode.CACHE_ERROR, error);
		} else if (message.includes('File is too large')) {
			throw new ThumbnailError(message, ThumbnailErrorCode.FILE_TOO_LARGE, error);
		} else {
			throw new ThumbnailError(message, ThumbnailErrorCode.IO_ERROR, error);
		}
	}
}

/**
 * Main function to get thumbnail URL for a file path
 */
export async function getThumbnailURLForPath(
	filePath: string,
	size: GridSize = 'M',
	options: ThumbnailOptions = {}
): Promise<ThumbnailMetadata> {
	const startTime = performance.now();

	// Start garbage collection if not running
	startGarbageCollection();

	slog('🖼️ [ThumbnailService] Starting thumbnail generation:', {
		filePath,
		size,
		maxSide: options.maxSide,
		startTime: new Date().toISOString()
	});
	// Add llog for UniLog tracking
	// llog removed

	// Validate input
	if (!filePath) {
		throw new ThumbnailError('File path is required', ThumbnailErrorCode.FILE_NOT_FOUND);
	}

	// Check if format is supported using enhanced helper
	const validationStart = performance.now();
	const ext = extFromPath(filePath);
	if (!isSupportedExt(ext)) {
		const config = getGridSizeConfig(size);
		const placeholderUrl = createPlaceholderSVG(config.thumbnailSize);
		const endTime = performance.now();
		const duration = endTime - startTime;

		slog('🖼️ [ThumbnailService] ⚠️ Unsupported format, returning placeholder:', {
			filePath,
			ext,
			duration: `${duration.toFixed(2)}ms`
		});

		return {
			url: placeholderUrl,
			cached_path: '',
			width: config.thumbnailSize,
			height: config.thumbnailSize,
			is_video: false
		};
	}
	const validationTime = performance.now() - validationStart;

	// Generate cache key using enhanced helper
	const cacheKeyStart = performance.now();
	const config = getGridSizeConfig(size);
	const maxSide = options.maxSide || config.thumbnailSize;
	const cacheKey = makeCacheKey(filePath, size, maxSide);
	const cacheKeyTime = performance.now() - cacheKeyStart;

	// Check cache first
	const cacheCheckStart = performance.now();
	const cached = thumbnailCache.get(cacheKey);
	const cacheCheckTime = performance.now() - cacheCheckStart;

	if (cached) {
		const cacheHitTime = performance.now();
		const duration = cacheHitTime - startTime;

		slog('🖼️ [ThumbnailService] ⚡ Cache HIT - Returning cached thumbnail:', {
			filePath,
			cacheKey,
			duration: `${duration.toFixed(2)}ms`,
			cacheSize: thumbnailCache.size(),
			performanceBreakdown: {
				validation: `${validationTime.toFixed(2)}ms`,
				cacheKey: `${cacheKeyTime.toFixed(2)}ms`,
				cacheCheck: `${cacheCheckTime.toFixed(2)}ms`
			}
		});

		return {
			url: cached.url,
			cached_path: cached.cached_path ?? '',
			width: cached.width,
			height: cached.height,
			is_video: cached.is_video
		};
	}

	slog('🖼️ [ThumbnailService] Cache MISS - Generating new thumbnail:', {
		filePath,
		cacheKey,
		cacheSize: thumbnailCache.size(),
		performanceUpToMiss: {
			validation: `${validationTime.toFixed(2)}ms`,
			cacheKey: `${cacheKeyTime.toFixed(2)}ms`,
			cacheCheck: `${cacheCheckTime.toFixed(2)}ms`,
			totalPreGeneration: `${(performance.now() - startTime).toFixed(2)}ms`
		}
	});

	// Merge options with defaults
	const finalOptions: ThumbnailOptions = {
		maxSide,
		timeoutMs: THUMBNAIL_DEFAULTS.timeoutMs,
		...options
	};

	try {
		// Check if running in Tauri environment
		const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
		if (!isTauri) {
			throw new ThumbnailError(
				'Tauri environment not available',
				ThumbnailErrorCode.TAURI_UNAVAILABLE
			);
		}

		const tauriStartTime = performance.now();
		slog('🖼️ [ThumbnailService] 🔄 Calling Tauri backend for thumbnail generation...');

		let result: ThumbnailResultWire;
		// Call Tauri backend, but race with timeout/abort
		result = await withTimeout(
			invokeTauriCommand(filePath, finalOptions),
			finalOptions.timeoutMs!,
			finalOptions.signal
		);

		const tauriEndTime = performance.now();
		const tauriDuration = tauriEndTime - tauriStartTime;

		slog('🖼️ [ThumbnailService] ✅ Tauri backend returned result:', {
			filePath,
			width: result.width,
			height: result.height,
			hasBase64: !!result.base64_png,
			base64Length: result.base64_png.length,
			tauriDuration: `${tauriDuration.toFixed(2)}ms`,
			cachedPath: result.cached_path
		});

		// Convert base64 to blob URL with performance tracking
		const blobStartTime = performance.now();
		const blobUrl = base64PngToObjectUrl(result.base64_png);
		const blobEndTime = performance.now();
		const blobDuration = blobEndTime - blobStartTime;

		slog('🖼️ [ThumbnailService] 🔄 Base64 to blob conversion:', {
			filePath,
			blobDuration: `${blobDuration.toFixed(2)}ms`,
			base64Size: `${(result.base64_png.length / 1024).toFixed(1)}KB`
		});

		// Cache the result with performance tracking
		const cacheStoreStart = performance.now();
		const cacheEntry: ThumbnailCacheEntry = {
			url: blobUrl,
			timestamp: Date.now(),
			path: filePath,
			size,
			cached_path: result.cached_path,
			width: result.width,
			height: result.height,
			is_video: result.is_video
		};

		thumbnailCache.set(cacheKey, cacheEntry);
		const cacheStoreTime = performance.now() - cacheStoreStart;

		const totalEndTime = performance.now();
		const totalDuration = totalEndTime - startTime;

		slog('🖼️ [ThumbnailService] ✅ Thumbnail generation complete:', {
			filePath,
			totalDuration: `${totalDuration.toFixed(2)}ms`,
			performanceBreakdown: {
				validation: `${validationTime.toFixed(2)}ms (${((validationTime / totalDuration) * 100).toFixed(1)}%)`,
				cacheKey: `${cacheKeyTime.toFixed(2)}ms (${((cacheKeyTime / totalDuration) * 100).toFixed(1)}%)`,
				cacheCheck: `${cacheCheckTime.toFixed(2)}ms (${((cacheCheckTime / totalDuration) * 100).toFixed(1)}%)`,
				tauriBackend: `${tauriDuration.toFixed(2)}ms (${((tauriDuration / totalDuration) * 100).toFixed(1)}%)`,
				blobConversion: `${blobDuration.toFixed(2)}ms (${((blobDuration / totalDuration) * 100).toFixed(1)}%)`,
				cacheStore: `${cacheStoreTime.toFixed(2)}ms (${((cacheStoreTime / totalDuration) * 100).toFixed(1)}%)`
			},
			cacheSize: thumbnailCache.size(),
			finalUrl: !!blobUrl,
			avgThumbnailTime:
				totalDuration > 100 ? '⚠️ SLOW' : totalDuration > 50 ? '⚠️ MODERATE' : '✅ FAST'
		});

		return {
			url: blobUrl,
			cached_path: result.cached_path,
			width: result.width,
			height: result.height,
			is_video: result.is_video
		};
	} catch (error) {
		const errorEndTime = performance.now();
		const errorDuration = errorEndTime - startTime;

		serr('🖼️ [ThumbnailService] ❌ Thumbnail generation failed:', {
			filePath,
			error: error instanceof Error ? error.message : String(error),
			errorDuration: `${errorDuration.toFixed(2)}ms`,
			errorType: error instanceof ThumbnailError ? error.code : 'UNKNOWN'
		});

		// Return placeholder on error (log + graceful fallback)
		const placeholderUrl = createPlaceholderSVG(config.thumbnailSize);
		serr('🖼️ [ThumbnailService] ❌ Thumbnail generation failed:', {
			filePath,
			error,
			duration: `${errorDuration.toFixed(2)}ms`,
			errorType: error?.constructor?.name,
			errorMessage: (error as any)?.message || String(error)
		});

		return {
			url: placeholderUrl,
			cached_path: '',
			width: config.thumbnailSize,
			height: config.thumbnailSize,
			is_video: false
		};
	}
}

/**
 * Revoke all cached thumbnails (memory cleanup)
 */
export function revokeAllThumbnails(): void {
	thumbnailCache.clear();
	stopGarbageCollection();
}

/**
 * Get cache statistics
 */
export function getCacheStats() {
	return {
		size: thumbnailCache.size(),
		maxEntries: CACHE_CONFIG.maxEntries,
		maxAge: CACHE_CONFIG.maxAge
	};
}

/**
 * Get normalized thumbnail result (camelCase discriminated union)
 */
export async function getNormalizedThumbnail(
	filePath: string,
	size: GridSize = 'M',
	options: ThumbnailOptions = {}
): Promise<{ metadata: ThumbnailMetadata; normalized: NormalizedThumbnail | null }> {
	const metadata = await getThumbnailURLForPath(filePath, size, options);

	// If we got a placeholder (no cached_path), return null normalized
	if (!metadata.cached_path) {
		return { metadata, normalized: null };
	}

	// Create a wire-compatible result for normalization
	const wireResult: ThumbnailResultWire = {
		cached_path: metadata.cached_path,
		base64_png: '', // Not needed for normalization
		width: metadata.width,
		height: metadata.height,
		is_video: metadata.is_video
	};

	const normalized = normalizeWireResult(wireResult);
	return { metadata, normalized };
}

/**
 * Check if file extension is supported
 */
export function isFileSupported(filePath: string): boolean {
	const ext = extFromPath(filePath);
	return isSupportedExt(ext);
}

/**
 * Preload thumbnail for better UX
 */
export function preloadThumbnail(
	filePath: string,
	size: GridSize = 'M',
	options: ThumbnailOptions = {}
): Promise<ThumbnailMetadata> {
	const config = getGridSizeConfig(size);
	return getThumbnailURLForPath(filePath, size, {
		...options,
		maxSide: config.thumbnailSize,
		timeoutMs: options.timeoutMs || 1000 // Shorter timeout for preloading
	});
}

// Cleanup on page unload
if (typeof window !== 'undefined') {
	window.addEventListener('beforeunload', () => {
		revokeAllThumbnails();
	});
}
