import { writable } from 'svelte/store';

// Debug panel visibility store
export const showCSSDebugPanel = writable(false);

// Toggle function for convenience
export function toggleCSSDebugPanel() {
	showCSSDebugPanel.update((show) => !show);
}
