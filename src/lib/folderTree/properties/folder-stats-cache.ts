// src/lib/services/folderStatsCache.ts
import type { FolderStats } from './folder-scan-service';
import { invoke } from '@tauri-apps/api/core';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { createDebugLogger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('FolderStatsCache');
const SCOPE = 'fs' as const;

// Cache version: increment when algorithm changes to invalidate old data
const CACHE_VERSION = 2;

export type CachedFolderStats = {
	path: string;
	stats: FolderStats;
	mtime: number; // Folder modified timestamp from FS
	timestamp: number; // When we cached this (Date.now())
};

type CacheFileShape = {
	version: number;
	entries: CachedFolderStats[];
};

const CACHE_FILE_NAME = 'folder_stats_cache_v2.json';
// STORAGE_KEY removed — localStorage fallback removed; Tauri FS is the only persistence layer

const memoryCache = new Map<string, CachedFolderStats>();
const suspiciousPaths = new Set<string>(); // Track paths we've already warned about

// Worker for JSON parsing to avoid blocking main thread
let jsonWorker: Worker | null = null;
let workerSupported = typeof Worker !== 'undefined';

function getJsonWorker(): Worker | null {
	if (!workerSupported) return null;
	if (!jsonWorker) {
		try {
			const workerCode = `
				self.onmessage = (e) => {
					try {
						const parsed = JSON.parse(e.data);
						self.postMessage({ success: true, data: parsed });
					} catch (err) {
						self.postMessage({ success: false, error: err.message });
					}
				};
			`;
			const blob = new Blob([workerCode], { type: 'application/javascript' });
			jsonWorker = new Worker(URL.createObjectURL(blob));
		} catch {
			workerSupported = false;
			return null;
		}
	}
	return jsonWorker;
}

function parseJsonInWorker(json: string): Promise<any> {
	const worker = getJsonWorker();
	if (!worker) {
		// Fallback to sync parsing if Workers not supported
		return Promise.resolve(JSON.parse(json));
	}
	
	return new Promise((resolve, reject) => {
		const handler = (e: MessageEvent) => {
			worker.removeEventListener('message', handler);
			if (e.data.success) {
				resolve(e.data.data);
			} else {
				reject(new Error(e.data.error));
			}
		};
		worker.addEventListener('message', handler);
		worker.postMessage(json);
	});
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

let cacheFilePath: string | null = null;
let useTauriFS = true; // Try Tauri FS first, fall back to localStorage
let lastSavedEntryCount = 0; // Track last saved count to dedupe logs

let loadPromise: Promise<void> | null = null;
let savePromise: Promise<void> | null = null;

const now =
	typeof performance !== 'undefined' && performance.now
		? () => performance.now()
		: () => Date.now();

/**
 * Normalize path for consistent cache keys (cross-platform)
 */
function normalizePath(path: string): string {
	if (!path) return '';

	// Convert backslashes to forward slashes
	let normalized = path.replace(/\\/g, '/');

	// Lowercase for case-insensitive matching
	normalized = normalized.toLowerCase();

	// Collapse multiple slashes
	normalized = normalized.replace(/\/+/g, '/');

	// Trim trailing slash except for drive root like "c:/"
	if (normalized.length > 3 && normalized.endsWith('/')) {
		normalized = normalized.slice(0, -1);
	}

	return normalized;
}

/**
 * Schedule a debounced save (avoid spamming disk)
 */
function scheduleSave() {
	if (saveTimer) {
		clearTimeout(saveTimer);
	}
	// Debounce: save 1.5s after last cache update
	saveTimer = setTimeout(() => {
		// Avoid unhandled promise rejections
		void saveCacheToStorage().catch((err) => {
			log.error(SCOPE, 'save.debounced.fail', 'Debounced save failed', { err });
		});
	}, 1500);
}

/**
 * Get cache file path (in app data directory)
 */
async function getCacheFilePath(): Promise<string> {
	if (cacheFilePath) return cacheFilePath;

	try {
		// Use Tauri command to get app data directory path
		const appDir: string = await safeInvoke<string>(
			'get_app_data_dir',
			{},
			() => '',
			new CancelToken()
		);
		// Simple path join (cross-platform)
		const separator = appDir.includes('\\') ? '\\' : '/';
		cacheFilePath = appDir + separator + CACHE_FILE_NAME;
		log.debug(SCOPE, 'init.path', 'Resolved cache file path', { cacheFilePath });
		return cacheFilePath;
	} catch (err) {
		log.error(SCOPE, 'init.path.fail', 'Failed to get cache file path', { err });
		throw err;
	}
}

/**
 * Internal helper: hydrate memoryCache from an array
 */
function hydrateCache(entries: CachedFolderStats[], source: 'file') {
	memoryCache.clear();

	for (const entry of entries) {
		if (!entry || !entry.path || !entry.stats) continue;
		const normalizedPath = normalizePath(entry.path);
		memoryCache.set(normalizedPath, { ...entry, path: normalizedPath });
	}

	dirty = false;
	log.info(SCOPE, 'load.file', `✓ ${memoryCache.size}`);
}

/**
 * Load cache from file system (Tauri) or localStorage (fallback) on app startup
 * Single-flight: concurrent callers share the same Promise.
 */
export async function loadCacheFromStorage(): Promise<void> {
	if (loadPromise) {
		return loadPromise;
	}

	loadPromise = (async () => {
		const startTotal = now();

		// Try Tauri file system first
		if (useTauriFS) {
			try {
				const startPath = now();
				const filePath = await getCacheFilePath();
				const pathMs = now() - startPath;

				const startRead = now();
				const content: string = await safeInvoke<string>(
					'read_text_file',
					{ path: filePath },
					() => '',
					new CancelToken()
				);
				const readMs = now() - startRead;

				if (!content) {
					log.info(SCOPE, 'load.file.empty', 'No stored cache found (empty file)', {
						filePath,
						pathMs,
						readMs
					});
					return;
				}

				const startParse = now();
				let parsed: CacheFileShape | CachedFolderStats[];
				try {
				// Use worker for JSON parsing to avoid blocking main thread
				parsed = await parseJsonInWorker(content);
			} catch (parseErr) {
				const parseMs = now() - startParse;
				const totalMs = now() - startTotal;
				log.warn(SCOPE, 'load.file.parseFail', 'Failed to parse cache JSON, ignoring file', {
					parseMs: parseMs.toFixed(1),
					totalMs: totalMs.toFixed(1),
				});
				return;
				}
				const parseMs = now() - startParse;

				// Check version and extract entries
				let entries: CachedFolderStats[];
				if (Array.isArray(parsed)) {
					// Old format (v1) - discard to avoid suspicious-change warnings
					log.info(SCOPE, 'load.file.oldVersion', 'Discarding old cache format (pre-v2)', {
						parseMs: parseMs.toFixed(1)
					});
					return;
				} else if (parsed.version !== CACHE_VERSION) {
					log.info(
						SCOPE,
						'load.file.versionMismatch',
						'Cache version mismatch, discarding old data',
						{
							foundVersion: parsed.version,
							expectedVersion: CACHE_VERSION,
							parseMs: parseMs.toFixed(1)
						}
					);
					return;
				} else {
					entries = parsed.entries;
				}

				hydrateCache(entries, 'file');

				return;
			} catch (err) {
				const errMsg = String(err ?? '');
				if (!errMsg.includes('cannot find the file') && !errMsg.includes('No such file')) {
					log.warn(
						SCOPE,
						'load.file.fail',
						'Failed to load folder stats cache from file',
						{ err }
					);
				} else {
					log.debug(SCOPE, 'load.file.notFound', 'No cache file found yet (first run)', { err });
				}
				useTauriFS = false;
			}
		}
	})();

	try {
		await loadPromise;
	} finally {
		loadPromise = null;
	}
}

/**
 * Save cache to file system (Tauri) or localStorage (fallback)
 * Single-flight: multiple callers collapse into one.
 *
 * @param force - Force save even if not dirty (for close hooks)
 */
export async function saveCacheToStorage(force = false): Promise<void> {
	if (!dirty && !force) {
		return; // Nothing to save
	}

	if (savePromise) {
		// A save is already in progress; just let it finish.
		return savePromise;
	}

	const entriesSnapshot = Array.from(memoryCache.values());
	const cacheData: CacheFileShape = {
		version: CACHE_VERSION,
		entries: entriesSnapshot
	};
	const jsonContent = JSON.stringify(cacheData, null, 2);
	const startTotal = now();

	savePromise = (async () => {
		// Try Tauri file system first
		if (useTauriFS) {
			try {
				const startPath = now();
				const filePath = await getCacheFilePath();
				const pathMs = now() - startPath;

				const startWrite = now();
				await safeInvoke<void>(
					'write_text_file',
					{ path: filePath, contents: jsonContent },
					() => {},
					new CancelToken()
				);
				const writeMs = now() - startWrite;
				const totalMs = now() - startTotal;

				dirty = false;

				// Only log when count actually changes (prevents spam)
				if (entriesSnapshot.length !== lastSavedEntryCount) {
					log.debug(SCOPE, 'save.file', 'Saved folder stats cache to file', {
						entryCount: entriesSnapshot.length,
						pathMs: pathMs.toFixed(1),
						writeMs: writeMs.toFixed(1),
						totalMs: totalMs.toFixed(1)
					});
					lastSavedEntryCount = entriesSnapshot.length;
				}
				return;
			} catch (err) {
				log.warn(
					SCOPE,
					'save.file.fail',
					'Failed to save cache to file',
					{ err }
				);
				useTauriFS = false;
			}
		}
	})();

	try {
		await savePromise;
	} finally {
		savePromise = null;
	}
}

/**
 * Get cached stats for a folder
 */
export function getCached(path: string): CachedFolderStats | null {
	const normalizedPath = normalizePath(path);
	const cached = memoryCache.get(normalizedPath);

	// Verbose logging disabled - uncomment to debug cache lookups
	// console.log('[folderStatsCache] 🔍 getCached:', { path, found: !!cached });

	return cached || null;
}

/**
 * Set cached stats for a folder
 */
export function setCached(path: string, stats: FolderStats, mtime: number): void {
	const normalizedPath = normalizePath(path);
	const existing = memoryCache.get(normalizedPath);

	const entry: CachedFolderStats = {
		path: normalizedPath,
		stats,
		mtime,
		timestamp: Date.now()
	};

	// 🔍 Detect suspicious changes (huge jumps up or down)
	// Only warn once per path per session to avoid spam
	if (existing) {
		const prev = existing.stats;
		const diffFiles = Math.abs(prev.file_count - stats.file_count);
		const diffFolders = Math.abs(prev.folder_count - stats.folder_count);
		const diffBytes = Math.abs(prev.size_bytes - stats.size_bytes);

		const factorFiles = prev.file_count > 0 ? stats.file_count / prev.file_count : stats.file_count;
		const factorFolders =
			prev.folder_count > 0 ? stats.folder_count / prev.folder_count : stats.folder_count;
		const factorBytes = prev.size_bytes > 0 ? stats.size_bytes / prev.size_bytes : stats.size_bytes;

		// Detect benign changes to avoid false positives
		const isBenignChange =
			// Empty → non-empty (common first scan)
			(prev.size_bytes === 0 && stats.size_bytes > 0) ||
			// Small absolute differences (< 1MB, < 10 files, < 5 folders)
			(diffBytes < 1024 * 1024 && diffFiles < 10 && diffFolders < 5) ||
			// Folder count ±1 (common small edits)
			(diffFolders <= 1 && diffFiles < 100);

		// Raised thresholds to reduce noise (only truly massive changes)
		const suspicious =
			!isBenignChange &&
			(diffFiles > 10_000 ||
				diffFolders > 5_000 ||
				diffBytes > 1024 * 1024 * 1024 || // >1GB diff
				factorFiles > 10 ||
				factorFiles < 0.1 ||
				factorFolders > 10 ||
				factorFolders < 0.1);

		if (suspicious) {
			// Only warn once per path per session
			if (!suspiciousPaths.has(normalizedPath)) {
				suspiciousPaths.add(normalizedPath);
				log.warn(SCOPE, 'cache.suspicious-change', 'Suspicious stats change for path', {
					path: normalizedPath,
					prev: {
						files: prev.file_count,
						folders: prev.folder_count,
						bytes: prev.size_bytes
					},
					next: {
						files: stats.file_count,
						folders: stats.folder_count,
						bytes: stats.size_bytes
					},
					diff: {
						files: diffFiles,
						folders: diffFolders,
						bytes: diffBytes
					},
					factor: {
						files: Number.isFinite(factorFiles) ? factorFiles.toFixed(2) : null,
						folders: Number.isFinite(factorFolders) ? factorFolders.toFixed(2) : null,
						bytes: Number.isFinite(factorBytes) ? factorBytes.toFixed(2) : null
					}
				});
			} else if (import.meta.env.DEV) {
				// Downgrade repeat warnings to debug
				log.debug(
					SCOPE,
					'cache.suspicious-change.repeat',
					'Repeated suspicious change (already warned)',
					{
						path: normalizedPath
					}
				);
			}
		} else if (import.meta.env.DEV) {
			log.debug(SCOPE, 'cache.update', 'Updated cache entry', {
				path: normalizedPath,
				prev: {
					files: prev.file_count,
					folders: prev.folder_count,
					bytes: prev.size_bytes
				},
				next: {
					files: stats.file_count,
					folders: stats.folder_count,
					bytes: stats.size_bytes
				}
			});
		}
	} else if (import.meta.env.DEV) {
		log.debug(SCOPE, 'cache.insert', 'Inserted new cache entry', {
			path: normalizedPath,
			files: stats.file_count,
			folders: stats.folder_count,
			bytes: stats.size_bytes
		});
	}

	memoryCache.set(normalizedPath, entry);
	dirty = true;
	scheduleSave(); // Auto-save 1.5s later
}

/**
 * Incrementally update cached stats (e.g., +1 file, +size)
 */
export function updateCacheIncremental(
	path: string,
	deltaFiles: number,
	deltaFolders: number,
	deltaSize: number
): void {
	const normalizedPath = normalizePath(path);
	const cached = memoryCache.get(normalizedPath);
	if (!cached) {
		log.debug(SCOPE, 'update.miss', 'Cannot update cache (not cached)', { path: normalizedPath });
		return;
	}

	cached.stats.file_count += deltaFiles;
	cached.stats.folder_count += deltaFolders;
	cached.stats.size_bytes += deltaSize;
	cached.stats.size_on_disk_bytes += deltaSize; // Approximate
	cached.timestamp = Date.now();

	dirty = true;
	scheduleSave(); // Auto-save 1.5s later

	log.trace(SCOPE, 'update.incremental', 'Incremental cache update applied', {
		path: normalizedPath,
		deltaFiles,
		deltaFolders,
		deltaSize
	});
}

/**
 * Invalidate (remove) cached entry
 */
export function invalidate(path: string): void {
	const normalizedPath = normalizePath(path);
	const deleted = memoryCache.delete(normalizedPath);
	if (deleted) {
		dirty = true;
		scheduleSave();
		log.debug(SCOPE, 'invalidate', 'Invalidated folder stats cache entry', {
			path: normalizedPath
		});
	}
}

/**
 * Clear all cached entries
 */
export function clearAll(): void {
	memoryCache.clear();
	dirty = true;
	scheduleSave();
	log.warn(SCOPE, 'clearAll', 'Cleared all folder stats cache entries');
}

/**
 * Get all cached paths (for debugging)
 */
export function getCachedPaths(): string[] {
	return Array.from(memoryCache.keys());
}
