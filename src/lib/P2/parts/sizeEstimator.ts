// =============================================
// Size Estimator for Cut-Paste Operations
// Estimates total size, file count, and folder count
// =============================================

import { invoke } from '@tauri-apps/api/core';

export interface SizeEstimate {
	totalItems: number;
	totalFiles?: number;
	totalFolders?: number;
	sizeBytes: number;
}

export interface PathSizeEstimate {
	path: string;
	sizeBytes: number;
}

/**
 * Estimate total size and item count for paths
 * Used for tier computation and progress tracking
 */
export async function estimateTotalSize(paths: string[]): Promise<SizeEstimate> {
	let totalItems = 0;
	let totalFiles = 0;
	let totalFolders = 0;
	let sizeBytes = 0;

	for (const path of paths) {
		try {
			// Use Rust to get accurate folder stats
			const stats = await invoke<{
				file_count: number;
				folder_count: number;
				total_size: number;
			}>('get_folder_stats', { path });

			totalFiles += stats.file_count;
			totalFolders += stats.folder_count;
			sizeBytes += stats.total_size;
		} catch (error) {
			console.warn(`[SizeEstimator] Failed to estimate ${path}:`, error);
			// Fallback: count as 1 item
			totalItems += 1;
		}
	}

	totalItems = totalFiles + totalFolders;

	return {
		totalItems,
		totalFiles,
		totalFolders,
		sizeBytes
	};
}

async function estimateSinglePathBytes(path: string): Promise<number> {
	try {
		return await invoke<number>('get_folder_size_simple', { path });
	} catch {
		try {
			const meta = await invoke<{ size: number }>('get_file_metadata', { path });
			return meta.size ?? 0;
		} catch (error) {
			console.warn(`[SizeEstimator] Failed to estimate bytes for ${path}:`, error);
			return 0;
		}
	}
}

// 🔍 SEARCH: "accurate mixed selection size" - computes real bytes for file/folder mixes
export async function estimatePathsBytesDetailed(paths: string[]): Promise<{
	totalBytes: number;
	items: PathSizeEstimate[];
}> {
	const results = await Promise.all(
		paths.map(async (path) => ({
			path,
			sizeBytes: await estimateSinglePathBytes(path)
		}))
	);

	return {
		totalBytes: results.reduce((sum, item) => sum + item.sizeBytes, 0),
		items: results
	};
}
