/**
 * Global Clipboard Store - Shared across P1, P2, and P3 panels
 *
 * Manages copy/cut/paste operations across all panels.
 * The clipboard is shared globally - when you copy in P3, then copy in P1,
 * the clipboard will contain P1's items (last operation wins).
 *
 * Features:
 * - Persistent across navigation (sessionStorage)
 * - Tracks source panel for debugging
 * - Supports Copy and Cut operations
 * - Windows 11-style clipboard behavior
 */

import { writable, derived, get, type Readable } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { requestMultipleFolderStats } from '$lib/folderTree/properties/folder-stats-store';

const log = createDebugLogger('GlobalClipboard');
const SCOPE = 'store' as const;

// ============ Types ============

export type ClipKind = 'Copy' | 'Cut';
export type PanelId = 'P1' | 'P2' | 'P3';

export interface ClipItem {
	path: string;
	sizeBytes?: number; // Cached size for folders (used during paste to show correct size before refresh)
	kind?: string; // 'folder' | 'file' — from Rust, reliable source of truth
}

export interface ClipState {
	kind: ClipKind | null;
	items: ClipItem[];
	ts: number; // timestamp
	sourcePanel?: PanelId; // Which panel initiated the copy/cut
}

export interface ClipSummary {
	hasItems: boolean;
	count: number;
	kind: ClipKind | null;
	primaryName: string | null;
	tooltip: string;
	ts: number;
	sourcePanel?: PanelId;
}

// ============ Persistent Store (survives navigation & hot reload) ============

const STORAGE_KEY = 'fu.clipboard.global.v1';

function loadFromStorage(): ClipState | null {
	if (typeof sessionStorage === 'undefined') return null;
	try {
		const raw = sessionStorage.getItem(STORAGE_KEY);
		return raw ? JSON.parse(raw) : null;
	} catch {
		return null;
	}
}

function saveToStorage(state: ClipState | null) {
	if (typeof sessionStorage === 'undefined') return;
	try {
		if (state && state.items.length > 0) {
			sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
		} else {
			sessionStorage.removeItem(STORAGE_KEY);
		}
	} catch (err) {
		console.warn('[GlobalClipboard] Failed to save to sessionStorage:', err);
	}
}

// Initialize empty on app start/reload - clipboard should not persist across sessions
const initialState: ClipState = { kind: null, items: [], ts: 0 };
const _clipboardStore = writable<ClipState>(initialState);

// Clear any stale sessionStorage on startup
if (typeof sessionStorage !== 'undefined') {
	sessionStorage.removeItem(STORAGE_KEY);
}

// Auto-save on changes
_clipboardStore.subscribe((state) => {
	saveToStorage(state);
});

// ============ Exports ============

export const globalClipboard = { subscribe: _clipboardStore.subscribe };
export const canPaste = derived(_clipboardStore, ($clip) => $clip.items.length > 0);

function filenameFromPath(path: string): string {
	const parts = path.split(/[/\\]/);
	return parts[parts.length - 1] || path;
}

export const clipboardSummary: Readable<ClipSummary> = derived(
	_clipboardStore,
	($clip): ClipSummary => {
		const count = $clip.items?.length ?? 0;
		const hasItems = count > 0 && Boolean($clip.kind);

		if (!hasItems) {
			return {
				hasItems: false,
				count: 0,
				kind: null,
				primaryName: null,
				tooltip: 'Clipboard is empty',
				ts: $clip.ts,
				sourcePanel: $clip.sourcePanel
			};
		}

		const kindLabel = $clip.kind === 'Copy' ? 'Copied' : 'Cut';
		const primaryName = count === 1 ? filenameFromPath($clip.items[0].path) : null;
		const panelInfo = $clip.sourcePanel ? ` (from ${$clip.sourcePanel})` : '';

		const tooltip = primaryName
			? `${kindLabel} "${primaryName}"${panelInfo}`
			: `${kindLabel} ${count} item${count === 1 ? '' : 's'}${panelInfo}`;

		return {
			hasItems: true,
			count,
			kind: $clip.kind,
			primaryName,
			tooltip,
			ts: $clip.ts,
			sourcePanel: $clip.sourcePanel
		};
	}
);

// ============ Actions ============
// Set clipboard content from any panel
 
export async function setClipboard(
	kind: ClipKind,
	paths: string[],
	sourcePanel?: PanelId,
	sizes?: Map<string, number>, // Optional: path -> sizeBytes for folders
	kinds?: Map<string, string>  // Optional: path -> 'folder' | 'file'
): Promise<ClipState> {
	// Split partition markers (prefixed with "-") from real paths
	// Partition markers are metadata for the backend to preserve folder structure on paste
	const partitionMarkers = paths.filter((p) => p && p.startsWith('-'));
	const realPaths = paths.filter((p) => p && !p.startsWith('-'));
	// Deduplicate real paths
	const uniquePaths = Array.from(new Set(realPaths));
	const items: ClipItem[] = uniquePaths.map((path) => ({
		path,
		sizeBytes: sizes?.get(path), // Store size if provided (used for paste display)
		kind: kinds?.get(path)        // Store kind if provided ('folder' | 'file')
	}));

	// Debug: log items with kind + size
	console.log('[Clipboard] setClipboard items:', items.map((i) => ({ name: i.path.split(/[\\/]/).pop(), kind: i.kind, sizeBytes: i.sizeBytes })));

	const state: ClipState = { kind, items, ts: Date.now(), sourcePanel };

	log.info(
		SCOPE,
		'set-clipboard',
		`Setting clipboard: ${kind} ${uniquePaths.length} items from ${sourcePanel}`,
		{ paths: uniquePaths }
	);

	// Save to backend AND frontend store
	try {
		// 🔍 SEARCH: partition-aware paste — include partition markers so backend computes correct common parent
		const backendPaths = [...partitionMarkers, ...uniquePaths];
		await safeInvoke<void>('clip_set', { kind, items: backendPaths }, () => {
			throw new Error('clip_set fallback triggered');
		}, new CancelToken());
	} catch (e: any) {
		console.error('[Clipboard] clip_set failed:', e);
	}
	_clipboardStore.set(state);

	// Trigger background folder stats scan for folders without cached sizes
	// This pre-populates the cache so clipboard snackbar can show sizes
	const foldersNeedingScan = items
		.filter((item) => {
			if (item.sizeBytes && item.sizeBytes > 0) return false; // already has size

			// Use stored kind when available, otherwise fall back to name heuristic
			if (item.kind === 'folder') return true;
			if (item.kind === 'file') return false;

			// Heuristic fallback: paths with a dot in the last segment are likely files
			const name = item.path.split(/[\\/]/).pop() || '';
			return !name.includes('.');
		})
		.map((item) => item.path);
	if (foldersNeedingScan.length > 0) {
		// Fire and forget - don't await
		requestMultipleFolderStats(foldersNeedingScan).catch(() => {
			// Ignore errors - this is best-effort background scanning
		});
	}

	return state;
}

/**
 * Get current clipboard state
 */
export function getClipboard(): ClipState {
	return get(_clipboardStore);
}

/**
 * Clear clipboard
 */
export async function clearClipboard(): Promise<void> {
	log.info(SCOPE, 'clear-clipboard', 'Clearing clipboard');
	await safeInvoke<void>('clip_clear', {}, () => {}, new CancelToken());
	_clipboardStore.set({ kind: null, items: [], ts: 0 });
}

/**
 * Remove a single item from clipboard by path
 */
export async function removeClipboardItem(path: string): Promise<void> {
	const current = get(_clipboardStore);
	const newItems = current.items.filter((item) => item.path !== path);

	if (newItems.length === 0) {
		// No items left - clear clipboard
		await clearClipboard();
	} else {
		// Update with remaining items
		const newPaths = newItems.map((i) => i.path);
		await safeInvoke<void>(
			'clip_set',
			{ kind: current.kind, items: newPaths },
			() => {},
			new CancelToken()
		);
		_clipboardStore.set({ ...current, items: newItems, ts: Date.now() });
	}
}

/**
 * Copy paths to clipboard
 */
export async function copyPaths(paths: string[], sourcePanel?: PanelId): Promise<boolean> {
	const uniquePaths = Array.from(new Set(paths.filter((p) => p && p.length > 0)));
	if (uniquePaths.length === 0) {
		log.warn(SCOPE, 'copy-paths', 'No items to copy');
		return false;
	}

	await setClipboard('Copy', uniquePaths, sourcePanel);
	return true;
}

/**
 * Cut paths to clipboard
 */
export async function cutPaths(paths: string[], sourcePanel?: PanelId): Promise<boolean> {
	const uniquePaths = Array.from(new Set(paths.filter((p) => p && p.length > 0)));
	if (uniquePaths.length === 0) {
		log.warn(SCOPE, 'cut-paths', 'No items to cut');
		return false;
	}

	await setClipboard('Cut', uniquePaths, sourcePanel);
	return true;
}
