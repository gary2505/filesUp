/**
 * Drag-and-Drop Actions for FolderTreePanel
 *
 * Handles drag-and-drop operations between panels with full tier system support.
 * Leverages existing clipboard paste infrastructure for consistency.
 *
 * Tier System (inherited from paste):
 * - Tier 1 (≤50 items): Instant operation with toast
 * - Tier 2 (51-3000 items): Progress snackbar
 * - Tier 3 (>3000 items or >5GB): Progress dialog with estimation
 */

import type { TreeNode } from '$lib/shared/core-types';
import { toast } from '$lib/shared/toast';
import { get } from 'svelte/store';
import { globalClipboard } from '$lib/features/clipboard/clipboard.store';
import { notifyHint } from '$lib/shared/ui/notify';

export interface DragDropContext {
	clipboardActions: {
		handlePasteAction: (
			target: any,
			hit: any,
			origin: 'keyboard' | 'context-menu' | 'inline-toolbar' | 'clipboard-menu'
		) => Promise<boolean>;
	};
	getSelectionPaths: () => string[];
	logger: {
		info: (...args: any[]) => void;
		warn: (...args: any[]) => void;
		error: (...args: any[]) => void;
		debug?: (...args: any[]) => void;
	};
	logScope: 'ui';
}

/**
 * Create drag-and-drop action handlers
 * Returns event handlers for row drops and grid drag/drop events
 */
export function createDragDropActions(context: DragDropContext) {
	const { clipboardActions, getSelectionPaths, logger, logScope } = context;

	/**
	 * Handle drop-items event from TreeRow/TreeRowDets components
	 */
	async function handleRowDrop(
		e: CustomEvent<{ sourcePaths: string[]; targetPath: string; operation: 'copy' | 'move' }>
	) {
		const { sourcePaths, targetPath, operation } = e.detail;

		logger.info(logScope, 'row-drop', '🎯 ROW DROP TRIGGERED', {
			sourcePaths,
			targetPath,
			operation,
			sourceCount: sourcePaths.length
		});

		await handleDropItems(sourcePaths, targetPath, operation);
	}

	/**
	 * Handle drag start from grid tiles - set drag data
	 */
	async function handleGridDragStart(
		e: CustomEvent<{ event: DragEvent; path: string; selected: boolean }>
	) {
		const { event, path, selected } = e.detail;

		logger.info(logScope, 'grid-drag-start', '🎯 DRAG START TRIGGERED', {
			path,
			selected,
			hasDataTransfer: !!event.dataTransfer
		});

		const selectedPaths = getSelectionPaths();
		const pathsToDrag = selected && selectedPaths.includes(path) ? selectedPaths : [path];

		logger.info(logScope, 'grid-drag-start', '📦 Setting drag data', {
			pathsToDrag,
			count: pathsToDrag.length,
			selectedPaths
		});

		if (!event.dataTransfer) {
			logger.error(logScope, 'grid-drag-start', '❌ NO dataTransfer available!');
			return;
		}

		event.dataTransfer.setData('application/x-filesup-paths', JSON.stringify(pathsToDrag));
		event.dataTransfer.effectAllowed = 'copyMove';

		logger.info(logScope, 'grid-drag-start', '✅ Drag data set successfully', {
			effectAllowed: event.dataTransfer.effectAllowed,
			types: Array.from(event.dataTransfer.types)
		});
	}

	/**
	 * Handle drop on grid tile - extract paths and delegate to handleDropItems
	 */
	async function handleGridDrop(e: CustomEvent<{ event: DragEvent; targetPath: string }>) {
		const { event, targetPath } = e.detail;

		logger.info(logScope, 'grid-drop', '🎯 DROP TRIGGERED', {
			targetPath,
			ctrlKey: event.ctrlKey,
			hasDataTransfer: !!event.dataTransfer,
			dataTransferTypes: event.dataTransfer ? Array.from(event.dataTransfer.types) : []
		});

		const pathsJson = event.dataTransfer?.getData('application/x-filesup-paths');

		logger.info(logScope, 'grid-drop', '📦 Extracting drag data', {
			hasData: !!pathsJson,
			dataLength: pathsJson?.length
		});

		if (pathsJson) {
			const sourcePaths = JSON.parse(pathsJson);
			logger.info(logScope, 'grid-drop', '✅ Calling handleDropItems', { sourcePaths, targetPath });
			await handleDropItems(sourcePaths, targetPath, event.ctrlKey ? 'copy' : 'move');
		} else {
			logger.warn(logScope, 'grid-drop', '❌ No drag data found!');
		}
	}

	/**
	 * Core drop handler - validates and executes drop operation
	 * Uses clipboard paste action to inherit all tier features
	 */
	async function handleDropItems(
		sourcePaths: string[],
		targetPath: string,
		operation: 'copy' | 'move'
	) {
		logger.info(logScope, 'drop-items', '🎯 handleDropItems CALLED', {
			sourcePaths,
			targetPath,
			operation,
			count: sourcePaths.length
		});

		// Filter out invalid drops (self, subdirectories)
		logger.info(logScope, 'drop-items', '🔍 Validating source paths...');
		const validSources = sourcePaths.filter((src) => {
			if (src === targetPath) return false;
			// Normalize paths for comparison
			const normSrc = src.replace(/\\/g, '/').replace(/\/$/, '');
			const normTarget = targetPath.replace(/\\/g, '/').replace(/\/$/, '');
			if (normSrc === normTarget) return false;
			if (normTarget.startsWith(normSrc + '/')) return false;
			return true;
		});

		logger.info(logScope, 'drop-items', '✅ Validation complete', {
			validCount: validSources.length,
			invalidCount: sourcePaths.length - validSources.length
		});

		if (validSources.length === 0) {
			logger.warn(logScope, 'drop-items.invalid', '❌ No valid source paths for drop');
			toast.warn('Cannot drop items into themselves');
			return;
		}

		// Use clipboard paste action which has full tier system implementation
		// Set up a mock clipboard state for drag-and-drop
		logger.info(logScope, 'drop-items', '📋 Setting up clipboard for paste operation...');
		const { setClipboard } = await import('$lib/features/clipboard/clipboard.store');

		// Store current clipboard state to restore after
		const previousClipboard = get(globalClipboard);
		logger.info(logScope, 'drop-items', '💾 Stored previous clipboard', {
			hadClipboard: !!previousClipboard,
			previousKind: previousClipboard?.kind,
			previousCount: previousClipboard?.items.length
		});

		try {
			// Set clipboard to dropped items
			logger.info(logScope, 'drop-items', '✂️ Setting clipboard', {
				operation: operation === 'copy' ? 'Copy' : 'Cut',
				paths: validSources
			});
			await setClipboard(operation === 'copy' ? 'Copy' : 'Cut', validSources, 'P2');

			// Use paste action with proper target resolution
			// This will handle tier calculation, disk space check, progress UI, etc.
			const mockHit = {
				path: targetPath,
				kind: 'folder' as const,
				isDirectory: true
			};

			logger.info(logScope, 'drop-items', '📥 Calling clipboard paste action', { mockHit });
			await clipboardActions.handlePasteAction(mockHit as any, mockHit as any, 'keyboard');

			logger.info(logScope, 'drop-items.success', '✅ Drop operation completed');
		} catch (error: any) {
			logger.error(logScope, 'drop-items.failed', '❌ Failed to drop items', {
				error: error.message,
				stack: error.stack
			});
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'dragdrop.failed' });
			console.error('[DragDrop] Error details:', error.message, error.stack);
		} finally {
			// Restore previous clipboard state (or clear if drag was move operation)
			logger.info(logScope, 'drop-items', '🔄 Restoring clipboard state...', { operation });
			if (operation === 'move') {
				// Clear clipboard after move (items were cut)
				logger.info(logScope, 'drop-items', '🗑️ Clearing clipboard (move operation)');
				await setClipboard('Copy', [], 'P2');
			} else if (previousClipboard && previousClipboard.kind) {
				// Restore previous clipboard
				logger.info(logScope, 'drop-items', '♻️ Restoring previous clipboard', {
					kind: previousClipboard.kind,
					count: previousClipboard.items.length
				});
				await setClipboard(
					previousClipboard.kind,
					previousClipboard.items.map((i) => i.path),
					previousClipboard.sourcePanel
				);
			}
			logger.info(logScope, 'drop-items', '✅ Cleanup complete');
		}
	}

	return {
		handleRowDrop,
		handleGridDragStart,
		handleGridDrop,
		handleDropItems
	};
}
