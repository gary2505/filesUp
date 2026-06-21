import type { ContextTarget, MenuAction } from '$lib/folderTree/contextMenu/ContextMenu.svelte';
import type { TreeNode, PinnedListV1 } from '$lib/shared/core-types';
import type { Writable } from 'svelte/store';
import type { StorePinnedItem } from '$lib/stores/pinned.store';
import { notifyHint } from '$lib/shared/ui/notify';
import { statusBarActions } from '$lib/features/statusbar/statusbar.store';
import {
	addBookmark,
	removeBookmark,
	isBookmarked,
	bookmarksStore
} from '$lib/features/bookmarks/bookmarks-store';

export function getTargetName(path: string): string {
	return path.split(/[\\/]/).pop() || path;
}

export function hasExpandedNodesP1(nodes: TreeNode[]): boolean {
	return nodes.some((n) => n.expanded || (n.children?.length ? hasExpandedNodesP1(n.children) : false));
}

export function collapseAllP1(nodes: TreeNode[]): TreeNode[] {
	return nodes.map((n) => ({
		...n,
		expanded: false,
		children: n.children ? collapseAllP1(n.children) : []
	}));
}

export function dispatchSmartExpand(paths: string[]) {
	if (typeof window === 'undefined') return;
	paths.forEach((path) => {
		window.dispatchEvent(
			new CustomEvent('filesup:smart-expand', {
				detail: { path }
			})
		);
	});
}

export function openP1ContextMenu(
	node: TreeNode,
	x: number,
	y: number,
	setTarget: (target: ContextTarget) => void,
	setPosition: (x: number, y: number) => void,
	setVisible: (visible: boolean) => void
) {
	setTarget({
		path: node.item.path,
		isFolder: true,
		isFile: false
	});
	setPosition(x, y);
	setVisible(true);
}

export function createP1PinnedToggler(deps: {
	invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
	getOSKey: () => 'windows' | 'linux' | 'macos';
	normalizePinned: (items: StorePinnedItem[]) => StorePinnedItem[];
	pinnedRaw: Writable<StorePinnedItem[]>;
	toast: { warn: (msg: string) => void; error: (msg: string) => void };
}) {
	function normalizePinnedPath(path: string, osKey: ReturnType<typeof deps.getOSKey>): string {
		const normalized = path.replace(/\//g, '\\');
		const trimmed = normalized.endsWith('\\') ? normalized.slice(0, -1) : normalized;
		return osKey === 'windows' ? trimmed.toLowerCase() : trimmed;
	}

	return async function togglePinnedPath(path: string, name: string) {
		try {
			const osKey = deps.getOSKey();
			const pinnedList = await deps.invoke<PinnedListV1>('load_pinned_list', { osKey });
			const items = pinnedList?.items ? [...pinnedList.items] : [];
			const targetKey = normalizePinnedPath(path, osKey);
			const idx = items.findIndex(
				(item) => normalizePinnedPath(item.path, osKey) === targetKey
			);

			if (idx >= 0) {
				if (items[idx].locked) {
					deps.toast.warn('Pinned item is locked and cannot be removed');
					return;
				}
				items.splice(idx, 1);
			} else {
				items.push({
					id: `pin-${Date.now()}`,
					name,
					path,
					icon: 'folder',
					locked: false,
					checked: true
				});
			}

			const updatedList: PinnedListV1 = {
				version: pinnedList?.version ?? 1,
				items
			};

			// 🔍 SEARCH: "p1 save_pinned_list isWindows"
			// CRITICAL for next agent: P1 toggle must pass isWindows or Tauri rejects save_pinned_list and shows a fake pin failure.
			await deps.invoke<void>('save_pinned_list', {
				osKey,
				list: updatedList,
				isWindows: osKey === 'windows'
			});
			deps.pinnedRaw.set(deps.normalizePinned(updatedList.items as unknown as StorePinnedItem[]));
		} catch (error: any) {
			console.error('[P1] Pin toggle failed:', error);
			deps.toast.error('Failed to update pinned items');
		}
	};
}

export function createP1ContextMenuActionHandler(deps: {
	getSelectionPaths: () => string[];
	getFallbackPath: () => string | null;
	clipboard: {
		handleCopyPaths: (paths: string[] | undefined, origin: string) => Promise<boolean>;
		handleCutPaths: (paths: string[] | undefined, origin: string) => Promise<boolean>;
		pasteAndWait: (req: { targetDir: string }) => Promise<[string, Promise<void>]>;
		clearClipboard: () => Promise<void>;
	};
	deleteActions: {
		executeDeleteCommand: (
			target: ContextTarget | null,
			hit: any,
			origin: 'context-menu' | 'inline-toolbar' | 'keyboard',
			options?: { forceDeleteForever?: boolean }
		) => Promise<boolean>;
	};
	navigateToP2: (path: string, opts?: { source: string }) => void;
	navigateToP3: (path: string, opts?: { source: string }) => void;
	showPropertiesDialog: (path: string) => void;
	getTargetName: (path: string) => string;
	togglePinnedPath: (path: string, name: string) => Promise<void>;
	fileOps: {
		revealInOS: (path: string) => Promise<void>;
		getAutoZipName: (sourcePath: string) => string;
		zipPathsSimple: (sources: string[], destZip: string, includeParent?: boolean) => Promise<void>;
	};
	createNewFolderInstant: (parentPath: string) => Promise<{ success: boolean; path?: string; errorMessage?: string }>;
	refreshNodeChildren: (path: string) => Promise<void>;
	refreshDrives: () => Promise<void>;
	dispatchSmartExpand: (paths: string[]) => void;
	collapseAll: () => void;
	setContextMenuVisible: (visible: boolean) => void;
	toast: { warn: (msg: string) => void; info: (msg: string) => void; success: (msg: string) => void; error: (msg: string) => void };
}) {
	return async function handleContextMenuAction(
		e: CustomEvent<{ action: MenuAction | 'cancel'; target: ContextTarget | null }>
	) {
		const { action, target } = e.detail;
		const selectedPaths = deps.getSelectionPaths();
		const effectivePaths = selectedPaths.length ? selectedPaths : target?.path ? [target.path] : [];
		const fallbackPath = deps.getFallbackPath();

		try {
			switch (action) {
				case 'bookmark':
					if (target?.path) {
						// 🔍 SEARCH: "p1 context menu bookmark toggle"
						// CRITICAL for next agent: P1 context menu bookmark behavior must match inline toolbar toggle semantics.
						if (isBookmarked(target.path)) {
							const existing = bookmarksStore.findByPath(target.path);
							if (existing) removeBookmark(existing.id);
						} else {
							addBookmark({
								path: target.path,
								name: deps.getTargetName(target.path),
								isDir: !!target.isFolder
							});
						}
					}
					break;
				case 'copy':
					await deps.clipboard.handleCopyPaths(effectivePaths, 'P1-context');
					break;
				case 'cut':
					await deps.clipboard.handleCutPaths(effectivePaths, 'P1-context');
					break;
				case 'paste': {
					if (!target?.path) {
						deps.toast.warn('Select a folder to paste into');
						break;
					}
					const [, wait] = await deps.clipboard.pasteAndWait({ targetDir: target.path });
					await wait;
					deps.toast.success('Paste complete');
					break;
				}
				case 'rename':
					deps.toast.info('Rename is not yet available in P1');
					break;
				case 'delete':
					await deps.deleteActions.executeDeleteCommand(target, null, 'context-menu');
					break;
				case 'delete-permanent':
					await deps.deleteActions.executeDeleteCommand(target, null, 'context-menu', {
						forceDeleteForever: true
					});
					break;
				case 'open-in-panel':
					if (target?.path) deps.navigateToP2(target.path, { source: 'context-menu' });
					break;
				case 'open-in-p3':
					if (target?.path) deps.navigateToP3(target.path, { source: 'context-menu' });
					break;
				case 'open-in-window':
					deps.toast.info('Open in window coming soon');
					break;
				case 'reveal-in-explorer':
					if (target?.path) {
						await deps.fileOps.revealInOS(target.path);
					}
					break;
				case 'copy-as-path':
					if (target?.path) {
						await navigator.clipboard.writeText(target.path);
						statusBarActions.setMessage('Path copied to clipboard', 'success', 3000);
					}
					break;
				case 'properties':
					if (target?.path) {
						deps.showPropertiesDialog(target.path);
					} else if (selectedPaths.length) {
						deps.showPropertiesDialog(selectedPaths[0]);
					} else if (fallbackPath) {
						deps.showPropertiesDialog(fallbackPath);
					} else {
						deps.toast.warn('Select a folder to view properties');
					}
					break;
				case 'add-to-pinned':
					if (target?.path) {
						await deps.togglePinnedPath(target.path, deps.getTargetName(target.path));
					}
					break;
				case 'select-for-compare':
					deps.toast.info('Compare feature coming soon');
					break;
				case 'zip': {
					if (effectivePaths.length === 0) break;
					const destZip = deps.fileOps.getAutoZipName(effectivePaths[0]);
					await deps.fileOps.zipPathsSimple(effectivePaths, destZip, true);
					deps.toast.success('ZIP created');
					break;
				}
				case 'smart-expand':
					if (target?.path) {
						deps.dispatchSmartExpand([target.path]);
					} else if (selectedPaths.length) {
						deps.dispatchSmartExpand(selectedPaths);
					} else if (fallbackPath) {
						deps.dispatchSmartExpand([fallbackPath]);
					} else {
						deps.toast.warn('Select a folder to expand');
					}
					break;
				case 'smart-expand-selected':
					if (selectedPaths.length) deps.dispatchSmartExpand(selectedPaths);
					break;
				case 'collapse-all':
					deps.collapseAll();
					break;
				case 'refresh':
					if (target?.path) {
						await deps.refreshNodeChildren(target.path);
					} else {
						await deps.refreshDrives();
					}
					break;
				case 'new-folder':
					const parentPath = target?.path ?? selectedPaths[0] ?? fallbackPath;
					if (!parentPath) {
						deps.toast.warn('Select a folder to create a new folder');
						break;
					}
					const result = await deps.createNewFolderInstant(parentPath);
					if (result.success && result.path) {
						await deps.refreshNodeChildren(parentPath);
						deps.toast.success('Folder created');
					} else {
						console.error('[P1] Create folder failed:', result.errorMessage);
						notifyHint({ messageKey: 'folder.create_failed' });
					}
					break;
				case 'cancel':
					await deps.clipboard.clearClipboard();
					break;
				default:
					console.warn('[P1] Unhandled context menu action:', action);
			}
		} catch (error: any) {
			console.error('[P1] Context menu action failed:', error);
			notifyHint({ messageKey: 'common.action_failed' });
		} finally {
			if (action !== 'cancel') deps.setContextMenuVisible(false);
		}
	};
}
