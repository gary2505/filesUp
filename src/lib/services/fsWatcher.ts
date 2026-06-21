// src/lib/services/fsWatcher.ts
// File system watcher service - auto-invalidate cache on external changes
import { listen, type Event } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { dirCache } from '$lib/folderTree/cache/dirCache';
import { safeInvoke, CancelToken } from './safeInvoke';
import { get } from 'svelte/store';
import { deletedItems } from '$lib/shared/deletedItems.store';

let activeWatches = new Set<string>();
let eventListener: (() => void) | null = null;

// Track recently deleted parent folders to suppress watcher refresh
// This prevents full screen refresh when we just deleted items
let recentDeletedParents = new Set<string>();
let clearRecentDeletedTimeout: ReturnType<typeof setTimeout> | null = null;

/**
 * Suppress watcher-triggered refresh for specified folders
 * Can pass either item paths (extracts parent) or folder paths directly
 * @param paths - Array of paths to suppress
 * @param durationMs - How long to suppress (default 30s for paste operations)
 */
export function suppressWatcherRefresh(paths: string[], durationMs: number = 30000) {
	const normalizePath = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
	const addWithParents = (p: string) => {
		let current = normalizePath(p);
		if (!current) return;
		while (current) {
			recentDeletedParents.add(current);
			const idx = Math.max(current.lastIndexOf('\\'), current.lastIndexOf('/'));
			if (idx <= 2) {
				const driveRoot = current.slice(0, 2);
				if (driveRoot && driveRoot !== current) {
					recentDeletedParents.add(driveRoot);
				}
				break;
			}
			current = current.slice(0, idx);
		}
	};

	for (const p of paths) {
		addWithParents(p);
	}

	// Clear suppression after specified duration (default 30s for paste)
	if (clearRecentDeletedTimeout) {
		clearTimeout(clearRecentDeletedTimeout);
	}
	clearRecentDeletedTimeout = setTimeout(() => {
		recentDeletedParents.clear();
		clearRecentDeletedTimeout = null;
	}, durationMs);
}

/**
 * Clear watcher suppression immediately (call after paste/delete completes)
 */
export function clearWatcherSuppression() {
	if (clearRecentDeletedTimeout) {
		clearTimeout(clearRecentDeletedTimeout);
		clearRecentDeletedTimeout = null;
	}
	recentDeletedParents.clear();
}

// Initialize event listener once
export async function initWatcher() {
	if (eventListener) return;

	eventListener = await listen<string>('directory-changed', (event: Event<string>) => {
		const path = event.payload;
		// console.log('📂 [WATCHER] Directory changed:', path);

		// Invalidate cache for this path
		dirCache.invalidate(path);

		// ✅ Skip refresh if this folder was recently affected by delete operation
		// The deletedItems overlay already handles hiding, no need for full refresh
		const normalizedPath = path.toLowerCase().replace(/[\\/]+$/, '');
		if (recentDeletedParents.has(normalizedPath)) {
			// console.log('📂 [WATCHER] Skipping refresh - recently deleted parent:', path);
			return;
		}

		// ✅ Also skip if any items in this folder are in the deleted overlay
		const deleted = get(deletedItems);
		if (deleted.size > 0) {
			// Normalize: lowercase, strip trailing slashes
			const normalizeForCompare = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '');
			const normalizedPathClean = normalizeForCompare(normalizedPath);

			for (const deletedPath of deleted) {
				const parentIdx = Math.max(deletedPath.lastIndexOf('\\'), deletedPath.lastIndexOf('/'));
				const parentPath = parentIdx > 0 ? deletedPath.slice(0, parentIdx) : '';
				const parentPathClean = normalizeForCompare(parentPath);
				if (parentPathClean === normalizedPathClean) {
					console.log('📂 [WATCHER] Skipping refresh - folder has deleted items overlay:', path);
					return;
				}
			}
		}

		// ✅ Emit event for UI refresh (no source = watcher, panels should check overlay)
		if (typeof window !== 'undefined') {
			window.dispatchEvent(
					new CustomEvent('filesup:refresh-folders', {
						detail: { folders: [path], source: 'watcher' }
					})
			);
		}
	});

	// 🔄 Listen for staging folder cleanup events from backend
	// This triggers refresh when items are purged from .filesUp-tmp/del
	await listen<{ folder: string; item: string }>('fu:staging-cleanup', (event) => {
		const { folder, item } = event.payload;
		console.log('🧹 [WATCHER] fu:staging-cleanup event received:', { folder, item, payload: event.payload });
		
		// 🔥 Log to llog.md for debugging
		const logMsg = `fu:staging-cleanup received: folder=${folder}, item=${item}`;
		console.log('🧹 [WATCHER]', logMsg);
		
		if (!folder) {
			console.warn('🧹 [WATCHER] fu:staging-cleanup: folder is empty, skipping');
			return;
		}
		
		// Invalidate cache for staging folder
		console.log('🧹 [WATCHER] Invalidating cache for:', folder);
		dirCache.invalidate(folder);
		
		// Emit refresh event for staging folder
		if (typeof window !== 'undefined') {
			console.log('🧹 [WATCHER] Dispatching filesup:refresh-folders for:', folder);
			window.dispatchEvent(
				new CustomEvent('filesup:refresh-folders', {
					detail: { folders: [folder], source: 'watcher' }
				})
			);
			console.log('🧹 [WATCHER] ✅ filesup:refresh-folders dispatched');
		} else {
			console.warn('🧹 [WATCHER] window is undefined, cannot dispatch event');
		}
	});

	console.log('👁️ [WATCHER] Event listener initialized');
}

export async function startWatching(path: string) {
	if (activeWatches.has(path)) {
		console.log('👁️ [WATCHER] Already watching:', path);
		return;
	}

	try {
		await safeInvoke<void>('watch_directory', { path }, () => {}, new CancelToken());
		activeWatches.add(path);
		console.log('👁️ [WATCHER] Started watching:', path);
	} catch (err) {
		console.error('❌ [WATCHER] Failed to start watching:', path, err);
		// Graceful degradation - app still works without watcher
	}
}

export async function stopWatching(path: string) {
	if (!activeWatches.has(path)) return;

	try {
		await safeInvoke<void>('unwatch_directory', { path }, () => {}, new CancelToken());
		activeWatches.delete(path);
		console.log('👁️ [WATCHER] Stopped watching:', path);
	} catch (err) {
		console.error('❌ [WATCHER] Failed to stop watching:', path, err);
	}
}

export async function stopAllWatchers() {
	const paths = Array.from(activeWatches);
	for (const path of paths) {
		await stopWatching(path);
	}
}

export function getActiveWatches(): string[] {
	return Array.from(activeWatches);
}
