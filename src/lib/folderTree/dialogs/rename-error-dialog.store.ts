/**
====================================================================
FILE: src/lib/folderTree/dialogs/rename-error-dialog.store.ts
USED BY: Tab1Layout.svelte, P2/FolderTreePanel.svelte, P3/FolderTreePanel.svelte
PURPOSE: Global state for RenameErrorDialog - renders at root level to escape panel stacking contexts
TRIGGER: P2/P3 call openRenameErrorDialog() → dialog renders in Tab1Layout
FUNCTIONS: openRenameErrorDialog, closeRenameErrorDialog
====================================================================
*/

import { writable, get } from 'svelte/store';

export interface RenameErrorDialogState {
	visible: boolean;
	errorType: 'duplicate' | 'osRestricted';
	itemName: string;
	panelId: string;
	onRevert?: () => void;
}

const initialState: RenameErrorDialogState = {
	visible: false,
	errorType: 'duplicate',
	itemName: '',
	panelId: ''
};

export const renameErrorDialogStore = writable<RenameErrorDialogState>(initialState);

/**
 * Open the global rename error dialog
 */
export function openRenameErrorDialog(
	errorType: 'duplicate' | 'osRestricted',
	itemName: string,
	panelId: string,
	onRevert?: () => void
): void {
	renameErrorDialogStore.set({
		visible: true,
		errorType,
		itemName,
		panelId,
		onRevert
	});
}

/**
 * Close the global rename error dialog
 */
export function closeRenameErrorDialog(): void {
	const state = get(renameErrorDialogStore);
	if (state.errorType === 'duplicate' && state.onRevert) {
		state.onRevert();
	}
	renameErrorDialogStore.update((s) => ({ ...s, visible: false, onRevert: undefined }));
}
