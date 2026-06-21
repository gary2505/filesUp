/**
 * ====================================================================
 * FILE: src/lib/folderTree/contextMenu/conflictService.ts
 * LINES: 51
 * USED BY: src/lib/folderTree/contextMenu/contextMenuActions.ts, PasteConflictDialog.svelte, SameFolderCopyDialog.svelte
 * PURPOSE: Conflict resolution store and types for paste/copy operations when files already exist at destination.
 * TRIGGER: Imported by paste handlers; called when destination file/folder exists during paste/copy flow.
 * EVENT FLOW: paste() → conflict detected → openConflictDialog(facts) → store update → Dialog renders → user decides → closeConflictDialog()
 * FUNCTIONS: openConflictDialog, closeConflictDialog
 * CRITICAL: Store subscription pattern used by dialogs; ConflictFacts must contain all file metadata needed for comparison.
 * ====================================================================
 */

import { writable } from 'svelte/store';

// Conflict resolution decisions for paste operations
export type ConflictDecision = 'keep_source' | 'keep_destination' | 'keep_both' | 'rename';

export interface FileFacts {
	size: number;
	modified_ms: number;
	is_dir: boolean;
	width?: number | null;
	height?: number | null;
	owner?: string | null;
}

export interface ConflictFacts {
	filename: string;
	src_folder: string;
	dst_folder: string;
	exists: boolean;
	src: FileFacts | null;
	dst: FileFacts | null;
	suggested_name: string | null;
	// Optional fields for same-location copy dialog
	title?: string;
	message?: string;
	inputLabel?: string;
	suggestedName?: string;
	showOnlyRename?: boolean; // If true, only show Cancel + "Rename & Paste" buttons
}

export type ConflictDialogPayload = {
	info: ConflictFacts;
	resolve: (value: { decision: ConflictDecision; name?: string }) => void;
	reject: (reason?: unknown) => void;
};

const _store = writable<ConflictDialogPayload | null>(null);
export const conflictDialogStore = { subscribe: _store.subscribe };

export function openConflictDialog(
	info: ConflictFacts
): Promise<{ decision: ConflictDecision; name?: string }> {
	return new Promise((resolve, reject) => {
		_store.set({ info, resolve, reject });
	});
}

export function closeConflictDialog() {
	_store.set(null);
}
