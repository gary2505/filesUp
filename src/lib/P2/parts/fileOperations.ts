/**
 * File Operations - Tauri command wrappers
 * Multi-OS support: Windows, macOS, Linux
 */

import { invoke } from '@tauri-apps/api/core';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { notifyHint } from '$lib/shared/ui/notify';

// ============ Multi-OS Commands (GPT5) ============

/**
 * Reveal file/folder in OS file manager
 * - Windows: Explorer with /select
 * - macOS: Finder with open -R
 * - Linux: nautilus/nemo/dolphin/thunar/caja --select
 */
export async function revealInOS(path: string): Promise<void> {
	await safeInvoke<void>('reveal_in_os', { path }, () => {}, new CancelToken());
}

type DeleteSummary = {
	deleted: string[];
	failed: Array<{ path: string; code: string; message: string }>;
};

/**
 * Move files to Recycle Bin / Trash (not permanent delete)
 * Now uses enhanced delete_to_trash with partial success support
 */
export async function moveToTrash(paths: string[]): Promise<void> {
	if (!paths?.length) throw new Error('No paths to delete.');

	const result = await invoke<DeleteSummary>('delete_to_trash', {
		paths,
		jobId: null
	});

	if (result.failed && result.failed.length > 0) {
		console.warn('[moveToTrash] Some items failed to delete:', result.failed);
		const { showWarningDeleteSomeFailed } = await import('$lib/features/ui/warning-modals');
		showWarningDeleteSomeFailed(result.failed);
		// Still considered success if at least one file deleted
		if (result.deleted.length === 0) {
			throw new Error(`Failed to delete any files: ${result.failed[0].message}`);
		}
	}
}

/**
 * Compress files/folders to ZIP archive (LEGACY - blocking version)
 * @deprecated Use ZipProgressPanel + zipBridge for progress UI
 * @param sources - Paths to compress
 * @param destZip - Output ZIP path
 * @param includeParent - Include parent folder name in archive (Windows Explorer behavior)
 */
export async function zipPathsSimple(
	sources: string[],
	destZip: string,
	includeParent = false
): Promise<void> {
	if (!sources?.length) throw new Error('No sources to zip.');
	if (!destZip) throw new Error('No destination zip path.');
	await safeInvoke<void>(
		'zip_paths',
		{ sources, destZip, includeParent },
		() => {},
		new CancelToken()
	);
}

/**
 * NOTE: For ZIP with progress, use ZipProgressPanel component + zipBridge
 * See: src/lib/P2/parts/ZipProgressPanel.svelte
 * See: src/lib/P2/parts/zipBridge.ts
 *
 * Example:
 *   import { startZipJob } from './zipBridge';
 *   const jobId = crypto.randomUUID();
 *   await startZipJob({ jobId, sources, destZip, includeParent: true });
 */

// ============ File Copy/Move (Existing fs_ops.rs) ============

export type ConflictStrategy = 'skip' | 'overwrite' | 'rename';

export interface FileOpResult {
	src: string;
	dest: string;
	success: boolean;
	error?: string;
}

export interface BatchResult {
	batch_id?: string;
	results: FileOpResult[];
}

/**
 * Copy files/folders to destination
 * @param items - Source paths
 * @param dest - Destination directory
 * @param strategy - How to handle conflicts (skip/overwrite/rename)
 */
export async function copyPaths(
	items: string[],
	dest: string,
	strategy: ConflictStrategy = 'skip'
): Promise<FileOpResult[]> {
	return await safeInvoke<FileOpResult[]>(
		'copy_paths',
		{ items, dest, strategy },
		() => [],
		new CancelToken()
	);
}

/**
 * Move files/folders to destination
 * @param items - Source paths
 * @param dest - Destination directory
 * @param strategy - How to handle conflicts (skip/overwrite/rename)
 */
export async function movePaths(
	items: string[],
	dest: string,
	strategy: ConflictStrategy = 'skip'
): Promise<FileOpResult[]> {
	return await safeInvoke<FileOpResult[]>('move_paths', { items, dest, strategy }, () => [], new CancelToken());
}

/**
 * Enhanced copy with per-item destinations + undo support
 */
export async function copyPathsTo(
	items: string[],
	dests: string[],
	strategy: ConflictStrategy = 'skip'
): Promise<BatchResult> {
	return await safeInvoke<BatchResult>(
		'copy_paths_to',
		{ items, dests, strategy },
		() => ({ results: [] }),
		new CancelToken()
	);
}

/**
 * Enhanced move with per-item destinations + undo support
 */
export async function movePathsTo(
	items: string[],
	dests: string[],
	strategy: ConflictStrategy = 'skip'
): Promise<BatchResult> {
	return await safeInvoke<BatchResult>(
		'move_paths_to',
		{ items, dests, strategy },
		() => ({ results: [] }),
		new CancelToken()
	);
}

/**
 * Undo last batch operation (copy/move with undo journal)
 */
export async function undoLastBatch(): Promise<{
	ok: boolean;
	restored: number;
	errors: number;
	batch_id?: string;
}> {
	return await safeInvoke<{
		ok: boolean;
		restored: number;
		errors: number;
		batch_id?: string;
	}>('undo_last_batch', {}, () => ({ ok: false, restored: 0, errors: 0 }), new CancelToken());
}

// ============ Helpers ============

/**
 * Generate automatic ZIP filename from source path
 * Example: "C:/Folder/MyFiles" -> "C:/Folder/MyFiles.zip"
 */
export function getAutoZipName(sourcePath: string): string {
	const name = sourcePath.split(/[\\/]/).pop() || 'archive';
	const parent = sourcePath.split(/[\\/]/).slice(0, -1).join('/');
	return parent ? `${parent}/${name}.zip` : `${name}.zip`;
}

/**
 * Get parent directory from path
 */
export function parentOf(path: string): string {
	return path.split(/[\\/]/).slice(0, -1).join('/') || '/';
}

/**
 * Format file operation results for display
 */
export function formatOpResults(results: FileOpResult[]): string {
	const succeeded = results.filter((r) => r.success).length;
	const failed = results.filter((r) => !r.success).length;

	if (failed === 0) {
		return `${succeeded} item(s) completed successfully`;
	} else {
		return `${succeeded} succeeded, ${failed} failed`;
	}
}
