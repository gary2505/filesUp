/**
 * lib/features/ui/warning-modals.ts
 * 
 * Centralized helper functions for showing warning modals (yellow bg-warning)
 * with Technical Details. All 14 user-visible warnings use ErrorModal instead
 * of snackbar for better visibility and error context.
 */

import { showErrorModal } from './ErrorModal.svelte';

/**
 * Format bytes to GB (2 decimal places)
 */
function formatGB(bytes: number): string {
	return (bytes / (1024 ** 3)).toFixed(2);
}

/**
 * Format error object to string for Technical Details
 */
function formatError(error: any): string {
	if (!error) return '';
	if (typeof error === 'string') return error;
	if (error.message) return error.message;
	if (error.toString && error.toString() !== '[object Object]') return error.toString();
	return JSON.stringify(error, null, 2);
}

/**
 * Extract filename/folder name from path
 */
function getBaseName(path: string): string {
	return path.split(/[\\/]/).pop() || path;
}

// ============ Delete Operations ============

/**
 * Show warning when some items could not be deleted
 * @param failedCount - Number of items that failed
 * @param failedPaths - Array of failed item paths (for technical details)
 * @param error - Optional error message
 */
export function showWarningDeletePartialFailed(
	failedCount: number,
	failedPaths: string[] = [],
	error?: any
): void {
	const message = `${failedCount} ${failedCount === 1 ? 'item' : 'items'} could not be deleted.`;
	
	let details = '';
	if (failedPaths.length > 0) {
		details += `Failed items (${failedPaths.length}):\n${failedPaths.slice(0, 10).join('\n')}`;
		if (failedPaths.length > 10) {
			details += `\n... and ${failedPaths.length - 10} more`;
		}
	}
	if (error) {
		details += (details ? '\n\n' : '') + `Error: ${formatError(error)}`;
	}

	showErrorModal({
		title: 'Delete Warning',
		message,
		details: details || undefined
	});
}

/**
 * Show warning when some items failed to move to trash
 * @param failed - Array of failed items with messages
 */
export function showWarningDeleteSomeFailed(
	failed: Array<{ path: string; message: string }>
): void {
	const count = failed.length;
	const message = `${count} ${count === 1 ? 'item' : 'items'} failed to move to trash.`;
	
	const details = failed.slice(0, 10).map(f => 
		`${getBaseName(f.path)}: ${f.message}`
	).join('\n') + (failed.length > 10 ? `\n... and ${failed.length - 10} more` : '');

	showErrorModal({
		title: 'Delete Warning',
		message,
		details
	});
}

/**
 * Show warning when redo delete operation partially fails
 * @param failed - Array of failed items
 */
export function showWarningDeleteRedoPartial(
	failed: Array<{ path: string; message: string }>
): void {
	const count = failed.length;
	const message = `Redo incomplete — ${count} ${count === 1 ? 'item' : 'items'} could not be restored.`;
	
	const details = failed.slice(0, 10).map(f => 
		`${getBaseName(f.path)}: ${f.message}`
	).join('\n') + (failed.length > 10 ? `\n... and ${failed.length - 10} more` : '');

	showErrorModal({
		title: 'Redo Warning',
		message,
		details
	});
}

// ============ Paste / Clipboard Operations ============

/**
 * Show warning when disk space check fails before paste
 * @param error - The error that occurred
 * @param targetPath - Optional target path being pasted to
 */
export function showWarningPasteDiskCheckFailed(
	error: any,
	targetPath?: string
): void {
	let message = 'Could not check available disk space before pasting.';
	if (targetPath) {
		const mountPoint = targetPath.match(/^[A-Z]:\\/i)?.[0] || '';
		if (mountPoint) {
			message = `Could not check available disk space on ${mountPoint} before pasting.`;
		}
	}

	const details = `Error: ${formatError(error)}\n\nPaste operation will proceed anyway. The operation may fail if there is insufficient disk space.`;

	showErrorModal({
		title: 'Disk Check Warning',
		message,
		details
	});
}

/**
 * Show warning when copy operation has no file selection
 */
export function showWarningPasteCopyNoSelection(): void {
	showErrorModal({
		title: 'Nothing to Copy',
		message: 'Nothing to copy — no files selected.',
		details: 'Select one or more files or folders before copying.'
	});
}

/**
 * Show warning when cut operation has no file selection
 */
export function showWarningPasteCutNoSelection(): void {
	showErrorModal({
		title: 'Nothing to Cut',
		message: 'Nothing to cut — no files selected.',
		details: 'Select one or more files or folders before cutting.'
	});
}

// ============ Folder / Tree Navigation ============

/**
 * Show warning when folder expansion fails
 * @param path - The folder path that failed to expand
 * @param error - The error that occurred
 */
export function showWarningFolderExpandFailed(
	path: string,
	error: any
): void {
	const folderName = getBaseName(path);
	const message = `Could not open folder "${folderName}".`;
	
	const details = `Path: ${path}\n\nError: ${formatError(error)}`;

	showErrorModal({
		title: 'Folder Expansion Failed',
		message,
		details
	});
}

/**
 * Show warning when drives fail to load
 * @param error - The error that occurred
 */
export function showWarningDrivesLoadFailed(error: any): void {
	showErrorModal({
		title: 'Drive Loading Failed',
		message: 'Failed to load drives. Check your connections.',
		details: `Error: ${formatError(error)}\n\nTry refreshing the application or checking your drive connections.`
	});
}

/**
 * Show warning when subfolders fail to load
 * @param parentPath - The parent folder path
 * @param error - The error that occurred
 */
export function showWarningFolderSubfoldersFailed(
	parentPath: string,
	error: any
): void {
	const folderName = getBaseName(parentPath);
	const message = `Could not load subfolders for "${folderName}".`;
	
	const details = `Path: ${parentPath}\n\nError: ${formatError(error)}`;

	showErrorModal({
		title: 'Subfolder Loading Failed',
		message,
		details
	});
}

/**
 * Show warning when directory listing fails
 * @param path - The directory path that failed to list
 * @param error - The error that occurred
 */
export function showWarningFolderListFailed(
	path: string,
	error: any
): void {
	const folderName = getBaseName(path);
	const message = `Could not list folder contents for "${folderName}".`;
	
	const details = `Path: ${path}\n\nError: ${formatError(error)}`;

	showErrorModal({
		title: 'Folder Listing Failed',
		message,
		details
	});
}

/**
 * Show warning when folder refresh after creation fails
 * @param parentPath - The parent folder that failed to refresh
 * @param error - The error that occurred
 */
export function showWarningFolderRefreshAfterCreateFailed(
	parentPath: string,
	error: any
): void {
	showErrorModal({
		title: 'Refresh Warning',
		message: 'Item created but the folder view may be outdated.',
		details: `Parent folder: ${parentPath}\n\nError: ${formatError(error)}\n\nTry refreshing manually (F5) to see the new item.`
	});
}

// ============ Compare / P23 Operations ============

/**
 * Show warning when disk space check fails in compare panel
 * @param error - The error that occurred
 * @param targetPath - Optional target path
 */
export function showWarningCompareDiskCheckFailed(
	error: any,
	targetPath?: string
): void {
	let message = 'Could not check disk space before transfer.';
	if (targetPath) {
		const mountPoint = targetPath.match(/^[A-Z]:\\/i)?.[0] || '';
		if (mountPoint) {
			message = `Could not check disk space on ${mountPoint} before transfer.`;
		}
	}

	const details = `Error: ${formatError(error)}\n\nTransfer operation will proceed anyway. The operation may fail if there is insufficient disk space.`;

	showErrorModal({
		title: 'Disk Check Warning',
		message,
		details
	});
}

/**
 * Show warning when folder scan fails during comparison
 * @param path - The folder path that failed to scan
 * @param error - The error that occurred
 */
export function showWarningCompareScanFailed(
	path: string,
	error: any
): void {
	const folderName = getBaseName(path);
	const message = `Could not scan folder "${folderName}" during comparison.`;
	
	const details = `Path: ${path}\n\nError: ${formatError(error)}\n\nComparison results may be incomplete.`;

	showErrorModal({
		title: 'Compare Scan Failed',
		message,
		details
	});
}

// ============ Preview / Editor Operations ============

/**
 * Show warning when Monaco editor fails to load
 * @param filePath - Optional file path being previewed
 * @param error - The error that occurred
 */
export function showWarningPreviewEditorFailed(
	error: any,
	filePath?: string
): void {
	let message = 'Failed to load the file editor.';
	if (filePath) {
		const fileName = getBaseName(filePath);
		message = `Failed to load the file editor for "${fileName}".`;
	}

	const details = filePath 
		? `File: ${filePath}\n\nError: ${formatError(error)}\n\nTry opening the file in an external editor.`
		: `Error: ${formatError(error)}\n\nTry opening the file in an external editor.`;

	showErrorModal({
		title: 'Editor Failed',
		message,
		details
	});
}
