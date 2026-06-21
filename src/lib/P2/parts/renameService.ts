/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P2/parts/renameService.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * USED BY:
 *   - src/lib/P2/FolderTreePanel.svelte (rename workflow)
 *
 * PURPOSE:
 *   Extracted rename operation handlers from FolderTreePanel.svelte.
 *   Manages inline rename workflow including validation, conflict resolution,
 *   unique name generation, and post-rename refresh/selection.
 *
 * TRIGGER:
 *   - F2 key, rename button click, or context menu "Rename"
 *   - Rename commit (Enter key or blur)
 *   - Conflict dialog actions (cancel/replace)
 *
 * EVENT FLOW:
 *   1. User triggers rename → beginInlineRename() sets renamePath
 *   2. User types new name → handleRenameCommit() validates & executes
 *   3. If conflict → show dialog → handleRenameConflictReplace() generates unique name
 *   4. After rename → refresh tree, update selection, restore focus
 *
 * FUNCTIONS:
 *   - createRenameService(): Factory that creates rename handlers
 *   - Handlers: beginRename, commitRename, cancelRename, resolveConflict
 *
 * REPORT: Extracted rename workflow handlers (~220 lines) for cleaner FolderTreePanel.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import { tick } from 'svelte';
import { invoke } from '@tauri-apps/api/core';
import { toast } from '$lib/shared/toast';
import { notifyHint } from '$lib/shared/ui/notify';
import { renameFolder, renameItem } from '$lib/services/file-ops.service';
import { parentOf } from '$lib/P2/NavigationHistory/pathUtils';
import { panelStateActions } from '$lib/features/sidepanel/side-panel-store';
import { suppressWatcherRefresh } from '$lib/services/fsWatcher';
import type { TreeNode } from '$lib/shared/core-types';

// ═══════════════════════════════════════════════════════════════════════════════
// Types
// ═══════════════════════════════════════════════════════════════════════════════

export interface RenameState {
	renamePath: string | null;
	renameToken: number;
	renameInFlight: boolean;
	renameConflictVisible: boolean;
	renameConflictName: string;
	renameConflictIsDir: boolean;
	renameConflictPendingNode: TreeNode | null;
	renameConflictPendingName: string;
	renameErrorVisible: boolean;
	renameErrorType: 'duplicate' | 'osRestricted';
	renameErrorName: string;
}

export interface RenameContext {
	// Current state getters
	getCurrentPath: () => string;
	getRenameInFlight: () => boolean;
	getConflictPendingNode: () => TreeNode | null;
	getConflictPendingName: () => string;

	// State setters (update component state)
	setRenamePath: (path: string | null) => void;
	incrementRenameToken: () => void;
	setRenameInFlight: (value: boolean) => void;
	setSelectedNode: (node: TreeNode | null) => void;
	setContextMenuVisible: (visible: boolean) => void;

	// Conflict dialog state
	setConflictVisible: (visible: boolean) => void;
	setConflictName: (name: string) => void;
	setConflictIsDir: (isDir: boolean) => void;
	setConflictPendingNode: (node: TreeNode | null) => void;
	setConflictPendingName: (name: string) => void;

	// Error dialog state
	setErrorVisible: (visible: boolean) => void;
	setErrorType: (type: 'duplicate' | 'osRestricted') => void;
	setErrorName: (name: string) => void;

	// Tree operations
	refreshChildrenForPath: (path: string) => Promise<void>;
	getNodeFromCache: (path: string) => TreeNode | undefined;

	// Selection
	selection: {
		set: (path: string, updateAnchor: boolean) => void;
		setAnchor: (path: string) => void;
	};
	ensureSingleSelection: (path: string) => void;

	// Focus
	focusTree: () => void;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Rename Service Factory
// ═══════════════════════════════════════════════════════════════════════════════

export function createRenameService(ctx: RenameContext) {
	/**
	 * Start inline rename for a node
	 * @param skipSelection - If true, don't select the node (used for new folder creation to avoid checkbox)
	 */
	function beginInlineRename(
		node: TreeNode | null,
		origin: 'button' | 'keyboard' | 'context-menu' | 'new-item' = 'button',
		skipSelection: boolean = false
	): void {
		if (!node?.item?.path) return;
		if (ctx.getRenameInFlight()) return;

		if ((node as any).isDrive) {
			toast.info('Drives cannot be renamed');
			return;
		}

		const path = node.item.path;
		// Skip selection for new folder/file creation to avoid checkbox showing instead of icon
		if (!skipSelection) {
			ctx.ensureSingleSelection(path);
		}
		// 🔍 SEARCH: "rename flag for session" - Prevents session save during rename
		if (typeof window !== 'undefined') {
			(window as any).__FILESUP_RENAMING__ = true;
		}
		ctx.setRenamePath(path);
		ctx.incrementRenameToken();
		ctx.setSelectedNode(node);
		ctx.setContextMenuVisible(false);
		// console.log('[Rename] ✏️ Begin inline rename', { path, origin, skipSelection });
	}

	/**
	 * Handle rename request from UI event
	 */
	function handleRenameRequest(
		event: CustomEvent<{ node: TreeNode; reason: 'button' | 'keyboard' }>
	): void {
		const node = event.detail?.node ?? null;
		beginInlineRename(node, event.detail?.reason ?? 'button');
	}

	/**
	 * Handle rename cancellation
	 */
	function handleRenameCancel(
		event: CustomEvent<{ node: TreeNode; reason: 'empty' | 'unchanged' | 'manual' }>
	): void {
		const { node, reason } = event.detail;
		if (!node?.item?.path) return;

		// 🔍 SEARCH: "clear rename flag" - Allow session saves again
		if (typeof window !== 'undefined') {
			(window as any).__FILESUP_RENAMING__ = false;
		}

		if (reason === 'empty') {
			notifyHint({ channel: 'snackbar', severity: 'warning', messageKey: 'rename.empty' });
			ctx.incrementRenameToken();
			return;
		}

		// Log ALL cancellations to debug new-item flow
		// console.log('[Rename] ✏️ Rename cancelled', { path: node.item.path, reason, wasNewItem: reason === 'unchanged' });
		ctx.setRenamePath(null);

		// Restore focus to panel for keyboard navigation
		requestAnimationFrame(() => ctx.focusTree());
	}

	/**
	 * Handle conflict dialog cancel
	 */
	function handleRenameConflictCancel(): void {
		console.log('[Rename] ✏️ Rename conflict cancelled');
		ctx.setConflictVisible(false);
		ctx.setConflictPendingNode(null);
		ctx.setConflictPendingName('');
		ctx.incrementRenameToken();
	}

	/**
	 * Handle conflict resolution - generate unique name and rename
	 */
	async function handleRenameConflictReplace(): Promise<void> {
		const node = ctx.getConflictPendingNode();
		const attemptedName = ctx.getConflictPendingName();

		if (!node?.item?.path || !attemptedName) {
			console.warn('[Rename] ✏️ Rename conflict replace: missing node or name');
			ctx.setConflictVisible(false);
			return;
		}

		console.log('[Rename] ✏️ Generating unique name for conflict resolution', { attemptedName });

		try {
			const oldPath = node.item.path;
			const parentPath = parentOf(oldPath);

			if (!parentPath) {
				notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'rename.no_parent' });
				ctx.setConflictVisible(false);
				return;
			}

			// Get list of existing items in parent directory
			const dirContents = await invoke<Array<{ name: string }>>('list_dir', { path: parentPath });
			const existingNames = dirContents.map((item) => item.name);

			// Generate unique name with platform-specific format
			const { generateUniqueFileName, generateUniqueFolderName } =
				await import('$lib/shared/uniqueNameGenerator');
			const uniqueName = node.item.is_directory
				? generateUniqueFolderName(attemptedName, existingNames)
				: generateUniqueFileName(attemptedName, existingNames);

			console.log('[Rename] ✏️ Generated unique name', {
				original: attemptedName,
				unique: uniqueName
			});

			// Close dialog
			ctx.setConflictVisible(false);
			ctx.setConflictPendingNode(null);
			ctx.setConflictPendingName('');

			// Perform rename with unique name
			ctx.setRenameInFlight(true);
			const result = node.item.is_directory
				? await renameFolder(oldPath, uniqueName, { validateName: true })
				: await renameItem(oldPath, uniqueName, { validateName: true });

			if (!result?.success) {
				console.warn('[Rename] ✏️ Rename with unique name failed', result);
				notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'rename.failed' });
				ctx.incrementRenameToken();
				ctx.setRenameInFlight(false);
				return;
			}

			// Refresh and update selection
			await finalizeRename(oldPath, parentPath, result, node.item.is_directory);

		requestAnimationFrame(() => ctx.focusTree());
		} catch (err: any) {
			console.error('[Rename] ✏️ Rename conflict replace error', err);
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'rename.unique_failed' });
		} finally {
			ctx.setRenameInFlight(false);
			ctx.setConflictVisible(false);
		}
	}

	/**
	 * Handle rename commit - validate and execute rename
	 */
	async function handleRenameCommit(
		event: CustomEvent<{ node: TreeNode; newName: string }>
	): Promise<void> {
		const { node, newName } = event.detail;
		if (!node?.item?.path) return;
		if (ctx.getRenameInFlight()) return;

		const oldPath = node.item.path;
		const trimmed = newName.trim();

		if (!trimmed) {
			ctx.setErrorVisible(true);
			ctx.setErrorType('osRestricted');
			ctx.setErrorName(trimmed || '(empty)');
			ctx.incrementRenameToken();
			return;
		}

		// Check if destination already exists
		const parentPath = parentOf(oldPath);
		const separator = oldPath.includes('\\') ? '\\' : '/';
		const destinationPath = parentPath ? `${parentPath}${separator}${trimmed}` : trimmed;
		suppressWatcherRefresh([oldPath, parentPath || oldPath], 5000);

		// Skip check if renaming to same name (case change on case-insensitive FS)
		if (oldPath !== destinationPath) {
			try {
				const exists = await invoke<boolean>('path_exists', { path: destinationPath });
				if (exists) {
					console.log('[Rename] ✏️ Destination exists, showing error dialog', {
						destinationPath,
						trimmed
					});
					ctx.setErrorVisible(true);
					ctx.setErrorType('duplicate');
					ctx.setErrorName(trimmed);
					return;
				}
			} catch (checkErr) {
				console.warn(
					'[Rename] ⚠️ Could not check if destination exists, proceeding with rename',
					checkErr
				);
			}
		}

		ctx.setRenameInFlight(true);
		console.log('[Rename] ✏️ Rename commit requested', { oldPath, trimmed });

		try {
			const result = node.item.is_directory
				? await renameFolder(oldPath, trimmed, { validateName: true })
				: await renameItem(oldPath, trimmed, { validateName: true });

			if (!result?.success) {
				console.warn('[Rename] ✏️ Rename failed', result);
				ctx.setErrorVisible(true);
				ctx.setErrorType('osRestricted');
				ctx.setErrorName(trimmed);
				ctx.incrementRenameToken();
				return;
			}

			// Refresh and update selection
			await finalizeRename(oldPath, parentPath, result, node.item.is_directory);

		requestAnimationFrame(() => ctx.focusTree());
			ctx.incrementRenameToken();
			ctx.setRenamePath(oldPath);
			ctx.ensureSingleSelection(oldPath);
		} finally {
			ctx.setRenameInFlight(false);
		}
	}

	/**
	 * Common post-rename operations: refresh tree, update selection
	 */
	async function finalizeRename(
		oldPath: string,
		parentPath: string | null,
		result: { success: boolean; new_path?: string; newName?: string; message?: string },
		isDirectory: boolean
	): Promise<void> {
		const currentPath = ctx.getCurrentPath();
		const refreshTarget = parentPath || currentPath || oldPath;
		const separator = oldPath.includes('\\') ? '\\' : '/';
		const getNameFromPath = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || '';

		console.log('[Rename] 🔄 finalizeRename START:', {
			oldPath,
			parentPath,
			currentPath,
			refreshTarget,
			newPath: result.new_path,
			newName: result.newName
		});

		ctx.setRenamePath(null);
		// 🔍 SEARCH: "clear rename flag commit" - Allow session saves after rename commit
		if (typeof window !== 'undefined') {
			(window as any).__FILESUP_RENAMING__ = false;
		}

		try {
			suppressWatcherRefresh([oldPath, refreshTarget || oldPath], 5000);
			if (refreshTarget) {
				console.log('[Rename] 🔄 Calling refreshChildrenForPath:', refreshTarget);
				await ctx.refreshChildrenForPath(refreshTarget);
				console.log('[Rename] 🔄 refreshChildrenForPath completed');
			} else {
				console.warn('[Rename] 🔄 No refreshTarget - skipping refresh');
			}
		} catch (refreshErr) {
			console.warn('[Rename] ⚠️ Failed to refresh after rename', refreshErr);
		}

		await tick();

		const newPath =
			result.new_path ||
			(parentPath ? `${parentPath}${separator}${result.newName}` : result.newName);
		const newName = result.newName || (newPath ? getNameFromPath(newPath) : '');
		console.log('[Rename] 🔄 Setting selection to new path:', newPath);

		if (newPath) {
			if (typeof window !== 'undefined') {
				window.dispatchEvent(
					new CustomEvent('filesup:item-renamed', {
						detail: { oldPath, newPath, newName, isDirectory }
					})
				);
			}
		}

		if (newPath) {
			ctx.selection.set(newPath, true);
			await tick();

			const updatedNode = ctx.getNodeFromCache(newPath) ?? null;
			console.log('[Rename] 🔄 Updated node from cache:', {
				found: !!updatedNode,
				path: updatedNode?.item?.path,
				name: updatedNode?.item?.name
			});

			ctx.setSelectedNode(updatedNode);

			if (updatedNode?.item?.is_directory) {
				panelStateActions.setSelectedFolder('P2', updatedNode.item.path, 'folder');
			} else if (updatedNode?.item?.path) {
				panelStateActions.setSelectedFolder('P2', updatedNode.item.path, 'file_parent');
			} else {
				panelStateActions.setSelectedFolder('P2', newPath, isDirectory ? 'folder' : 'file_parent');
			}
		}

		console.log('[Rename] 🔄 finalizeRename COMPLETE');
	}

	return {
		beginInlineRename,
		handleRenameRequest,
		handleRenameCancel,
		handleRenameConflictCancel,
		handleRenameConflictReplace,
		handleRenameCommit
	};
}
