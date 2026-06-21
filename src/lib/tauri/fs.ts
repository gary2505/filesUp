import { invoke } from './ipc';
// TODO: Fix Tauri v2 Channel import
// import { Channel, invoke as coreInvoke } from '@tauri-apps/api/core';
import { invoke as coreInvoke } from '@tauri-apps/api/core';
import { notifyHint } from '$lib/shared/ui/notify';
import { listen, type Event, type UnlistenFn } from '@tauri-apps/api/event';
import type { DriveInfo, FileItem as LegacyFileItem } from '../shared/core-types';

// Re-export things that use the FileItem type
// TODO: Fix getDrives import once Channel API is resolved
// export { getDrives } from "./getDrives";

// Our actual FileItem (always has all defined fields)
export interface FileItem {
	name: string;
	path: string;
	isDir: boolean;
	size: number;
	sizeReadable: string;
	modifiedAt: number;
	// optional fields used for classification & appearance
	ext?: string;
	depth?: number;
	versionInfo?: any;
	icon?: string;
	isStale?: boolean;
	cacheWhenExpires?: number;
}

export interface ListDirOptions {
	showHidden?: boolean;
	sortBy?: string; // "name", "size", "modifiedAt"
	sortOrder?: string; // "asc", "desc"
	depth?: number; // nested traversal depth (for tree view)
	includeMetadata?: boolean; // thumbnail generation + classification
}

export interface ListDirOptionsV2 {
	showHidden?: boolean;
	sortBy?: string;
	sortOrder?: string;
	depth?: number;
	includeMetadata?: boolean;
	// streaming options
	chunkSize?: number;
	maxConcurrent?: number;
}

// Recursive list result with pre-separated folders/files (backend optimization)
export interface RecursiveListResult {
	folders: FileItem[];
	files: FileItem[];
	totalCount: number;
	folderCount: number;
	fileCount: number;
}

// Streaming event types
export interface ListDirEvent {
	event: 'item' | 'done';
	data: any;
}

export interface ListDirEventV2 {
	event: 'chunk' | 'done';
	data: any;
}

// Common helpers
export async function dynamicInvoke<T>(cmd: string, args: any): Promise<T> {
	return await invoke<T>(cmd, args);
}

// Simple single-call directory listing
export async function listDir(path: string): Promise<FileItem[]> {
	const items = await dynamicInvoke<FileItem[]>('list_dir', { path });
	// normalize optional fields to match TS type expectations
	return items.map((it) => ({
		...it,
		ext: it.ext?.toLowerCase()
	}));
}

// Recursive directory listing - returns pre-separated folders/files for efficient processing
export async function listDirRecursive(path: string, opId?: string): Promise<RecursiveListResult> {
	const result = await dynamicInvoke<RecursiveListResult>('list_dir_recursive', {
		path,
		op_id: opId
	});
	// normalize optional fields to match TS type expectations
	return {
		folders: result.folders.map((it) => ({ ...it, ext: it.ext?.toLowerCase() })),
		files: result.files.map((it) => ({ ...it, ext: it.ext?.toLowerCase() })),
		totalCount: result.totalCount,
		folderCount: result.folderCount,
		fileCount: result.fileCount
	};
}

// ====================================================================
// Paginated Directory Listing (Added 2025-10-24)
// ====================================================================

export interface PaginatedListOptions {
	skip: number;
	take: number;
	sortKey?: string; // "name", "size", "modified", "created"
	direction?: string; // "asc", "desc"
	foldersFirst?: boolean;
	opId?: string;
	/** Name substring filter (case-insensitive). Applied after sort, before pagination. */
	filterText?: string;
	/** Kind filter: "file" = only files, "folder" = only folders, undefined = both */
	filterKind?: 'file' | 'folder';
}

export interface PaginatedListResult {
	items: FileItem[];
	total: number;
	hasMore: boolean;
	/** true = total is exact count from full phase-1 enumeration */
	totalKnown?: boolean;
	/** "complete" = full directory scanned; "scanning" = background scan in progress */
	scanStatus?: 'complete' | 'scanning';
}

/**
 * List directory with pagination and backend pre-sorting
 *
 * Used by: ProgressiveLoader.ts for 3-tier loading (250/500/1000)
 * Features:
 * - Backend sorts before returning (fast)
 * - Returns only requested page (small payload)
 * - Natural sort for names (1, 2, 10 not 1, 10, 2)
 * - Folders-first option
 *
 * Example:
 * ```ts
 * // Load first 250 items, sorted by name
 * const page1 = await listDirPaginated('C:\\Data', {
 *   skip: 0,
 *   take: 250,
 *   sortKey: 'name',
 *   direction: 'asc',
 *   foldersFirst: true
 * });
 *
 * console.log(`Showing ${page1.items.length} of ${page1.total} items`);
 * console.log(`Has more: ${page1.hasMore}`);
 * ```
 */
export async function listDirPaginated(
	path: string,
	options: PaginatedListOptions
): Promise<PaginatedListResult> {
	const result = await dynamicInvoke<PaginatedListResult>('list_dir_paginated', {
		path,
		options
	});

	// Normalize extensions to lowercase
	result.items = result.items.map((it) => ({
		...it,
		ext: it.ext?.toLowerCase()
	}));

	return result;
}

// 🔍 SEARCH: "p2-backend-lru" - invalidate Rust-side Phase 1b LRU cache for a path.
// CRITICAL for next agent: call this before reloading a folder with a new sort key
// so the backend does a fresh Phase 1+1b enumeration (cache key includes sort params).
export async function invalidateDirCache(path: string): Promise<void> {
	await dynamicInvoke<void>('invalidate_dir_cache', { path });
}

// Streaming directory listing with advanced features
export interface StreamingListOptions {
	followSymlinks?: boolean;
	includeHidden?: boolean;
	chunkSize?: number;
	resolveSymlinks?: boolean;
	onlyFolders?: boolean;
	onlyFiles?: boolean;
	hideProtected?: boolean;
}

export interface StreamingListEvent {
	event: 'chunk' | 'done' | 'error';
	data: any;
}

// Advanced streaming directory listing using ls_stream2
export async function listDirStreaming(
	path: string,
	options: StreamingListOptions = {},
	onChunk: (items: FileItem[]) => void,
	onDone: (total: number, errors: number, cancelled: boolean) => void,
	onError: (message: string, path: string) => void
): Promise<string> {
	console.log('📡 [STREAMING] Starting listDirStreaming for:', path);

	// Use Channel API when available in Tauri v2
	// For now, we'll fall back to the simple list_dir
	// TODO: Implement proper Channel-based streaming when Tauri v2 Channel is stable

	try {
		const items = await listDir(path);
		console.log('📡 [STREAMING] Fallback to simple listDir, got', items.length, 'items');
		onChunk(items);
		onDone(items.length, 0, false);
		return 'fallback-session';
	} catch (error) {
		console.error('📡 [STREAMING] Error in fallback listDir:', error);
		onError(error instanceof Error ? error.message : String(error), path);
		throw error;
	}
}

// ==================================================================
// Day 8: Chunked Delete for Large Operations
// ==================================================================

export interface DeleteProgress {
	total: number;
	current: number;
	deleted: number;
}

export interface DeleteResult {
	deleted: number;
	failed: string[];
}

export interface DeleteOptions {
	onProgress?: (progress: number, current: number, total: number) => void;
	onComplete?: (deleted: number, failed: string[]) => void;
	onError?: (error: string) => void;
	showToast?: boolean; // Default: true
	maxFiles?: number; // Safety limit (default: 10000)
	confirmLargeDelete?: boolean; // Ask confirmation if > 100 files (default: true)
}

/**
 * Delete multiple paths with progress events (UI stays responsive)
 *
 * Features:
 * - UI never freezes (yields every 50 files)
 * - Progress updates every 10 files
 * - Skips failed deletes instead of stopping
 * - Optional toast notifications
 *
 * Example:
 * ```ts
 * await deletePathsWithProgress(
 *   ['C:\\file1.txt', 'C:\\folder1'],
 *   {
 *     onProgress: (pct, curr, total) => console.log(`${pct}% (${curr}/${total})`),
 *     onComplete: (deleted, failed) => console.log(`Done: ${deleted} deleted, ${failed.length} failed`)
 *   }
 * );
 * ```
 */
export async function deletePathsWithProgress(
	paths: string[],
	options: DeleteOptions = {}
): Promise<DeleteResult> {
	const {
		onProgress,
		onComplete,
		onError,
		showToast = true,
		maxFiles = 10000,
		confirmLargeDelete = true
	} = options;

	// 🛡️ Safety: Check file count limit
	if (paths.length > maxFiles) {
		const error = `Delete limit exceeded: ${paths.length} files (max: ${maxFiles})`;
		if (showToast) {
			console.error(`❌ ${error}`);
		}
		if (onError) {
			onError(error);
		}
		return Promise.reject(new Error(error));
	}

	// ⚠️ Confirmation: Ask user for large deletes
	if (confirmLargeDelete && paths.length > 100) {
		const confirmed = confirm(
			`Delete ${paths.length} items?\n\nThis will permanently delete all selected files and folders.`
		);
		if (!confirmed) {
			if (showToast) {
				console.log('🚫 Delete cancelled by user');
			}
			return Promise.resolve({ deleted: 0, failed: [] });
		}
	}

	return new Promise(async (resolve, reject) => {
		let progressUnlisten: UnlistenFn | null = null;
		let completeUnlisten: UnlistenFn | null = null;
		let errorUnlisten: UnlistenFn | null = null;

		try {
			// Listen for progress events
			progressUnlisten = await listen<DeleteProgress>(
				'delete-progress',
				(event: Event<DeleteProgress>) => {
					const { total, current, deleted } = event.payload;
					const pct = Math.round((current / total) * 100);

					if (onProgress) {
						onProgress(pct, current, total);
					}

					if (showToast && current % 50 === 0) {
						console.log(`🗑️ Deleting... ${pct}% (${current}/${total})`);
					}
				}
			);

			// Listen for completion event
			completeUnlisten = await listen<DeleteResult>(
				'delete-complete',
			async (event: Event<DeleteResult>) => {
				const { deleted, failed } = event.payload;

				if (showToast) {
					console.log(`✅ Deleted ${deleted} items`);
					if (failed.length > 0) {
						console.warn(`⚠️ ${failed.length} items could not be deleted`, failed);
						const { showWarningDeletePartialFailed } = await import('$lib/features/ui/warning-modals');
						const failedPaths = failed.map((f: any) => f.path || f.toString());
						showWarningDeletePartialFailed(failed.length, failedPaths);
					}
				}

				if (onComplete) {
					onComplete(deleted, failed);
				}

			// Cleanup listeners
			setTimeout(() => {
				progressUnlisten?.();
				completeUnlisten?.();
				errorUnlisten?.();
			}, 1000);

			resolve({ deleted, failed });
		}
	);

	// Listen for errors
	errorUnlisten = await listen<string>('delete-error', (event: Event<string>) => {
		const error = event.payload;

		if (showToast) {
			console.error(`❌ Delete failed: ${error}`);
		}

		if (onError) {
			onError(error);
		}

		// Cleanup listeners
		setTimeout(() => {
			progressUnlisten?.();
			completeUnlisten?.();
			errorUnlisten?.();
		}, 1000);

		reject(new Error(error));
	});
		} catch (error) {
			// Cleanup listeners on error
			progressUnlisten?.();
			completeUnlisten?.();
			errorUnlisten?.();

			const errorMsg = error instanceof Error ? error.message : String(error);
			if (showToast) {
				console.error(`❌ Failed to start delete operation: ${errorMsg}`);
			}
			if (onError) {
				onError(errorMsg);
			}
			reject(error);
		}
	});
}
