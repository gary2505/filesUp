import { writable, derived } from 'svelte/store';
import type { PinnedItem } from '$lib/shared/core-types';

// Store-specific PinnedItem that handles optional checked property
export interface StorePinnedItem {
	id: string;
	name: string;
	path: string;
	icon: string;
	locked: boolean;

	/** Show/hide pin in the left panel; default = true if undefined */
	checked?: boolean;

	/** Local UI flags used by the section component */
	_pendingRemoval?: boolean;
	_missingPath?: boolean;
	_inaccessible?: boolean;
	_lastError?: string | null;
}

// Re-export the base PinnedItem type for backward compatibility
export type { PinnedItem } from '$lib/shared/core-types';

export const pinnedRaw = writable<StorePinnedItem[]>([]);

/** Treat `checked: undefined` as visible (true) and hide only when explicitly false.
    Also hide items marked for pending removal. */
export const pinnedVisible = derived(pinnedRaw, ($r) =>
	$r.filter((i) => (i.checked ?? true) && !i._pendingRemoval)
);

// Helper to get OS key for file naming
export function getOSKey(): 'windows' | 'linux' | 'macos' {
	const ua = navigator.userAgent.toLowerCase();
	if (ua.includes('windows')) return 'windows';
	if (ua.includes('mac')) return 'macos';
	return 'linux';
}

/** Normalize items coming from backend to ensure stable keys and defaults. */
export function normalizePinned(items: PinnedItem[]): StorePinnedItem[] {
	return items.map((i) => ({
		// stable id is important for Svelte keyed each; prefer backend id, else path, else uuid
		id: (i as any).id ?? (i as any).path ?? crypto.randomUUID(),
		// default visibility to true if not provided
		checked: (i as any).checked ?? true,
		// retain original shape
		...(i as any),
		// make sure error flags exist
		_pendingRemoval: (i as any)._pendingRemoval ?? false,
		_missingPath: (i as any)._missingPath ?? false,
		_inaccessible: (i as any)._inaccessible ?? false,
		_lastError: (i as any)._lastError ?? null
	}));
}
