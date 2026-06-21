import { writable } from 'svelte/store';

/**
 * Tracks whether the app is currently in restoration mode
 * Used to skip certain reactive updates that would overwrite restored state
 */
export const isRestoringSession = writable(false);
