/**
 * FILE: src/lib/P3/Preview/stores/navigator-overlay.store.ts
 * USED BY: NavigatorOverlay.svelte, status-bar.svelte
 * PURPOSE: Shared state for navigator/minimap visibility + settings for status bar indicator.
 * TRIGGER: Written by NavigatorOverlay; read by status bar.
 */
import { writable } from 'svelte/store';

export interface NavigatorState {
	visible: boolean;
	pinned: boolean;
}

export const navigatorStore = writable<NavigatorState>({ visible: false, pinned: false });

export function setNavigatorVisible(visible: boolean, pinned: boolean) {
	navigatorStore.set({ visible, pinned });
}
