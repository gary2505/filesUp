/**
 * deleteDialogs.ts
 *
 * Special delete dialogs (e.g., "too large for trash" warning)
 *
 * Note: Standard delete confirmations now use ToastDeleteConfirm.svelte
 */

import { showMessageToast } from '$lib/features/toast/toast-center-store';
import { llog } from '$lib/system/logging/llog';
import type { DeleteSizeInfo } from './folderSizeEstimator';
import { formatBytes } from '$lib/folderTree/properties/folder-scan-service';

export interface TooLargeDialogItemInfo {
	itemCount: number;
	firstName: string | null; // First file or folder name
	isFolder: boolean; // True if first item is a folder
}

/**
 * Show warning dialog when file is too large for trash
 * Returns true if user confirms permanent deletion
 */
export async function showTooLargeForTrashDialog(
	sizeInfo: DeleteSizeInfo,
	itemInfo?: TooLargeDialogItemInfo
): Promise<boolean> {
	return new Promise((resolve) => {
		const sizeStr = formatBytes(sizeInfo.sizeBytes);
		const quotaStr = formatBytes(sizeInfo.quotaBytes);
		const drive = sizeInfo.drivePath || 'this drive';

		// Build dynamic item description
		let itemDescription: string;
		if (itemInfo && itemInfo.itemCount === 1 && itemInfo.firstName) {
			// Single item: '"FolderName" (3.5 GB)'
			itemDescription = `"${itemInfo.firstName}" (${sizeStr})`;
		} else if (itemInfo && itemInfo.itemCount > 1) {
			// Multiple items: 'These items (3.7 GB)'
			itemDescription = `These items (${sizeStr})`;
		} else {
			// Fallback
			itemDescription = `This item (${sizeStr})`;
		}

		const toastId = showMessageToast({
			message: '⚠️ Too large for Recycle Bin',
			details: `${itemDescription} exceeds the Recycle Bin limit on ${drive} (${quotaStr}).\nIt must be deleted permanently and cannot be restored.\nTo move it to the Recycle Bin, empty the Recycle Bin and try again.`,
			actions: [
				{
					label: 'Cancel',
					intent: 'neutral',
					onClick: () => {					
						resolve(false);
					}
				},
				{
					label: 'Delete Permanently',
					intent: 'danger',
					onClick: () => {					
						resolve(true);
					}
				}
			],
			timeoutMs: 0,
			dismissible: true, // Allow X button to close
			onDismiss: () => {
				// console.log('[DeleteDialogs] ✕ User dismissed too-large-for-trash dialog');
				resolve(false);
			}
		});
	});
}
