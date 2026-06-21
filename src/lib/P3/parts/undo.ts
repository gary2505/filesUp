// ===============================================================
// Undo System - Windows 11 File Explorer Style
// ===============================================================
import { writable } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { deletePaths } from '$lib/features/clipboard/clipboard';
import type { CollisionPolicy } from '$lib/features/clipboard/clipboard';

export type UndoableAction = {
	kind: 'copy' | 'move';
	from: string[]; // original sources
	toDir: string; // destination directory
	produced: string[]; // actual produced paths
	label: string; // "Copy 5 items" for display
};

const MAX_HISTORY = 50;
export const canUndo = writable(false);
export const lastAction = writable<UndoableAction | null>(null);
const stack: UndoableAction[] = [];

function push(u: UndoableAction) {
	stack.push(u);
	while (stack.length > MAX_HISTORY) stack.shift();
	canUndo.set(stack.length > 0);
	lastAction.set(u);
}

// ============ Direct operations (for undo-aware copy/move) ============

export async function execCopy(
	sources: string[],
	targetDir: string,
	collision: CollisionPolicy = 'SmartRename'
): Promise<string> {
	const opId = await safeInvoke<string>(
		'paste_from_clipboard',
		{
			req: {
				target_dir: targetDir,
				move_instead_of_copy: false,
				collision
			}
		},
		() => '',
		new CancelToken()
	);

	// Approximate produced paths (backend may smart-rename)
	const produced = sources.map((s) => join(targetDir, baseName(s)));

	push({
		kind: 'copy',
		from: sources,
		toDir: targetDir,
		produced,
		label: `Copy ${sources.length} item${sources.length > 1 ? 's' : ''}`
	});

	return opId;
}

export async function execMove(
	sources: string[],
	targetDir: string,
	collision: CollisionPolicy = 'SmartRename'
): Promise<string> {
	const opId = await safeInvoke<string>(
		'paste_from_clipboard',
		{
			req: {
				target_dir: targetDir,
				move_instead_of_copy: true,
				collision
			}
		},
		() => '',
		new CancelToken()
	);

	const produced = sources.map((s) => join(targetDir, baseName(s)));

	push({
		kind: 'move',
		from: sources,
		toDir: targetDir,
		produced,
		label: `Move ${sources.length} item${sources.length > 1 ? 's' : ''}`
	});

	return opId;
}

// ============ Undo ============

export async function undoLast(): Promise<void> {
	const u = stack.pop();
	canUndo.set(stack.length > 0);
	lastAction.set(stack[stack.length - 1] || null);

	if (!u) return;

	if (u.kind === 'copy') {
		// Undo copy: move produced files to trash (safer than permanent delete)
		await deletePaths(u.produced, true);
	} else if (u.kind === 'move') {
		// Undo move: move produced back to original locations
		const targetsByDir = new Map<string, string[]>();

		u.from.forEach((src, i) => {
			const backDir = dirName(src);
			const producedPath = u.produced[i];
			const arr = targetsByDir.get(backDir) || [];
			arr.push(producedPath);
			targetsByDir.set(backDir, arr);
		});

		for (const [backDir, items] of targetsByDir) {
			await safeInvoke<void>(
				'paste_from_clipboard',
				{
					req: {
						target_dir: backDir,
						move_instead_of_copy: true,
						collision: 'SmartRename'
					}
				},
				() => {},
				new CancelToken()
			);
		}
	}
}

export function clearHistory(): void {
	stack.length = 0;
	canUndo.set(false);
	lastAction.set(null);
}

// ============ Helpers ============

function baseName(p: string): string {
	const s = p.replace(/\\/g, '/');
	const i = s.lastIndexOf('/');
	return i >= 0 ? s.slice(i + 1) : s;
}

function dirName(p: string): string {
	const s = p.replace(/\\/g, '/');
	const i = s.lastIndexOf('/');
	return i >= 0 ? s.slice(0, i) : '';
}

function join(a: string, b: string): string {
	return a.endsWith('/') ? a + b : `${a}/${b}`;
}
