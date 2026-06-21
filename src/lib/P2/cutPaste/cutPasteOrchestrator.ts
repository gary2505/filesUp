// =============================================
// Cut-Paste Orchestrator
// Routes cut-paste to fast same-volume or cross-volume move
// =============================================

import { getPasteMode, type PasteMode } from './volumeDetection';
import { executeSameVolumeMove, type SameVolumeMoveResult } from './sameVolumeMove';
import { executeCrossVolumeMove, type CrossVolumeMoveResult } from './crossVolumeMove';
import { type CollisionPolicy, clearClipboard } from '$lib/features/clipboard/clipboard';

export interface CutPasteRequest {
	clipboardKind: 'Copy' | 'Cut' | null;
	sourcePaths: string[];
	targetDir: string;
	collision: CollisionPolicy;
}

export type CutPasteResult =
	| { mode: 'same_volume'; result: SameVolumeMoveResult }
	| { mode: 'cross_volume'; result: CrossVolumeMoveResult };

/**
 * Main orchestrator for cut-paste operations
 * Detects same-volume vs cross-volume and routes accordingly
 */
export async function executeCutPaste(request: CutPasteRequest): Promise<CutPasteResult> {
	const { clipboardKind, sourcePaths, targetDir, collision } = request;

	// Determine paste mode
	const mode = getPasteMode(clipboardKind, sourcePaths, targetDir);

	console.log(`[CutPaste] Mode: ${mode}, Sources: ${sourcePaths.length}, Target: ${targetDir}`);

	if (mode === 'move_same_volume') {
		// Fast metadata-only move (instant)
		console.log('[CutPaste] Using same-volume fast move');
		const result = await executeSameVolumeMove(sourcePaths, targetDir);

		// Clear clipboard on success
		if (result.success.length > 0) {
			clearClipboard();
		}

		return { mode: 'same_volume', result };
	}

	if (mode === 'move_cross_volume') {
		// Copy + delete with progress (slow)
		console.log('[CutPaste] Using cross-volume move (copy+delete)');
		const result = await executeCrossVolumeMove({
			sourcePaths,
			targetDir,
			collision
		});

		return { mode: 'cross_volume', result };
	}

	// Should not reach here (mode is always one of the above)
	throw new Error(`[CutPaste] Invalid mode: ${mode}`);
}
