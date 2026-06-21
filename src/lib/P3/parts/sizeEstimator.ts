
/**
====================================================================
FILE: src/lib/P3/parts/sizeEstimator.ts
LINES: 53
USED BY: src/lib/P3/parts/folderTreePanelClipboard.ts | NOT USED (dead/legacy)
PURPOSE: Estimates total size, file count, and folder count for cut/copy operations
TRIGGER: Called by folderTreePanelClipboard.ts before paste/move for progress/validation
EVENT FLOW: UI → Clipboard → estimateTotalSize() → Rust invoke → result
FUNCTIONS: estimateTotalSize
CRITICAL: Uses Rust for perf, handles large folders, async/await
====================================================================
*/

import { invoke } from '@tauri-apps/api/core';

export interface SizeEstimate {
	totalItems: number;
	totalFiles?: number;
	totalFolders?: number;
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
