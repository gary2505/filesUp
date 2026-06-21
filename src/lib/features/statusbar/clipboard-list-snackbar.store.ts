/**
 * FILE: src/lib/features/statusbar/clipboard-list-snackbar.store.ts
 * PURPOSE: Global store for clipboard list snackbar visibility (escapes stacking context)
 */
import { writable } from 'svelte/store';

interface ClipboardListSnackbarState {
	visible: boolean;
}

const initialState: ClipboardListSnackbarState = { visible: false };

export const clipboardListSnackbarStore = writable<ClipboardListSnackbarState>(initialState);

export function openClipboardListSnackbar() {
	clipboardListSnackbarStore.set({ visible: true });
}

export function closeClipboardListSnackbar() {
	clipboardListSnackbarStore.set({ visible: false });
}
