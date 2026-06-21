// src/lib/history/history-builders.ts
import { pushHistory, type HistoryEntry, type HistoryKind } from './history.service';

// Adjust to your real FS types
export interface FsItemRef {
	path: string;
	name: string;
	isDir: boolean;
}

export interface MoveContext {
	fromDir: string;
	toDir: string;
}

export interface CopyContext {
	fromDir: string;
	toDir: string;
}

export interface DeleteContext {
	fromDir: string;
	// e.g. a trash-batch-id or whatever your backend returns
	trashToken?: string;
}

export interface NewItemContext {
	parentDir: string;
}

/**
 * Small helper: make nice summaries.
 * Summaries are used in the tooltip (info icon).
 */
function summarizeItems(items: FsItemRef[], context: { fromDir?: string; toDir?: string }): string {
	if (!items.length) return 'No items';

	const first = items[0];
	const baseName = first.name;

	if (items.length === 1) {
		if (context.fromDir && context.toDir && context.fromDir !== context.toDir) {
			return `"${baseName}" moved from ${context.fromDir} to ${context.toDir}`;
		}
		if (context.toDir && !context.fromDir) {
			return `"${baseName}" copied to ${context.toDir}`;
		}
		if (context.fromDir && !context.toDir) {
			return `"${baseName}" removed from ${context.fromDir}`;
		}
		return `"${baseName}"`;
	}

	const extra = items.length - 1;
	if (context.fromDir && context.toDir && context.fromDir !== context.toDir) {
		return `"${baseName}" + ${extra} more items moved from ${context.fromDir} to ${context.toDir}`;
	}
	if (context.toDir && !context.fromDir) {
		return `"${baseName}" + ${extra} more items copied to ${context.toDir}`;
	}
	if (context.fromDir && !context.toDir) {
		return `"${baseName}" + ${extra} more items removed from ${context.fromDir}`;
	}

	return `"${baseName}" + ${extra} more items`;
}

// ———————————————————————————————————————————
// DELETE → TRASH
// ———————————————————————————————————————————

/**
 * Build and push a "delete to trash" history entry.
 *
 * You pass:
 *   - items: what was deleted
 *   - ctx: from which folder/trash batch
 *   - restore: function that restores items from Trash
 *   - repeatDelete: function that re-applies the delete
 *
 * Both restore and repeatDelete must be idempotent & safe to call once
 * in this history context.
 */
export function recordDeleteToTrash(params: {
	id: string;
	items: FsItemRef[];
	ctx: DeleteContext;
	restore: () => Promise<void>; // undo delete
	repeatDelete: () => Promise<void>; // redo delete
}): void {
	const { id, items, ctx, restore, repeatDelete } = params;

	const summary = summarizeItems(items, {
		fromDir: ctx.fromDir
	});

	const entry: HistoryEntry = {
		id,
		kind: 'delete' satisfies HistoryKind,
		summary, // e.g. `"cake (4).htm" removed from C:\A\A4`,

		// Redo = apply the delete again
		async apply() {
			await repeatDelete();
		},

		// Undo = restore from Trash
		async revert() {
			await restore();
		}
	};

	pushHistory(entry);
}

// ———————————————————————————————————————————
// MOVE
// ———————————————————————————————————————————

/**
 * Move entry (fromDir -> toDir).
 *
 * moveForward: function that moves items from fromDir → toDir
 * moveBackward: function that moves items back from toDir → fromDir
 */
export function recordMove(params: {
	id: string;
	items: FsItemRef[];
	ctx: MoveContext;
	moveForward: () => Promise<void>; // redo
	moveBackward: () => Promise<void>; // undo
}): void {
	const { id, items, ctx, moveForward, moveBackward } = params;

	const summary = summarizeItems(items, {
		fromDir: ctx.fromDir,
		toDir: ctx.toDir
	});

	const entry: HistoryEntry = {
		id,
		kind: 'move',
		summary, // e.g. `"A4" moved from C:\A to C:\B`,

		async apply() {
			await moveForward();
		},

		async revert() {
			await moveBackward();
		}
	};

	pushHistory(entry);
}

// ———————————————————————————————————————————
// COPY
// ———————————————————————————————————————————

/**
 * Copy entry (fromDir -> toDir).
 *
 * copyAgain: re-copy from source → dest (redo)
 * deleteCopies: delete the created copies (undo)
 */
export function recordCopy(params: {
	id: string;
	items: FsItemRef[]; // the *source* items
	ctx: CopyContext;
	copyAgain: () => Promise<void>; // redo
	deleteCopies: () => Promise<void>; // undo
}): void {
	const { id, items, ctx, copyAgain, deleteCopies } = params;

	const summary = summarizeItems(items, {
		fromDir: ctx.fromDir,
		toDir: ctx.toDir
	});

	const entry: HistoryEntry = {
		id,
		kind: 'copy',
		summary, // e.g. `"f2.jpg" copied to C:\A\B1`,

		async apply() {
			await copyAgain();
		},

		async revert() {
			await deleteCopies();
		}
	};

	pushHistory(entry);
}

// ———————————————————————————————————————————
// NEW ITEM (FILE OR FOLDER)
// ———————————————————————————————————————————

export function recordNewItem(params: {
	id: string;
	item: FsItemRef; // new file/folder
	ctx: NewItemContext;
	recreate: () => Promise<void>; // redo: recreate empty file/folder
	deleteCreated: () => Promise<void>; // undo: delete it
}): void {
	const { id, item, ctx, recreate, deleteCreated } = params;

	const kind: HistoryKind = 'new-item';

	const summary = item.isDir
		? `"${item.name}" folder created in ${ctx.parentDir}`
		: `"${item.name}" file created in ${ctx.parentDir}`;

	const entry: HistoryEntry = {
		id,
		kind,
		summary,

		async apply() {
			await recreate();
		},

		async revert() {
			await deleteCreated();
		}
	};

	pushHistory(entry);
}

// ———————————————————————————————————————————
// (OPTIONAL) RENAME
// ———————————————————————————————————————————

/**
 * Simple rename entry, swapping between oldName and newName.
 *
 * renameToNew: apply rename old → new
 * renameToOld: revert rename new → old
 */
export function recordRename(params: {
	id: string;
	item: FsItemRef;
	fromName: string;
	toName: string;
	dir: string;
	renameToNew: () => Promise<void>;
	renameToOld: () => Promise<void>;
}): void {
	const { id, item, fromName, toName, dir, renameToNew, renameToOld } = params;

	const summary = `"${fromName}" renamed to "${toName}" in ${dir}`;

	const entry: HistoryEntry = {
		id,
		kind: 'rename',
		summary,

		async apply() {
			await renameToNew();
		},

		async revert() {
			await renameToOld();
		}
	};

	pushHistory(entry);
}
