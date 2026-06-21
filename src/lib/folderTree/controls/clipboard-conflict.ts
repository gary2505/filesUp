/**
 * ====================================================================
 * FILE: src/lib/folderTree/controls/clipboard.ts
 * LINES: ~265
 * USED BY: src/lib/folderTree/TreeView.svelte
 * PURPOSE: Legacy conflict resolution dialog controller for copy/cut/paste with preflight conflict detection and undo/redo support
 * TRIGGER: User performs copy/cut/paste operations or undo in TreeView; imported as clipboard module
 * EVENT FLOW: handleClipboardEvent(copy/cut) → stage items → pasteFlow() → preflight conflict check → dialog prompt → finalizePaste() → executeWithConflicts() → backend invoke → undo support
 * FUNCTIONS: preflight, executeWithConflicts, handleClipboardEvent, pasteFlow, finalizePaste, undoLast, pasteTo, getClipboardState, clearClipboard
 * CRITICAL:
 *   - Legacy module: modern code uses clipboard.ts in features/; kept for TreeView compatibility only
 *   - Conflict resolution requires user interaction via modal dialogs (blocking)
 *   - undo/redo support tied to history service; must test with undo flow
 * ====================================================================
 */

import type { TreeNode } from '$lib/shared/core-types';
import { addToast } from '$lib/features/toast/toast-store';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export type ConflictStrategy = 'skip' | 'overwrite' | 'rename';
export type ClipboardPayload = {
	op: 'copy' | 'cut' | 'paste';
	items?: string[];
	target?: TreeNode;
};

let staged: { op: 'copy' | 'cut' | null; items: string[] } = { op: null, items: [] };

// Enhanced preflight conflict detection
export async function preflight(items: string[], destRoot: string) {
	const conflicts: Array<{
		src: string;
		default_dest: string;
		exists: boolean;
		suggested_rename?: string;
	}> = await safeInvoke<
		Array<{ src: string; default_dest: string; exists: boolean; suggested_rename?: string }>
	>('preflight_conflicts', { items, destRoot }, () => [], new CancelToken());
	return conflicts;
}

// Enhanced execution with per-item destinations
export async function executeWithConflicts(
	op: 'copy' | 'move',
	items: string[],
	destRoot: string,
	conflictDecisions: Array<{ src: string; dest: string; action: 'replace' | 'keep-both' | 'skip' }>
) {
	const { invoke } = await import('$lib/tauri/ipc');

	// Filter out skipped items and build per-item dests
	const filtered = conflictDecisions.filter((d) => d.action !== 'skip');
	const finalItems = filtered.map((d) => d.src);
	const finalDests = filtered.map((d) =>
		d.action === 'keep-both' ? d.dest : joinPath(destRoot, basename(d.src))
	);

	// Determine strategy based on decisions
	const strat: ConflictStrategy = filtered.some((d) => d.action === 'replace')
		? 'overwrite'
		: 'rename';

	const cmd = op === 'copy' ? 'copy_paths_to' : 'move_paths_to';
	const result: {
		batch_id: string | null;
		results: Array<{ src: string; dest: string; success: boolean; error?: string }>;
	} = await safeInvoke<{
		batch_id: string | null;
		results: Array<{ src: string; dest: string; success: boolean; error?: string }>;
	}>(
		cmd,
		{ items: finalItems, dests: finalDests, strategy: strat },
		() => ({ batch_id: null, results: [] }),
		new CancelToken()
	);

	return result;
}

export function handleClipboardEvent(payload: ClipboardPayload, currentFolderPath: string) {
	if (payload.op === 'copy' && payload.items) {
		staged = { op: 'copy', items: payload.items };
		// Intentionally do NOT show a toast here. UI callers (panels/menus) are responsible
		// for showing copy/cut toasts to avoid duplicate notifications.
		return;
	}
	if (payload.op === 'cut' && payload.items) {
		staged = { op: 'cut', items: payload.items };
		// See note above: suppress toast here to avoid duplication.
		return;
	}
	if (payload.op === 'paste') {
		return pasteFlow(currentFolderPath);
	}
}

// Enhanced paste flow with conflict detection
export async function pasteFlow(destRoot: string) {
	if (!staged.op || staged.items.length === 0) {
		addToast('warning', 'Clipboard is empty', 2000);
		return { ok: false, message: 'Clipboard empty' };
	}

	const conflicts = await preflight(staged.items, destRoot);
	let decisions: Array<{ src: string; dest: string; action: 'replace' | 'keep-both' | 'skip' }> =
		conflicts.map((c) => ({
			src: c.src,
			dest: c.exists && c.suggested_rename ? c.suggested_rename : c.default_dest,
			action: c.exists ? ('keep-both' as 'keep-both') : ('replace' as 'replace')
		}));

	// Return flow data for UI to handle via dialog
	return { op: staged.op, destRoot, conflicts, defaultDecisions: decisions };
}

// Finalize paste operation after user decisions
export async function finalizePaste(
	op: 'copy' | 'move',
	destRoot: string,
	decisions: Array<{ src: string; dest: string; action: 'replace' | 'keep-both' | 'skip' }>
) {
	const operation = op === 'copy' ? 'copying' : 'moving';
	const activeCount = decisions.filter((d) => d.action !== 'skip').length;

	addToast('info', `${operation} ${activeCount} item(s)...`, 1000);

	try {
		const res = await executeWithConflicts(op, staged.items, destRoot, decisions);

		const failed = res.results.filter((r) => !r.success);
		const okCount = res.results.length - failed.length;

		// Show results
		if (failed.length === 0) {
			addToast(
				'success',
				`Successfully ${op === 'copy' ? 'copied' : 'moved'} ${okCount} item(s)${res.batch_id ? ` (batch ${res.batch_id.slice(-8)})` : ''}`,
				3000
			);
		} else {
			addToast(
				'warning',
				`${op === 'copy' ? 'copied' : 'moved'} ${okCount} item(s), ${failed.length} failed`,
				4000
			);
			failed.forEach((f) => {
				addToast('error', `Failed to ${op} ${basename(f.src)}: ${f.error}`, 5000);
			});
		}

		// Clear clipboard for move operations
		if (op === 'move') {
			staged = { op: null, items: [] };
		}

		return res;
	} catch (error) {
		addToast('error', `${operation} failed: ${error}`, 5000);
		return { batch_id: null, results: [] };
	}
}

// Utility functions
function basename(p: string) {
	return p.split(/[/\\]/).pop() || p;
}
function joinPath(...parts: string[]) {
	return parts.join(parts[0].includes('\\') ? '\\' : '/');
}

// Enhanced undo functionality
export async function undoLast() {
	try {
		const result: { ok: boolean; restored: number; errors: number; batch_id?: string } =
			await safeInvoke<{ ok: boolean; restored: number; errors: number; batch_id?: string }>(
				'undo_last_batch',
				{},
				() => ({ ok: false, restored: 0, errors: 1 }),
				new CancelToken()
			);

		if (result.ok) {
			addToast(
				'success',
				`Undid last operation: restored ${result.restored} item(s)${result.batch_id ? ` (batch ${result.batch_id.slice(-8)})` : ''}`,
				3000
			);
		} else {
			addToast(
				'warning',
				`Undo completed with ${result.errors} error(s), restored ${result.restored} item(s)`,
				4000
			);
		}

		return result;
	} catch (error) {
		addToast('error', `Undo failed: ${error}`, 5000);
		return { ok: false, restored: 0, errors: 1 };
	}
}

// LEGACY: Keep old pasteTo for backward compatibility during transition
export async function pasteTo(destinationPath: string, strategy: ConflictStrategy = 'rename') {
	if (!staged.op || staged.items.length === 0) {
		addToast('warning', 'Clipboard is empty', 2000);
		return { ok: false, message: 'Clipboard empty' };
	}

	const { invoke } = await import('$lib/tauri/ipc');
	const cmd = staged.op === 'copy' ? 'copy_paths' : 'move_paths';
	const operation = staged.op === 'copy' ? 'copying' : 'moving';

	addToast('info', `${operation} ${staged.items.length} item(s)...`, 1000);

	try {
		const results: Array<{ src: string; dest: string; success: boolean; error?: string }> =
			await safeInvoke<Array<{ src: string; dest: string; success: boolean; error?: string }>>(
				cmd,
				{
					items: staged.items,
					dest: destinationPath,
					strategy
				},
				() => [],
				new CancelToken()
			);

		const failed = results.filter((r) => !r.success);
		const okCount = results.length - failed.length;

		// Show results
		if (failed.length === 0) {
			addToast(
				'success',
				`Successfully ${staged.op === 'copy' ? 'copied' : 'moved'} ${okCount} item(s)`,
				3000
			);
		} else {
			addToast(
				'warning',
				`${okCount} item(s) ${staged.op === 'copy' ? 'copied' : 'moved'}, ${failed.length} failed`,
				4000
			);
			// Show first few failures
			failed.slice(0, 3).forEach((f) => {
				addToast('error', `Failed: ${f.src} - ${f.error}`, 5000);
			});
			if (failed.length > 3) {
				addToast('info', `... and ${failed.length - 3} more failures`, 3000);
			}
		}

		if (staged.op === 'cut') staged = { op: null, items: [] }; // clear only after a move attempt
		return { ok: failed.length === 0, okCount, failed };
	} catch (e: any) {
		addToast('error', `Operation failed: ${e.message || e}`, 5000);
		return { ok: false, message: String(e) };
	}
}

// Get current clipboard state for UI feedback
export function getClipboardState() {
	return { ...staged };
}

// Clear clipboard
export function clearClipboard() {
	staged = { op: null, items: [] };
}
