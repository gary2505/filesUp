import { notifyHint } from '$lib/shared/ui/notify';
import { normalizePathSafe } from '$lib/P2/utils/breadcrumbPath';
import type { ContextTarget } from '$lib/folderTree/contextMenu/ContextMenu.svelte';
import type { ContextHit } from '$lib/folderTree/contextMenu/contextHit';
import { pruneNestedPaths } from './folderTreePanelPathUtils';
import {
	runDeleteWorkflow,
	deriveDeleteFailureInfo,
	type DeleteFailureInfo,
	type DeleteSelectionSummary
} from '$lib/P2/parts/deleteWorkflow';
import type { TreeNode } from '$lib/shared/core-types';
import { cmd } from '$lib/P2/store/tree.store';
import { parentOf } from '$lib/P2/NavigationHistory/pathUtils';
import { recordInlineToolbarAction } from '$lib/stores/inlineToolbar.store';

export interface DeleteActionsContext {
	logger: {
		warn: (...args: any[]) => void;
		debug?: (...args: any[]) => void;
	};
	appendNotification(entry: {
		type: 'success' | 'error' | 'info' | 'warning';
		message: string;
	}): void;
	getSelectionPaths(): string[];
	clearSelection?: () => void; // ✅ Optional: explicit selection API
	getCurrentPath(): string;
	getCurrentFolderName(): string;
	refreshCurrentPath(): Promise<void>;
	getNodeFromCache(path: string): TreeNode | undefined;
	getVisibleIds?: () => string[];
	getFocusedId?: () => string | null;
	setFocusedId?: (id: string | null) => void;
	onPostDeleteFocusChange?: (id: string | null) => void;
}

export interface DeleteCommandOptions {
	forceDeleteForever?: boolean;
}

export interface DeleteActions {
	executeDeleteCommand(
		target: ContextTarget | null,
		hit: ContextHit | null,
		origin: 'context-menu' | 'keyboard' | 'inline-toolbar',
		options?: DeleteCommandOptions
	): Promise<boolean>;
	buildDeleteSummary(paths: string[], target: ContextTarget | null): DeleteSelectionSummary;
}

export function createDeleteActions(context: DeleteActionsContext): DeleteActions {
	type FsExistsFn = (path: string) => Promise<boolean>;
	let fsExistsFn: FsExistsFn | null = null;
	let fsProbeAttempted = false;

	function stripExtendedWinPrefix(path: string): string {
		if (!path) return path;
		return path.startsWith('\\\\?\\') ? path.slice(4) : path;
	}

	async function resolveFsExists(): Promise<FsExistsFn | null> {
		if (fsExistsFn || fsProbeAttempted || typeof window === 'undefined') {
			return fsExistsFn;
		}

		fsProbeAttempted = true;

		try {
			const tauriAny = (window as any)?.__TAURI__;
			const candidate = tauriAny?.fs;

			if (candidate && typeof candidate.exists === 'function') {
				fsExistsFn = candidate.exists.bind(candidate) as FsExistsFn;
				return fsExistsFn;
			}
			context.logger.debug?.(
				'[P2] ℹ️ resolveFsExists: runtime fs.exists unavailable; skipping plugin fallback'
			);
		} catch (fsError) {
			context.logger.warn('[P2] ⚠️ resolveFsExists encountered an error', fsError);
		}

		return null;
	}

	async function pathExistsSafe(path: string): Promise<boolean> {
		if (typeof window === 'undefined') return true;
		const sanitized = stripExtendedWinPrefix(path);
		try {
			const probe = await resolveFsExists();
			if (probe) {
				return await probe(sanitized);
			}
		} catch (probeError) {
			context.logger.warn('[P2] ⚠️ pathExistsSafe failed', { path: sanitized, probeError });
		}
		return true;
	}

	async function recordDeleteFailure(
		info: DeleteFailureInfo,
		rawError: string,
		attemptedPaths: string[],
		origin: 'context-menu' | 'keyboard' | 'inline-toolbar',
		summary: DeleteSelectionSummary
	): Promise<DeleteFailureInfo> {
		let finalInfo = info;

		let probes: Array<{ path: string; exists: boolean }> = [];

		if (info.reason === 'access-denied' && attemptedPaths.length > 0) {
			probes = await Promise.all(
				attemptedPaths.map(async (path) => ({ path, exists: await pathExistsSafe(path) }))
			);
			const allMissing = probes.length > 0 && probes.every((probe) => !probe.exists);
			if (allMissing) {
				finalInfo = deriveDeleteFailureInfo('File not found', summary);
			}
		}

		// ✅ Log error but don't show notification here (toast will be shown by caller)
		context.logger.warn('[warnie] Delete workflow failed', {
			origin,
			reason: finalInfo.reason,
			displayPath: finalInfo.displayPath,
			fileName: finalInfo.fileName,
			attemptedPaths,
			rawError,
			probes
		});
		// ❌ Removed: context.appendNotification() - causes duplicate yellow toast
		return finalInfo;
	}

	function buildDeleteSummary(
		paths: string[],
		target: ContextTarget | null
	): DeleteSelectionSummary {
		let fileCount = 0;
		let folderCount = 0;
		let firstFileName: string | null = null;
		let firstFolderName: string | null = null;

		const resolveName = (path: string) => {
			const cached = context.getNodeFromCache(path);
			if (cached?.item?.name) return cached.item.name;
			return path.split(/\\|\//).pop() ?? path;
		};

		paths.forEach((path) => {
			const cached = context.getNodeFromCache(path);
			const isDir =
				cached?.item?.is_directory ?? (target?.path === path ? !!target?.isFolder : false);
			if (isDir) {
				folderCount += 1;
				if (!firstFolderName) firstFolderName = cached?.item?.name ?? resolveName(path);
			} else {
				fileCount += 1;
				if (!firstFileName) firstFileName = cached?.item?.name ?? resolveName(path);
			}
		});

		return {
			paths,
			fileCount,
			folderCount,
			firstFileName,
			firstFolderName,
			childFiles: null,
			childFolders: null
		};
	}

	async function executeDeleteCommand(
		target: ContextTarget | null,
		hit: ContextHit | null,
		origin: 'context-menu' | 'keyboard' | 'inline-toolbar',
		options: DeleteCommandOptions = {}
	): Promise<boolean> {
		const selectionPaths = context.getSelectionPaths();
		const primaryPath = target?.path ?? null;
		const currentPath = context.getCurrentPath(); // ✅ Fetch once and reuse

		// 🔍 Debug: Log initial state
		context.logger.debug?.('[P2-Delete] executeDeleteCommand called:', {
			origin,
			selectionPathsCount: selectionPaths.length,
			primaryPath,
			currentPath
		});

		const normalizedSelectionSet = new Set(selectionPaths.map((p) => normalizePathSafe(p) ?? p));
		const primaryNormalized = primaryPath ? (normalizePathSafe(primaryPath) ?? primaryPath) : null;
		const useSelection =
			selectionPaths.length > 0 &&
			(!primaryNormalized || normalizedSelectionSet.has(primaryNormalized));

		// ⚡ Fast path: Single file inline delete (no selection)
		if (!useSelection && primaryPath) {
			context.logger.debug?.('[P2-Delete] ⚡ Fast path: single file inline delete');
			const summary = buildDeleteSummary([primaryPath], target);
			return await runDeleteWorkflow2(summary, origin, options);
		}

		let pathsToDelete = useSelection
			? selectionPaths
			: primaryPath
				? [primaryPath]
				: selectionPaths;

		// ✅ Safety: Don't include the current folder or its ancestors in delete list
		if (currentPath) {
			pathsToDelete = pathsToDelete.filter((p) => {
				const normDel = normalizePathSafe(p)?.toLowerCase();
				const normCur = normalizePathSafe(currentPath)?.toLowerCase();
				if (!normDel || !normCur) return false;

				// Skip if deletePath is current folder or its ancestor
				if (normCur === normDel) return false; // Current folder itself
				if (normCur.startsWith(normDel + '\\')) return false; // Parent/ancestor

				return true;
			});
		}

		const normalizedPaths = pathsToDelete
			.map((p) => {
				const normalized = normalizePathSafe(p);
				if (!normalized) {
					context.logger.warn('[P2-Delete] normalizePathSafe failed, using raw path:', p);
				}
				return normalized ?? p;
			})
			.filter((p): p is string => !!p);

		const uniquePaths = Array.from(new Set(normalizedPaths));
		// ✅ Only prune nested paths if >1 file
		const prunedPaths = uniquePaths.length > 1 ? pruneNestedPaths(uniquePaths) : uniquePaths;

		if (prunedPaths.length === 0) {
			context.logger.debug?.('[P2-Delete] No paths to delete, ignoring');
			return false; // ✅ Silent - don't show toast for empty delete
		}

		const summary = buildDeleteSummary(prunedPaths, target);
		return await runDeleteWorkflow2(summary, origin, options);
	}

	// ✅ Extract workflow execution to reduce duplication
	async function runDeleteWorkflow2(
		summary: DeleteSelectionSummary,
		origin: 'context-menu' | 'keyboard' | 'inline-toolbar',
		options: DeleteCommandOptions
	): Promise<boolean> {
		const currentPath = context.getCurrentPath();
		const focusedBeforeDelete = context.getFocusedId ? context.getFocusedId() : null;
		const visibleBeforeDelete = context.getVisibleIds ? context.getVisibleIds() : [];

		try {
			const outcome = await runDeleteWorkflow({
				summary,
				forceDeleteForever: options.forceDeleteForever ?? false,
				context: {
					getNodeFromCache: context.getNodeFromCache
				}
			});

			if (outcome.outcome === 'deleted') {
				// ✅ Tier 1 optimistic delete: Items stay in tree but hidden by overlay
				// ✅ Tier 2/3: Traditional remove from tree + refresh
				const tier = (outcome as any).tier as number | undefined;

				if (tier === 1 && !outcome.deleteForever) {
					context.logger.debug?.(
						'[P2-Delete] ✅ Tier 1 optimistic delete: Items stay in tree (hidden by overlay)',
						{
							deletedCount: summary.paths.length
						}
					);
					// ✅ Do NOT call cmd.removePathsFromRoot() - items stay in tree
					// ✅ Overlay handles visual hiding, undo will instantly unhide
				} else if (tier && tier > 1 && !outcome.deleteForever) {
					// ✅ Tier 2/3 with undo support: Use refresh events to avoid race condition
					// If user clicks undo before this code runs, incremental removal would delete the restored item
					context.logger.debug?.(
						'[P2-Delete] ✅ Tier 2/3 delete with undo: Relying on refresh events (no incremental removal)',
						{
							deletedCount: summary.paths.length,
							tier
						}
					);
					// Let filesup:refresh-folders events (fired by deleteWorkflow) handle tree update
				} else if (outcome.partialFailureCount > 0) {
					// Partial failure → let refresh event handle reconciliation
					context.logger.debug?.(
						'[P2-Delete] Partial delete detected, skipping incremental tree removal',
						{
							partialFailureCount: outcome.partialFailureCount,
							attemptedCount: summary.paths.length
						}
					);
					// Let filesup:refresh-folders event (fired by deleteWorkflow) handle tree update
				} else {
					// Pure success permanent delete → safe to do fast incremental removal
					const allInCurrentFolder = summary.paths.every((p) => parentOf(p) === currentPath);

					if (allInCurrentFolder) {
						context.logger.debug?.('[P2-Delete] Incremental delete applied (tree removal)', {
							currentPath,
							deletedCount: summary.paths.length,
							tier,
							permanent: outcome.deleteForever
						});

						// Remove from tree without backend reload
						cmd.removePathsFromRoot(summary.paths);
					} else {
						// Fallback: cross-folder deletes, etc. → do full refresh
						context.logger.debug?.('[P2-Delete] Cross-folder delete: refreshing view');
						await context.refreshCurrentPath();
					}
				}

				// ✅ Restore focus to next/previous item after delete
				if (context.getVisibleIds && context.getFocusedId && context.setFocusedId) {
					const visibleAfterDelete = context.getVisibleIds();
					const visibleAfterSet = new Set(visibleAfterDelete);

					const normalize = (p: string) => p.toLowerCase().replace(/\\/g, '/');
					const deletedSet = new Set(summary.paths.map((p) => normalize(p)));
					const focusedWasDeleted =
						!!focusedBeforeDelete && deletedSet.has(normalize(focusedBeforeDelete));

					let nextFocusId: string | null = null;

					if (visibleAfterDelete.length === 0) {
						nextFocusId = null;
					} else if (
						focusedBeforeDelete &&
						!focusedWasDeleted &&
						visibleAfterSet.has(focusedBeforeDelete)
					) {
						nextFocusId = focusedBeforeDelete;
					} else if (focusedBeforeDelete) {
						const preIndex = visibleBeforeDelete.indexOf(focusedBeforeDelete);
						if (preIndex >= 0) {
							for (let i = preIndex + 1; i < visibleBeforeDelete.length; i += 1) {
								const candidate = visibleBeforeDelete[i];
								if (!deletedSet.has(normalize(candidate)) && visibleAfterSet.has(candidate)) {
									nextFocusId = candidate;
									break;
								}
							}
							if (!nextFocusId) {
								for (let i = preIndex - 1; i >= 0; i -= 1) {
									const candidate = visibleBeforeDelete[i];
									if (!deletedSet.has(normalize(candidate)) && visibleAfterSet.has(candidate)) {
										nextFocusId = candidate;
										break;
									}
								}
							}
						}
					}

					if (!nextFocusId) {
						nextFocusId = visibleAfterDelete[0] ?? null;
					}

					context.setFocusedId(nextFocusId);
					context.onPostDeleteFocusChange?.(nextFocusId);

					context.logger.debug?.('[P2-Delete] Focus restored:', {
						focusedBeforeDelete,
						nextFocusId,
						visibleBeforeCount: visibleBeforeDelete.length,
						visibleAfterCount: visibleAfterDelete.length
					});
				}

				// ✅ Clear selection after successful delete to prevent stale file references
				context.logger.debug?.('[P2-Delete] Clearing selection after successful delete');

				const anyContext = context as any;

				// Preferred: explicit clearSelection() from context
				if (typeof context.clearSelection === 'function') {
					context.clearSelection();
				} else if (anyContext.getSelection) {
					// Fallbacks for older shapes
					const sel =
						typeof anyContext.getSelection === 'function'
							? anyContext.getSelection()
							: anyContext.getSelection;

					if (sel && typeof sel.clear === 'function') {
						sel.clear();
					} else {
						context.logger.warn?.(
							'[P2-Delete] Could not clear selection: unsupported context shape',
							{
								hasGetSelection: !!anyContext.getSelection,
								selectionType: typeof sel
							}
						);
					}
				}

				// ✅ Record delete action to update inline toolbar (keeps delete icon as primary)
				if (origin === 'inline-toolbar') {
					recordInlineToolbarAction('delete');
				}

				return true;
			}

			if (outcome.outcome === 'failed') {
				const rawError = outcome.error ?? 'Delete failed';
				let failureInfo = outcome.info ?? deriveDeleteFailureInfo(rawError, summary);

				if (summary.paths.length > 0) {
					const probes = await Promise.all(
						summary.paths.map(async (path) => ({
							path,
							exists: await pathExistsSafe(path)
						}))
					);
					const allMissing = probes.every((probe) => !probe.exists);
					if (allMissing) {
						failureInfo = {
							reason: 'not-found',
							title: 'Already deleted',
							details:
								summary.paths.length === 1
									? 'This item was already deleted.'
									: 'These items were already deleted.',
							displayPath: failureInfo.displayPath,
							fileName: failureInfo.fileName
						};
					}
				}

				const refined = await recordDeleteFailure(
					failureInfo,
					rawError,
					summary.paths,
					origin,
					summary
				);

				// ✅ Show notification based on error type
				if (refined.reason === 'not-found') {
					notifyHint({ channel: 'snackbar', severity: 'info', messageKey: 'delete.failed', params: { details: refined.details } });
				} else {
					notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'delete.failed' });
					console.error('[Delete] Error details:', refined.title, refined.details);
				}
			}

			// console.log('[P2] 🗑️ Delete stage: workflow result (no delete)', { origin, outcome });
			return false;
		} catch (err: any) {
			// console.error('[P2] 🗑️ Delete workflow failure', err);
			const errorMessage = err?.message ?? 'Delete failed';
			const failureInfo = deriveDeleteFailureInfo(errorMessage, summary);
			const refined = await recordDeleteFailure(
				failureInfo,
				errorMessage,
				summary.paths,
				origin,
				summary
			);
			// ✅ Show error notification (log details separately)
			notifyHint({ channel: 'snackbar', severity: 'error', messageKey: 'delete.failed' });
			console.error('[Delete] Error details:', refined.title, refined.details);

			return false;
		}
	}

	return {
		executeDeleteCommand,
		buildDeleteSummary
	};
}
