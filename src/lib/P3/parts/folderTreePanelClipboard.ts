/**
 * Folder tree clipboard helper.
 * Used by: src/lib/P2/FolderTreePanel.svelte
 * Purpose: Encapsulate copy/cut/paste workflows for the folder tree while coordinating UI feedback.
 * Trigger: Invoked from context menu and keyboard shortcuts when clipboard actions fire.
 * Event Flow: Gather selection → resolve paste target → run clipboard service → refresh tree + surface toasts.
 * List of functions: createClipboardActions, invokeConflictProbe, suggestKeepBothName.
 */
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import { notifyHint } from '$lib/shared/ui/notify';
import { recordPasteMetric } from '$lib/stores/operation-time-store';
import { parentOf } from '../NavigationHistory/pathUtils';
import { normalizePathSafe } from '$lib/P2/utils/breadcrumbPath';
import { resolvePasteTarget } from '$lib/folderTree/contextMenu/contextHit';
import { showFolderBadge } from './folderBadges';
import * as clipboard from '$lib/features/clipboard/clipboard';
import {
	setClipboard as setGlobalClipboard,
	getClipboard as getGlobalClipboard
} from '$lib/features/clipboard/clipboard.store';
import type { ClipItem, CollisionPolicy } from '$lib/features/clipboard/clipboard';
// 🔧 Use P2's conflict service - SingleConflictDialog in App.svelte subscribes to P2's store
import { openConflictDialog, type ConflictFacts } from '$lib/folderTree/contextMenu/conflictService';
import * as fileOps from './fileOperations';
import { iconService } from '$lib/services/IconService';
import { showMessageToast, type MessageMediaPayload } from '$lib/features/toast/toast-center-store';
import { toast } from '$lib/shared/toast';
import { showSameFolderMoveMessage, showRecursivePasteError } from '$lib/features/clipboard/clipboard-messages';
import type { ContextTarget } from '$lib/folderTree/contextMenu/ContextMenu.svelte';
import type { ContextHit } from '$lib/folderTree/contextMenu/contextHit';
import type { TreeNode, FileItem } from '$lib/shared/core-types';
import { basenameFromPath, normalizeForCompare } from './folderTreePanelPathUtils';
import {
	clearPrimaryInlineToolbarAction,
	recordInlineToolbarAction
} from '$lib/stores/inlineToolbar.store';
import { pasteSnackbar } from './pasteSnackbarStore';
import type { PasteMode } from './pasteSnackbarStore';
import { estimateDeleteSize } from './folderSizeEstimator';
import { appSettings } from '$lib/features/settings/settings-store';
import {
	acquireOperationLock,
	releaseOperationLock,
	isOperationInProgress,
	getOperationMessage
} from './operationLock';
import type { FolderScanProgress } from '$lib/folderTree/properties/folder-scan-service';
import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';
import { showErrorModal } from '$lib/features/ui/ErrorModal.svelte';
import { suppressWatcherRefresh, clearWatcherSuppression } from '$lib/services/fsWatcher';
import { llog } from '$lib/system/logging/llog';
import { dirCache } from '$lib/folderTree/cache/dirCache';
import { getDirectoryContents } from '$lib/shared/fs.wrapped';

export type ClipboardOrigin = 'context-menu' | 'keyboard' | 'inline-toolbar' | 'clipboard-menu';

/**
 * Resolve item kinds ('folder' | 'file') and sizes from dirCache when getNodeFromCache misses.
 * Groups paths by parent, checks cache first, fetches on miss.
 */
async function resolveKindsAndSizesFromDirCache(
	paths: string[],
	getNodeFromCache: (path: string) => TreeNode | undefined
): Promise<{ kinds: Map<string, string>; sizes: Map<string, number> }> {
	const kinds = new Map<string, string>();
	const sizes = new Map<string, number>();

	// Group paths that need dirCache lookup by parent directory
	const needLookup: string[] = [];
	for (const p of paths) {
		const node = getNodeFromCache(p);
		const nodeKind = (node?.item as any)?.kind as string | undefined;
		const nodeIsDir = node?.item?.is_directory;
		const resolved = nodeKind || (nodeIsDir ? 'folder' : undefined);
		if (resolved) {
			kinds.set(p, resolved);
			if (node?.item?.size && node.item.size > 0) sizes.set(p, node.item.size);
		} else {
			needLookup.push(p);
		}
	}

	if (needLookup.length === 0) return { kinds, sizes };

	// Group by parent
	const byParent = new Map<string, string[]>();
	for (const p of needLookup) {
		const lastSep = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
		if (lastSep === -1) continue;
		let parent = p.substring(0, lastSep);
		if (parent.length === 2 && parent.charAt(1) === ':') parent += '\\';
		if (!byParent.has(parent)) byParent.set(parent, []);
		byParent.get(parent)!.push(p);
	}

	for (const [parentPath, childPaths] of byParent) {
		let items = dirCache.get(parentPath);
		if (!items) {
			try {
				items = await getDirectoryContents(parentPath);
				dirCache.set(parentPath, items);
			} catch {
				continue;
			}
		}
		for (const filePath of childPaths) {
			const item = items.find((i: any) => i.path === filePath);
			if (!item) continue;
			const isFolder = item.kind === 'folder' || item.kind === 'Folder' || !!item.is_directory;
			kinds.set(filePath, isFolder ? 'folder' : 'file');
			if (item.size && item.size > 0) sizes.set(filePath, item.size);
		}
	}

	return { kinds, sizes };
}

// Disk space info from Rust backend
interface DiskSpaceInfo {
	free_bytes: number;
	total_bytes: number;
	mount_point: string;
}

/**
 * Check if target disk has enough free space for paste operation
 * @returns null if space is sufficient, or an object with space info if insufficient
 */
async function checkDiskSpace(
	targetDir: string,
	requiredBytes: number
): Promise<{ freeBytes: number; requiredBytes: number; mountPoint: string } | null> {
	try {
		const diskInfo = await invoke<DiskSpaceInfo>('get_disk_free_space', { path: targetDir });

		// Add 10% buffer for filesystem overhead
		const requiredWithBuffer = Math.ceil(requiredBytes * 1.1);

		if (diskInfo.free_bytes < requiredWithBuffer) {
			return {
				freeBytes: diskInfo.free_bytes,
				requiredBytes: requiredWithBuffer,
				mountPoint: diskInfo.mount_point
			};
		}
		return null; // Sufficient space
	} catch (err) {
		console.warn('[Paste] Failed to check disk space:', err);
		const { showWarningPasteDiskCheckFailed } = await import('$lib/features/ui/warning-modals');
		showWarningPasteDiskCheckFailed(err, targetDir);
		return null; // Proceed anyway if check fails
	}
}

/**
 * Format bytes to human-readable string (MB/GB)
 */
function formatBytes(bytes: number): string {
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(1)} KB`;
	}
	if (bytes < 1024 * 1024 * 1024) {
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface ClipboardActionsContext {
	getSelectedNode(): TreeNode | null;
	getSelectionPaths(): string[];
	getNodeFromCache(path: string): TreeNode | undefined;
	findNodeByPath(path: string): TreeNode | undefined;
	getCurrentPath(): string;
	refreshChildrenForPath(path: string): Promise<void>;
	refreshCurrentView?: () => Promise<void>;
	/** Navigate to folder path */
	navigateTo?: (path: string, name?: string, force?: boolean) => Promise<void>;
	/** Add items to root without full refresh */
	addItemsToRoot?: (items: FileItem[]) => void;
	/** Remove items from root without full refresh */
	removePathsFromRoot?: (paths: string[]) => void;
	/** Get all visible paths in tree (for flatten logic) */
	getAllVisiblePaths?: () => string[];
	/** Set focused item (for post-paste focus) */
	setFocusedId?: (id: string) => void;
}

/**
 * Flatten selection to disjoint paths.
 * Rules:
 * 1. If folder fully selected (all visible descendants selected) → keep folder path
 * 2. If folder partially selected → don't include folder, children already in selection
 * 3. Never include both parent and child (disjoint)
 */
function flattenSelectionPaths(
	selectedPaths: string[],
	allVisiblePaths: string[],
	getNodeFromCache: (path: string) => TreeNode | undefined
): string[] {
	const result: string[] = [];

	// 🔍 SEARCH: "partial parent check" - detect folders with unselected visible children
	const selectedSet = new Set(selectedPaths.map((p) => p.toLowerCase()));

	// Sort by path length ASCENDING (parents before children)
	const sorted = [...selectedPaths].sort((a, b) => a.length - b.length);

	for (const path of sorted) {
		const pathLower = path.toLowerCase();

		// Skip if already covered by an ancestor we included
		const coveredByAncestor = result.some((already) => {
			const alreadyLower = already.toLowerCase();
			return (
				pathLower.startsWith(alreadyLower + '\\') ||
				pathLower.startsWith(alreadyLower + '/')
			);
		});
		if (coveredByAncestor) continue;

		// 🔍 SEARCH: "clipboard explicit descendants" - if a selected folder also has
		// explicitly selected descendants, prefer descendants and do not collapse back to root.
		// CRITICAL for next agent: copy/cut must mirror status-bar effective selection or clipboard
		// can store one huge ancestor folder even after a large child was unchecked.
		const hasSelectedDescendant = selectedPaths.some((otherPath) => {
			if (otherPath === path) return false;
			const otherLower = otherPath.toLowerCase();
			return (
				otherLower.startsWith(pathLower + '\\') ||
				otherLower.startsWith(pathLower + '/')
			);
		});
		if (hasSelectedDescendant) continue;

		// CRITICAL for next agent: if this folder has visible direct children that are NOT
		// selected, it is partially selected — skip it and let the selected children be
		// added individually. This ensures size/disk-space check reflects actual selection.
		const node = getNodeFromCache(path);
		const isDir = node?.item?.is_directory ?? false;
		if (isDir && allVisiblePaths.length > 0) {
			const hasUnselectedVisibleDescendant = allVisiblePaths.some((visible) => {
				const visLower = visible.toLowerCase();
				if (!visLower.startsWith(pathLower + '\\') && !visLower.startsWith(pathLower + '/')) return false;
				return !selectedSet.has(visLower);
			});
			if (hasUnselectedVisibleDescendant) continue; // partial parent — skip, children added below
		}

		result.push(path);
	}

	return result;
}

// 🔍 SEARCH: "cross panel move path normalize" - cut/paste cleanup must compare source folders
// using the same casing/slash rules as panel currentPath, or the source panel misses the event.
function normalizeMoveCleanupPath(path: string): string {
	return path.replace(/\//g, '\\').replace(/[\\/]+$/, '').toLowerCase();
}

export function createClipboardActions(context: ClipboardActionsContext) {
	async function handleCopyPaths(
		paths: string[] | undefined,
		origin: ClipboardOrigin
	): Promise<boolean> {
		// ✅ Allow native browser copy if user has text selected
		const selection = window.getSelection();
		if (selection && selection.toString().length > 0) {
			return false; // Let browser handle text copy
		}

		const list = Array.isArray(paths) ? paths : paths ? [paths] : [];
		// ✅ Filter out partition markers (prefixed with "-") - they're metadata, not real paths
		const uniquePaths = Array.from(new Set(list.filter((p) => Boolean(p) && !p.startsWith('-'))));
		if (uniquePaths.length === 0) {
			console.warn('[P3] Copy aborted (no paths)', { origin });
			const { showWarningPasteCopyNoSelection } = await import('$lib/features/ui/warning-modals');
			showWarningPasteCopyNoSelection();
			return false;
		}

		// 🔥 Flatten selection: don't copy parent if children are partial
		const allVisible = context.getAllVisiblePaths?.() ?? [];
		const flattenedPaths =
			allVisible.length > 0
				? flattenSelectionPaths(uniquePaths, allVisible, context.getNodeFromCache)
				: uniquePaths;

		console.log('[P3] Copy flatten:', {
			original: uniquePaths.length,
			flattened: flattenedPaths.length,
			removed: uniquePaths.length - flattenedPaths.length
		});

		// 🔥 Gather sizes + kinds from nodes (with dirCache fallback for cache misses)
		const sizes = new Map<string, number>();
		const { kinds, sizes: dirCacheSizes } = await resolveKindsAndSizesFromDirCache(flattenedPaths, context.getNodeFromCache);
		for (const [p, s] of dirCacheSizes) sizes.set(p, s);
		for (const path of flattenedPaths) {
			const node = context.getNodeFromCache(path);
			const resolvedKind = kinds.get(path);

			if (!sizes.has(path)) {
				let size = node?.item?.size;
				if (!size && resolvedKind === 'folder') {
					const folderStats = getFolderStatsCached(path);
					if (folderStats?.stats?.size_bytes) {
						size = folderStats.stats.size_bytes;
					}
				}
				if (size && size > 0) sizes.set(path, size);
			}
		}

		await setGlobalClipboard('Copy', flattenedPaths, 'P3', sizes, kinds);
		recordInlineToolbarAction('copy');

		return true;
	}

	async function handleCutPaths(
		paths: string[] | undefined,
		origin: ClipboardOrigin
	): Promise<boolean> {
		// ✅ Allow native browser copy if user has text selected
		const selection = window.getSelection();
		if (selection && selection.toString().length > 0) {
			return false; // Let browser handle text copy
		}

		const list = Array.isArray(paths) ? paths : paths ? [paths] : [];
		// ✅ Filter out partition markers (prefixed with "-") - they're metadata, not real paths
		const uniquePaths = Array.from(new Set(list.filter((p) => Boolean(p) && !p.startsWith('-'))));
		if (uniquePaths.length === 0) {
			console.warn('[P3] Cut aborted (no paths)', { origin });
			const { showWarningPasteCutNoSelection } = await import('$lib/features/ui/warning-modals');
			showWarningPasteCutNoSelection();
			return false;
		}

		// 🔥 Flatten selection: don't cut parent if children are partial
		const allVisible = context.getAllVisiblePaths?.() ?? [];
		const flattenedPaths =
			allVisible.length > 0
				? flattenSelectionPaths(uniquePaths, allVisible, context.getNodeFromCache)
				: uniquePaths;

		console.log('[P3] Cut flatten:', {
			original: uniquePaths.length,
			flattened: flattenedPaths.length,
			removed: uniquePaths.length - flattenedPaths.length
		});

		// 🔥 Gather sizes + kinds from nodes (with dirCache fallback for cache misses)
		const sizes = new Map<string, number>();
		const { kinds, sizes: dirCacheSizes } = await resolveKindsAndSizesFromDirCache(flattenedPaths, context.getNodeFromCache);
		for (const [p, s] of dirCacheSizes) sizes.set(p, s);
		for (const path of flattenedPaths) {
			const node = context.getNodeFromCache(path);
			const resolvedKind = kinds.get(path);
			//	`node=${!!node}|resolved=${resolvedKind ?? 'NONE'}|source=${node ? 'cache' : 'dirCache'}`);

			if (!sizes.has(path)) {
				let size = node?.item?.size;
				if (!size && resolvedKind === 'folder') {
					const folderStats = getFolderStatsCached(path);
					if (folderStats?.stats?.size_bytes) {
						size = folderStats.stats.size_bytes;
					}
				}
				if (size && size > 0) sizes.set(path, size);
			}
		}

		await setGlobalClipboard('Cut', flattenedPaths, 'P3', sizes, kinds);
		recordInlineToolbarAction('cut');

		return true;
	}

	function resolveSelectionPasteTarget(): string | null {
		const selectedNode = context.getSelectedNode();
		const selectedPaths = context.getSelectionPaths();

		if (selectedNode?.item) {
			if (selectedNode.item.is_directory) {
				return selectedNode.item.path;
			}
			const parentPath = parentOf(selectedNode.item.path);
			if (parentPath) {
				return parentPath;
			}
		}

		if (selectedPaths.length !== 1) {
			return null;
		}

		const firstPath = selectedPaths[0];
		const node = context.getNodeFromCache(firstPath);
		if (!node?.item?.path) {
			return null;
		}

		if (node.item.is_directory) {
			return node.item.path;
		}

		const parentPath = parentOf(node.item.path);
		return parentPath || null;
	}

	async function handlePasteAction(
		target: ContextTarget | null,
		hit: ContextHit | null,
		origin: ClipboardOrigin
	): Promise<boolean> {
		const clipState = getGlobalClipboard();

		console.log('[P3 Paste] 🚀 handlePasteAction called:', {
			origin,
			hasClipboard: !!clipState?.items?.length,
			clipKind: clipState?.kind,
			itemCount: clipState?.items?.length,
			sourcePanel: clipState?.sourcePanel
		});

		if (!clipState?.items?.length) {
			toast.warn('Nothing to paste. Copy or cut items first.');
			return false;
		}

		// Prevent concurrent operations
		if (isOperationInProgress()) {
			return false;
		}
		if (!acquireOperationLock('paste')) {
			return false;
		}

		const selectionTargetDir = resolveSelectionPasteTarget();

		// Always paste into current folder root (not into selected folder)
		// This prevents trying to paste a folder into itself
		const safeTargetDir = hit
			? resolvePasteTarget(hit, context.getCurrentPath())
			: context.getCurrentPath();

		console.log('[Paste] 📂 Target resolution:', {
			safeTargetDir,
			currentPath: context.getCurrentPath(),
			hasHit: !!hit
		});

		if (!safeTargetDir) {
			releaseOperationLock('paste');
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'clipboard.paste.no_target' });
			return false;
		}

		const normalizedTargetDir = normalizePathSafe(safeTargetDir) ?? safeTargetDir;
		const singleItem = clipState.items.length === 1;
		const rawPath = singleItem ? clipState.items[0]?.path ?? '' : '';
		// 🔍 SEARCH: "originalName extraction" - robust basename: split on \ / and bare drive colon (D:name)
		const originalName = singleItem ? rawPath.split(/[\\/]/).pop()?.replace(/^[A-Za-z]:/, '') || '' : '';

		console.log('[Paste] 📋 Item info:', {
			singleItem,
			originalName,
			itemsLength: clipState.items.length,
			firstItemPath: clipState.items[0]?.path
		});

		// 🚫 RECURSION PREVENTION: Check if any clipboard item is an ancestor of target directory
		const normalizedLower = normalizedTargetDir.toLowerCase().replace(/\//g, '\\').replace(/[\\/]+$/, '');
		for (const item of clipState.items) {
			const itemPathLower = item.path.toLowerCase().replace(/\//g, '\\').replace(/[\\/]+$/, '');
			// Detect pasting folder into itself or its descendants (including exact match)
			if (normalizedLower === itemPathLower || normalizedLower.startsWith(itemPathLower + '\\')) {
				const itemName = item.path.split(/[\\/]/).pop() || 'folder';
				
				// Block recursive copy with error message
				showRecursivePasteError(itemName);
				releaseOperationLock('paste');
				return false;
			}
		}

		let collisionPolicy: CollisionPolicy = 'SmartRename';
		let targetNameOverride: string | undefined;
		let skipPaste = false;
		let skipReason: 'user-cancel' | 'keep-destination' | null = null;

		if (clipState.kind === 'Cut') {
			const targetComparable = normalizeForCompare(normalizedTargetDir);
			const allCutItemsAlreadyHere = clipState.items.every((item) => {
				const parentPath = fileOps.parentOf(item.path);
				if (!parentPath) return false;
				const normalizedParent = normalizeForCompare(parentPath);
				return normalizedParent === targetComparable;
			});

			if (allCutItemsAlreadyHere) {
				releaseOperationLock('paste');
				await showSameFolderMoveMessage(clipState.items, context);
				return false;
			}
		}

		if (singleItem && clipState.kind === 'Copy') {
			const srcPath = clipState.items[0]?.path ?? '';
			if (srcPath) {
				const normalizedSrcParent =
					normalizePathSafe(fileOps.parentOf(srcPath)) ?? fileOps.parentOf(srcPath);
				const sameFolderCopy =
					normalizedSrcParent && normalizedTargetDir && normalizedSrcParent === normalizedTargetDir;

				console.log('[Paste] 🔍 Same-location check:', {
					srcPath,
					srcParent: normalizedSrcParent,
					targetDir: normalizedTargetDir,
					sameFolderCopy,
					singleItem,
					kind: clipState.kind
				});

				try {
					const conflict = await invokeConflictProbe(srcPath, safeTargetDir, originalName);

					console.log('[Paste] 📋 Conflict probe result:', {
						exists: conflict?.exists,
						filename: conflict?.filename,
						sameFolderCopy
					});

					if (conflict?.exists) {
						if (sameFolderCopy) {
							console.log('[Paste] 🎯 Opening same-location dialog');
							// Show "same location" dialog with custom message
							const sameLocationConflict = {
								...conflict,
								title: 'Copying item in the same location',
								message:
									'An item with this name already exists here.\nEnter a new name to keep both copies.',
								inputLabel: 'New name',
								suggestedName: conflict.suggested_name || suggestKeepBothName(conflict.filename),
								showOnlyRename: true // Only show Cancel + "Rename & Paste" buttons
							};

							const decision = await openConflictDialog(sameLocationConflict as any).catch(
								() => null
							);
							console.log('[Paste] ✅ Dialog decision:', decision);
							if (!decision || decision.decision === 'keep_destination') {
								skipPaste = true;
								skipReason = 'user-cancel';
							} else {
								collisionPolicy = 'Skip';
								targetNameOverride =
									decision.name ||
									conflict.suggested_name ||
									suggestKeepBothName(conflict.filename);
							}
						} else {
							const decision = await openConflictDialog(conflict).catch(() => null);
							if (!decision) {
								skipPaste = true;
								skipReason = 'user-cancel';
							} else {
								switch (decision.decision) {
									case 'keep_source':
										collisionPolicy = 'Overwrite';
										break;
									case 'keep_destination':
										skipPaste = true;
										skipReason = 'keep-destination';
										break;
									case 'keep_both':
										collisionPolicy = 'Skip';
										targetNameOverride =
											decision.name ||
											conflict.suggested_name ||
											suggestKeepBothName(conflict.filename);
										break;
									case 'rename':
										collisionPolicy = 'Skip';
										targetNameOverride = decision.name || conflict.filename;
										break;
									default:
										collisionPolicy = 'SmartRename';
										break;
								}
							}
						}
					}
				} catch (probeErr) {
					console.warn('[P2] ⚠️ Conflict probe failed, falling back to auto policy', probeErr);
				}
			}
		}

		if (skipPaste) {
			releaseOperationLock('paste');
			if (skipReason === 'keep-destination') {
				toast.info('Paste skipped. Existing file kept.');
			} else if (skipReason === 'user-cancel') {
				// User cancelled from conflict dialog → keep clipboard
				// 🔥 FIX: Record paste to revert primary to copy/cut (same as successful paste)
				recordInlineToolbarAction('paste');
			}
			return false;
		}

		// 📊 PERF: Track performance metrics (declare outside try for catch block access)
		const perfStart = performance.now();
		const perfMetrics = {
			estimateStart: perfStart,
			estimateEnd: 0,
			scanStart: 0,
			scanEnd: 0,
			pasteStart: 0,
			pasteEnd: 0,
			totalStart: perfStart,
			totalEnd: 0
		};

		// 🔥 FIX: Declare listener cleanup refs outside try for catch access
		let progressUnlistenRef: (() => void) | null = null;
		let backgroundScanUnlistenRef: (() => void) | null = null;
		const cleanupAllListeners = () => {
			if (progressUnlistenRef) {
				progressUnlistenRef();
				progressUnlistenRef = null;
			}
			if (backgroundScanUnlistenRef) {
				backgroundScanUnlistenRef();
				backgroundScanUnlistenRef = null;
			}
		};

		try {
			// 🔍 Estimate paste size/complexity to determine tier and timeout
			const itemCount = clipState.items.length;

			// 🔍 DEBUG: Log clipboard contents
			console.log(`[Paste] 📋 Clipboard contains ${itemCount} top-level items:`);
			clipState.items.forEach((item, idx) => {
				// Prefer clipboard-stored kind, fall back to node cache
				const node = context.getNodeFromCache(item.path);
				const isDir = item.kind === 'folder' || (node?.item as any)?.kind === 'folder';
				console.log(`[Paste]   ${idx + 1}. ${item.path} (${isDir ? 'FOLDER' : 'FILE'}) [clip_kind=${item.kind}, cache_kind=${(node?.item as any)?.kind}, sizeBytes=${item.sizeBytes}]`);
			});

			// ✅ Quick sync check: get sizes from cached nodes (instant for files)
			// Also check folderStatsCache for folder sizes (from Properties dialog)
			// Use item.kind from clipboard state for correct tier detection for cross-panel paste
			let cachedSizeBytes = 0;
			let cachedFileCount = 0;
			let allFilesInCache = true;
			let hasFolders = false;
			let allFolderSizesCached = true; // Track if ALL folder sizes are known

			for (const item of clipState.items) {
				const node = context.getNodeFromCache(item.path);
				// Use clipboard-stored kind first (works for cross-panel paste), fall back to node cache
				const isDirectory: boolean | undefined =
					item.kind ? item.kind === 'folder' :
					(node?.item as any)?.kind ? (node!.item as any).kind === 'folder' :
					node?.item?.is_directory; // legacy fallback for items without kind
				const itemSize = item.sizeBytes ?? node?.item?.size;
				
				// 🔍 DEBUG: Log each item's type detection
				console.log(`[Paste] 🔍 Item check: ${item.path.split(/[\\/]/).pop()} → isDirectory=${isDirectory} (clip_kind=${item.kind}, node_kind=${(node?.item as any)?.kind})`);

				if (isDirectory === false && itemSize !== undefined) {
					// File with known size
					cachedSizeBytes += itemSize;
					cachedFileCount++;
				} else if (isDirectory === true) {
					// Folder - check for cached size
					hasFolders = true;
					// Use clipboard-stored size first, then folderStatsCache
					if (item.sizeBytes && item.sizeBytes > 0) {
						cachedSizeBytes += item.sizeBytes;
						console.log(`[Paste] 📁 Using clipboard folder size: ${item.path} = ${formatBytes(item.sizeBytes)}`);
					} else {
						const folderStats = getFolderStatsCached(item.path);
						if (folderStats?.stats?.size_bytes) {
							cachedSizeBytes += folderStats.stats.size_bytes;
							console.log(`[Paste] 📁 Found cached folder size: ${item.path} = ${formatBytes(folderStats.stats.size_bytes)}`);
						} else {
							allFilesInCache = false; // Folder size unknown
							allFolderSizesCached = false;
						}
					}
				} else {
					allFilesInCache = false; // Type unknown (not in cache or clipboard)
				}
			}

			// 🚀 INSTANT START: Use quick estimate, refine in parallel (no blocking)
			const isTier1Candidate = itemCount <= 50;

			// Initial quick estimate (show snackbar immediately with this)
			let estimatedItems = itemCount;
			let estimatedSizeBytes = cachedSizeBytes;
			let isEstimatedCount = hasFolders; // True if we have folders (needs background scan)

			console.log('[Paste] ⚡ Quick estimate:', {
				items: estimatedItems,
				bytes: estimatedSizeBytes,
				cached: allFilesInCache,
				hasFolders,
				willRefineInBackground: isEstimatedCount
			});

			// Calculate initial tier based on item count AND size
			// Tier 1: ≤50 items AND <1GB → 10s timeout (small/instant operations)
			// Tier 2: ≤3000 items OR ≥1GB → 120s timeout (medium operations)
			// Tier 3: >3000 items OR ≥5GB OR folders → 600s timeout (large operations)
			let tier: 1 | 2 | 3 = 1;
			let timeoutMs = 10_000;
			const GB = 1024 * 1024 * 1024;

			if (hasFolders) {
				tier = 3;
				timeoutMs = 600_000;
				console.log(
					`[Paste] 📁 Folders selected - using tier 3 timeout (${timeoutMs / 1000}s) as conservative default`
				);
			} else if (estimatedItems > 3000 || estimatedSizeBytes > 5 * GB) {
				tier = 3;
				timeoutMs = 600_000;
			} else if (estimatedItems > 50 || estimatedSizeBytes > 1 * GB) {
				tier = 2;
				timeoutMs = 120_000;
			}

			// Extract source folder from first item
			const sourceFolder = clipState.items[0]?.path ? parentOf(clipState.items[0].path) || '' : '';
			
			// 🔍 DEBUG: Log tier decision
			console.log(`[Paste] 🎯 Tier decision: tier=${tier}, timeout=${timeoutMs/1000}s, hasFolders=${hasFolders}, estimatedItems=${estimatedItems}`);

			// 💾 DISK SPACE CHECK: Verify target has enough space before paste (Copy mode only)
			// For Cut/Move on same volume, no extra space needed. For cross-volume move, check space.
			if (
				clipState.kind === 'Copy' ||
				(clipState.kind === 'Cut' &&
					!safeTargetDir.toUpperCase().startsWith(sourceFolder.charAt(0).toUpperCase()))
			) {
				// Only check if we have a size estimate (files or cached folders)
				if (estimatedSizeBytes > 0) {
					const spaceIssue = await checkDiskSpace(safeTargetDir, estimatedSizeBytes);
					if (spaceIssue) {
						releaseOperationLock('paste');
						// Show "Not enough disk space" modal (draggable warning popup)
						showErrorModal({
							title: 'Not enough disk space',
							message: `There isn't enough space on ${spaceIssue.mountPoint} to copy these items.\n\nFree up some space and try again.`,
							details: `Free space: ${formatBytes(spaceIssue.freeBytes)}\nRequired: ${formatBytes(spaceIssue.requiredBytes)}`
						});
						return false;
					}
				}
			}

			// 📊 Log disk space BEFORE paste
			try {
				const diskInfoBefore = await invoke<DiskSpaceInfo>('get_disk_free_space', { path: safeTargetDir });
			} catch (e) {
				// Ignore disk space check errors
			}

			// Check correct setting based on operation mode and tier
			// Tier 2/3 always show, Tier 1 controlled by setting
			const isCopyMode = clipState.kind === 'Copy';
			const settings = get(appSettings);
			const showSnackbar =
				tier === 1
					? isCopyMode
						? settings.showCopyPasteSnackbar
						: settings.showCutPasteSnackbar
					: true; // Tier 2/3 always show
			
			// 🔍 DEBUG: Log snackbar decision
			console.log(`[Paste] 📊 Snackbar decision: showSnackbar=${showSnackbar}, tier=${tier}, isCopyMode=${isCopyMode}`);

			// Issue #1 fix: Store initial item count before progress events can update it
			const initialItemCount = estimatedItems;

			// Store operation ID for cancellation (shared mutable reference)
			const opIdRef = { current: null as string | null };

			// 🚀 INSTANT START: Show snackbar immediately with quick estimate
			if (showSnackbar) {
				pasteSnackbar.begin({
					mode: clipState.kind as PasteMode,
					itemCount: initialItemCount, // ✅ Use initial count (won't change during progress)
					sizeBytes: estimatedSizeBytes,
					sourceFolder: sourceFolder || '',
					targetFolder: safeTargetDir,
					firstName: singleItem ? originalName : undefined, // Show name for single item
					isEstimated: isEstimatedCount, // RULE #3: Tell UI to show "~Y items (estimating...)" if true
					tierOverride: hasFolders ? tier : undefined, // 🔥 FIX: Pass tier explicitly for folder operations
					onCancel: async () => {
						console.log('[Paste] ❌ Cancel button clicked');
						if (opIdRef.current) {
							console.log(`[Paste] 🚨 Cancelling operation: ${opIdRef.current}`);
							try {
								await clipboard.cancelOperation(opIdRef.current);
								pasteSnackbar.cancel('Operation cancelled by user');
							} catch (err) {
								console.error('[Paste] Failed to cancel operation:', err);
							}
						} else {
							console.warn(
								'[Paste] ⚠️ Cancel clicked before operation started - will cancel on start'
							);
							// Mark for cancellation when opId becomes available
							opIdRef.current = 'CANCEL_PENDING';
						}
					},
					onUndo: async () => {
						// Undo will be wired to history service
					}
				});
			}

			// 📊 PARALLEL REFINEMENT: Run detailed estimation in background (non-blocking)
			if (hasFolders && !allFilesInCache) {
				perfMetrics.scanStart = performance.now();
				console.log('[Paste] 🔄 Starting background estimation refinement...');

				// Don't await - let it run in parallel
				estimateDeleteSize(
					{
						paths: clipState.items.map((item) => item.path),
						fileCount: 0,
						folderCount: 0,
						firstFileName: null,
						firstFolderName: null
					},
					{
						getNodeFromCache: context.getNodeFromCache
					}
				)
					.then((sizeInfo) => {
						perfMetrics.scanEnd = performance.now();
						perfMetrics.estimateEnd = performance.now();

						const refinedItems = sizeInfo.totalItems || estimatedItems;
						const refinedSize = sizeInfo.sizeBytes || estimatedSizeBytes;

						console.log('[Paste] ✅ Background estimation complete:', {
							initial: { items: estimatedItems, bytes: estimatedSizeBytes },
							refined: { items: refinedItems, bytes: refinedSize },
							isEstimated: sizeInfo.isEstimated,
							durationMs: Math.round(perfMetrics.scanEnd - perfMetrics.scanStart)
						});

						// Update snackbar with refined estimate if significantly different
						if (showSnackbar && Math.abs(refinedItems - estimatedItems) > estimatedItems * 0.1) {
							console.log(
								`[Paste] 📊 Updating estimate: ${estimatedItems} → ${refinedItems} items`
							);
							pasteSnackbar.updateTotal(refinedItems, sizeInfo.isEstimated);
						}
					})
					.catch((err) => {
						console.warn('[Paste] Background estimation failed:', err);
					});
			}

			// Start parallel background scan to live-update total (if estimated)
			// RULE #5 PROGRESSIVE ESTIMATION: Start immediately, update denominator as scans complete
			const foldersInClip = clipState.items
				.filter((item) => {
					const node = context.getNodeFromCache(item.path);
					return node?.item?.is_directory ?? false;
				})
				.map((item) => item.path);

			// Shared estimate tracking (used by both background scan and paste progress)
			const estimateRef = { current: initialItemCount, isEstimated: isEstimatedCount };

			// 🔥 FIX: Only do recursive scan for single-folder copy. When multiple items selected,
			// user explicitly chose items (may have unchecked subfolders) - just use clipState.items count
			if (
				isEstimatedCount &&
				showSnackbar &&
				foldersInClip.length === 1 &&
				clipState.items.length === 1
			) {
				console.log(
					`🔄 [Clipboard] Starting background scan for single folder: ${foldersInClip[0]}`
				);
				const { startFolderScan, subscribeFolderScan } =
					await import('$lib/folderTree/properties/folder-scan-service');

				// Start scan for each folder
				const scanIds: string[] = [];
				const scanStatus = new Map<string, boolean>(); // Track completion per folder
				for (const folder of foldersInClip) {
					const scanId = await startFolderScan(folder, 'paste_bg_scan'); // Background scan for paste operation
					scanIds.push(scanId);
					scanStatus.set(scanId, false); // Not done yet
				}

				// Subscribe to progress updates with progressive estimation
				let cumulativeScannedItems = 0; // Total from all completed folders
				let completedScans = 0;

				// Subscribe to all scans (single global listener)
				const unsubFns: Array<() => void> = [];
				for (const scanId of scanIds) {
					const unsub = await subscribeFolderScan(scanId, (progress: FolderScanProgress) => {
						if (!scanIds.includes(progress.scan_id)) return;

						// Update total as scan progresses (live denominator update)
						if (progress.done && progress.stats && !scanStatus.get(progress.scan_id)) {
							scanStatus.set(progress.scan_id, true);
							completedScans++;
							const scanTotal = progress.stats.file_count + progress.stats.folder_count;
							cumulativeScannedItems += scanTotal;

							// Progressive estimation: extrapolate remaining folders
							const remainingFolders = foldersInClip.length - completedScans;
							if (remainingFolders > 0) {
								// Estimate: (avgPerCompleted × remainingFolders) + already scanned
								const avgPerFolder = Math.round(cumulativeScannedItems / completedScans);
								const estimatedRemaining = avgPerFolder * remainingFolders;
								estimateRef.current = cumulativeScannedItems + estimatedRemaining;
								estimateRef.isEstimated = true;
								console.log(
									`📊 [Background Scan] Folder ${completedScans}/${foldersInClip.length} done (+${scanTotal}), avg=${avgPerFolder}, estimating +${estimatedRemaining} remaining → ${estimateRef.current} total`
								);
								pasteSnackbar.updateTotal(estimateRef.current, true); // Still estimating
							} else {
								// All folders scanned - use actual count
								estimateRef.current = cumulativeScannedItems;
								estimateRef.isEstimated = false;
								console.log(
									`✅ [Background Scan] All folders scanned! Final accurate total: ${estimateRef.current} items`
								);
								pasteSnackbar.updateTotal(estimateRef.current, false); // Mark as accurate
							}
						}
					});
					unsubFns.push(unsub);
				}

				// 🔥 FIX: Assign to outer ref for cleanup on error
				backgroundScanUnlistenRef = () => {
					unsubFns.forEach((fn) => fn());
				};
			}

			const pasteRequest = targetNameOverride
				? { targetDir: safeTargetDir, collision: collisionPolicy, targetNameOverride }
				: { targetDir: safeTargetDir, collision: collisionPolicy };

			// 🛡️ Suppress watcher BEFORE paste to prevent full tree refresh
			// Watcher fires immediately when Rust creates files, must block beforehand
			// CRITICAL for next agent: also suppress source folders for cross-panel Cut so source
			// panel doesn't receive a watcher full-refresh; targeted removePathsFromRoot handles UI.
			const _suppressPaths: string[] = [safeTargetDir];
			if (clipState.kind === 'Cut' && clipState.sourcePanel && clipState.sourcePanel !== 'P3') {
				for (const _item of clipState.items) {
					const _pi = Math.max(_item.path.lastIndexOf('\\'), _item.path.lastIndexOf('/'));
					if (_pi > 0) _suppressPaths.push(_item.path.slice(0, _pi));
				}
			}
			suppressWatcherRefresh(_suppressPaths);
			console.log('[P3 Paste] 🛡️ Pre-suppressing watcher for paths:', _suppressPaths);

			// Subscribe to progress events *before* starting the operation
			const { listen } = await import('@tauri-apps/api/event');
			// Will be filled once we know which op_id belongs to this paste
			let opId: string | null = null;

			// 🔥 FIX: Use outer refs, cleanup helper updates them
			const cleanupListeners = () => {
				if (progressUnlistenRef) {
					progressUnlistenRef();
					progressUnlistenRef = null;
				}
				if (backgroundScanUnlistenRef) {
					backgroundScanUnlistenRef();
					backgroundScanUnlistenRef = null;
				}
			};

			// 1️⃣ Subscribe to fu:ops:progress BEFORE starting paste
			progressUnlistenRef = await listen<clipboard.ProgressEvent>('fu:ops:progress', (event) => {
				const progress = event.payload;
				if (!progress) return;

				// Lazy-bind opId on first event if not set yet.
				// We only allow one active paste at a time, so this is safe.
				if (!opId) {
					opId = progress.op_id;
				}

				// Ignore events from other operations
				if (progress.op_id !== opId) return;

				if (progress.phase === 'scan') {
					// Start progress at 0%
					if (showSnackbar) {
						pasteSnackbar.updateProgress(0, 0, progress.total);
						// RULE #4: If backend reports actual total, update estimate
						if (isEstimatedCount && progress.total > initialItemCount) {
							estimateRef.current = progress.total;
							estimateRef.isEstimated = false;
							pasteSnackbar.updateTotal(progress.total, false); // Mark as accurate now
						}
					}
				} else if (progress.phase === 'copy' || progress.phase === 'move') {
					const percent =
						progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
					if (showSnackbar) {
						pasteSnackbar.updateProgress(percent, progress.current, progress.total);

						// RULE #5 DOUBLING: If progress exceeds 90% of estimate while still estimating, double it
						if (estimateRef.isEstimated && progress.current > estimateRef.current * 0.9) {
							const newEstimate = estimateRef.current * 2;
							estimateRef.current = newEstimate;
							console.log(
								`📈 [Paste] Progress (${progress.current}) exceeded estimate, doubling: ${estimateRef.current / 2} → ${newEstimate}`
							);
							pasteSnackbar.updateTotal(newEstimate, true); // Still estimated
						}

						// RULE #4: Update total if backend reports different count
						if (progress.total !== initialItemCount) {
							estimateRef.current = progress.total;
							estimateRef.isEstimated = false;
							pasteSnackbar.updateTotal(progress.total, false); // Switch to "X of Y" (accurate)
						}
					}
				}
			});

			// 2️⃣ Start backend operation AFTER listener is live
			perfMetrics.pasteStart = performance.now();
			const [returnedOpId, waitPromise] = await clipboard.pasteAndWait(pasteRequest, timeoutMs);

			// Store operation ID for cancellation - check if cancel was pending
			if (opIdRef.current === 'CANCEL_PENDING') {
				console.log(
					`[Paste] ⚠️ Cancel was clicked before operation started - cancelling now: ${returnedOpId}`
				);
				opIdRef.current = returnedOpId;
				try {
					await clipboard.cancelOperation(returnedOpId);
					// 🔥 FIX: Await waitPromise to ensure timeout is cleared
					await waitPromise.catch(() => {}); // Ignore errors, we're cancelling anyway
					pasteSnackbar.cancel('Operation cancelled by user');
					cleanupListeners();
					releaseOperationLock('paste');
					return false;
				} catch (err) {
					console.error('[Paste] Failed to cancel early operation:', err);
					// 🔥 FIX: Still await waitPromise even on error
					await waitPromise.catch(() => {});
					cleanupListeners();
					releaseOperationLock('paste');
					return false;
				}
			} else {
				opIdRef.current = returnedOpId;
				console.log(`[Paste] 🆔 Operation started with ID: ${opIdRef.current}`);
			}

			// If no progress event arrived yet, bind opId from return value
			if (!opId) {
				opId = returnedOpId;
			}

			try {
				await waitPromise;
				perfMetrics.pasteEnd = performance.now();
			} finally {
				cleanupListeners();
			}

			perfMetrics.totalEnd = performance.now();
			const elapsed = perfMetrics.totalEnd - perfMetrics.totalStart;
			const elapsedSec = Math.round(elapsed / 1000);

			// 📊 PERF: Log detailed performance breakdown (matching DeleteWorkflow format)
			const backendTime = perfMetrics.pasteEnd - perfMetrics.pasteStart;
			const estimationTime =
				perfMetrics.estimateEnd > 0 ? perfMetrics.estimateEnd - perfMetrics.estimateStart : 0;
			const scanTime = perfMetrics.scanEnd > 0 ? perfMetrics.scanEnd - perfMetrics.scanStart : 0;
			const otherTime = elapsed - backendTime;
			const opType = clipState.kind === 'Copy' ? 'Copy' : 'Move';
			const sizeGB = (estimatedSizeBytes / (1024 * 1024 * 1024)).toFixed(2);
			const sizeMB = estimatedSizeBytes / (1024 * 1024);
			const itemsStr = estimatedItems.toLocaleString();

			// Format start time as HH:MM:SS
			const startDate = new Date(perfMetrics.totalStart + performance.timeOrigin);
			const startTimeStr = startDate.toLocaleTimeString('en-US', { hour12: false });

			// Calculate throughput
			const throughputMBps = backendTime > 0 ? (sizeMB / (backendTime / 1000)).toFixed(1) : '0';
			const throughputItemsPs =
				backendTime > 0 ? Math.round(estimatedItems / (backendTime / 1000)) : 0;

			console.log(`⏱️ [PasteWorkflow] ═══════════════════════════════════════`);
			console.log(
				`⏱️ [PasteWorkflow] Started: ${startTimeStr} | Total: ${elapsed.toFixed(0)}ms (${(elapsed / 1000).toFixed(1)}s) - Tier ${tier} ${opType}`
			);
			console.log(
				`⏱️ [PasteWorkflow]   ├─ Estimation: ${estimationTime.toFixed(0)}ms (${itemsStr} items, ${sizeGB} GB)`
			);
			if (scanTime > 0) {
				console.log(`⏱️ [PasteWorkflow]   ├─ Background scan: ${scanTime.toFixed(0)}ms`);
			}
			console.log(
				`⏱️ [PasteWorkflow]   ├─ Backend ${opType.toLowerCase()}: ${backendTime.toFixed(0)}ms (${(backendTime / 1000).toFixed(1)}s) - REAL ${opType.toLowerCase()} time`
			);
			console.log(
				`⏱️ [PasteWorkflow]   ├─ Throughput: ${throughputMBps} MB/s, ${throughputItemsPs.toLocaleString()} items/s`
			);
			console.log(
				`⏱️ [PasteWorkflow]   └─ Other/UI: ${otherTime.toFixed(0)}ms (conflict dialog, events)`
			);
			console.log(`⏱️ [PasteWorkflow] ═══════════════════════════════════════`);

			// 📊 Record performance metric for future estimates
			recordPasteMetric({
				sizeBytes: estimatedSizeBytes,
				itemCount: estimatedItems,
				durationMs: elapsed,
				tier
			});

			// Mark snackbar as completed
			if (showSnackbar) {
				pasteSnackbar.complete({
					canUndo: clipState.kind === 'Cut', // Only Cut operations can be undone
					durationSec: settings.snackbarDuration || 3
				});
			}

			// ✅ WINDOWS BEHAVIOR:
			// - Cut (move): Clear clipboard after paste (can't move same items twice)
			// - Copy: Keep clipboard so user can paste multiple times
			if (clipState.kind === 'Cut') {
				await clipboard.clearClipboard();
				console.log('[Paste] 🧹 Cut operation complete - clipboard cleared');

				// 🔥 FIX: Remove moved items from source folder UI (avoid full refresh)
				// Extract unique source folders from moved items
				const sourceFolders = new Set<string>();
				for (const item of clipState.items) {
					const parentIdx = Math.max(item.path.lastIndexOf('\\'), item.path.lastIndexOf('/'));
					if (parentIdx > 0) {
						const parentPath = item.path.slice(0, parentIdx);
						sourceFolders.add(normalizeMoveCleanupPath(parentPath));
					}
				}

				// Check if current panel is showing any source folder
				const currentPath = context.getCurrentPath();
				const normalizedCurrent = normalizeMoveCleanupPath(currentPath);
				const isSourceFolder = sourceFolders.has(normalizedCurrent);
				const movedPaths = clipState.items.map((item) => item.path);


				if (isSourceFolder) {
					// Remove moved items from current panel UI (avoid watcher-triggered full refresh)
					if (context.removePathsFromRoot) {
						context.removePathsFromRoot(movedPaths);
						console.log('[Paste] ✅ Removed moved items from source folder UI:', movedPaths);
					}
				}

				// 🔥 FIX: If this was a cross-panel move, emit event to notify source panel
				// This handles: Cut in P2 → Paste in P3 (or vice versa)
				if (clipState.sourcePanel && clipState.sourcePanel !== 'P3') {
					// Emit event with source folders and moved paths
					if (typeof window !== 'undefined') {
						window.dispatchEvent(
							new CustomEvent('filesup:cross-panel-move-cleanup', {
								detail: { sourceFolders: Array.from(sourceFolders), movedPaths, fromPanel: 'P3' }
							})
						);
					}
				}
			} else {
				console.log('[Paste] 📋 Copy operation complete - clipboard kept for multiple pastes');
			}

			// � Log disk space AFTER paste
			try {
				const diskInfoAfter = await invoke<DiskSpaceInfo>('get_disk_free_space', { path: safeTargetDir });
			} catch (e) {
				// Ignore disk space check errors
			}

			// �🔥 FIX: Record paste action to update toolbar (reverts to copy/cut source)
			recordInlineToolbarAction('paste');

			// 🔥 FIX: Force a small delay to ensure store reactivity propagates
			await new Promise((resolve) => setTimeout(resolve, 50));

			showFolderBadge(safeTargetDir, clipState.items.length);

			// 🔥 FIX: Update the tree to show newly pasted items
			try {
				// Normalize both paths to backslashes for comparison
				const normalizeSlashes = (p: string) => p.replace(/\//g, '\\');
				const normalizedTarget = normalizeSlashes(safeTargetDir).toLowerCase();
				const normalizedCurrent = normalizeSlashes(context.getCurrentPath()).toLowerCase();
				const isCurrent = normalizedTarget === normalizedCurrent;

				console.log('[P2 Paste] Refresh check:', {
					safeTargetDir,
					currentPath: context.getCurrentPath(),
					normalizedTarget,
					normalizedCurrent,
					isCurrent
				});

				// Check if this is a partition-aware paste (has partition markers like "-T:\path")
				const hasPartitionMarkers = clipState.items.some((item) => item.path.startsWith('-'));

				// 🔍 SEARCH: "nested structure paste detection"
				// CRITICAL for next agent:
				// Backend multi-item paste now strips the shared ancestor dir, so mixed-parent roots can
				// create nested destination folders even without partition markers. addItemsToRoot is flat-only.
				const needsNestedStructure = (() => {
					const realPaths = clipState.items
						.filter((i) => !i.path.startsWith('-'))
						.map((i) => i.path.replace(/\//g, '\\'));
					if (realPaths.length <= 1) return false;
					let common = realPaths[0].substring(
						0,
						Math.max(realPaths[0].lastIndexOf('\\'), 0)
					);
					for (const p of realPaths) {
						while (
							common.length > 0 &&
							!p.toLowerCase().startsWith(common.toLowerCase() + '\\')
						) {
							common = common.substring(0, Math.max(common.lastIndexOf('\\'), 0));
						}
					}
					if (!common) return true;
					return realPaths.some((p) => {
						const rel = p.substring(common.length + 1);
						return rel.includes('\\');
					});
				})();

				// � FIX: Check if any source item is in the same folder as target (collision will rename)
				const sourceInSameFolder = clipState.items.some((item) => {
					const sourceDir = item.path.substring(0, item.path.lastIndexOf('\\'));
					return normalizeSlashes(sourceDir).toLowerCase() === normalizedTarget;
				});

				// 🚀 Use addItemsToRoot for instant update ONLY for simple flat COPY pastes.
				// 🔍 SEARCH: "cut-paste single-refresh" - Cut skips this path to avoid double render flash.
				// Skip if collision possible (source in same folder) or nested structure is expected.
				/* LLOG-T:P3DBL:start */
				llog('P3', 'PASTE-BRANCH', safeTargetDir, `T:P3DBL isCurrent=${isCurrent} addItemsToRoot=${!!context.addItemsToRoot} partition=${hasPartitionMarkers} sameDir=${sourceInSameFolder} nested=${needsNestedStructure} kind=${clipState.kind}`);
				/* LLOG-T:P3DBL:end */
				if (
					isCurrent &&
					context.addItemsToRoot &&
					!hasPartitionMarkers &&
					!sourceInSameFolder &&
					!needsNestedStructure &&
					clipState.kind !== 'Cut'
				) {
					console.log('[P2 Paste] 🚀 Using addItemsToRoot for instant tree update');

					// Build FileItem objects for newly pasted items
					const now = Date.now();
					const newItems: FileItem[] = clipState.items.map((item) => {
						const itemName = basenameFromPath(item.path);
						const finalName =
							clipState.items.length === 1 && targetNameOverride ? targetNameOverride : itemName;
						const destinationPath = `${safeTargetDir}\\${finalName}`;

						// 🔒 FIX: Use stored type from clipboard, then node lookup, default to FILE (false)
						// This avoids the broken "no dot = folder" heuristic
						const originalNode = context.findNodeByPath(item.path);
						const isFolder =
							// 1) Stored kind from clipboard (most reliable - captured at copy time)
							item.kind === 'folder' ||
							// 2) Node kind lookup (if item still exists in tree - Rust sets kind)
							(originalNode?.item as any)?.kind === 'folder';

						// 🔥 FIX: Use cached sizeBytes from clipboard (captured at copy time)
						// This ensures folders show correct size immediately after paste
						const cachedSize = item.sizeBytes ?? 0;
						const nodeSize = originalNode?.item?.size ?? 0;
						const size = cachedSize > 0 ? cachedSize : nodeSize;

						return {
							path: destinationPath,
							name: finalName,
							kind: (isFolder ? 'folder' : 'file') as 'folder' | 'file',
							is_directory: isFolder,
							size,
							ext: finalName.includes('.') ? finalName.split('.').pop() || '' : '',
							mime: '',
							mtime: now,
							ctime: now,
							modified: new Date().toISOString(),
							id: destinationPath
						};
					});

					context.addItemsToRoot(newItems);

					// 🔥 FIX: Focus first pasted item (blue border)
					if (newItems.length > 0 && context.setFocusedId) {
						const focusPath = newItems[0].path;
						console.log('[P3 Paste] 🎯 Setting focus to pasted item:', focusPath);
						context.setFocusedId(focusPath);
						console.log('[P3 Paste] 🎯 setFocusedId called successfully');
					} else {
						console.log('[P3 Paste] ⚠️ Cannot set focus:', {
							newItemsCount: newItems.length,
							hasSetFocusedId: !!context.setFocusedId
						});
					}

					// 🔥 FIX: Delayed full refresh so folders show correct children/chevrons
					// addItemsToRoot gives instant visual feedback, then refresh corrects folder state
					setTimeout(async () => {
						try {
							/* LLOG-T:P3DBL:start */
							llog('P3', 'PASTE-DELAYED-REFRESH', safeTargetDir, `T:P3DBL 300ms fired hasRefreshCurrentView=${!!context.refreshCurrentView}`);
							/* LLOG-T:P3DBL:end */
							if (context.refreshCurrentView) {
								await context.refreshCurrentView();
							} else if (context.navigateTo) {
								await context.navigateTo(safeTargetDir, undefined, true);
							}
						} catch (e) {
							console.warn('[P3 Paste] Delayed refresh failed:', e);
						}
					}, 300);
				} else if (isCurrent && clipState.kind === 'Cut' && !sourceInSameFolder && !hasPartitionMarkers && !needsNestedStructure) {
					// 🔍 SEARCH: "cut-paste single-refresh" - Cut (move): single clean refresh, no double-render flash.
					if (context.refreshCurrentView) {
						await context.refreshCurrentView();
					} else if (context.navigateTo) {
						await context.navigateTo(safeTargetDir, undefined, true);
					}
				} else if (isCurrent && (hasPartitionMarkers || needsNestedStructure)) {
					// Partition-aware or mixed-parent paste creates nested folders - need full refresh
					console.log('[P2 Paste] 🔄 Partition paste - refreshing current folder via navigateTo');
					// Use navigateTo with force=true to fully reload the current folder
					if (context.navigateTo) {
						await context.navigateTo(safeTargetDir, undefined, true);
					} else if (context.refreshCurrentView) {
						await context.refreshCurrentView();
					}
				} else if (isCurrent && sourceInSameFolder) {
					// 🔥 Same folder paste - collision renamed items, need full refresh
					console.log('[P2 Paste] 🔄 Same folder paste - refreshing to get renamed items');
					if (context.refreshCurrentView) {
						await context.refreshCurrentView();
					} else if (context.navigateTo) {
						await context.navigateTo(safeTargetDir, undefined, true);
					}

					// 🔥 FIX: After refresh, focus the newly created item(s)
					// Use a delay to let the tree update, then find item by expected destination path pattern
					await new Promise((resolve) => setTimeout(resolve, 100));

					// Find the item by destination path pattern (e.g., "C:\folder\Newfolder" or "C:\folder\Newfolder(2)")
					if (clipState.items.length === 1 && context.setFocusedId) {
						const sourceName = basenameFromPath(clipState.items[0].path);
						// Build expected base path (without suffix)
						const expectedBasePath = `${safeTargetDir}\\${sourceName}`;
						const allPaths = context.getAllVisiblePaths?.() ?? [];

						console.log('[P3 Paste] 🔍 Focus search:', {
							sourceName,
							expectedBasePath,
							allPathsCount: allPaths.length,
							allPaths: allPaths.map((p) => basenameFromPath(p))
						});

						// Find paths that match: exact path OR path with (N) suffix before extension
						const matchingPaths = allPaths.filter((p) => {
							const normalizedP = p.toLowerCase();
							const normalizedBase = expectedBasePath.toLowerCase();
							// Exact match or starts with basePath followed by "(" (for "(2)", "(3)", etc.)
							return (
								normalizedP === normalizedBase ||
								normalizedP.startsWith(normalizedBase.replace(/\.[^.\\]+$/, '') + '(')
							);
						});

						// console.log('[P3 Paste] 🔍 Matching paths:', matchingPaths.map(p => basenameFromPath(p)));

						if (matchingPaths.length > 0) {
							// Sort descending to get highest suffix first (e.g., "(2)" before original)
							const sorted = matchingPaths.sort((a, b) => b.localeCompare(a));
							// console.log('[P3 Paste] 🔍 Sorted matches:', sorted.map(p => basenameFromPath(p)));
							context.setFocusedId(sorted[0]);
							// console.log('[P3 Paste] 🎯 Focused renamed item by path:', sorted[0]);
						} else {
							console.log('[P3 Paste] ⚠️ No matching paths found for focus');
						}
					}
				} else if (!isCurrent) {
					// Different folder - refresh it in tree
					console.log('[P2 Paste] 🔄 Using refreshChildrenForPath for:', safeTargetDir);
					await context.refreshChildrenForPath(safeTargetDir);
				}

				// Invalidate folder stats cache for pasted folders
				const { invalidate: invalidateFolderCache } =
					await import('$lib/folderTree/properties/folder-stats-cache');

				// 🔥 FIX: Invalidate DESTINATION paths (newly pasted items), not source items
				// After copy "filesUp" → "filesUp_v178", we need to invalidate the cache for "filesUp_v178"
				// For Cut operations, source paths are moved (so invalidate them too)
				if (clipState.kind === 'Cut') {
					// Cut: invalidate both source (now moved) and destination
					for (const item of clipState.items) {
						invalidateFolderCache(item.path);
					}
				}

				// For all operations: invalidate destination paths
				// Build destination paths from source names + target directory
				for (const item of clipState.items) {
					const itemName = basenameFromPath(item.path);
					// If targetNameOverride is set, the item was renamed
					const finalName =
						clipState.items.length === 1 && targetNameOverride ? targetNameOverride : itemName;
					const destinationPath = `${safeTargetDir}\\${finalName}`;
					invalidateFolderCache(destinationPath);
					// console.log('[Paste] 🗑️ Invalidated destination cache:', destinationPath);
				}

				// Also invalidate target folder to refresh its size
				invalidateFolderCache(safeTargetDir);

				// 🔥 REMOVED: filesup:refresh-folders event - already handled by refreshChildrenForPath above
				// This was causing double refresh

				await tick();
			} catch (refreshErr) {
				console.error('[P3] ❌ Failed to refresh folder after paste', refreshErr);
			}

			// Clear watcher suppression now that paste is complete
			clearWatcherSuppression();
			releaseOperationLock('paste');
			return true;
		} catch (err: any) {
			// 🔥 FIX: Always cleanup listeners on error to prevent memory leaks
			cleanupAllListeners();

			perfMetrics.totalEnd = performance.now();
			const elapsed = perfMetrics.totalEnd - perfMetrics.totalStart;

			console.error('[P2] ❌ Paste failed:', err?.message || String(err));
			console.error(`[Paste] ⏱️ Failed after ${Math.round(elapsed)}ms`, {
				estimationMs: Math.round(perfMetrics.estimateEnd - perfMetrics.estimateStart),
				pasteMs: perfMetrics.pasteEnd
					? Math.round(perfMetrics.pasteEnd - perfMetrics.pasteStart)
					: 'N/A'
			});

			releaseOperationLock('paste');

			// 🔥 FIX: Show user-friendly error and continue - app must remain functional
			const errMsg = err?.message || String(err);
			const isTimeout = /timeout/i.test(errMsg);
			const isDiskSpace = /not enough space|os error 112/i.test(errMsg);
			const isCorruptedFolder = /corrupted|excessive nesting|depth \d+ detected/i.test(errMsg);
			const isClipboardEmpty = /clipboard is empty/i.test(errMsg);

			try {
				if (isDiskSpace) {
					// 💾 Disk space error - show modal only (no toast)
					showErrorModal({
						title: 'Not enough disk space',
						message: 'Not enough free space on the disk. Please clean up the disk and try again.',
						details: errMsg
					});
				} else if (isCorruptedFolder) {
					// 🚨 Corrupted folder error - show modal
					showErrorModal({
						title: 'Corrupted Folder Detected',
						message:
							'The source folder appears to be corrupted with excessive nesting.\n\nThis can happen from previous circular copy-paste operations. The folder cannot be copied.',
						details: errMsg
					});
				} else if (isClipboardEmpty) {
					// 📋 Clipboard empty - show modal
					showErrorModal({
						title: 'Clipboard is Empty',
						message:
							'The clipboard was cleared before the paste operation completed.\n\nPlease copy the items again and try pasting.',
						details: errMsg
					});
				} else if (isTimeout) {
					await clipboard.clearClipboard();
					showErrorModal({
						title: 'Paste Timeout',
						message:
							'The paste operation timed out. It may still be running in the background.\n\nCheck the target folder to see if files were copied.',
						details: errMsg
					});
				} else {
					// Generic error - show modal
					showErrorModal({
						title: 'Paste Operation Failed',
						message: 'An error occurred while pasting the items.\n\nPlease try again.',
						details: errMsg
					});
				}
			} catch (snackbarErr) {
				// Even if snackbar fails, don't crash - just log
				console.error('[Paste] Failed to show error snackbar:', snackbarErr);
			}
			return false;
		}
	}

	async function showCutPasteSameFolderToast(items: ClipItem[]) {
		if (!items?.length) return;
		const firstPath = items[0]?.path ?? '';
		const firstNode = firstPath ? context.findNodeByPath(firstPath) : undefined;
		const rawName = firstNode?.item?.name ?? basenameFromPath(firstPath);
		const firstName = rawName || 'this item';
		const isDir = firstNode?.item?.is_directory ?? false;
		const extraCount = items.length - 1;
		const extraLine =
			extraCount > 0 ? `+${extraCount} more item${extraCount === 1 ? '' : 's'}` : undefined;
		let media: MessageMediaPayload | undefined;

		if (firstPath) {
			try {
				const icon = await iconService.getIconFromPath(firstPath, isDir, {
					size: 48,
					preferThumbnail: !isDir,
					useOSIcons: true
				});
				if (icon?.url) {
					media = {
						kind: icon.type === 'thumbnail' ? 'thumbnail' : 'icon',
						url: icon.url,
						alt: firstName
					};
				}
			} catch (iconError) {
				console.warn('[P2] ⚠️ Failed to load icon for same-folder paste toast', iconError);
			}
		}

		showMessageToast({
			message: 'Nothing to move',
			details:
				items.length === 1
					? `“${firstName}” is already in this folder.`
					: 'Everything you cut is already in this folder.',
			extraLine,
			timeoutMs: 3000,
			media
		});
	}

	return {
		handleCopyPaths,
		handleCutPaths,
		handlePasteAction,
		resolveSelectionPasteTarget
	};
}

async function invokeConflictProbe(
	srcPath: string,
	targetDir: string,
	desiredName: string
): Promise<ConflictFacts | null> {
	try {
		const conflict = await invoke<ConflictFacts>('probe_single_conflict', {
			srcPath,
			targetDir,
			desiredName
		});
		return conflict;
	} catch (error) {
		console.warn('[P2] probe_single_conflict failed', error);
		return null;
	}
}

function suggestKeepBothName(filename: string): string {
	if (!filename) return 'copy';
	return filename.replace(/\.(?=[^.]+$)/, ' (2).') || `${filename} (2)`;
}
