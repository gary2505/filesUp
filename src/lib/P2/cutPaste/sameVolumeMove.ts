// =============================================
// Cut-Paste Workflow - Same Volume (Fast Move)
// Fast metadata-only move using fs::rename (Rust)
// =============================================

import { invoke } from '@tauri-apps/api/core';
import { cutPasteMonitor } from './performanceMonitor';
import { extractVolume } from './volumeDetection';

export interface SameVolumeMoveRequest {
	items: Array<{ source: string; dest: string }>;
}

export interface SameVolumeMoveResult {
	success: string[];
	failed: Array<{ path: string; error: string }>;
}

/**
 * Execute fast same-volume move operation (metadata-only)
 * This is instant even for large files/folders (no data copy)
 */
export async function executeSameVolumeMove(
	sourcePaths: string[],
	targetDir: string
): Promise<SameVolumeMoveResult> {
	const operationId = `same-volume-${Date.now()}`;
	const sourceVolume = sourcePaths[0] ? extractVolume(sourcePaths[0]) : null;
	const targetVolume = extractVolume(targetDir);

	// Start monitoring
	cutPasteMonitor.startOperation(
		operationId,
		'same_volume',
		sourcePaths,
		sourceVolume,
		targetVolume
	);

	// Build move pairs: source → dest
	const items = sourcePaths.map((srcPath) => {
		const name = srcPath.split(/[/\\]/).filter(Boolean).pop() || 'unknown';
		const dest = `${targetDir}\\${name}`;
		return { source: srcPath, dest };
	});

	try {
		const result = await invoke<SameVolumeMoveResult>('fs_move_same_volume', {
			items
		});

		// Complete monitoring
		cutPasteMonitor.completeOperation(
			operationId,
			result.success.length > 0,
			result.success.length,
			result.failed.length,
			result.failed.length > 0 ? result.failed[0].error : undefined
		);

		return result;
	} catch (error) {
		console.error('[SameVolumeMove] Failed:', error);

		// Complete monitoring with error
		cutPasteMonitor.completeOperation(operationId, false, 0, items.length, String(error));

		return {
			success: [],
			failed: items.map((item) => ({
				path: item.source,
				error: String(error)
			}))
		};
	}
}
