/**
 * ====================================================================
 * FILE: src/lib/features/clipboard/clipboard.ts
 * LINES: ~603
 * USED BY: src/lib/P2/FolderTreePanel.svelte+clipboard actions, src/lib/P3/FolderTreePanel.svelte+clipboard actions, src/lib/folderTree/contextMenu/contextMenuActions.ts, src/lib/features/clipboard/clipboard-menu.svelte
 * PURPOSE: Global clipboard API for Windows 11-style copy/cut/paste/delete with persistent state, progress tracking, undo/redo, and cross-panel sync
 * TRIGGER: User copy/cut/paste; keyboard shortcuts; context menu actions; clipboard-menu navbar; imported as global shared module
 * EVENT FLOW: User action → handleCopy/Cut/Paste() → clipboard store update → NavBar reactive sync → progress events from backend → pasteAndWait() → undo/redo
 * FUNCTIONS: setClipboard, getClipboard, clearClipboard, handleCopyPaths, handleCutPaths, pasteInto, pasteAndWait, waitForFsOpDone, cancelOperation, deletePaths, subscribeToProgress, unsubscribeFromProgress
 * CRITICAL:
 *   - Global store shared across P1/P2/P3; all clipboard mutations MUST use setClipboard/clearClipboard to ensure sync
 *   - Progress events require Tauri listener; timeout uses sliding window (resets on progress event)
 *   - Undo/redo integrates with history service; paste operations return opId for tracking
 * ====================================================================
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type Event } from '@tauri-apps/api/event';
import { writable, derived, get, type Readable } from 'svelte/store';
import { toast } from '$lib/shared/toast';
import {
	getClipboard as getGlobalClipboard,
	setClipboard as setSharedClipboard,
	clearClipboard as clearSharedClipboard,
	type PanelId
} from '$lib/features/clipboard/clipboard.store';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { appSettings } from '$lib/features/settings/settings-store';
import { executeDelete } from '$lib/features/delete/delete-router';
import { executePaste, analyzeBeforePaste } from '$lib/features/clipboard/clipboard-router';

// ============ Types ============

export type ClipKind = 'Copy' | 'Cut';

export interface ClipItem {
	path: string;
}

export interface ClipState {
	kind: ClipKind | null;
	items: ClipItem[];
	ts: number; // timestamp
}

// Legacy alias for compatibility
export type Clipboard = ClipState;

export type CollisionPolicy = 'Overwrite' | 'Skip' | 'SmartRename';

export type RenamePattern =
	| 'os-default'
	| 'name-n'
	| 'name-copy-n'
	| 'name-paren-n'
	| 'name-padded-n'
	| 'name-dash-n';

export interface PasteRequest {
	target_dir: string;
	move_instead_of_copy?: boolean;
	collision: CollisionPolicy;
	target_name_override?: string;
	rename_pattern?: RenamePattern;
}

export interface ProgressEvent {
	op_id: string;
	phase: string; // "scan" | "copy" | "move" | "delete" | "done" | "error"
	current: number;
	total: number;
	item: string | null;
	message: string | null;
}

// ============ Persistent Store (survives navigation & hot reload) ============

const STORAGE_KEY = 'fu.clipboard.v1';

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
		console.warn('[Clipboard] Failed to save to sessionStorage:', err);
	}
}

// Initialize from storage or default
const initialState: ClipState = loadFromStorage() || { kind: null, items: [], ts: 0 };
const _clipboardStore = writable<ClipState>(initialState);

// Auto-save on changes
_clipboardStore.subscribe((state) => {
	saveToStorage(state);
});

export const clipboardStore = { subscribe: _clipboardStore.subscribe };
export const progressStore = writable<ProgressEvent | null>(null);
export const canPaste = derived(_clipboardStore, ($clip) => $clip.items.length > 0);

export interface ClipSummary {
	hasItems: boolean;
	count: number;
	kind: ClipKind | null;
	primaryName: string | null;
	tooltip: string;
	ts: number;
}

function filenameFromPath(path: string): string {
	const parts = path.split(/[/\\]/);
	return parts[parts.length - 1] || path;
}

function inferSourcePanel(origin?: string): PanelId | undefined {
	const normalized = origin?.trim().toUpperCase() ?? '';
	if (normalized.startsWith('P1')) return 'P1';
	if (normalized.startsWith('P2')) return 'P2';
	if (normalized.startsWith('P3')) return 'P3';
	return undefined;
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
				ts: $clip.ts
			};
		}

		const kindLabel = $clip.kind === 'Copy' ? 'Copied' : 'Cut';
		const primaryName = count === 1 ? filenameFromPath($clip.items[0].path) : null;

		const tooltip = primaryName
			? `${kindLabel} “${primaryName}”`
			: `${kindLabel} ${count} item${count === 1 ? '' : 's'}`;

		return {
			hasItems: true,
			count,
			kind: $clip.kind,
			primaryName,
			tooltip,
			ts: $clip.ts
		};
	}
);

// ============ Commands ============

export async function setClipboard(
	kind: ClipKind,
	paths: string[],
	sourcePanel?: PanelId
): Promise<ClipState> {
	// Deduplicate paths
	const uniquePaths = Array.from(new Set(paths));
	const items = uniquePaths.map((path) => ({ path }));
	// 🔍 SEARCH: "legacy clipboard bridge" | "shared clipboard source of truth"
	// CRITICAL for next agent: legacy clipboard.ts callers must mirror writes into clipboard.store so all panels read one clipboard state even when older helpers are still imported.
	const sharedState = await setSharedClipboard(kind, uniquePaths, sourcePanel);
	const state: ClipState = { kind, items, ts: sharedState.ts };
	_clipboardStore.set(state);

	return state;
}

export async function getClipboard(): Promise<ClipState> {
	const shared = getGlobalClipboard();
	if (shared.items?.length || shared.kind) {
		return {
			kind: shared.kind,
			items: shared.items.map((item) => ({ path: item.path })),
			ts: shared.ts
		};
	}

	// Read from frontend store (persistent across navigations)
	const local = get(_clipboardStore);
	return local;
}

export async function clearClipboard(): Promise<void> {
	await clearSharedClipboard();
	_clipboardStore.set({ kind: null, items: [], ts: 0 });
}

function normalizePathList(paths: Array<string | undefined> | undefined): string[] {
	if (!paths || paths.length === 0) {
		return [];
	}

	const filtered = paths.filter((p): p is string => typeof p === 'string' && p.length > 0);
	return Array.from(new Set(filtered));
}

export async function handleCopyPaths(
	paths: Array<string | undefined> | undefined,
	origin = 'unknown'
): Promise<boolean> {
	const uniquePaths = normalizePathList(paths);
	if (uniquePaths.length === 0) {
		toast.warn('No items to copy');
		console.warn('[Clipboard] Copy aborted (no paths)', { origin });
		return false;
	}

	await setClipboard('Copy', uniquePaths, inferSourcePanel(origin));
	return true;
}

export async function handleCutPaths(
	paths: Array<string | undefined> | undefined,
	origin = 'unknown'
): Promise<boolean> {
	const uniquePaths = normalizePathList(paths);
	if (uniquePaths.length === 0) {
		toast.warn('No items to cut');
		console.warn('[Clipboard] Cut aborted (no paths)', { origin });
		return false;
	}

	await setClipboard('Cut', uniquePaths, inferSourcePanel(origin));
	return true;
}

// Helper: Detect if path looks like a file (has extension)
function looksLikeFilePath(p: string): boolean {
	const last = p.split(/[/\\]/).pop() || '';
	return !!last && last.includes('.') && !/[\\/]\s*$/.test(p);
}

// Helper: Get parent directory
function parentOf(p: string): string {
	const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
	return i > 1 ? p.slice(0, i) : p;
}

export async function pasteInto(
	req: Partial<PasteRequest> & { targetDir: string; targetNameOverride?: string }
): Promise<string> {
	// 🔧 Use GLOBAL clipboard - allows cross-panel paste (P2 -> P3, etc.)
	const clipboard = getGlobalClipboard();

	// Guard against empty or stale clipboard
	if (!clipboard.items?.length || !clipboard.kind) {
		throw new Error('Nothing to paste');
	}

	// 🔧 DEFENSIVE: If target looks like a file, convert to parent directory
	const safeTargetDir = looksLikeFilePath(req.targetDir) ? parentOf(req.targetDir) : req.targetDir;

	if (safeTargetDir !== req.targetDir) {
		console.warn(
			`[Clipboard] ⚠️ Target was a file, using parent: ${req.targetDir} → ${safeTargetDir}`
		);
	}

	const moveMode = clipboard.kind === 'Cut';

	// Get rename pattern from settings
	const settings = get(appSettings);
	const renamePattern = settings.pasteRenamePattern || 'os-default';

	const fullReq: PasteRequest = {
		target_dir: safeTargetDir,
		move_instead_of_copy: req.move_instead_of_copy ?? moveMode,
		collision: req.collision || 'SmartRename',
		target_name_override: req.targetNameOverride,
		rename_pattern: renamePattern
	};

	try {
		const opId = await safeInvoke<string>(
			'paste_from_clipboard',
			{ req: fullReq },
			() => '',
			new CancelToken()
		);
		return opId;
	} catch (err: any) {
		console.error(`[Clipboard] ❌ Backend invoke failed:`, err);
		throw new Error(`Paste invoke failed: ${err.message || err}`);
	}
}

// (Global event tap removed - paste works now)

// ============ Paste + Wait (attaches listener BEFORE invoke to avoid race) ============

/**
 * Compute dynamic timeout based on clipboard item count
 * Small operations → short timeout, large operations → longer timeout
 * Timeout is a communication-failure detector, not a paste-duration limit
 */
function computePasteTimeoutMs(itemCount: number): number {
	// Heuristic: scale timeout with item count
	if (itemCount <= 50) return 10_000; // small paste → 10s
	if (itemCount <= 500) return 30_000; // medium → 30s
	if (itemCount <= 5_000) return 60_000; // big → 60s
	return 120_000; // huge paste → 120s
}

export async function pasteAndWait(
	req: Partial<PasteRequest> & { targetDir: string; targetNameOverride?: string },
	timeoutMs?: number
): Promise<[string, Promise<void>]> {
	// 🔧 Use GLOBAL clipboard - allows cross-panel paste (P2 -> P3, etc.)
	const clipboard = getGlobalClipboard();
	if (!clipboard.items?.length || !clipboard.kind) {
		throw new Error('Nothing to paste');
	}

	const itemCount = clipboard.items.length;
	const effectiveTimeoutMs = timeoutMs ?? computePasteTimeoutMs(itemCount);

	// 🔍 Debug: Log timeout calculation
	console.log(`[Clipboard] ⏱️ Paste timeout: ${effectiveTimeoutMs / 1000}s (passed=${timeoutMs ? timeoutMs / 1000 + 's' : 'none'}, computed=${computePasteTimeoutMs(itemCount) / 1000}s, items=${itemCount})`);

	// ✅ Sliding window: Use shorter inactivity timeout (60s default)
	// This allows long operations as long as progress events keep coming
	const INACTIVITY_TIMEOUT_MS = 60_000; // 60 seconds of no progress = timeout

	// Defensive: file → parent directory
	const safeTargetDir = looksLikeFilePath(req.targetDir) ? parentOf(req.targetDir) : req.targetDir;

	const moveMode = clipboard.kind === 'Cut';

	// Get rename pattern from settings
	const settings = get(appSettings);
	const renamePattern = settings.pasteRenamePattern || 'os-default';

	const fullReq: PasteRequest = {
		target_dir: safeTargetDir,
		move_instead_of_copy: req.move_instead_of_copy ?? moveMode,
		collision: req.collision || 'SmartRename',
		target_name_override: req.targetNameOverride,
		rename_pattern: renamePattern
	};

	const pendingEvents: ProgressEvent[] = [];
	let opIdToMatch: string | null = null;
	let finished = false;
	let unlisten: (() => void) | null = null;
	let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
	let watchdogHandle: ReturnType<typeof setInterval> | null = null;
	let resolveWait: (() => void) | null = null;
	let rejectWait: ((err: Error) => void) | null = null;
	const startedAt = Date.now();
	let lastProgressTs = Date.now();
	let lastRelevantProgress: ProgressEvent | null = null;
	let listenerRestartCount = 0;
	const MAX_RESTARTS = 3;

	const summarizeProgressEvent = (ev: ProgressEvent | null): string => {
		if (!ev) return 'none received';
		const pct = ev.total > 0 ? Math.floor((ev.current / ev.total) * 100) : 0;
		const parts = [`phase=${ev.phase}`, `progress=${ev.current}/${ev.total} (${pct}%)`];
		if (ev.item) parts.push(`item=${ev.item}`);
		if (ev.message) parts.push(`message=${ev.message}`);
		return parts.join(' | ');
	};

	// 🔍 SEARCH: "paste timeout technical details" | "clipboard timeout diagnostics"
	// CRITICAL for next agent:
	// 1) Timeout errors shown in the warning modal come straight from this Error message body.
	// 2) Keep these details multiline + structured so the Technical Details block explains inactivity vs. total runtime clearly.
	// 3) Include op id / last progress / listener restart state so future timeout reports are actionable.
	const buildPasteTimeoutError = (reason: string): Error => {
		const idleMs = Date.now() - lastProgressTs;
		const ranMs = Date.now() - startedAt;
		const detailLines = [
			'Paste timeout (no progress)',
			`Reason: ${reason}`,
			`Meaning: No progress event was received for ${Math.floor(idleMs / 1000)}s. This is an inactivity timeout, not a hard total-duration limit.`,
			`Operation runtime: ${Math.floor(ranMs / 1000)}s`,
			`Inactivity timeout threshold: ${Math.floor(INACTIVITY_TIMEOUT_MS / 1000)}s`,
			`Operation ID: ${opIdToMatch ?? 'not assigned yet'}`,
			`Clipboard mode: ${clipboard.kind}`,
			`Items queued: ${itemCount}`,
			`Target folder: ${safeTargetDir}`,
			`Collision policy: ${fullReq.collision}`,
			`Rename pattern: ${fullReq.rename_pattern ?? 'os-default'}`,
			`Move instead of copy: ${fullReq.move_instead_of_copy ? 'yes' : 'no'}`,
			`Listener restarts attempted: ${listenerRestartCount}/${MAX_RESTARTS}`,
			`Pending pre-bind progress events: ${pendingEvents.length}`,
			`Last progress event: ${summarizeProgressEvent(lastRelevantProgress)}`,
			'Possible causes: backend copy/move is stalled, file system events stopped, a large/locked file is blocking progress, network/external drive is slow, or an operation is still running without emitting progress.'
		];
		return new Error(detailLines.join('\n'));
	};

	const finalize = (err?: Error) => {
		if (finished) return;
		finished = true;

		if (timeoutHandle) {
			clearTimeout(timeoutHandle);
			timeoutHandle = null;
		}
		if (watchdogHandle) {
			clearInterval(watchdogHandle);
			watchdogHandle = null;
		}
		if (unlisten) {
			unlisten();
			unlisten = null;
		}

		if (err) {
			rejectWait?.(err);
		} else {
			resolveWait?.();
		}
	};

	const handleRelevantEvent = (ev: ProgressEvent) => {
		progressStore.set(ev);
		lastProgressTs = Date.now(); // 🕒 got fresh progress
		lastRelevantProgress = ev;

		// ✅ Sliding window timeout - reset to INACTIVITY timeout on each progress event
		// This allows arbitrarily long operations as long as backend keeps sending progress
		if (timeoutHandle) {
			clearTimeout(timeoutHandle);
			// Restart with inactivity timeout (not full operation timeout)
			timeoutHandle = setTimeout(async () => {
				if (!finished) {
					console.error(
						'[Clipboard] ⏰ Paste timeout after',
						INACTIVITY_TIMEOUT_MS / 1000,
						'seconds of inactivity'
					);

					try {
						await clearClipboard();
					} catch (e) {
						console.error('[Clipboard] Failed to clear clipboard:', e);
					}

					try {
						if (opIdToMatch) {
							await cancelOperation(opIdToMatch);
						}
					} catch (e) {
						console.warn('[Clipboard] Failed to cancel operation:', e);
					}

					finalize(
						buildPasteTimeoutError(
							`Progress listener received no new events for ${Math.floor(INACTIVITY_TIMEOUT_MS / 1000)}s after activity had already started.`
						)
					);
				}
			}, INACTIVITY_TIMEOUT_MS);
		}

		// Handle completion/error
		if (ev.phase === 'done') {
			finalize();
		} else if (ev.phase === 'error') {
			console.error('[Clipboard] ❌ Paste error:', ev.message);
			finalize(new Error(ev.message || 'Operation failed'));
		}
	};

	const processEvent = (ev: ProgressEvent) => {
		if (!opIdToMatch) {
			pendingEvents.push(ev);
			return;
		}
		if (ev.op_id !== opIdToMatch) return;
		handleRelevantEvent(ev);
	};

	const flushPending = () => {
		if (!opIdToMatch || pendingEvents.length === 0) return;
		const snapshot = pendingEvents.splice(0, pendingEvents.length);
		for (const ev of snapshot) {
			if (ev.op_id !== opIdToMatch) continue;
			handleRelevantEvent(ev);
			if (finished) break;
		}
	};

	const waitPromise = new Promise<void>((resolve, reject) => {
		resolveWait = resolve;
		rejectWait = reject;
	});

	// ✅ FIX: Register listener BEFORE invoking backend to prevent race condition.
	// For fast operations (1-item copy), the backend can complete and emit 'done'
	// before an async listener setup finishes, causing the event to be lost.
	try {
		unlisten = await listen<ProgressEvent>('fu:ops:progress', (e: Event<ProgressEvent>) => {
			processEvent(e.payload);
		});
	} catch (err: any) {
		finalize(new Error(err?.message || err));
		throw new Error(`Failed to set up progress listener: ${err?.message || err}`);
	}

	// 🕵️‍♂️ Progress watchdog: check every 5s for frozen progress
	watchdogHandle = setInterval(() => {
		if (finished) return;
		const idleMs = Date.now() - lastProgressTs;

		if (idleMs > 15_000) {
			if (listenerRestartCount < MAX_RESTARTS) {
				listenerRestartCount++;
				if (unlisten) {
					unlisten();
					unlisten = null;
				}
				(async () => {
					try {
						unlisten = await listen<ProgressEvent>(
							'fu:ops:progress',
							(e: Event<ProgressEvent>) => {
								processEvent(e.payload);
							}
						);
						flushPending();
						lastProgressTs = Date.now();
					} catch (err: any) {
						console.error('[Clipboard] ❌ Failed to restart listener:', err?.message || err);
					}
				})();
			}
		}
	}, 5000);

	// ⏰ Initial timeout - uses inactivity timeout (will be reset on each progress event)
	timeoutHandle = setTimeout(async () => {
		if (!finished) {
			console.error(
				'[Clipboard] ⏰ Paste timeout - no progress for',
				INACTIVITY_TIMEOUT_MS / 1000,
				'seconds'
			);

			try {
				await clearClipboard();
			} catch (e) {
				console.error('[Clipboard] Failed to clear clipboard:', e);
			}

			try {
				if (opIdToMatch) {
					await cancelOperation(opIdToMatch);
				}
			} catch (e) {
				console.warn('[Clipboard] Failed to cancel operation:', e);
			}

			finalize(
				buildPasteTimeoutError(
					`No progress event arrived within the initial ${Math.floor(INACTIVITY_TIMEOUT_MS / 1000)}s watchdog window.`
				)
			);
		}
	}, INACTIVITY_TIMEOUT_MS);

	let opId: string;
	try {
		opId = await safeInvoke<string>(
			'paste_from_clipboard',
			{ req: fullReq },
			() => '',
			new CancelToken()
		);
	} catch (err: any) {
		console.error('[Clipboard] ❌ Backend invoke failed:', err?.message || err);
		finalize(new Error(`Paste invoke failed: ${err?.message || err}`));
		throw new Error(`Paste invoke failed: ${err?.message || err}`);
	}

	opIdToMatch = opId;
	flushPending();

	return [opId, waitPromise];
}

export async function waitForFsOpDone(opId: string, timeoutMs = 10000): Promise<void> {
	return new Promise<void>(async (resolve, reject) => {
		let done = false;
		const unlisten = await listen<ProgressEvent>('fu:ops:progress', (e: Event<ProgressEvent>) => {
			const ev = e.payload;
			if (!ev || ev.op_id !== opId) return;
			if (ev.phase === 'done') {
				done = true;
				unlisten();
				resolve();
			} else if (ev.phase === 'error') {
				done = true;
				unlisten();
				reject(new Error(ev.message || 'Operation failed'));
			}
		});
		setTimeout(() => {
			if (!done) {
				unlisten();
				reject(new Error(`Timeout`));
			}
		}, timeoutMs);
	});
}

type DeleteSummary = {
	deleted: string[];
	failed: Array<{ path: string; code: string; message: string }>;
};

export async function deletePaths(paths: string[], toTrash = true): Promise<void> {
	if (toTrash) {
		// Use router - routes to old (undo/redo) or new (smart delete)
		await executeDelete(paths, { forceDelete: false });
	} else {
		// Force permanent delete bypasses smart delete
		const result = await invoke<DeleteSummary>('delete_permanent', { paths });
		if (result.failed && result.failed.length > 0) {
			console.warn('[clipboard] Some items failed to delete:', result.failed);
		}
	}
}

export async function cancelOperation(opId: string): Promise<void> {
	await safeInvoke<void>('cancel_file_operation', { opId }, () => {}, new CancelToken());
}

// ============ Progress Listener ============

let unlistenProgress: (() => void) | null = null;

export async function subscribeToProgress(
	handler: (ev: ProgressEvent) => void
): Promise<() => void> {
	if (unlistenProgress) return unlistenProgress;

	unlistenProgress = await listen<ProgressEvent>('fu:ops:progress', (e: Event<ProgressEvent>) => {
		progressStore.set(e.payload);
		handler(e.payload);
	});

	return unlistenProgress;
}

export function unsubscribeFromProgress(): void {
	if (unlistenProgress) {
		unlistenProgress();
		unlistenProgress = null;
		progressStore.set(null); // Clear progress state
	}
}

// ============ Helpers ============

export function formatProgress(ev: ProgressEvent): string {
	const pct = ev.total > 0 ? Math.floor((ev.current / ev.total) * 100) : 0;
	return `${ev.phase} ${ev.current}/${ev.total} (${pct}%)`;
}

export function isOperationComplete(ev: ProgressEvent): boolean {
	return ev.phase === 'done' || ev.phase === 'error';
}
