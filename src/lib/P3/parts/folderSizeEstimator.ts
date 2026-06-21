/**
 * ╔════════════════════════════════════════════════════════════════════════════════╗
 * ║ lib/P2/Parts/deleteSizeEstimator.ts - Delete Size Estimation with Cache-First Strategy     ║
 * ╚════════════════════════════════════════════════════════════════════════════════╝
 *
 * Used by: deleteWorkflow.ts
 *
 * Purpose:
 *   Fast estimation of total size and item count for files/folders about to be deleted.
 *   Uses cache-first strategy to provide instant results when possible, falling back
 *   to quick folder scans with adaptive thresholds (400ms default). Critical for
 *   determining delete tier (1/2/3) and checking Windows Recycle Bin quota limits.
 *
 * Trigger:
 *   - Called by deleteWorkflow.ts before showing confirmation dialog
 *   - Runs for every delete operation (single file or multi-selection)
 *
 * Event Flow:
 *   1. Check folderStatsCache for each path (instant if cached)
 *   2. If cache miss → start folder scan via folderScanService
 *   3. Wait up to adaptive threshold (300-600ms based on system performance)
 *   4. Return results (partial if timeout, complete if scan finishes)
 *   5. Check Windows drive quota (Windows only) to detect too-large-for-trash
 *   6. Return DeleteSizeInfo with totalItems, sizeBytes, and tooLargeForTrash flag
 *
 * Key Features:
 *   - Cache-first: Instant results if folder stats already cached
 *   - Adaptive timeout: Learns from previous scans (see deleteThresholds.ts)
 *   - Partial results: Returns estimate if scan exceeds threshold
 *   - Windows quota check: Detects if delete exceeds Recycle Bin limit (4GB default)
 *   - Aggressive fallback: Estimates 2500+ items, 6GB if no scan results
 *
 * Functions:
 *   - estimateDeleteSize(summary, context): Main entry point, returns DeleteSizeInfo
 *   - scanFoldersWithThreshold(paths, context, thresholdMs): Scans with timeout
 *   - waitForAllScans(scanIds, scanResults): Waits for scan completion
 *   - delay(ms): Helper promise for timeouts
 *
 * Interfaces:
 *   - DeleteSizeInfo: totalItems, sizeBytes, fromCache, scanDurationMs, tooLargeForTrash, quotaBytes, drivePath
 *   - ScanContext: getNodeFromCache(path) helper
 *
 * Dependencies:
 *   - folderStatsCache: getCached() for cache-first strategy
 *   - folderScanService: startFolderScan(), subscribeFolderScan(), cancelFolderScan()
 *   - deleteThresholds: getAdaptiveThreshold(), recordScanDuration()
 *   - Tauri: invoke('get_drive_quota') for Windows quota check
 */

import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';
import {
	startFolderScan,
	subscribeFolderScan,
	cancelFolderScan,
	type FolderScanProgress,
	formatBytes
} from '$lib/folderTree/properties/folder-scan-service';
import type { DeleteSelectionSummary } from './deleteWorkflow';
import { getAdaptiveThreshold, recordScanDuration } from './deleteThresholds';
import type { TreeNode } from '$lib/shared/core-types';
import { globalIsWindows } from '$lib/stores/platform-store';
import { invoke } from '@tauri-apps/api/core';
import { v4 as uuidv4 } from 'uuid';

export interface DeleteSizeInfo {
	totalItems: number; // Total files + folders (or estimated if isEstimated=true)
	sizeBytes: number; // Total size in bytes (or estimated if isEstimated=true)
	fromCache: boolean; // True if all data from cache
	scanDurationMs: number; // How long scan took
	tooLargeForTrash: boolean; // True if exceeds trash limit
	quotaBytes: number; // Drive quota in bytes (Windows only, 0 for macOS/Linux)
	drivePath: string; // Drive path (e.g., "C:\")
	isEstimated: boolean; // Rule #1/#2: True if counts are extrapolated (done=false), False if actual counts
}

interface ScanContext {
	getNodeFromCache: (path: string) => TreeNode | undefined;
}

/**
 * Estimate total size and item count for deletion
 *
 * Flow:
 * 1. Check cache first (instant)
 * 2. If cache miss → start folder scan
 * 3. Wait up to threshold (400ms default)
 * 4. Return results (partial if timeout)
 */
export async function estimateDeleteSize(
	summary: DeleteSelectionSummary,
	context: ScanContext
): Promise<DeleteSizeInfo> {
	const startTime = performance.now();
	let totalItems = 0; // Will be populated from cache/scan (includes root folders)
	let totalSizeBytes = 0;
	let allCached = true;

	// Step 1: Check cache for each path (folders) and count files directly
	let cachedCount = 0;
	let missedCount = 0;

	for (const path of summary.paths) {
		const node = context.getNodeFromCache(path);

		// 🔍 Debug: Log node info for tier calculation
		const GB = 1024 * 1024 * 1024;
		console.log(`[SizeEstimator] 🔍 Path: ${path}, hasNode=${!!node}, isDir=${node?.item?.is_directory}, size=${node?.item?.size ? (node.item.size / GB).toFixed(2) + 'GB' : 'N/A'}`);

		// Check if it's a file (count it directly) or folder (check cache/scan)
		if (node?.item && !node.item.is_directory) {
			// It's a file - count it directly
			totalItems += 1;
			totalSizeBytes += node.item.size || 0;
			console.log(`[SizeEstimator] 📁 FILE: added size=${node.item.size}, totalSizeBytes=${totalSizeBytes}`);
		} else if (node?.item?.is_directory) {
			// It's a folder - check cache, but validate it's reasonable
			const cached = getFolderStatsCached(path);

			// ⚠️ CACHE VALIDATION: If cache shows suspiciously low count, treat as miss
			const hasCache = cached?.stats && cached.stats.file_count + cached.stats.folder_count > 0;
			const GB = 1024 * 1024 * 1024;
			console.log(`[SizeEstimator] 📂 FOLDER: ${path}, hasCache=${hasCache}, cacheStats=${cached?.stats ? `files=${cached.stats.file_count}, folders=${cached.stats.folder_count}, size=${(cached.stats.size_bytes/GB).toFixed(2)}GB` : 'null'}`);

			if (hasCache) {
				const addedItems = cached.stats.file_count + cached.stats.folder_count;
				totalItems += addedItems;
				totalSizeBytes += cached.stats.size_bytes;
				cachedCount++;
				console.log(`[SizeEstimator] ✅ CACHE HIT: addedItems=${addedItems}, totalSizeBytes=${totalSizeBytes}`);
			} else {
				allCached = false;
				missedCount++;
				// ✅ Count the folder itself as 1 item minimum (will be refined by scan)
				totalItems += 1;
				console.log(`[SizeEstimator] ❌ CACHE MISS: folder not cached, totalItems=${totalItems}`);
			}
		} else {
			// ✅ Node not in cache - count each path as at least 1 item
			// This ensures delete message shows correct minimum count
			console.log(`[SizeEstimator] ⚠️ Node NOT in cache for: ${path} - no size info available!`);
			totalItems += 1;
			allCached = false;
			missedCount++;
		}
	}

	// Step 2: If not all cached, run scan with threshold
	let isEstimated = false; // Track if result is partial or complete

	if (!allCached) {
		// Logging disabled to reduce noise
		const scanStart = performance.now();

		const scanResults = await scanFoldersWithThreshold(
			summary.paths,
			context,
			getAdaptiveThreshold()
		);

		const scanElapsed = performance.now() - scanStart;
		// ✅ Use scan results if they're higher, otherwise keep minimum count
		// This ensures we never show "0 items" when deleting files not in node cache
		if (scanResults.totalItems > 0) {
			totalItems = scanResults.totalItems;
			totalSizeBytes = scanResults.sizeBytes;
		}
		// ✅ Fallback: ensure at least 1 item per path
		if (totalItems === 0) {
			totalItems = summary.paths.length;
		}
		isEstimated = scanResults.isPartial;

		// Record scan duration for future threshold adjustment
		recordScanDuration(scanResults.durationMs);
	}
	// Cached result logging disabled

	const scanDuration = performance.now() - startTime;

	// Step 3: Get drive quota (Windows only)
	let quotaBytes = 0;
	let drivePath = '/';
	let tooLarge = false;

	if (globalIsWindows()) {
		try {
			const firstPath = summary.paths[0] || '';

			const quotaInfo = await invoke<{
				drive_path: string;
				total_bytes: number;
				available_bytes: number;
				quota_bytes: number;
				quota_percent: number;
				is_windows: boolean;
			}>('get_drive_quota', { filePath: firstPath });

			quotaBytes = quotaInfo.quota_bytes;
			drivePath = quotaInfo.drive_path;
			tooLarge = totalSizeBytes > quotaBytes;

			// Quota warning logging disabled
		} catch (err) {
			// Silently fallback
			quotaBytes = 4 * 1024 * 1024 * 1024; // Fallback to 4GB
			tooLarge = totalSizeBytes > quotaBytes;
		}
	}

	// Summary logging disabled

	return {
		totalItems,
		sizeBytes: totalSizeBytes,
		fromCache: allCached,
		scanDurationMs: scanDuration,
		tooLargeForTrash: tooLarge,
		quotaBytes,
		drivePath,
		isEstimated // RULE #2: Flag partial estimates
	};
}

/**
 * Scan folders with a time threshold
 * Returns early results if threshold exceeded
 */
async function scanFoldersWithThreshold(
	paths: string[],
	context: ScanContext,
	thresholdMs: number
): Promise<{ totalItems: number; sizeBytes: number; durationMs: number; isPartial: boolean }> {
	const startTime = performance.now();
	const scanIds: string[] = [];
	const scanResults = new Map<string, { stats: any; path: string; done: boolean }>();

	// Start all scans
	for (const path of paths) {
		const node = context.getNodeFromCache(path);
		if (node?.item?.is_directory) {
			try {
				const opId = uuidv4();
				const scanId = await startFolderScan(path, opId);
				scanIds.push(scanId);

				// Subscribe to this scan - capture BOTH in-progress AND final stats
				await subscribeFolderScan(scanId, (progress: FolderScanProgress) => {
					// FIX: Track in-progress stats, not just completed scans
					if (!progress.cancelled && !progress.error) {
						scanResults.set(scanId, {
							stats: progress.stats,
							path,
							done: progress.done
						});
					}
				});
			} catch (err) {
				console.error('[DeleteSizeEstimator] ❌ Failed to start scan for:', path, err);
			}
		}
	}

	if (scanIds.length === 0) {
		// No directories to scan, just return path count
		return {
			totalItems: paths.length,
			sizeBytes: 0,
			durationMs: performance.now() - startTime,
			isPartial: false
		};
	}

	// Race: wait for completion OR timeout
	const result = await Promise.race([
		waitForAllScans(scanIds, scanResults),
		delay(thresholdMs).then(() => ({ timedOut: true }))
	]);

	const duration = performance.now() - startTime;

	if ((result as any).timedOut) {
		// Threshold exceeded → return partial results (logging disabled)

		// Cancel remaining scans
		for (const scanId of scanIds) {
			cancelFolderScan(scanId).catch(() => {});
		}

		// Sum partial results (including in-progress scans)
		let items = 0;
		let bytes = 0;
		let completedScans = 0;
		let inProgressScans = 0;

		for (const { stats, done } of scanResults.values()) {
			items += stats.file_count + stats.folder_count;
			bytes += stats.size_bytes;
			if (done) completedScans++;
			else inProgressScans++;
		}

		// Extrapolation logic (logging disabled)
		let totalItems = items;
		let estimatedBytes = bytes;

		if (items === 0 && scanResults.size === 0) {
			// No scan data → probably very large folder
			totalItems = Math.max(paths.length * 2000, 5000);
			estimatedBytes = 10 * 1024 * 1024 * 1024; // 10GB
		} else if (items > 0 && inProgressScans > 0) {
			const completionRatio = completedScans / scanIds.length;
			if (completionRatio < 1 && completionRatio > 0) {
				const avgItemsPerCompleted = completedScans > 0 ? items / completedScans : items;
				const estimatedIncomplete = (scanIds.length - completedScans) * avgItemsPerCompleted;
				totalItems = Math.round(items + estimatedIncomplete);
				estimatedBytes = Math.round(bytes * (scanIds.length / completedScans));
			} else if (completionRatio === 0) {
				const scanProgressEstimate = 0.2;
				const multiplier = 1 / scanProgressEstimate;
				totalItems = Math.round(items * Math.max(multiplier, 6));
				estimatedBytes = Math.round(bytes * Math.max(multiplier, 6));
			}
		} else if (items === 0 && scanResults.size > 0) {
			totalItems = paths.length * 10;
		}

		return {
			totalItems,
			sizeBytes: estimatedBytes,
			durationMs: duration,
			isPartial: true
		};
	}

	// Scan completed within threshold
	const completeResult = result as { totalItems: number; sizeBytes: number; durationMs: number };
	return {
		...completeResult,
		isPartial: false
	};
}

/**
 * Wait for all scans to complete
 */
async function waitForAllScans(
	scanIds: string[],
	scanResults: Map<string, { stats: any; path: string; done: boolean }>
): Promise<{ totalItems: number; sizeBytes: number; durationMs: number }> {
	const startTime = performance.now();

	// Wait until all scans have results AND are done
	while (true) {
		const allDone = scanIds.every((id) => {
			const result = scanResults.get(id);
			return result && result.done;
		});

		if (allDone) break;
		await delay(50); // Check every 50ms
	}

	// Sum all results
	let totalItems = 0;
	let totalSizeBytes = 0;

	for (const { stats } of scanResults.values()) {
		totalItems += stats.file_count + stats.folder_count;
		totalSizeBytes += stats.size_bytes;
	}

	return {
		totalItems,
		sizeBytes: totalSizeBytes,
		durationMs: performance.now() - startTime
	};
}

/**
 * Helper: delay promise
 */
function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
