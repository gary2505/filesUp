/**
 * P2 Mode Store
 *
 * Controls what content is shown in the P2 panel area.
 * - "FILES" = FolderTreePanel (default file explorer)
 * - "SYSWATCH" = SysWatchPanel (registry/system monitoring)
 *
 * Driven by SideBar menu selection.
 */
import { writable, derived } from 'svelte/store';

export type P2Mode = 'FILES' | 'SYSWATCH';

// Main store for P2 mode
export const p2Mode = writable<P2Mode>('FILES');

// Derived convenience stores
export const isFilesMode = derived(p2Mode, ($mode) => $mode === 'FILES');
export const isSysWatchMode = derived(p2Mode, ($mode) => $mode === 'SYSWATCH');

// Actions
export const p2ModeActions = {
	setFilesMode: () => p2Mode.set('FILES'),
	setSysWatchMode: () => p2Mode.set('SYSWATCH'),
	toggle: () => p2Mode.update((m) => (m === 'FILES' ? 'SYSWATCH' : 'FILES'))
};
