// =============================================
// Cut-Paste Workflow - Cross Volume (Copy + Delete)
// Handles move between different drives with progress
// =============================================

import { pasteAndWait, type CollisionPolicy, clearClipboard } from '$lib/features/clipboard/clipboard';
import { estimateTotalSize } from '../../P2/parts/sizeEstimator';
import { cutPasteMonitor } from './performanceMonitor';
import { extractVolume } from './volumeDetection';

export interface CrossVolumeMoveOptions {
	sourcePaths: string[];
	targetDir: string;
	collision: CollisionPolicy;
	onProgress?: (current: number, total: number) => void;
	signal?: AbortSignal;
}

export interface CrossVolumeMoveResult {
	success: boolean;
	completedItems: number;
	totalItems: number;
	error?: string;
}

/**
 * Compute tier based on item count AND file size (hybrid rule)
 * Large files (≥1GB) count as +500 virtual items to force Tier 2/3
 */
function computeMoveTier(itemCount: number, sizeBytes: number): 1 | 2 | 3 {
	const ONE_GB = 1024 * 1024 * 1024;

	// Estimate large file count (conservative: assume avg 2GB per large file)
	const estimatedLargeFiles = Math.floor(sizeBytes / (2 * ONE_GB));
	const largeFileWeight = estimatedLargeFiles * 500;

	// Hybrid weighted count
	const weightedCount = Math.max(itemCount, itemCount + largeFileWeight);

	if (weightedCount <= 50) return 1;
	if (weightedCount <= 500) return 2;
	return 3;
}

/**
 * Execute cross-volume move (copy + delete source after success)
 * Uses existing pasteAndWait infrastructure with move_instead_of_copy flag
 */
export async function executeCrossVolumeMove(
	options: CrossVolumeMoveOptions
): Promise<CrossVolumeMoveResult> {
	const { sourcePaths, targetDir, collision, onProgress, signal } = options;
	const operationId = `cross-volume-${Date.now()}`;
	const sourceVolume = sourcePaths[0] ? extractVolume(sourcePaths[0]) : null;
	const targetVolume = extractVolume(targetDir);

	// Start monitoring
	cutPasteMonitor.startOperation(
		operationId,
		'cross_volume',
		sourcePaths,
		sourceVolume,
		targetVolume
	);

	try {
		// Estimate size and count for tier computation
		const { totalItems, sizeBytes, totalFiles, totalFolders } =
			await estimateTotalSize(sourcePaths);
		const tier = computeMoveTier(totalItems, sizeBytes);

		// Update size metrics
		cutPasteMonitor.updateSizeMetrics(
			operationId,
			totalItems,
			totalFiles || 0,
			totalFolders || 0,
			sizeBytes
		);

		console.log(
			`[CrossVolumeMove] Starting tier ${tier} move: ${totalItems} items, ${sizeBytes} bytes`
		);

		// Use existing pasteAndWait with move flag
		await pasteAndWait({
			targetDir,
			move_instead_of_copy: true,
			collision,
			targetNameOverride: undefined
		});

		// Success - clipboard is automatically cleared by pasteAndWait
		console.log(`[CrossVolumeMove] Completed successfully`);

		// Complete monitoring
		cutPasteMonitor.completeOperation(operationId, true, totalItems, 0, undefined);

		return {
			success: true,
			completedItems: totalItems,
			totalItems
		};
	} catch (error) {
		console.error('[CrossVolumeMove] Failed:', error);

		// Complete monitoring with error
		cutPasteMonitor.completeOperation(operationId, false, 0, sourcePaths.length, String(error));

		// Don't clear clipboard on failure - user may want to retry
		return {
			success: false,
			completedItems: 0,
			totalItems: sourcePaths.length,
			error: String(error)
		};
	}
}
