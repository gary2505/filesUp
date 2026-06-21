/**
====================================================================
FILE: src/lib/folderTree/dialogs/rename-conflict-dialog.store.ts
USED BY: Tab1Layout.svelte, P2/FolderTreePanel.svelte, P3/FolderTreePanel.svelte
PURPOSE: Global state for RenameConflictDialog - renders at root level to escape panel stacking contexts
TRIGGER: P2/P3 call openRenameConflictDialog() → dialog renders in Tab1Layout
FUNCTIONS: openRenameConflictDialog, closeRenameConflictDialog
====================================================================
*/

import { writable, get } from 'svelte/store';

export interface RenameConflictDialogState {
	visible: boolean;
	itemName: string;
	isDirectory: boolean;
	panelId: string;
	onCancel?: () => void;
	onReplace?: () => void;
}

const initialState: RenameConflictDialogState = {
	visible: false,
	itemName: '',
	isDirectory: false,
	panelId: ''
};

export const renameConflictDialogStore = writable<RenameConflictDialogState>(initialState);

/**
 * Open the global rename conflict dialog
 */
export function openRenameConflictDialog(
	itemName: string,
	isDirectory: boolean,
	panelId: string,
	onCancel?: () => void,
	onReplace?: () => void
): void {
	renameConflictDialogStore.set({
		visible: true,
		itemName,
		isDirectory,
		panelId,
		onCancel,
		onReplace
	});
}

/**
 * Handle cancel action
 */
export function handleRenameConflictDialogCancel(): void {
	const state = get(renameConflictDialogStore);
	if (state.onCancel) {
		state.onCancel();
	}
	renameConflictDialogStore.update((s) => ({ ...s, visible: false, onCancel: undefined, onReplace: undefined }));
}

/**
 * Handle replace action
 */
export function handleRenameConflictDialogReplace(): void {
	const state = get(renameConflictDialogStore);
	if (state.onReplace) {
		state.onReplace();
	}
	renameConflictDialogStore.update((s) => ({ ...s, visible: false, onCancel: undefined, onReplace: undefined }));
}
