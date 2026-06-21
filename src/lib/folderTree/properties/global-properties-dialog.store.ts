/**
====================================================================
FILE: src/lib/folderTree/properties/global-properties-dialog.store.ts
LINES: ~40
USED BY: Tab1Layout.svelte, P2/FolderTreePanel.svelte, P3/FolderTreePanel.svelte
PURPOSE: Global state for PropertiesDialog - renders at root level to escape panel stacking contexts
TRIGGER: P2/P3 call openGlobalPropertiesDialog() → dialog renders in Tab1Layout
EVENT FLOW: P2/P3 action → store update → Tab1Layout reactive render
FUNCTIONS: openGlobalPropertiesDialog, closeGlobalPropertiesDialog
CRITICAL:
- Dialog must render outside P2/P3 DOM tree to fix z-index stacking
- Single dialog instance shared by both panels
====================================================================
*/

import { writable } from 'svelte/store';

export interface GlobalPropertiesDialogState {
	visible: boolean;
	path: string;
	name: string;
	isDirectory: boolean;
	panelId: string;
}

const initialState: GlobalPropertiesDialogState = {
	visible: false,
	path: '',
	name: '',
	isDirectory: false,
	panelId: ''
};

export const globalPropertiesDialog = writable<GlobalPropertiesDialogState>(initialState);

/**
 * Open the global properties dialog from any panel
 */
export function openGlobalPropertiesDialog(
	path: string,
	name: string,
	isDirectory: boolean,
	panelId: string
): void {
	globalPropertiesDialog.set({
		visible: true,
		path,
		name,
		isDirectory,
		panelId
	});
}

/**
 * Close the global properties dialog
 */
export function closeGlobalPropertiesDialog(): void {
	globalPropertiesDialog.update((s) => ({ ...s, visible: false }));
}
