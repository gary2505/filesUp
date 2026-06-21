// src/lib/stores/folderPropertiesStore.ts
import { readable } from 'svelte/store';
import type {
	FolderStats,
	FolderScanProgress
} from '$lib/folderTree/properties/folder-scan-service';
import {
	startFolderScan,
	cancelFolderScan,
	subscribeFolderScan
} from '$lib/folderTree/properties/folder-scan-service';
import { setCachedWithNotify } from '$lib/folderTree/properties/folder-stats-store';
import { gps } from '$lib/system/GPS';
import type { CancelReason } from '$lib/system/GPS';
import { v4 as uuidv4 } from 'uuid';
import { createDebugLogger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('FolderPropertiesStore');
const SCOPE = 'ui' as const;

type DevExpectedStats = {
	files: number;
	folders: number;
	bytes: number;
};

// TEMP: hard-coded for debugging specific cases
function getExpectedDevStats(path: string | null): DevExpectedStats | null {
	if (!path) return null;

	// Add known folders here for dev sanity checking
	// Example:
	// if (path === 'C:\\A\\A1\\A11') {
	//   return {
	//     files: 25853,
	//     folders: 4381,
	//     bytes: 35_744_809_207,
	//   };
	// }

	return null;
}

export type FolderPropertiesState = {
	visible: boolean;
	path: string | null;
	stats: FolderStats;
	loading: boolean;
	done: boolean;
	cancelled: boolean;
	error: string | null;
	scanId: string | null;
	opId: string | null; // GPS operation ID
};

let currentState: FolderPropertiesState = {
	visible: false,
	path: null,
	stats: {
		size_bytes: 0,
		size_on_disk_bytes: 0,
		file_count: 0,
		folder_count: 0,
		max_depth: 0,
		image_count: 0,
		music_count: 0,
		document_count: 0,
		video_count: 0
	},
	loading: false,
	done: false,
	cancelled: false,
	error: null,
	scanId: null,
	opId: null
};

let setState: (s: FolderPropertiesState) => void = (s) => {
	// Default no-op until store gets its first subscriber.
	// This prevents "setState is not a function" if called before subscription.
	currentState = s;
};
let unlisten: (() => void) | null = null;
let unsubscribeGpsCancel: (() => void) | null = null;
let pendingScanId: string | null = null; // Track expected scan ID to handle race condition
let lastLoggedTerminalScanId: string | null | undefined = undefined; // Dedupe terminal scan logs (undefined = never logged)

export const folderPropertiesStore = readable<FolderPropertiesState>(currentState, (set) => {
	setState = (s) => {
		currentState = s;
		set(s);
	};
	return () => {
		// cleanup on store unsubscribe (app shutdown)
		if (unlisten) {
			unlisten();
			unlisten = null;
		}
	};
});

function resetStats(): FolderStats {
	return {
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
}

/**
 * Start a lightweight background scan that does NOT touch store state.
 * Returns scanId so caller can subscribe via subscribeFolderScan().
 * Used by TreeRowDets for parallel folder size calculations.
 *
 * @param path Folder path to scan
 * @returns scanId, or null on failure
 */
export async function startLightweightBackgroundScan(path: string): Promise<string | null> {
	log.debug(SCOPE, 'lightweight-scan', 'Starting lightweight background scan', { path });

	try {
		const opId = uuidv4();
		const scanId = await startFolderScan(path, opId);
		log.debug(SCOPE, 'lightweight-scan.started', 'Scan started', { path, scanId });
		return scanId;
	} catch (e: any) {
		log.error(SCOPE, 'lightweight-scan.fail', 'Failed to start lightweight scan', {
			path,
			error: e?.message ?? String(e)
		});
		return null;
	}
}

/**
 * Show the properties dialog for a path WITHOUT starting a scan.
 * The dialog component (PropertiesDialog) will decide whether to scan
 * based on cache status. This prevents double-scanning.
 *
 * Use this when opening the dialog from context menu/toolbar.
 */
export function showPropertiesDialog(path: string) {
	log.info(SCOPE, 'show-dialog', 'showPropertiesDialog (no scan)', { path });

	// Clean up any existing scan
	if (currentState.scanId && currentState.loading) {
		log.debug(SCOPE, 'show-dialog.cancel-prev', 'Cancelling previous scan', {
			previousScanId: currentState.scanId
		});
		cancelFolderScan(currentState.scanId).catch(() => {});
	}

	if (unlisten) {
		unlisten();
		unlisten = null;
	}

	if (unsubscribeGpsCancel) {
		unsubscribeGpsCancel();
		unsubscribeGpsCancel = null;
	}

	if (currentState.opId) {
		gps.endProcess(currentState.opId);
	}

	pendingScanId = null;
	lastLoggedTerminalScanId = undefined;

	// Set state to show dialog, but NOT loading (dialog will decide)
	currentState = {
		visible: true,
		path,
		stats: resetStats(),
		loading: false, // ⚡ Not loading - dialog will start scan if needed
		done: false,
		cancelled: false,
		error: null,
		scanId: null,
		opId: null
	};
	setState(currentState);
}

/**
 * Start background folder scan WITHOUT opening the dialog.
 * Used by details view to auto-calculate folder sizes without showing UI.
 *
 * 🛡️ Design: FolderPropertiesStore tracks DIALOG scans only.
 * Background scans are managed by FolderScanService independently.
 *
 * @returns scanId for cancellation, or null if skipped/failed
 */
export async function startBackgroundFolderScan(path: string): Promise<string | null> {
	log.info(SCOPE, 'bg-scan', 'startBackgroundFolderScan', { path });

	// 🛡️ If Properties dialog is open, don't mutate its state or GPS op.
	// Let FolderScanService handle background scans independently.
	if (currentState.visible) {
		log.debug(SCOPE, 'bg-scan.skip', 'Properties dialog is open, skipping bg-scan state mutation', {
			path,
			dialogPath: currentState.path
		});
		// FolderSize / TreeRowDets will still get progress via FolderScanService.
		return null;
	}

	// ✅ No cancel-previous logic for background scans.
	// Each scan runs independently via FolderScanService.
	// This prevents cascade cancellations when multiple folders load.

	// Clean up GPS listener
	if (unsubscribeGpsCancel) {
		unsubscribeGpsCancel();
		unsubscribeGpsCancel = null;
	}

	// End previous GPS process
	if (currentState.opId) {
		gps.endProcess(currentState.opId);
	}

	// Reset state
	if (unlisten) {
		unlisten();
		unlisten = null;
	}

	pendingScanId = null;

	// Generate GPS operation ID
	const opId = uuidv4();

	currentState = {
		visible: false, // ✅ KEY DIFFERENCE: Don't show dialog
		path,
		stats: resetStats(),
		loading: true,
		done: false,
		cancelled: false,
		error: null,
		scanId: null,
		opId
	};
	setState(currentState);

	// Start GPS process with initial timeout
	const initialTimeoutMs = 15_000;
	log.debug(SCOPE, 'gps.start', 'GPS process started (background)', {
		opId,
		timeoutMs: initialTimeoutMs
	});
	gps.startProcess({
		opId,
		type: 'folder-scan',
		panel: 'GLOBAL',
		timeoutMs: initialTimeoutMs
	});

	// Wire GPS cancel callback
	unsubscribeGpsCancel = gps.onCancel(opId, async (reason: CancelReason, info) => {
		log.warn(SCOPE, 'gps.cancel', 'GPS cancel fired (background)', {
			reason,
			info,
			scanId: currentState.scanId,
			path: currentState.path ?? undefined
		});

		if (currentState.scanId) {
			try {
				await cancelFolderScan(currentState.scanId);
			} catch (error) {
				log.warn(SCOPE, 'gps.cancel.tauri-fail', 'Failed to cancel scan via Tauri', { error });
			}
		}

		if (reason === 'timeout') {
			log.warn(SCOPE, 'gps.timeout', 'Background folder scan timed out', {
				path: currentState.path ?? undefined,
				stats: currentState.stats
			});
		}

		if (unlisten) {
			unlisten();
			unlisten = null;
		}

		currentState = {
			...currentState,
			loading: false,
			done: true,
			cancelled: true,
			error: reason === 'timeout' ? 'Scan timed out' : 'Scan cancelled'
		};
		setState(currentState);
	});

	try {
		const scanId = await startFolderScan(path, opId);
		log.info(SCOPE, 'scan.start', 'Background scan started', { path, scanId, opId });

		pendingScanId = scanId;
		currentState = { ...currentState, scanId };
		setState(currentState);

		unlisten = await subscribeFolderScan(scanId, handleProgress);

		return scanId; // ✅ Return scanId for caller to track/cancel
	} catch (e: any) {
		const errorMessage = e?.message ?? String(e);
		log.error(SCOPE, 'scan.start-fail', 'Failed to start background folder scan', {
			path,
			errorMessage
		});
		pendingScanId = null;
		gps.endProcess(opId);
		if (unsubscribeGpsCancel) {
			unsubscribeGpsCancel();
			unsubscribeGpsCancel = null;
		}
		currentState = {
			...currentState,
			loading: false,
			done: true,
			error: e?.message ?? 'Failed to start folder scan.'
		};
		setState(currentState);
		return null;
	}
}

export async function openFolderProperties(path: string) {
	log.info(SCOPE, 'open', 'openFolderProperties', { path });

	// ✅ CRITICAL: Cancel any existing scan before starting new one
	if (currentState.scanId && currentState.loading) {
		log.debug(SCOPE, 'open.cancel-prev', 'Cancelling previous scan before starting new one', {
			previousScanId: currentState.scanId,
			previousOpId: currentState.opId
		});
		try {
			await cancelFolderScan(currentState.scanId);
		} catch (error) {
			log.warn(SCOPE, 'open.cancel-prev-fail', 'Failed to cancel previous scan', { error });
		}
	}

	// Clean up GPS listener
	if (unsubscribeGpsCancel) {
		unsubscribeGpsCancel();
		unsubscribeGpsCancel = null;
	}

	// End previous GPS process
	if (currentState.opId) {
		gps.endProcess(currentState.opId);
	}

	// Reset state
	if (unlisten) {
		unlisten();
		unlisten = null;
	}

	pendingScanId = null; // Reset pending scan ID
	lastLoggedTerminalScanId = undefined; // ✅ Reset dedupe tracker for new scan

	// Generate GPS operation ID
	const opId = uuidv4();

	currentState = {
		visible: true,
		path,
		stats: resetStats(),
		loading: true,
		done: false,
		cancelled: false,
		error: null,
		scanId: null,
		opId
	};
	setState(currentState);

	// Start GPS process with initial timeout
	const initialTimeoutMs = 15_000;
	log.debug(SCOPE, 'gps.start', 'GPS process started', { opId, timeoutMs: initialTimeoutMs });
	gps.startProcess({
		opId,
		type: 'folder-scan',
		panel: 'GLOBAL',
		timeoutMs: initialTimeoutMs
	});

	// Wire GPS cancel callback
	unsubscribeGpsCancel = gps.onCancel(opId, async (reason: CancelReason, info) => {
		log.warn(SCOPE, 'gps.cancel', 'GPS cancel fired', {
			reason,
			info,
			scanId: currentState.scanId,
			path: currentState.path ?? undefined
		});

		// Call Tauri cancel command
		if (currentState.scanId) {
			try {
				await cancelFolderScan(currentState.scanId);
			} catch (error) {
				log.warn(SCOPE, 'gps.cancel.tauri-fail', 'Failed to cancel scan via Tauri', { error });
			}
		}

		// Update UI state
		if (reason === 'timeout') {
			log.warn(SCOPE, 'gps.timeout', 'Folder scan timed out', {
				path: currentState.path ?? undefined,
				stats: currentState.stats
			});
		} else {
			log.info(SCOPE, 'gps.user-cancel', 'Scan cancelled by user', {
				path: currentState.path ?? undefined
			});
		}

		const errorMsg =
			reason === 'timeout'
				? 'Folder size calculation took too long and was stopped. You can try again later.'
				: 'Scan cancelled by user.';

		if (unlisten) {
			unlisten();
			unlisten = null;
		}

		currentState = {
			...currentState,
			loading: false,
			done: true,
			cancelled: true,
			error: errorMsg
		};
		setState(currentState);
	});

	try {
		// Start scan first to get scanId
		const scanId = await startFolderScan(path, opId);
		log.info(SCOPE, 'scan.start', 'Scan started', { path, scanId, opId });

		pendingScanId = scanId;
		currentState = { ...currentState, scanId };
		setState(currentState);

		// Subscribe to THIS specific scan (uses global listener, no duplicates)
		unlisten = await subscribeFolderScan(scanId, handleProgress);
	} catch (e: any) {
		const errorMessage = e?.message ?? String(e);
		log.error(SCOPE, 'scan.start-fail', 'Failed to start folder scan', {
			path,
			errorMessage
		});
		pendingScanId = null;
		gps.endProcess(opId);
		if (unsubscribeGpsCancel) {
			unsubscribeGpsCancel();
			unsubscribeGpsCancel = null;
		}
		currentState = {
			...currentState,
			loading: false,
			done: true,
			error: e?.message ?? 'Failed to start folder scan.'
		};
		setState(currentState);
	}
}

function handleProgress(progress: FolderScanProgress) {
	// subscribeFolderScan already filters by scanId - no need to check here

	const terminal = progress.done || progress.cancelled || !!progress.error;

	// ⚡ CRITICAL: For terminal events, check dedupe FIRST before any state mutation
	// This prevents Math.max() from accumulating stats from duplicate/stale events
	if (terminal) {
		// 🧹 Ignore terminal events if scanId is null (delayed events from closed scans)
		if (currentState.scanId === null) {
			log.debug(SCOPE, 'progress.terminal-ignored', 'Ignoring terminal event for closed scan', {
				path: currentState.path ?? undefined
			});
			return;
		}

		// 🧹 Dedupe terminal events per scanId - COMPLETELY ignore duplicates
		if (
			currentState.scanId === lastLoggedTerminalScanId &&
			lastLoggedTerminalScanId !== undefined
		) {
			// Already processed terminal event for this scan - ignore completely
			return;
		}
	}

	// Only log final completion, not every progress update (reduces spam)
	if (progress.done) {
		console.log(`[FolderPropertiesStore] 📊 PROGRESS COMPLETE:`, {
			path: currentState.path,
			scanId: currentState.scanId,
			files: progress.stats.file_count,
			folders: progress.stats.folder_count,
			sizeBytes: progress.stats.size_bytes
		});
	}

	// Dynamic sliding window timeout based on folder size
	if (currentState.opId) {
		const totalItems = progress.stats.file_count + progress.stats.folder_count;
		const isHuge = totalItems > 50_000;
		const timeoutMs = isHuge ? 120_000 : 45_000; // 120s for huge folders, 45s otherwise

		gps.touchProcess(currentState.opId, timeoutMs, 'progress');
	}

	const previousError = currentState.error;

	// ⚡ For terminal events, use stats directly (no Math.max accumulation)
	// For progress events, use Math.max to prevent flickering during scan
	let finalStats: typeof progress.stats;
	if (terminal) {
		// Terminal event: use exact stats from backend (this is the final count)
		finalStats = progress.stats;
	} else {
		// Progress event: use Math.max to prevent flickering
		finalStats = {
			size_bytes: Math.max(currentState.stats.size_bytes, progress.stats.size_bytes),
			size_on_disk_bytes: Math.max(
				currentState.stats.size_on_disk_bytes,
				progress.stats.size_on_disk_bytes
			),
			file_count: Math.max(currentState.stats.file_count, progress.stats.file_count),
			folder_count: Math.max(currentState.stats.folder_count, progress.stats.folder_count),
			max_depth: Math.max(currentState.stats.max_depth ?? 0, progress.stats.max_depth ?? 0),
			image_count: Math.max(currentState.stats.image_count ?? 0, progress.stats.image_count ?? 0),
			music_count: Math.max(currentState.stats.music_count ?? 0, progress.stats.music_count ?? 0),
			document_count: Math.max(currentState.stats.document_count ?? 0, progress.stats.document_count ?? 0),
			video_count: Math.max(currentState.stats.video_count ?? 0, progress.stats.video_count ?? 0)
		};
	}

	currentState = {
		...currentState,
		stats: finalStats,
		cancelled: progress.cancelled,
		error: progress.error
	};

	// Log errors when they first appear
	if (progress.error && !previousError) {
		log.error(SCOPE, 'scan.error', 'Scan reported error', {
			path: currentState.path ?? undefined,
			scanId: currentState.scanId,
			error: progress.error
		});
	}

	if (terminal) {
		// First terminal event for this scan - log it
		lastLoggedTerminalScanId = currentState.scanId;

		if (progress.done) {
			const path = currentState.path ?? undefined;

			log.info(SCOPE, 'scan.complete', 'Scan complete', {
				path,
				scanId: currentState.scanId,
				files: progress.stats.file_count,
				folders: progress.stats.folder_count,
				sizeBytes: progress.stats.size_bytes
			});

			// ✅ Update the folder stats cache so TreeRowDets (details view) can reactively update
			if (path) {
				setCachedWithNotify(path, progress.stats, Date.now());
				console.log('[FolderPropertiesStore] 📦 Cache updated for:', path);
			}

			// 🧪 DEV: sanity-check for known golden folders
			if (import.meta.env.DEV && path) {
				const expected = getExpectedDevStats(path);
				if (expected) {
					const diffFiles = Math.abs(expected.files - progress.stats.file_count);
					const diffFolders = Math.abs(expected.folders - progress.stats.folder_count);
					const diffBytes = Math.abs(expected.bytes - progress.stats.size_bytes);

					const suspicious = diffFiles > 100 || diffFolders > 100 || diffBytes > 50 * 1024 * 1024; // >50MB

					if (suspicious) {
						log.error(SCOPE, 'scan.suspicious-size', 'Possible wrong size calculation', {
							path,
							expected,
							actual: {
								files: progress.stats.file_count,
								folders: progress.stats.folder_count,
								bytes: progress.stats.size_bytes
							},
							diff: {
								files: diffFiles,
								folders: diffFolders,
								bytes: diffBytes
							}
						});
					}
				}
			}

			// End GPS process on successful completion
			if (currentState.opId) {
				gps.endProcess(currentState.opId);
			}
		}

		if (progress.cancelled) {
			log.info(SCOPE, 'scan.cancelled-event', 'Scan cancelled (progress event)', {
				path: currentState.path ?? undefined,
				scanId: currentState.scanId
			});
		}

		pendingScanId = null;

		// Clean up GPS cancel listener
		if (unsubscribeGpsCancel) {
			unsubscribeGpsCancel();
			unsubscribeGpsCancel = null;
		}

		if (unlisten) {
			unlisten();
			unlisten = null;
		}

		currentState = {
			...currentState,
			loading: false,
			done: true
		};
	}

	setState(currentState);
}

export async function cancelFolderPropertiesScan() {
	if (!currentState.scanId) {
		log.debug(SCOPE, 'cancel.no-active', 'cancelFolderPropertiesScan called but no active scan');
		return;
	}
	try {
		await cancelFolderScan(currentState.scanId);
		log.info(SCOPE, 'cancel.manual', 'Manual properties scan cancel requested', {
			scanId: currentState.scanId,
			path: currentState.path ?? undefined
		});
	} catch (error) {
		log.warn(SCOPE, 'cancel.fail', 'Failed to cancel folder properties scan', { error });
	}
}

export function closeFolderProperties() {
	log.info(SCOPE, 'close', 'closeFolderProperties', {
		path: currentState.path ?? undefined,
		scanId: currentState.scanId,
		opId: currentState.opId ?? undefined
	});

	if (unlisten) {
		unlisten();
		unlisten = null;
	}
	if (currentState.scanId) {
		// fire-and-forget cancel
		cancelFolderScan(currentState.scanId).catch(() => {});
	}
	if (currentState.opId) {
		gps.endProcess(currentState.opId);
	}
	if (unsubscribeGpsCancel) {
		unsubscribeGpsCancel();
		unsubscribeGpsCancel = null;
	}
	pendingScanId = null;
	// DON'T reset lastLoggedTerminalScanId here - keep it to dedupe delayed events from closed scan

	// 🔥 FIX: Preserve `done` flag if scan already completed successfully.
	// Resetting done=false causes race condition where reactive cache-write block
	// in PropertiesDialog never fires because conditions fail when dialog closes quickly.
	// The scan result should persist even after dialog closes.
	const scanWasComplete = currentState.done && !currentState.cancelled && !currentState.error;

	currentState = {
		...currentState,
		visible: false,
		loading: false,
		done: scanWasComplete ? true : false, // 🔥 Preserve done if scan completed
		cancelled: scanWasComplete ? false : true, // Only mark cancelled if scan wasn't complete
		scanId: null,
		opId: null
	};
	setState(currentState);
}

/**
 * Cancel a background scan started by TreeRowDets.
 * Cleans up GPS process and listeners if this is the active background scan.
 *
 * @param scanId - The scan ID returned from startBackgroundFolderScan()
 */
export async function cancelBackgroundFolderScan(scanId: string) {
	log.info(SCOPE, 'bg-cancel', 'cancelBackgroundFolderScan', { scanId });

	// Only cleanup GPS/listeners if this is the current scan in our state
	const isCurrentScan = currentState.scanId === scanId && !currentState.visible;

	// Always cancel the Rust backend scan
	try {
		await cancelFolderScan(scanId);
		log.debug(SCOPE, 'bg-cancel.rust', 'Rust scan cancelled', { scanId });
	} catch (error) {
		log.warn(SCOPE, 'bg-cancel.rust-fail', 'Failed to cancel Rust scan', { scanId, error });
	}

	// If this is our tracked background scan, clean up GPS/listeners
	if (isCurrentScan) {
		if (unlisten) {
			unlisten();
			unlisten = null;
		}
		if (currentState.opId) {
			gps.endProcess(currentState.opId);
		}
		if (unsubscribeGpsCancel) {
			unsubscribeGpsCancel();
			unsubscribeGpsCancel = null;
		}
		pendingScanId = null;

		currentState = {
			...currentState,
			loading: false,
			done: false,
			cancelled: true,
			scanId: null,
			opId: null
		};
		setState(currentState);

		log.debug(SCOPE, 'bg-cancel.cleanup', 'GPS and listeners cleaned up', { scanId });
	} else {
		log.debug(
			SCOPE,
			'bg-cancel.skip-cleanup',
			'Not current scan or dialog is open, skipped cleanup',
			{
				scanId,
				currentScanId: currentState.scanId,
				dialogVisible: currentState.visible
			}
		);
	}
}

/**
 * Restart scan for currently open dialog without changing visible/path state
 * Used by Recalculate button to avoid dialog remount/jump
 */
export async function restartFolderScanInPlace(path: string) {
	// If dialog isn't open for this path, delegate to open()
	if (!currentState.visible || currentState.path !== path) {
		log.debug(SCOPE, 'restart.not-open', 'Dialog not open for path, using open()', { path });
		return openFolderProperties(path);
	}

	const prevScanId = currentState.scanId;
	const prevOpId = currentState.opId;

	log.info(SCOPE, 'restart', 'restartFolderScanInPlace', {
		path,
		prevScanId,
		prevOpId
	});

	// Cancel existing scan
	if (prevScanId && currentState.loading) {
		try {
			await cancelFolderScan(prevScanId);
		} catch (error) {
			log.warn(SCOPE, 'restart.cancel-fail', 'Failed to cancel previous scan', { error });
		}
	}

	// Clean up GPS listener
	if (unsubscribeGpsCancel) {
		unsubscribeGpsCancel();
		unsubscribeGpsCancel = null;
	}

	// End previous GPS process
	if (prevOpId) {
		gps.endProcess(prevOpId);
	}

	// Clean up event listener
	if (unlisten) {
		unlisten();
		unlisten = null;
	}

	pendingScanId = null;
	lastLoggedTerminalScanId = undefined; // ✅ Reset dedupe tracker for new scan

	// Generate new GPS operation ID
	const opId = uuidv4();

	// ⚡ CRITICAL FIX: Reset stats to zero when starting a new scan
	// The Math.max() logic in handleProgress prevents flickering WITHIN a scan,
	// but we must start from zero for a NEW scan, otherwise old stats from
	// a different/larger folder will persist (Math.max(19190, 6) = 19190 bug)
	currentState = {
		...currentState,
		loading: true,
		done: false,
		cancelled: false,
		error: null,
		scanId: null,
		opId,
		stats: resetStats() // ⚡ MUST reset for new scan
	};
	setState(currentState);

	// Start GPS process
	const initialTimeoutMs = 15_000;
	log.debug(SCOPE, 'restart.gps-start', 'GPS process started', {
		opId,
		timeoutMs: initialTimeoutMs
	});
	gps.startProcess({
		opId,
		type: 'folder-scan',
		panel: 'GLOBAL',
		timeoutMs: initialTimeoutMs
	});

	// Wire GPS cancel callback
	unsubscribeGpsCancel = gps.onCancel(opId, async (reason: CancelReason, info) => {
		log.warn(SCOPE, 'restart.gps-cancel', 'GPS cancel fired', {
			reason,
			info,
			scanId: currentState.scanId,
			path: currentState.path ?? undefined
		});

		if (currentState.scanId) {
			try {
				await cancelFolderScan(currentState.scanId);
			} catch (error) {
				log.warn(SCOPE, 'restart.gps-cancel.tauri-fail', 'Failed to cancel scan via Tauri', {
					error
				});
			}
		}

		const errorMsg =
			reason === 'timeout'
				? 'Folder size calculation took too long and was stopped. You can try again later.'
				: 'Scan cancelled by user.';

		if (unlisten) {
			unlisten();
			unlisten = null;
		}

		currentState = {
			...currentState,
			loading: false,
			done: true,
			cancelled: true,
			error: errorMsg
		};
		setState(currentState);
	});

	try {
		// Start scan
		const scanId = await startFolderScan(path, opId);
		log.info(SCOPE, 'restart.scan-start', 'Scan restarted', { path, scanId, opId });

		pendingScanId = scanId;
		currentState = { ...currentState, scanId };
		setState(currentState);

		// Subscribe to progress
		unlisten = await subscribeFolderScan(scanId, handleProgress);
	} catch (e: any) {
		const errorMessage = e?.message ?? String(e);
		log.error(SCOPE, 'restart.scan-fail', 'Failed to restart folder scan', {
			path,
			errorMessage
		});
		pendingScanId = null;
		gps.endProcess(opId);
		if (unsubscribeGpsCancel) {
			unsubscribeGpsCancel();
			unsubscribeGpsCancel = null;
		}
		currentState = {
			...currentState,
			loading: false,
			done: true,
			error: e?.message ?? 'Failed to restart folder scan.'
		};
		setState(currentState);
	}
}

/**
 * Show cached folder properties without starting a scan
 * Used when cached data is available and fresh
 */
export function showCachedFolderProperties(path: string, cachedStats: FolderStats) {
	log.debug(SCOPE, 'show-cached', 'showCachedFolderProperties', {
		path,
		cachedStatsSummary: {
			files: cachedStats.file_count,
			folders: cachedStats.folder_count,
			sizeBytes: cachedStats.size_bytes
		}
	});

	// Clean up any existing scan
	if (unlisten) {
		unlisten();
		unlisten = null;
	}

	if (unsubscribeGpsCancel) {
		unsubscribeGpsCancel();
		unsubscribeGpsCancel = null;
	}

	pendingScanId = null;

	// Set state with cached data, no loading
	currentState = {
		visible: true,
		path,
		stats: cachedStats,
		loading: false,
		done: true,
		cancelled: false,
		error: null,
		scanId: null,
		opId: null
	};
	setState(currentState);
}
