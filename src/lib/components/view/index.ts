export { default as ViewModeSwitcher } from './ViewModeSwitcher.svelte';
export { default as IconSizeSwitcher } from './IconSizeSwitcher.svelte';
export { default as ViewControls } from './ViewControls.svelte';
export { default as FileView } from './FileView.svelte';

// Re-export types from the store and types
export type { ViewMode, IconSize } from '$lib/P2/store/view.store';
export type { FileEntry } from './view.fileEntry';
