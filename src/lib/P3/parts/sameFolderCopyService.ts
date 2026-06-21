/**
 * sameFolderCopyService.ts
 *
 * Service for showing "copy to same folder" dialog when user copies
 * a file/folder to the same location where it already exists.
 */

import { writable } from 'svelte/store';

export interface SameFolderCopyPayload {
	originalName: string;
	suggestedName: string;
	resolve: (newName: string) => void;
	reject: (reason: any) => void;
}

export const sameFolderCopyDialogStore = writable<SameFolderCopyPayload | null>(null);

export function closeSameFolderCopyDialog(): void {
	sameFolderCopyDialogStore.set(null);
}

/**
 * Open the same-folder copy dialog and wait for user decision
 * @param originalName Original filename
 * @param suggestedName Suggested new name (e.g., "file (2).ext")
 * @returns Promise that resolves with new name or rejects if cancelled
 */
export function openSameFolderCopyDialog(
	originalName: string,
	suggestedName: string
): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		sameFolderCopyDialogStore.set({
			originalName,
			suggestedName,
			resolve,
			reject
		});
	});
}
