/**
 * File system service - wraps backend IPC calls
 */

import { loadFolderContents } from '$lib/P3/folderTree/parts/loadFolderContents';
import type { FileItem } from '$lib/shared/core-types';

/**
 * Read directory contents from backend
 * Returns FileItem[] for a given path
 *
 * Uses 'list_dir' IPC command (same as old FolderTreePanel)
 * Returns proper FileItem with mtime/ctime timestamps
 *
 * Supports only_files parameter for filtering folders when grouping
 */
export async function readDir(path: string): Promise<FileItem[]> {
	try {
		const items = await loadFolderContents(path);
		return items;
	} catch (err) {
		console.error('[P3 FS] Failed to read dir:', path, err);
		return [];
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
