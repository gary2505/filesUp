/**
 * UI Components Index
 * Centralized exports for all reusable UI components
 */

// Modals
export { default as ConfirmDeleteModal } from '../folderTree/dialogs/ConfirmDeleteModal.svelte';

// Virtual scrolling
export { default as VirtualListHost } from '$lib/components/virtual-list-host.svelte';

// Action bars
export { default as SelectAllBar } from '../features/toolsbar/select-all-bar.svelte';

// Settings modal (moved to tauri folder)
export { default as SettingsModal } from '$lib/features/settings/settings-modal.svelte';
