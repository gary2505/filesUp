// =============================================
// Folder Badge System - Shows "+N" on folders after paste
// =============================================
import { writable } from 'svelte/store';

export interface FolderBadge {
	count: number;
	ts: number;
	fadeOut?: boolean;
}

const _folderBadges = writable<Map<string, FolderBadge>>(new Map());

export const folderBadges = { subscribe: _folderBadges.subscribe };

/**
 * Show a "+N" badge on a folder for 3 seconds
 */
export function showFolderBadge(folderPath: string, itemCount: number): void {
	_folderBadges.update((map) => {
		const newMap = new Map(map);
		newMap.set(folderPath, { count: itemCount, ts: Date.now(), fadeOut: false });
		return newMap;
	});

	// Start fade after 2.5s
	setTimeout(() => {
		_folderBadges.update((map) => {
			const newMap = new Map(map);
			const badge = newMap.get(folderPath);
			if (badge && badge.ts === map.get(folderPath)?.ts) {
				newMap.set(folderPath, { ...badge, fadeOut: true });
			}
			return newMap;
		});
	}, 2500);

	// Remove after 3s
	setTimeout(() => {
		_folderBadges.update((map) => {
			const newMap = new Map(map);
			const badge = newMap.get(folderPath);
			// Only remove if it's the same badge (not replaced)
			if (badge && badge.ts === map.get(folderPath)?.ts) {
				newMap.delete(folderPath);
			}
			return newMap;
		});
	}, 3000);
}

/**
 * Clear all badges (e.g., on navigation)
 */
export function clearAllBadges(): void {
	_folderBadges.set(new Map());
}
