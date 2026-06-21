/**
 * Reactive Svelte store for folder stats cache
 *
 * PURPOSE: Provides reactive subscriptions to folder stats updates
 * so UI components (TreeRow, TreeRowDets, ThumbTile) can re-render
 * when folder stats are calculated asynchronously.
 *
 * ARCHITECTURE:
 * - Wraps folderStatsCache with a Svelte writable store
 * - Components subscribe to specific paths
 * - When setCached() is called, subscribers are notified
 * - Includes debounced hover-triggered scanning
 */

import { writable, get, type Writable, type Readable } from 'svelte/store';
import {
	getCached,
	setCached as setCacheEntry,
	type CachedFolderStats
} from './folder-stats-cache';
import type { FolderStats, FolderScanProgress } from './folder-scan-service';
import { startFolderScan, subscribeFolderScan, checkFolderEmpty } from './folder-scan-service';

// ============================================
// Types
// ============================================

export type FolderStatsEntry = {
	path: string;
	stats: FolderStats | null;
	loading: boolean;
	error: string | null;
};

type PathSubscribers = Map<string, Set<(entry: FolderStatsEntry) => void>>;

// ============================================
// Internal State
// ============================================

// Normalized path → subscribers
const pathSubscribers: PathSubscribers = new Map();

// Paths currently being scanned (prevent duplicate scans)
const scanningPaths = new Set<string>();

// Hover-triggered scan queue with debounce
const hoverQueue = new Map<string, ReturnType<typeof setTimeout>>();
const HOVER_DELAY_MS = 400; // Wait 400ms before starting scan on hover

// 🔍 SEARCH: "P2 keyboard hover refresh" | "hover scan suppress"
// CRITICAL for next agent: plain (non-reactive) timestamp; updated by suppressHoverScans() called from keyboard handlers so keyboard nav does not trigger debounced folder scans.
let _hoverScanSuppressUntil = 0;
export function suppressHoverScans(durationMs: number): void {
	_hoverScanSuppressUntil = Date.now() + durationMs;
}

// Global version counter - incremented on any cache update
const versionStore = writable(0);

// ============================================
// Path Normalization (must match cache)
// ============================================

function normalizePath(path: string): string {
	if (!path) return '';
	let normalized = path.replace(/\\/g, '/').toLowerCase();
	normalized = normalized.replace(/\/+/g, '/');
	if (normalized.length > 3 && normalized.endsWith('/')) {
		normalized = normalized.slice(0, -1);
	}
	return normalized;
}

// ============================================
// Notify Subscribers
// ============================================

function notifySubscribers(path: string, entry: FolderStatsEntry) {
	const normalizedPath = normalizePath(path);
	const subs = pathSubscribers.get(normalizedPath);
	if (subs) {
		for (const cb of subs) {
			try {
				cb(entry);
			} catch (err) {
				console.error('[FolderStatsStore] Subscriber error:', err);
			}
		}
	}
	// Bump global version for components using the global store
	versionStore.update((v) => v + 1);
}

// ============================================
// Enhanced setCached (with subscriber notification)
// ============================================

/**
 * Set cached stats and notify all subscribers
 */
export function setCachedWithNotify(path: string, stats: FolderStats, mtime: number): void {
	// Update the underlying cache
	setCacheEntry(path, stats, mtime);

	// Notify subscribers
	const normalizedPath = normalizePath(path);
	scanningPaths.delete(normalizedPath);

	notifySubscribers(path, {
		path: normalizedPath,
		stats,
		loading: false,
		error: null
	});
}

// ============================================
// Subscription API
// ============================================

/**
 * Subscribe to stats updates for a specific folder path.
 * Returns current cached value immediately, then calls cb on updates.
 *
 * @returns Unsubscribe function
 */
export function subscribeToPath(path: string, cb: (entry: FolderStatsEntry) => void): () => void {
	const normalizedPath = normalizePath(path);

	// Add to subscribers
	let subs = pathSubscribers.get(normalizedPath);
	if (!subs) {
		subs = new Set();
		pathSubscribers.set(normalizedPath, subs);
	}
	subs.add(cb);

	// Immediately call with current cached value
	const cached = getCached(path);
	const isLoading = scanningPaths.has(normalizedPath);

	cb({
		path: normalizedPath,
		stats: cached?.stats || null,
		loading: isLoading,
		error: null
	});

	// Return unsubscribe function
	return () => {
		const subs = pathSubscribers.get(normalizedPath);
		if (subs) {
			subs.delete(cb);
			if (subs.size === 0) {
				pathSubscribers.delete(normalizedPath);
			}
		}
	};
}

// ============================================
// Global Version Store (for reactive $: blocks)
// ============================================

/**
 * A simple version counter that increments whenever any folder stats change.
 * Components can use this to trigger reactive updates:
 *
 * $: $folderStatsVersion, tooltipText = recalculateTooltip();
 */
export const folderStatsVersion: Readable<number> = {
	subscribe: versionStore.subscribe
};

// ============================================
// On-Demand Scanning
// ============================================

/**
 * Request folder stats scan (if not already cached or scanning).
 * Used when user hovers over a folder or opens clipboard list.
 *
 * @param path Folder path to scan
 * @param priority 'hover' = debounced, 'immediate' = start now
 */
export async function requestFolderStats(
	path: string,
	priority: 'hover' | 'immediate' = 'hover'
): Promise<void> {
	const normalizedPath = normalizePath(path);

	// Already cached?
	const cached = getCached(path);
	if (cached?.stats) {
		return; // Already have data
	}

	// Already scanning?
	if (scanningPaths.has(normalizedPath)) {
		return;
	}

	// Cancel any pending hover timer for this path
	const pendingTimer = hoverQueue.get(normalizedPath);
	if (pendingTimer) {
		clearTimeout(pendingTimer);
		hoverQueue.delete(normalizedPath);
	}

	if (priority === 'hover') {
		// Check global keyboard-nav suppression
		if (Date.now() < _hoverScanSuppressUntil) return;
		// Debounce: wait before starting scan
		const timer = setTimeout(() => {
			hoverQueue.delete(normalizedPath);
			void startScan(path);
		}, HOVER_DELAY_MS);
		hoverQueue.set(normalizedPath, timer);
	} else {
		// Start immediately
		await startScan(path);
	}
}

/**
 * Cancel pending hover scan (e.g., mouse left before delay)
 */
export function cancelHoverScan(path: string): void {
	const normalizedPath = normalizePath(path);
	const timer = hoverQueue.get(normalizedPath);
	if (timer) {
		clearTimeout(timer);
		hoverQueue.delete(normalizedPath);
	}
}

/**
 * Internal: Start the actual folder scan
 */
async function startScan(path: string): Promise<void> {
	const normalizedPath = normalizePath(path);

	// Double-check not already scanning
	if (scanningPaths.has(normalizedPath)) {
		return;
	}

	// Check if folder is empty first (fast)
	try {
		const emptyCheck = await checkFolderEmpty(path);
		if (emptyCheck.is_empty) {
			// Empty folder - create stats directly
			const stats: FolderStats = {
				size_bytes: 0,
				size_on_disk_bytes: 0,
				file_count: 0,
				folder_count: 0,
				max_depth: 0,
				image_count: 0,
				music_count: 0,
				document_count: 0,
				video_count: 0
			};
			setCachedWithNotify(path, stats, Date.now());
			return;
		}
	} catch (err) {
		// Ignore - proceed with full scan
	}

	// Mark as scanning
	scanningPaths.add(normalizedPath);

	// Notify subscribers that loading started
	notifySubscribers(path, {
		path: normalizedPath,
		stats: null,
		loading: true,
		error: null
	});

	try {
		const opId = `stats-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const scanId = await startFolderScan(path, opId);

		if (!scanId) {
			throw new Error('Failed to start scan');
		}

		// 🔒 FIX: Use wrapper to avoid temporal dead zone when buffered events are replayed
		let unsubscribeFn: (() => void) | null = null;

		// Subscribe to scan progress
		const unsubscribe = await subscribeFolderScan(scanId, (progress: FolderScanProgress) => {
			if (progress.done && !progress.cancelled && !progress.error) {
				// Scan completed successfully
				setCachedWithNotify(path, progress.stats, Date.now());
				// 🔒 FIX: Check if unsubscribe is available before calling
				if (unsubscribeFn) unsubscribeFn();
			} else if (progress.cancelled || progress.error) {
				// Scan failed
				scanningPaths.delete(normalizedPath);
				notifySubscribers(path, {
					path: normalizedPath,
					stats: null,
					loading: false,
					error: progress.error || 'Cancelled'
				});
				// 🔒 FIX: Check if unsubscribe is available before calling
				if (unsubscribeFn) unsubscribeFn();
			}
			// Intermediate progress - could notify with partial stats if needed
		});

		// 🔒 FIX: Now assign the unsubscribe function
		unsubscribeFn = unsubscribe;
	} catch (err) {
		scanningPaths.delete(normalizedPath);
		notifySubscribers(path, {
			path: normalizedPath,
			stats: null,
			loading: false,
			error: err instanceof Error ? err.message : 'Scan failed'
		});
	}
}

// ============================================
// Batch Request (for clipboard list, copy/cut)
// ============================================

/**
 * Request stats for multiple folders at once.
 * Scans run in parallel (up to a limit).
 */
export async function requestMultipleFolderStats(
	paths: string[],
	options: { maxConcurrent?: number } = {}
): Promise<void> {
	const { maxConcurrent = 3 } = options;

	// Filter to folders that need scanning
	const needsScan = paths.filter((path) => {
		const cached = getCached(path);
		const normalizedPath = normalizePath(path);
		return !cached?.stats && !scanningPaths.has(normalizedPath);
	});

	if (needsScan.length === 0) return;

	// Scan in batches
	for (let i = 0; i < needsScan.length; i += maxConcurrent) {
		const batch = needsScan.slice(i, i + maxConcurrent);
		await Promise.all(batch.map((path) => startScan(path)));
	}
}

// ============================================
// Helper: Get current cached value (non-reactive)
// ============================================

export { getCached } from './folder-stats-cache';
