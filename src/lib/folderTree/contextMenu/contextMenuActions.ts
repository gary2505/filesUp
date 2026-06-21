/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * FILE: src/lib/P2/contextMenu/contextMenuActions.ts
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * USED BY:
 *   - src/lib/P2/FolderTreePanel.svelte (handleContextMenuAction dispatcher)
 *
 * PURPOSE:
 *   Extracted context menu action handlers from FolderTreePanel.svelte.
 *   Contains all the business logic for each menu action (copy, cut, paste,
 *   delete, rename, zip, properties, new-folder, new-file, etc.)
 *
 * TRIGGER:
 *   - Called from FolderTreePanel when user selects a context menu item
 *   - Each action handler receives context and dependencies via ActionContext
 *
 * EVENT FLOW:
 *   1. User right-clicks → context menu opens
 *   2. User clicks action → FolderTreePanel.handleContextMenuAction dispatches
 *   3. This module's handler executes the action with provided context
 *   4. Returns result/throws error → FolderTreePanel handles UI feedback
 *
 * FUNCTIONS:
 *   - createContextMenuActionHandler(): Factory that creates action dispatcher
 *   - Action handlers: handleCopy, handleCut, handlePaste, handleRename,
 *     handleDelete, handleZip, handleProperties, handleNewFolder, handleNewFile,
 *     handleRevealInExplorer, handleCopyAsPath, handleOpenWith, etc.
 *
 * REPORT: Extracted context menu action handlers for cleaner FolderTreePanel code.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

import type { ContextTarget } from './ContextMenu.svelte';
import type { ContextHit } from './contextHit';
import type { MenuAction } from './ContextMenu.svelte';
import type { TreeNode } from '$lib/shared/core-types';
import type { ClipboardOrigin } from '$lib/P2/parts/folderTreePanelClipboard';
import type { ViewMode, IconSize } from '$lib/P2/store/view.store';
import { toast } from '$lib/shared/toast';
import { statusBarActions } from '$lib/features/statusbar/statusbar.store';
import { notifyHint } from '$lib/shared/ui/notify';
import { clearClipboard as clearGlobalClipboard } from '$lib/features/clipboard/clipboard.store';
import { invoke } from '@tauri-apps/api/core';
import {
	addBookmark,
	removeBookmark,
	isBookmarked,
	bookmarksStore
} from '$lib/features/bookmarks/bookmarks-store';
import { getOSKey, normalizePinned, pinnedRaw } from '$lib/stores/pinned.store';
import type { PinnedListV1 } from '$lib/shared/core-types';
import * as fileOps from '$lib/P2/parts/fileOperations';
import { parentOf, folderName as extractFolderName } from '$lib/P2/NavigationHistory/pathUtils';
import {
	createNewFolderInstant,
	createNewFileInstant,
	type DirEntry,
	type NewItemCreateResult
} from '$lib/services/NewItemService';
import { alertMissingSelection, handleCreationResult } from '$lib/folderTree/contextMenu/NewFolderCommand';
import { p3Actions } from '$lib/P3/Preview/stores/p3.store';
import { previewWindowsActions } from '$lib/P3/Preview/stores/previewWindows.store';

// ═══════════════════════════════════════════════════════════════════════════════
// Types
// ═══════════════════════════════════════════════════════════════════════════════

export type DeleteOrigin = 'keyboard' | 'context-menu' | 'inline-toolbar';

export interface ViewState {
	mode: ViewMode;
	size: IconSize;
}

export interface ActionContext {
	// Current state
	currentPath: string;
	folderPath: string;
	contextHit: ContextHit | null;
	panelId?: string;

	// Stores (passed as getters to avoid stale closures)
	getSelection: () => Set<string>;
	getClipboardStore: () => { kind: string | null; items: any[] } | null;
	getViewState: () => ViewState;

	// Node cache access
	getNodeFromCache: (path: string) => TreeNode | undefined;
	getFlatVisibleNodes: () => TreeNode[];

	// Actions from parent (clipboard, delete, etc.)
	clipboardActions: {
		handleCopyPaths: (paths: string[] | undefined, origin: ClipboardOrigin) => Promise<boolean>;
		handleCutPaths: (paths: string[] | undefined, origin: ClipboardOrigin) => Promise<boolean>;
		handlePasteAction: (
			target: ContextTarget | null,
			hit: ContextHit | null,
			origin: ClipboardOrigin
		) => Promise<boolean>;
	};
	executeDeleteCommand: (
		target: ContextTarget | null,
		hit: ContextHit | null,
		origin: DeleteOrigin,
		options?: { forceDeleteForever?: boolean }
	) => Promise<boolean>;

	// Navigation
	navigateTo: (path: string, name: string, skipHistory?: boolean) => Promise<void>;

	// UI callbacks
	beginInlineRename: (
		node: TreeNode | null,
		origin: 'context-menu' | 'new-item',
		skipSelection?: boolean
	) => void;
	showPropertiesDialog: (target: ContextTarget | null) => void;
	setViewState: (state: ViewState) => void;
	focusTree: () => void;

	// ZIP dialog
	openZipDialog: (jobId: string, sources: string[], destPath: string) => void;

	// New item creation
	buildDirEntriesFor: (parentPath: string) => DirEntry[];
	finalizeNewItemCreation: (
		parentPath: string,
		result: NewItemCreateResult,
		kind: 'folder' | 'file'
	) => Promise<void>;
}

export interface ActionResult {
	success: boolean;
	closeMenu?: boolean;
	error?: string;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Helper Functions
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Resolve the parent folder for creating new items
 */
export function resolveCreationParent(
	target: ContextTarget | null,
	currentPath: string,
	folderPath: string
): string | null {
	// If right-clicked on specific item, use that as context
	if (target?.path) {
		if (target.isFolder) return target.path;
		return parentOf(target.path);
	}

	// Default: create in current P2 root folder
	if (currentPath) return currentPath;
	if (folderPath) return folderPath;
	return null;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Action Handlers
// ═══════════════════════════════════════════════════════════════════════════════

async function handleCopy(target: ContextTarget | null, ctx: ActionContext): Promise<ActionResult> {
	const copyPaths = Array.from(ctx.getSelection());
	if (copyPaths.length === 0 && target?.path) copyPaths.push(target.path);
	await ctx.clipboardActions.handleCopyPaths(copyPaths, 'context-menu');
	return { success: true, closeMenu: true };
}

async function handleCut(target: ContextTarget | null, ctx: ActionContext): Promise<ActionResult> {
	const cutPaths = Array.from(ctx.getSelection());
	if (cutPaths.length === 0 && target?.path) cutPaths.push(target.path);
	await ctx.clipboardActions.handleCutPaths(cutPaths, 'context-menu');
	return { success: true, closeMenu: true };
}

async function handlePaste(
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	await ctx.clipboardActions.handlePasteAction(target, ctx.contextHit, 'context-menu');
	requestAnimationFrame(() => ctx.focusTree());
	return { success: true, closeMenu: true };
}

async function handleRename(
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	let renamePathCandidate = target?.path ?? null;

	if (!renamePathCandidate) {
		const selectedPaths = Array.from(ctx.getSelection());
		if (selectedPaths.length === 1) {
			renamePathCandidate = selectedPaths[0];
		} else if (selectedPaths.length > 1) {
			toast.warn('Select a single item to rename.');
			return { success: false, closeMenu: true };
		}
	}

	if (!renamePathCandidate) {
		toast.warn('Select an item to rename first.');
		return { success: false, closeMenu: true };
	}

	const renameNode =
		ctx.getNodeFromCache(renamePathCandidate) ||
		ctx.getFlatVisibleNodes().find((n) => n.item.path === renamePathCandidate) ||
		null;

	if (!renameNode) {
		toast.warn('Unable to start rename for this item. Try again.');
		return { success: false, closeMenu: true };
	}

	ctx.beginInlineRename(renameNode, 'context-menu');
	return { success: true, closeMenu: true };
}

async function handleDelete(
	target: ContextTarget | null,
	ctx: ActionContext,
	permanent: boolean = false
): Promise<ActionResult> {
	await ctx.executeDeleteCommand(target, ctx.contextHit, 'context-menu', {
		forceDeleteForever: permanent
	});
	requestAnimationFrame(() => ctx.focusTree());
	return { success: true, closeMenu: true };
}

async function handleOpenInPanel(target: ContextTarget | null): Promise<ActionResult> {
	console.log('[ContextMenu] 🔥 handleOpenInPanel() CALLED with target:', target);

	if (!target) {
		console.log('[ContextMenu] 🔥 handleOpenInPanel() No target, returning false');
		return { success: false, closeMenu: true };
	}

	if (target.isFolder) {
		console.log(
			'[ContextMenu] 🔥 handleOpenInPanel() Target is folder, calling p3Actions.openFolder():',
			target.path
		);
		p3Actions.openFolder(target.path);
		console.log('[ContextMenu] 🔥 handleOpenInPanel() p3Actions.openFolder() completed');
	} else {
		console.log('[ContextMenu] 🔥 handleOpenInPanel() Target is NOT folder, skipping:', {
			isFolder: target.isFolder,
			path: target.path
		});
	}

	console.log('[ContextMenu] 🔥 handleOpenInPanel() Returning success');
	return { success: true, closeMenu: true };
}

async function handleOpenPreview(target: ContextTarget | null): Promise<ActionResult> {
	if (!target?.path) return { success: false, closeMenu: true };
	try {
		p3Actions.openPreview(target.path);
	} catch (err) {
		console.error('[ContextMenu] p3Actions.openPreview() threw error:', err);
	}
	return { success: true, closeMenu: true };
}

// 🔍 SEARCH: "pdf-v1 context menu handler" - explicit legacy PDF viewer action keeps v1 reachable after default tree opens moved to v2.
// CRITICAL for next agent: this menu item must stay on openPreview() so users can force the old PDF viewer even though double-click/Enter now default to v2.
async function handleOpenPdfV1(target: ContextTarget | null): Promise<ActionResult> {
	if (!target?.path) return { success: false, closeMenu: true };
	try {
		p3Actions.openPreview(target.path);
	} catch (err) {
		console.error('[ContextMenu] legacy PDF viewer action threw error:', err);
	}
	return { success: true, closeMenu: true };
}

/**
 * Open file preview in a floating MDI-style window
 */
async function handlePreviewInWindow(target: ContextTarget | null): Promise<ActionResult> {
	console.log('[ContextMenu] handlePreviewInWindow called with target:', target);

	if (!target?.path) {
		console.warn('[ContextMenu] handlePreviewInWindow: No target path, returning early');
		return { success: false, closeMenu: true };
	}

	// Don't preview folders in floating window
	if (target.isFolder) {
		toast.info('Preview in window is only available for files');
		return { success: false, closeMenu: true };
	}

	console.log('[ContextMenu] Opening preview window for:', target.path);

	try {
		previewWindowsActions.open(target.path);
		console.log('[ContextMenu] previewWindowsActions.open() called successfully');
	} catch (err) {
		console.error('[ContextMenu] previewWindowsActions.open() threw error:', err);
		notifyHint({ messageKey: 'preview.open_failed' });
	}

	return { success: true, closeMenu: true };
}

async function handleOpenInWindow(target: ContextTarget | null): Promise<ActionResult> {
	if (!target) return { success: false, closeMenu: true };
	console.log('[ContextMenu] Open in new window:', target.path);
	toast.info('New window feature coming soon');
	return { success: true, closeMenu: true };
}

async function handleOpenWith(target: ContextTarget | null): Promise<ActionResult> {
	if (!target) return { success: false, closeMenu: true };
	try {
		await fileOps.revealInOS(target.path);
		toast.success('Opened with default application');
		return { success: true, closeMenu: true };
	} catch (err: any) {
		console.error('[ContextMenu] Open with error:', err);
		notifyHint({ messageKey: 'file.open_failed' });
		return { success: false, closeMenu: true, error: err.message };
	}
}

async function handleRevealInExplorer(
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	if (!target) return { success: false, closeMenu: true };

	// Navigate to parent folder in P2, set appropriate view mode
	const parentPath = fileOps.parentOf(target.path);
	const parentName = extractFolderName(parentPath);

	// Determine view mode based on file type
	if (target.isFile) {
		const ext = target.path.split('.').pop()?.toLowerCase() || '';
		const imageExts = [
			'jpg',
			'jpeg',
			'png',
			'gif',
			'webp',
			'bmp',
			'svg',
			'ico',
			'tiff',
			'tif',
			'avif'
		];
		const videoExts = ['mp4', 'webm', 'ogg', 'mov', 'avi', 'mkv', 'flv', 'wmv', 'm4v'];

		const currentViewState = ctx.getViewState();
		if (imageExts.includes(ext) || videoExts.includes(ext)) {
			ctx.setViewState({ ...currentViewState, mode: 'grid' });
		} else {
			ctx.setViewState({ ...currentViewState, mode: 'details' });
		}
	}

	// Navigate to parent folder
	await ctx.navigateTo(parentPath, parentName, false);

	const viewMode = ctx.getViewState().mode;
	toast.success(`Revealed in ${viewMode} view`);
	return { success: true, closeMenu: true };
}

async function handleZip(target: ContextTarget | null, ctx: ActionContext): Promise<ActionResult> {
	if (!target) return { success: false, closeMenu: true };

	const selectedForZip = Array.from(ctx.getSelection());
	const sources = selectedForZip.length > 0 ? selectedForZip : [target.path];
	const destZip = fileOps.getAutoZipName(sources[0]);

	console.log('[ContextMenu] ZIP action:', { sources, destZip });

	// Generate job ID and open dialog
	const jobId = crypto.randomUUID();
	ctx.openZipDialog(jobId, sources, destZip);

	console.log('[ContextMenu] ZIP dialog opened:', { jobId });
	return { success: true, closeMenu: true };
}

async function handleSelectForCompare(target: ContextTarget | null): Promise<ActionResult> {
	if (!target) return { success: false, closeMenu: true };
	console.log('[ContextMenu] Select for compare:', target.path);
	toast.info('Compare feature coming soon');
	return { success: true, closeMenu: true };
}

async function handleCopyAsPath(target: ContextTarget | null): Promise<ActionResult> {
	if (!target) return { success: false, closeMenu: true };
	await navigator.clipboard.writeText(target.path);
	statusBarActions.setMessage('Path copied to clipboard', 'success', 3000);
	return { success: true, closeMenu: true };
}

async function handleProperties(
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	ctx.showPropertiesDialog(target);
	return { success: true, closeMenu: true };
}

async function handleBookmark(target: ContextTarget | null): Promise<ActionResult> {
	if (!target?.path) return { success: false, closeMenu: true };

	// 🔍 SEARCH: "context menu bookmark toggle"
	// CRITICAL for next agent: shared context-menu bookmark action toggles existing entries so P2/P3 stay consistent with inline toolbar behavior.
	if (isBookmarked(target.path)) {
		const existing = bookmarksStore.findByPath(target.path);
		if (existing) removeBookmark(existing.id);
	} else {
		addBookmark({
			path: target.path,
			name: extractFolderName(target.path),
			isDir: !!target.isFolder
		});
	}

	return { success: true, closeMenu: true };
}

function normalizeSidebarPinnedPath(path: string): string {
	return path.replace(/\//g, '\\').replace(/\\+$/g, '').toLowerCase();
}

async function handleSidebarPin(target: ContextTarget | null): Promise<ActionResult> {
	if (!target?.path) return { success: false, closeMenu: true };

	try {
		const osKey = getOSKey();
		const pinnedList = await invoke<PinnedListV1>('load_pinned_list', { osKey });
		const items = pinnedList?.items ? [...pinnedList.items] : [];
		const targetKey = normalizeSidebarPinnedPath(target.path);
		const existingIndex = items.findIndex(
			(item) => normalizeSidebarPinnedPath(item.path) === targetKey
		);

		// 🔍 SEARCH: "shared sidebar pin toggle"
		// CRITICAL for next agent: save_pinned_list requires isWindows from the frontend invoke payload or Tauri rejects the call.
		if (existingIndex >= 0) {
			if (items[existingIndex].locked) {
				toast.warn('Pinned item is locked and cannot be removed');
				return { success: false, closeMenu: true };
			}
			items.splice(existingIndex, 1);
		} else {
			items.push({
				id: `pin-${Date.now()}`,
				name: extractFolderName(target.path),
				path: target.path,
				icon: target.isFolder ? 'folder' : 'documents',
				locked: false,
				checked: true
			});
		}

		const updatedList: PinnedListV1 = {
			version: pinnedList?.version ?? 1,
			items
		};

		await invoke<void>('save_pinned_list', {
			osKey,
			list: updatedList,
			isWindows: osKey === 'windows'
		});

		pinnedRaw.set(normalizePinned(updatedList.items));
		return { success: true, closeMenu: true };
	} catch (error) {
		console.error('[ContextMenuActions] Sidebar pin toggle failed', error);
		toast.error('Failed to update pinned items');
		return { success: false, closeMenu: true };
	}
}

async function handleNewFolder(
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	const parentFolder = resolveCreationParent(target, ctx.currentPath, ctx.folderPath);
	if (!parentFolder) {
		alertMissingSelection();
		return { success: false, closeMenu: true };
	}

	const entries = ctx.buildDirEntriesFor(parentFolder);
	const creation = await createNewFolderInstant(parentFolder, entries);
	const result = handleCreationResult(creation, 'folder');
	if (!result) return { success: false, closeMenu: true };

	await ctx.finalizeNewItemCreation(parentFolder, result, 'folder');
	return { success: true, closeMenu: true };
}

async function handleNewFile(
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	const parentFolder = resolveCreationParent(target, ctx.currentPath, ctx.folderPath);
	if (!parentFolder) {
		alertMissingSelection();
		return { success: false, closeMenu: true };
	}

	const entries = ctx.buildDirEntriesFor(parentFolder);
	const creation = await createNewFileInstant(parentFolder, entries);
	const result = handleCreationResult(creation, 'file');
	if (!result) return { success: false, closeMenu: true };

	await ctx.finalizeNewItemCreation(parentFolder, result, 'file');
	return { success: true, closeMenu: true };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Tree Actions
// ═══════════════════════════════════════════════════════════════════════════════

async function handleRefresh(ctx: ActionContext): Promise<ActionResult> {
	// Dispatch refresh event for the current folder
	if (typeof window !== 'undefined') {
		// Invalidate cache for current path
		const { dirCache } = await import('$lib/folderTree/cache/dirCache');
		if (ctx.currentPath) {
			dirCache.invalidate(ctx.currentPath);
		}
		if (ctx.folderPath) {
			dirCache.invalidate(ctx.folderPath);
		}

		// Dispatch refresh event (only refresh-folders, not refresh-required to avoid double refresh)
		window.dispatchEvent(
			new CustomEvent('filesup:refresh-folders', {
				detail: { folders: [ctx.currentPath || ctx.folderPath].filter(Boolean) }
			})
		);
	}
	return { success: true, closeMenu: true };
}

async function handleCollapseAll(ctx: ActionContext): Promise<ActionResult> {
	// Dispatch collapse-all event
	if (typeof window !== 'undefined') {
		window.dispatchEvent(new CustomEvent('filesup:collapse-all', { detail: { panelId: ctx.panelId } }));
	}
	return { success: true, closeMenu: true };
}

async function handleSmartExpand(
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	// Get the target path or current folder
	const expandPath = target?.path || ctx.currentPath || ctx.folderPath;
	if (!expandPath) {
		notifyHint({ messageKey: 'folder.expand_none' });
		return { success: false, closeMenu: true };
	}

	// Dispatch smart-expand event with the target path
	if (typeof window !== 'undefined') {
		window.dispatchEvent(
			new CustomEvent('filesup:smart-expand', {
				detail: { path: expandPath, panelId: ctx.panelId }
			})
		);
	}
	return { success: true, closeMenu: true };
}

async function handleCancel(ctx: ActionContext): Promise<ActionResult> {
	await clearGlobalClipboard();
	if (typeof window !== 'undefined') {
		window.dispatchEvent(
			new CustomEvent('filesup:clipboard-clear', {
				detail: { source: 'context-menu' }
			})
		);
	}
	requestAnimationFrame(() => ctx.focusTree());
	return { success: true, closeMenu: true };
}

async function handleViewAction(
	action: 'view-grid' | 'view-gallery' | 'view-list' | 'view-details',
	ctx: ActionContext
): Promise<ActionResult> {
	const current = ctx.getViewState();
	const nextMode: ViewMode =
		action === 'view-grid'
			? 'grid'
			: action === 'view-gallery'
				? 'gallery'
				: action === 'view-details'
					? 'details'
					: 'list';
	ctx.setViewState({ ...current, mode: nextMode });
	return { success: true, closeMenu: true };
}

async function handleSizeAction(
	action: 'size-xl' | 'size-l' | 'size-m' | 'size-s',
	ctx: ActionContext
): Promise<ActionResult> {
	const current = ctx.getViewState();
	const nextSize: IconSize =
		action === 'size-xl'
			? 'xlarge'
			: action === 'size-l'
				? 'large'
				: action === 'size-m'
					? 'medium'
					: 'small';
	ctx.setViewState({ ...current, size: nextSize });
	return { success: true, closeMenu: true };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Main Action Dispatcher
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Execute a context menu action
 * @returns ActionResult with success status and whether to close menu
 */
export async function executeContextMenuAction(
	action: MenuAction | 'cancel',
	target: ContextTarget | null,
	ctx: ActionContext
): Promise<ActionResult> {
	// console.log('[ContextMenuActions] 🎯 Executing action:', {
	//   action,
	//   targetPath: target?.path ?? null,
	//   hitZone: ctx.contextHit?.zone,
	// });

	try {
		switch (action) {
			// Clipboard Operations
			case 'copy':
				return await handleCopy(target, ctx);
			case 'cut':
				return await handleCut(target, ctx);
			case 'paste':
				return await handlePaste(target, ctx);

			// File Management
			case 'rename':
				return await handleRename(target, ctx);
			case 'delete':
				return await handleDelete(target, ctx, false);
			case 'delete-permanent':
				return await handleDelete(target, ctx, true);

			// Navigation
			case 'open-in-panel':
				console.log(
					'[ContextMenuActions] 🔥 executeContextMenuAction: open-in-panel action triggered'
				);
				return await handleOpenInPanel(target);
			case 'open-preview':
				return await handleOpenPreview(target);
			case 'open-pdf-v1':
				return await handleOpenPdfV1(target);
			case 'preview-in-window':
				return await handlePreviewInWindow(target);
			case 'open-in-window':
				return await handleOpenInWindow(target);
			case 'open-with':
				return await handleOpenWith(target);
			case 'reveal-in-explorer':
				return await handleRevealInExplorer(target, ctx);

			// Utilities
			case 'zip':
				return await handleZip(target, ctx);
			case 'select-for-compare':
				return await handleSelectForCompare(target);
			case 'copy-as-path':
				return await handleCopyAsPath(target);
			case 'bookmark':
				return await handleBookmark(target);
			case 'add-to-pinned':
				return await handleSidebarPin(target);
			case 'properties':
				return await handleProperties(target, ctx);

			// Create New
			case 'new-folder':
				return await handleNewFolder(target, ctx);
			case 'new-file':
				return await handleNewFile(target, ctx);

			// Tree Actions
			case 'refresh':
				return await handleRefresh(ctx);
			case 'collapse-all':
				return await handleCollapseAll(ctx);
			case 'smart-expand':
				return await handleSmartExpand(target, ctx);

			// Cancel clipboard
			case 'cancel':
				return await handleCancel(ctx);

			// View modes
			case 'view-grid':
			case 'view-gallery':
			case 'view-list':
			case 'view-details':
				return await handleViewAction(action, ctx);

			// Icon sizes
			case 'size-xl':
			case 'size-l':
			case 'size-m':
			case 'size-s':
				return await handleSizeAction(action, ctx);

			default:
				console.warn('[ContextMenuActions] Unhandled action:', action);
				return { success: false, closeMenu: true };
		}
	} catch (err: any) {
		console.error('[ContextMenuActions] Action error:', err);
		notifyHint({ messageKey: 'common.action_failed' });
		return { success: false, closeMenu: true, error: err.message };
	}
}
