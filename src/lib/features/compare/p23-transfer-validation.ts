/**
 * File: src/lib/features/compare/p23-transfer-validation.ts
 * Purpose: Validation utilities for P23 transfer arrows (Copy/Move between P2 ↔ P3)
 * Used by: p23-actions-panel.svelte
 * 
 * Validation Rules:
 * 1. Disk space: Check if destination has enough space
 * 2. Subfolder recursion: Prevent copying/moving folder into its own subfolder
 * 3. Same folder move: Block moving within same folder (already there)
 * 4. Same folder copy: Allow but warn about name conflicts
 */

import { invoke } from '$lib/tauri/ipc';
import { normalizePathSafe } from '$lib/P2/utils/breadcrumbPath';
import { notifyHint } from '$lib/shared/ui/notify';

// ============ Types ============

export interface DiskSpaceInfo {
	free_bytes: number;
	total_bytes: number;
	mount_point: string;
}

export interface ValidationResult {
	valid: boolean;
	errorType?: 'disk-space' | 'subfolder-recursion' | 'same-folder-move' | 'same-folder-copy';
	errorMessage?: string;
	details?: Record<string, unknown>;
}

// ============ Path Utilities ============

/**
 * Normalize a path for case-insensitive comparisons on Windows-like layouts.
 */
export function normalizeForCompare(path: string): string {
	if (!path) return '';
	const normalized = normalizePathSafe(path) ?? path;
	return normalized.replace(/\//g, '\\').replace(/\\+$/g, '').toLowerCase();
}

/**
 * Get parent directory of a path
 */
export function parentOf(path: string): string {
	if (!path) return '';
	const s = path.replace(/\\/g, '/').replace(/\/+$/, '');
	const i = s.lastIndexOf('/');
	return i >= 0 ? s.slice(0, i) : '';
}

/**
 * Check if child path is a descendant (subfolder) of parent path
 */
export function isDescendantPath(parent: string, child: string): boolean {
	if (!parent || !child) return false;
	const normalizedParent = normalizeForCompare(parent);
	const normalizedChild = normalizeForCompare(child);
	if (!normalizedParent || !normalizedChild) return false;
	if (normalizedParent === normalizedChild) return false;

	const prefix = normalizedParent.endsWith('\\') ? normalizedParent : `${normalizedParent}\\`;
	return normalizedChild.startsWith(prefix);
}

/**
 * Check if two paths point to the same folder
 */
export function isSameFolder(path1: string, path2: string): boolean {
	if (!path1 || !path2) return false;
	return normalizeForCompare(path1) === normalizeForCompare(path2);
}

// ============ Disk Space Validation ============

/**
 * Format bytes to human-readable string (KB/MB/GB)
 */
export function formatBytes(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes} B`;
	}
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(1)} KB`;
	}
	if (bytes < 1024 * 1024 * 1024) {
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Get total byte size of a list of paths.
 * Uses get_folder_size_simple for directories; get_file_metadata for files.
 * Errors per-path are silently skipped (best-effort).
 */
async function estimatePathsSize(paths: string[]): Promise<number> {
	let total = 0;
	const results = await Promise.allSettled(
		paths.map(async (path) => {
			try {
				// get_folder_size_simple handles directories recursively
				return await invoke<number>('get_folder_size_simple', { path });
			} catch {
				// Not a directory (or error) — fall back to file metadata
				const meta = await invoke<{ size: number }>('get_file_metadata', { path });
				return meta.size;
			}
		})
	);
	for (const r of results) {
		if (r.status === 'fulfilled') total += r.value;
	}
	return total;
}

/**
 * Check if target disk has enough free space for paste operation
 * @param targetDir - Destination folder path
 * @param selectedPaths - Array of source paths to copy/move
 * @returns ValidationResult indicating if space is sufficient
 */
export async function validateDiskSpace(
	targetDir: string,
	selectedPaths: string[]
): Promise<ValidationResult> {
	try {
		const [diskInfo, requiredBytes] = await Promise.all([
			invoke<DiskSpaceInfo>('get_disk_free_space', { path: targetDir }),
			estimatePathsSize(selectedPaths)
		]);

		if (requiredBytes > 0) {
			const requiredWithBuffer = Math.ceil(requiredBytes * 1.1); // 10% overhead buffer
			if (diskInfo.free_bytes < requiredWithBuffer) {
				return {
					valid: false,
					errorType: 'disk-space',
					errorMessage: `Not enough disk space.\nRequired: ${formatBytes(requiredWithBuffer)}\nAvailable: ${formatBytes(diskInfo.free_bytes)}`,
					details: { freeBytes: diskInfo.free_bytes, requiredBytes: requiredWithBuffer }
				};
			}
		}

		return { valid: true };
	} catch (err) {
		console.warn('[P23-Validation] Failed to check disk space:', err);
		const { showWarningCompareDiskCheckFailed } = await import('$lib/features/ui/warning-modals');
		showWarningCompareDiskCheckFailed(err, targetDir);
		// Proceed anyway if check fails (backend will handle it)
		return { valid: true };
	}
}

// ============ Subfolder Recursion Validation ============

/**
 * Check if any source path is an ancestor (parent/grandparent) of target directory
 * This prevents copying/moving a folder into its own subfolder (infinite recursion)
 * 
 * @param sourcePaths - Array of source file/folder paths
 * @param targetDir - Destination folder path
 * @returns ValidationResult indicating if operation is safe
 */
export function validateSubfolderRecursion(
	sourcePaths: string[],
	targetDir: string
): ValidationResult {
	const normalizedTarget = targetDir.toLowerCase().replace(/\//g, '\\').replace(/[\\/]+$/, '');

	for (const sourcePath of sourcePaths) {
		const normalizedSource = sourcePath.toLowerCase().replace(/\//g, '\\').replace(/[\\/]+$/, '');

		// Check if target is inside source (target starts with source path)
		if (normalizedTarget.startsWith(normalizedSource + '\\')) {
			const itemName = sourcePath.split(/[\\/]/).pop() || 'folder';
			return {
				valid: false,
				errorType: 'subfolder-recursion',
				errorMessage: `Cannot paste "${itemName}" into its own subfolder.\nThe destination is inside the source folder.`,
				details: { sourcePath, targetDir }
			};
		}
	}

	return { valid: true };
}

// ============ Same Folder Validation ============

/**
 * Check if all source paths are already in the target directory (for Move operations)
 * Moving files within the same folder is a no-op.
 * 
 * @param sourcePaths - Array of source file/folder paths
 * @param targetDir - Destination folder path
 * @returns ValidationResult indicating if move is meaningful
 */
export function validateSameFolderMove(
	sourcePaths: string[],
	targetDir: string
): ValidationResult {
	const targetComparable = normalizeForCompare(targetDir);

	const allAlreadyHere = sourcePaths.every((sourcePath) => {
		const parent = parentOf(sourcePath);
		if (!parent) return false;
		const normalizedParent = normalizeForCompare(parent);
		return normalizedParent === targetComparable;
	});

	if (allAlreadyHere) {
		return {
			valid: false,
			errorType: 'same-folder-move',
			errorMessage: 'Nothing to move.\nSelected items are already in the destination folder.',
			details: { sourcePaths, targetDir }
		};
	}

	return { valid: true };
}

/**
 * Check if copying within the same folder (for Copy operations)
 * This is allowed, but we should warn about potential name conflicts.
 * 
 * @param sourcePaths - Array of source file/folder paths (typically single item)
 * @param targetDir - Destination folder path
 * @returns ValidationResult with warning if same folder copy
 */
export function validateSameFolderCopy(
	sourcePaths: string[],
	targetDir: string
): ValidationResult {
	if (sourcePaths.length !== 1) {
		// Multi-item copy in same folder is allowed, backend will handle smart rename
		return { valid: true };
	}

	const sourcePath = sourcePaths[0];
	const sourceParent = parentOf(sourcePath);
	const normalizedSourceParent = normalizeForCompare(sourceParent);
	const normalizedTargetDir = normalizeForCompare(targetDir);

	const isSameFolderCopy = normalizedSourceParent === normalizedTargetDir;

	if (isSameFolderCopy) {
		// This is allowed, but inform user that item will be renamed
		return {
			valid: true,
			errorType: 'same-folder-copy',
			errorMessage: '', // No error, just info
			details: { sameFolderCopy: true, sourcePath, targetDir }
		};
	}

	return { valid: true };
}

// ============ Combined Validation ============

/**
 * Run all validations for Copy operation (P2→P3 or P3→P2)
 * 
 * @param sourcePaths - Array of source file/folder paths
 * @param sourceDir - Source panel directory (for same-folder check)
 * @param targetDir - Destination panel directory
 * @returns ValidationResult indicating if copy is safe
 */
export async function validateCopyOperation(
	sourcePaths: string[],
	sourceDir: string,
	targetDir: string
): Promise<ValidationResult> {
	// 1. Check subfolder recursion
	const subfolderCheck = validateSubfolderRecursion(sourcePaths, targetDir);
	if (!subfolderCheck.valid) return subfolderCheck;

	// 2. Check disk space (estimates transfer size, compares against free bytes on target drive)
	const diskSpaceCheck = await validateDiskSpace(targetDir, sourcePaths);
	if (!diskSpaceCheck.valid) return diskSpaceCheck;

	// 3. Check same folder copy (info only, not blocking)
	const sameFolderCheck = validateSameFolderCopy(sourcePaths, targetDir);
	// Don't block on same-folder copy, just pass info through

	return { valid: true, details: sameFolderCheck.details };
}

/**
 * Run all validations for Move operation (P2→P3 or P3→P2)
 * 
 * @param sourcePaths - Array of source file/folder paths
 * @param sourceDir - Source panel directory (for same-folder check)
 * @param targetDir - Destination panel directory
 * @returns ValidationResult indicating if move is safe
 */
export async function validateMoveOperation(
	sourcePaths: string[],
	sourceDir: string,
	targetDir: string
): Promise<ValidationResult> {
	// 1. Check same folder move (blocking for Move)
	const sameFolderCheck = validateSameFolderMove(sourcePaths, targetDir);
	if (!sameFolderCheck.valid) return sameFolderCheck;

	// 2. Check subfolder recursion
	const subfolderCheck = validateSubfolderRecursion(sourcePaths, targetDir);
	if (!subfolderCheck.valid) return subfolderCheck;

	// 3. Check disk space (only for cross-disk moves)
	// Same-disk moves are just renames (instant, no space needed)
	// Cross-disk moves are copy+delete (need space check)
	const sourceMount = await getDriveLetter(sourceDir);
	const targetMount = await getDriveLetter(targetDir);

	if (sourceMount !== targetMount) {
		// Cross-disk move requires space check
		const diskSpaceCheck = await validateDiskSpace(targetDir, sourcePaths);
		if (!diskSpaceCheck.valid) return diskSpaceCheck;
	}

	return { valid: true };
}

// ============ Helper: Get Drive Letter ============

/**
 * Extract drive letter or mount point from path (for cross-disk detection)
 * Windows: "C:\..." → "C:"
 * Linux/Mac: "/" or "/mnt/..." (use mount_point from disk info)
 */
async function getDriveLetter(path: string): Promise<string> {
	try {
		const diskInfo = await invoke<DiskSpaceInfo>('get_disk_free_space', { path });
		return diskInfo.mount_point;
	} catch (err) {
		// Fallback: Extract Windows drive letter
		const match = path.match(/^([A-Za-z]:)/);
		return match ? match[1].toUpperCase() : '/';
	}
}
