/**
 * File system service - wraps backend IPC calls
 */

import { getDirectoryContents } from '$lib/shared/fs.wrapped';
import type { FileItem } from '$lib/shared/core-types';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { gps } from '$lib/system/GPS';
import { listDirPaginated, invalidateDirCache } from '$lib/tauri/fs';
import type { RecursiveListResult, PaginatedListResult } from '$lib/tauri/fs';
import { dirCache } from '$lib/folderTree/cache/dirCache';

/**
 * Read directory contents from backend
 * Returns FileItem[] for a given path
 *
 * Uses 'list_dir' IPC command (same as old FolderTreePanel)
 * Returns proper FileItem with mtime/ctime timestamps
 */
export async function readDir(path: string): Promise<FileItem[]> {
	try {
		const items = await getDirectoryContents(path);
		// Populate dirCache so P23 can gather file sizes
		dirCache.set(path, items);
		return items;
	} catch (err) {
		console.error('[P2 FS] Failed to read dir:', path, err);
		return [];
	}
}

/**
 * Read directory contents using paginated IPC (list_dir_paginated)
 * Returns only the requested slice — avoid reading all N entries over IPC.
 *
 * // 🔍 SEARCH: "p2-paginated-readdir" - paginated IPC path for loadChildren
 */
export async function readDirPaginated(
	path: string,
	skip: number,
	take: number,
	sortKey?: string,
	direction?: string,
	filterText?: string,
	filterKind?: 'file' | 'folder'
): Promise<PaginatedListResult> {
	try {
		const result = await listDirPaginated(path, {
			skip, take, foldersFirst: true,
			sortKey, direction,
			filterText, filterKind
		});
		// Populate dirCache for first page so P23 can gather file sizes
		if (skip === 0) {
			dirCache.set(path, result.items);
		}
		return result;
	} catch (err) {
		console.error('[P2 FS] Failed to read dir paginated:', path, err);
		return { items: [], total: 0, hasMore: false };
	}
}

// 🔍 SEARCH: "p2-backend-lru" - re-export for tree.store.ts usage
export { invalidateDirCache };

/**
 * Read directory contents recursively from backend
 * Returns FileItem[] for all files and folders in path and all nested subfolders
 *
 * Uses 'list_dir_recursive' IPC command (+Tree feature)
 * Backend pre-separates folders/files for efficient index-based sorting
 *
 * NOTE: Returns flat list (folders + files) for backward compatibility
 * New code should use readDirRecursiveSeparated() for better performance
 */
export async function readDirRecursive(path: string, token?: CancelToken): Promise<FileItem[]> {
	const result = await readDirRecursiveSeparated(path, token);
	// Merge folders and files for backward compatibility
	return [...result.folders, ...result.files];
}

/**
 * Read directory contents recursively with pre-separated folders/files
 * Returns RecursiveListResult for efficient index-based sorting
 *
 * Uses GPS + safeInvoke for cancellation and timeout handling (30s for large datasets)
 *
 * @param path - Directory path to scan
 * @param token - Optional CancelToken for cooperative cancellation
 * @returns Pre-separated folders/files with total count
 */
export async function readDirRecursiveSeparated(
	path: string,
	token: CancelToken = new CancelToken()
): Promise<{ folders: FileItem[]; files: FileItem[]; totalCount: number }> {
	const opId = token.id;

	try {
		console.log('[P2 FS] 🌳 readDirRecursiveSeparated starting:', path, '| opId:', opId);

		// Register with GPS - 30s timeout for large datasets (165K items)
		gps.startProcess({
			opId,
			type: 'folder-scan',
			panel: 'P2',
			timeoutMs: 30000 // 30 seconds
		});

		// Use safeInvoke with CancelToken support
		const result = await safeInvoke<RecursiveListResult>(
			'list_dir_recursive',
			{ path, op_id: opId },
			() => ({ folders: [], files: [], totalCount: 0, folderCount: 0, fileCount: 0 }),
			token
		);

		// Normalize extensions (lowercase) - cast to satisfy FileItem interface
		const normalizedResult = {
			folders: result.folders.map((it) => ({ ...it, ext: it.ext?.toLowerCase() })) as unknown as FileItem[],
			files: result.files.map((it) => ({ ...it, ext: it.ext?.toLowerCase() })) as unknown as FileItem[],
			totalCount: result.totalCount
		};

		console.log(
			'[P2 FS] 🌳 readDirRecursiveSeparated complete:',
			result.totalCount,
			'items',
			`(${result.folderCount} folders, ${result.fileCount} files)`
		);

		// Mark GPS process as complete
		gps.endProcess(opId);

		return normalizedResult;
	} catch (err) {
		console.error('[P2 FS] Failed to read dir recursive separated:', path, err);
		gps.endProcess(opId);
		return { folders: [], files: [], totalCount: 0 };
	}
}

/**
 * Check if path is a directory
 */
export function isDirectory(item: FileItem): boolean {
	return item.kind === 'folder' || item.is_directory === true;
}

/**
 * Get path from item
 */
export function getPath(item: FileItem): string {
	return item.path;
}
