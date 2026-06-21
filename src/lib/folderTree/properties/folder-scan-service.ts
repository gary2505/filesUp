/**
====================================================================
FILE: src/lib/folderTree/properties/folder-scan-service.ts
LINES: ~210
USED BY: src/lib/folderTree/properties/folder-stats-store.ts, src/lib/folderTree/properties/folder-properties-store.ts
PURPOSE: Start/cancel folder scans via Tauri and define FolderStats payloads for UI caches.
TRIGGER: Called by folder stats store on hover/properties; emits scan progress events.
EVENT FLOW: UI → requestFolderStats → start_folder_stats_scan → folder-scan://progress → store update
FUNCTIONS: checkFolderEmpty, startFolderScan, cancelFolderScan, listenFolderScan, subscribeFolderScan, formatBytes
CRITICAL: Fast scans can emit before listeners; buffered replay prevents misses.
====================================================================
*/
import { invoke } from '@tauri-apps/api/core';
import { listen, type Event } from '@tauri-apps/api/event';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export type FolderStats = {
	size_bytes: number;
	size_on_disk_bytes: number;
	file_count: number;
	folder_count: number;
	max_depth: number;
	image_count: number;
	music_count: number;
	document_count: number;
	video_count: number;
};

export type FolderScanProgress = {
	scan_id: string;
	done: boolean;
	cancelled: boolean;
	error: string | null;
	stats: FolderStats;
};

export type EmptyCheckResult = {
	is_empty: boolean;
	entry_count: number;
};

/**
 * Fast shallow check: is folder empty? (no recursion, instant)
 * Call this BEFORE startFolderScan() to avoid expensive scans for empty folders.
 */
export async function checkFolderEmpty(path: string): Promise<EmptyCheckResult> {
	try {
		return await safeInvoke<EmptyCheckResult>(
			'check_folder_empty',
			{ path },
			() => ({ is_empty: false, entry_count: 0 }),
			new CancelToken()
		);
	} catch (e) {
		console.error('[FolderScanService] ❌ Failed to check if folder is empty:', e);
		// Fallback: assume not empty to trigger full scan
		return { is_empty: false, entry_count: 0 };
	}
}

export async function startFolderScan(path: string, opId: string): Promise<string> {
	try {
		// ⚡ CRITICAL FIX: Ensure global listener is set up BEFORE starting scan
		// Fast scans (< 10ms) emit events before subscription completes
		await ensureGlobalListener();

		const scanId = await safeInvoke<string>(
			'start_folder_stats_scan',
			{ path, opId },
			() => '',
			new CancelToken()
		);
		totalScansStarted++;
		// Reduced logging - only log errors
		return scanId;
	} catch (e: any) {
		// 🔒 Gracefully handle common scan errors - return empty string (no scan)
		const errMsg = e?.message ?? String(e);
		if (
			errMsg.includes('not a directory') ||
			errMsg.includes('Path is not a directory') ||
			errMsg.includes('Access is denied') ||
			errMsg.includes('os error 5') ||
			errMsg.includes('permission denied')
		) {
			// Silently skip - this happens for protected system folders or files treated as folders
			return '';
		}
		console.error('[FolderScanService] ❌ Failed to start scan:', e);
		throw e;
	}
}

export async function cancelFolderScan(scanId: string): Promise<void> {
	try {
		await safeInvoke<void>('cancel_folder_scan', { scanId }, () => {}, new CancelToken());
	} catch (err) {
		// Scan already finished/removed - this is OK, ignore silently
	}
}

export async function listenFolderScan(
	cb: (progress: FolderScanProgress) => void
): Promise<UnlistenFn> {
	const unlisten = await listen<FolderScanProgress>(
		'folder-scan://progress',
		(event: Event<FolderScanProgress>) => {
			cb(event.payload);
		}
	);
	return unlisten;
}

export function formatBytes(bytes: number): string {
	if (bytes === 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
	const k = 1024;
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	const value = bytes / Math.pow(k, i);
	return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[i]}`;
}

// =======================================
// NEW: Global per-scan subscription layer
// =======================================

type ScanSubscriber = (progress: FolderScanProgress) => void;

const scanSubscribers = new Map<string, Set<ScanSubscriber>>();
const bufferedEvents = new Map<string, FolderScanProgress[]>(); // ⚡ NEW: Buffer events for fast scans
let globalUnlisten: UnlistenFn | null = null;
let totalScansStarted = 0;
let totalScansCompleted = 0;

/**
 * Ensure only ONE global listener to "folder-scan://progress".
 * Then fan out events to subscribers by scan_id.
 */
async function ensureGlobalListener() {
	if (globalUnlisten) return;

	globalUnlisten = await listen<FolderScanProgress>(
		'folder-scan://progress',
		(event: Event<FolderScanProgress>) => {
			const progress = event.payload;
			const set = scanSubscribers.get(progress.scan_id);

			// ⚡ RACE CONDITION FIX: Buffer events if no subscribers yet (fast scans < 10ms)
			if (!set || set.size === 0) {
				// Buffer silently
				if (!bufferedEvents.has(progress.scan_id)) {
					bufferedEvents.set(progress.scan_id, []);
				}
				bufferedEvents.get(progress.scan_id)!.push(progress);

				// Clear buffer after 1s if never claimed
				setTimeout(() => {
					if (bufferedEvents.has(progress.scan_id)) {
						// Discard silently - this is normal for quick cached scans
						bufferedEvents.delete(progress.scan_id);
					}
				}, 1000);

				return;
			}

			for (const cb of set) {
				try {
					cb(progress);
				} catch (err) {
					console.error('[FolderScanService] subscriber error:', err);
				}
			}

			// If this scan is done or cancelled or errored, we can drop all its subscribers
			if (progress.done || progress.cancelled || progress.error) {
				scanSubscribers.delete(progress.scan_id);
				bufferedEvents.delete(progress.scan_id); // Clean up any buffered events

				if (progress.done) {
					totalScansCompleted++;
				}
			}
		}
	);
}

/**
 * Subscribe to events for a specific scan_id.
 * Returns an unsubscribe function.
 */
export async function subscribeFolderScan(scanId: string, cb: ScanSubscriber): Promise<() => void> {
	await ensureGlobalListener();

	let set = scanSubscribers.get(scanId);
	if (!set) {
		set = new Set();
		scanSubscribers.set(scanId, set);
	}
	set.add(cb);

	// ⚡ RACE CONDITION FIX: Replay any buffered events immediately
	const buffered = bufferedEvents.get(scanId);
	if (buffered && buffered.length > 0) {
		// Replay buffered events silently (happens frequently in +Tree mode)
		for (const progress of buffered) {
			try {
				cb(progress);
			} catch (err) {
				console.error('[FolderScanService] Error replaying buffered event:', err);
			}
		}
		bufferedEvents.delete(scanId); // Clear buffer after replay
	}

	return () => {
		const set = scanSubscribers.get(scanId);
		if (!set) return;
		set.delete(cb);
		if (set.size === 0) {
			scanSubscribers.delete(scanId);
		}
	};
}
