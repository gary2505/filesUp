/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/P2/services/history.service.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * USED BY:
 *   - src/lib/P2/services/historyBuilders.ts
 *   - src/lib/P2/parts/deleteWorkflow.ts
 *   - src/lib/P2/FolderTreePanel.svelte
 *   - src/lib/P2/contextMenu/ContextMenu.svelte
 *   - src/lib/folderTree/parts/NameCell.svelte
 *   - src/lib/folderTree/cells/NameCellWithThumb.svelte
 *
 * PURPOSE:
 *   Centralized Undo/Redo history management service for file operations.
 *   Maintains two stacks (undo/redo) of reversible actions and exposes
 *   reactive Svelte stores for UI state (canUndo, canRedo, labels).
 *
 * TRIGGER:
 *   - pushHistory() called after successful file operations (copy, move, delete, rename)
 *   - undoLatest() triggered via Ctrl+Z, context menu, or snackbar Undo button
 *   - redoLatest() triggered via Ctrl+Y or context menu
 *
 * EVENT FLOW:
 *   1. File operation completes → pushHistory(entry) adds to undoStack, clears redoStack
 *   2. User triggers undo → undoLatest() pops from undoStack, calls entry.revert(), pushes to redoStack
 *   3. User triggers redo → redoLatest() pops from redoStack, calls entry.apply(), pushes to undoStack
 *   4. historyState store updates reactively → UI reflects canUndo/canRedo and labels
 *
 * FUNCTIONS:
 *   - pushHistory(entry)    : Add a new reversible action to the undo stack
 *   - clearHistory()        : Reset both stacks (e.g., on app restart)
 *   - undoLatest()          : Revert the most recent action
 *   - redoLatest()          : Re-apply the most recently undone action
 *
 * EXPORTS (Stores):
 *   - historyState          : Derived store with canUndo, canRedo, labels, summaries
 *   - historyBias           : Derived store detecting consecutive same-kind operations
 *
 * REPORT: Undo/Redo stack service for reversible file operations with reactive UI state.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import { writable, derived, type Readable } from 'svelte/store';

export type HistoryKind = 'copy' | 'move' | 'delete' | 'rename' | 'new-item' | 'unknown';

export interface HistoryEntry {
	id: string;
	kind: HistoryKind;
	// Short "what happened" summary for tooltip (user-facing)
	summary: string; // e.g. `"cake (4).htm" moved to Trash` - used for undo
	redoSummary?: string; // Optional separate summary for redo tooltip
	// Optional: more data if you need (paths, counts, etc.)
	meta?: Record<string, unknown>;

	// Runs the operation (for redo)
	apply(): Promise<void>;
	// Reverts the operation (for undo)
	revert(): Promise<void>;
}

interface HistoryState {
	undoStack: HistoryEntry[];
	redoStack: HistoryEntry[];
}

const initialState: HistoryState = {
	undoStack: [],
	redoStack: []
};

const _state = writable<HistoryState>(initialState);

export const historyState: Readable<{
	canUndo: boolean;
	canRedo: boolean;
	nextUndoLabel: string | null;
	nextUndoSummary: string | null;
	nextRedoLabel: string | null;
	nextRedoSummary: string | null;
}> = derived(_state, ($s) => {
	const lastUndo = $s.undoStack[$s.undoStack.length - 1];
	const lastRedo = $s.redoStack[$s.redoStack.length - 1];

	return {
		canUndo: $s.undoStack.length > 0,
		canRedo: $s.redoStack.length > 0,
		nextUndoLabel: lastUndo ? buildLabel('Undo', lastUndo.kind) : null,
		nextUndoSummary: lastUndo?.summary ?? null,
		nextRedoLabel: lastRedo ? buildLabel('Redo', lastRedo.kind) : null,
		nextRedoSummary: lastRedo?.redoSummary ?? lastRedo?.summary ?? null // Use redoSummary if available, fallback to summary
	};
});

export const historyBias: Readable<HistoryKind | null> = derived(_state, ($s) => {
	if ($s.undoStack.length < 2) {
		return null;
	}
	const last = $s.undoStack[$s.undoStack.length - 1];
	const prev = $s.undoStack[$s.undoStack.length - 2];
	if (!last || !prev) {
		return null;
	}
	return last.kind === prev.kind ? last.kind : null;
});

function buildLabel(prefix: 'Undo' | 'Redo', kind: HistoryKind): string {
	switch (kind) {
		case 'delete':
			return `${prefix} Delete`;
		case 'copy':
			return `${prefix} Copy`;
		case 'move':
			return `${prefix} Move`;
		case 'rename':
			return `${prefix} Rename`;
		case 'new-item':
			return `${prefix} New Item`;
		default:
			return prefix;
	}
}

// ———————————————————————
// Public API
// ———————————————————————

/**
 * Call this after a successful operation.
 * Example:
 *   pushHistory({
 *     id: nanoid(),
 *     kind: 'delete',
 *     summary: '"cake (4).htm" moved to Trash',
 *     apply: () => redoDelete(...),
 *     revert: () => undoDelete(...),
 *   })
 */
export function pushHistory(entry: HistoryEntry): void {
	// console.log('[History] 📌 pushHistory called:', {
	//   id: entry.id,
	//   kind: entry.kind,
	//   summary: entry.summary
	// });
	_state.update((s) => {
		const newStack = [...s.undoStack, entry];
		// console.log('[History] 📚 Stack after push:', {
		//   stackSize: newStack.length,
		//   stackIds: newStack.map(e => e.id),
		// });
		return {
			undoStack: newStack,
			redoStack: [] // new action invalidates redo stack
		};
	});
}

/** Clears all history (e.g. on app restart if you don’t persist it). */
export function clearHistory(): void {
	_state.set(initialState);
}

export async function undoLatest(): Promise<void> {
	let entry: HistoryEntry | undefined;

	_state.update((s) => {
		const next = { ...s };
		entry = next.undoStack.pop();
		console.log('[History] 🔙 undoLatest - popped entry:', {
			id: entry?.id,
			kind: entry?.kind,
			stackSizeAfter: next.undoStack.length
		});
		return next;
	});

	if (!entry) {
		console.warn('[History] undoLatest: no entry to undo');
		return;
	}

	try {
		await entry.revert();
		_state.update((s) => ({
			undoStack: s.undoStack,
			redoStack: [...s.redoStack, entry!]
		}));
		console.log('[History] ✅ Undo completed');
	} catch (err) {
		console.error('[History] ❌ Undo failed:', err);
	}
}

export async function redoLatest(): Promise<void> {
	let entry: HistoryEntry | undefined;
	_state.update((s) => {
		const next = { ...s };
		entry = next.redoStack.pop();
		return next;
	});

	if (!entry) {
		console.warn('[History] redoLatest: no entry to redo');
		return;
	}

	try {
		await entry.apply();
		_state.update((s) => ({
			undoStack: [...s.undoStack, entry!],
			redoStack: s.redoStack
		}));
	} catch (err) {
		console.error('[History] Redo failed', err);
		// Optional: toast error here via your global toast API
	}
}
