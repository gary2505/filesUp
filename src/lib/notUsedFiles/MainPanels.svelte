<!-- (Svelte)
====================================================================
FILE: src/lib/features/panels/MainPanels.svelte
LINES: ~715
USED BY: NOT USED (dead/legacy) - appears to be superseded by MyPCPanel
PURPOSE: Historical MyPC folder panel showing drives, pinned folders, and tree view with auto-expansion driven by P1 store changes.
TRIGGER: Was mounted as a panel component; now superseded by dedicated MyPCPanel implementation.
EVENT FLOW: Drive load → Store subscriptions (P1 selectedFolder) → Auto-expand to target → TreeNodeView events
FUNCTIONS: loadDrives, loadNodeChildren, handleNewToggle, handleNewSelectNode, handlePanelKeydown, onPinnedFolderSelected
CRITICAL:
- Auto-expansion logic responds to panelStates P1.selectedFolder changes (deduped by lastP1SelectedFolder).
- Directory contents cached in childrenCache to avoid repeated Tauri RPC calls.
- UID registry (uidByPath) ensures stable node identity across reactivity cycles.
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import { createEventDispatcher } from 'svelte';
	import PinnedFoldersSection from '$lib/P1/PinnedFoldersSection.svelte';
	import TreeNodeView from '$lib/folderTree/parts/tree-node-view.svelte';
	import { isTauriContext } from '$lib/shared/platform';
	import { getDrives } from '$lib/shared/fs.wrapped';
	import { invoke } from '@tauri-apps/api/core';

	import type { DriveInfo, FileItem, TreeNode, TreeItem as TItem } from '$lib/shared/core-types';
	import { treeSelection } from '$lib/P2/store/selection.store';
	import {
		panelStates,
		panelStateActions,
		P1_State
	} from '$lib/features/sidepanel/side-panel-store';

	import { shouldIgnoreCtrlA } from '$lib/keyboard/commands/ctrlA';
	import { selectAllInTreeScope } from '$lib/keyboard/selection-helpers';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { request } from '$lib/system/async/request';
	import { CanceledError, TimeoutError } from '$lib/system/async/errors';

	const log = createDebugLogger('MyPCPanel');
	const SCOPE = 'ui' as const;
	const dispatch = createEventDispatcher();

	// 🔑 Stable UID Registry for consistent node identity
	const uidByPath = new Map<string, string>();
	let uidCounter = 1;

	function normalize(path: string): string {
		return path?.replace(/[/\\]+/g, '/').replace(/\/$/, '') || '';
	}

	function uidFor(path: string): string {
		const normalizedPath = normalize(path);
		if (!uidByPath.has(normalizedPath)) {
			uidByPath.set(normalizedPath, `uid-${uidCounter++}`);
		}
		return uidByPath.get(normalizedPath)!;
	}

	function ensureUID(node: TreeNode): TreeNode {
		if (!node.uid) {
			log.warn(SCOPE, 'uid.missing', 'Node missing UID, generating', { path: node.item?.path });
			node.uid = uidFor(node.item?.path || `fallback-${Date.now()}`);
		}
		return node;
	}

	// Child mount probe (shows even when DEBUG is filtered)
	let pinnedSectionRef: any = $state(null);
	let _loggedPinnedMount = false;
	$effect(() => {
		if (pinnedSectionRef && !_loggedPinnedMount) {
			log.info(SCOPE, 'mount', 'PinnedFoldersSection mounted');
			_loggedPinnedMount = true;
		}
	});

	// MyPC shows folders only
	export const showFiles: boolean = false;

	// Stores / local state (cast to any to avoid type frictions while we stabilize)
	const selection: any = treeSelection as any;
	let drives: DriveInfo[] = [];
	let treeNodes: TreeNode[] = $state([]);

	// 🆕 Auto-expansion state management
	let unsubscribePanel: () => void;
	let unsubscribeP1: () => void;
	let pendingExpandTarget: string | null = null;
	let isExpanding = false;
	let isManualDoubleClicking = false;

	// ✅ Reactive logging to track treeNodes changes
	$effect(() => {
		// Reactive update when treeNodes changes - logging disabled to reduce noise
	});

	const ctl = new AbortController();
	const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

	// Cache for directory contents to avoid repeated loading
	const childrenCache = new Map<string, TreeNode[]>();

	// 🔒 Track last processed P1 selectedFolder to avoid re-triggering on unrelated P2/P3 store changes
	let lastP1SelectedFolder: string | null = null;

	onMount(() => {
		loadDrives().catch((e) => console.error('[MyPCPanel] loadDrives failed:', e));

		// Listen to the combined store (supports either selectedFolder or selectedFolderPath + various flags)
		// 🔒 FIX: Only schedule expand if P1's selectedFolder ACTUALLY changed
		unsubscribePanel = panelStates.subscribe((st: any) => {
			const p1 = st?.P1 ?? {};
			const target = p1.selectedFolder ?? p1.selectedFolderPath; // support both
			const shouldExpand = p1.p1DrivenUpdate === true || p1.drivenByP1 === true || !!target; // be permissive

			if (target && shouldExpand && target !== lastP1SelectedFolder) {
				console.log('🔧 [MyPCPanel] panelStates P1 CHANGED → schedule expand to', target);
				lastP1SelectedFolder = target;
				scheduleExpand(target);
			}
		});

		// ALSO listen directly to P1_State (this is what your own code uses elsewhere)
		// 🔒 FIX: Only schedule expand if selectedFolder ACTUALLY changed (not on unrelated P2/P3 state changes)
		unsubscribeP1 = P1_State.subscribe((p: any) => {
			const target = p?.selectedFolder;
			if (target && target !== lastP1SelectedFolder) {
				console.log('🔧 [MyPCPanel] P1_State.selectedFolder CHANGED → schedule expand to', target);
				lastP1SelectedFolder = target;
				scheduleExpand(target);
			}
		});
	});

	onDestroy(() => {
		ctl.abort();
		unsubscribePanel?.();
		unsubscribeP1?.();
	});

	// 🆕 Expansion scheduler to prevent race conditions and collisions
	function scheduleExpand(target: string) {
		// 🚀 FIX: Don't auto-expand if user is manually double-clicking
		if (isManualDoubleClicking) {
			console.log(
				'🚪 [P1-DOUBLE-CLICK] Skipping auto-expansion during manual double-click:',
				target
			);
			return;
		}
		pendingExpandTarget = target;
		tryExpandSoon();
	}

	async function tryExpandSoon() {
		if (isExpanding) return;
		if (!pendingExpandTarget) return;
		// 🚀 FIX: Don't auto-expand if user is manually double-clicking
		if (isManualDoubleClicking) return;

		// Make sure drives/roots exist
		if (treeNodes.length === 0) {
			await loadDrives();
			await tick();
		}

		const target = pendingExpandTarget;
		pendingExpandTarget = null;
		isExpanding = true;
		try {
			await expandToPath(target);
		} finally {
			isExpanding = false;

			// If something queued up while we were busy, run again
			if (pendingExpandTarget) tryExpandSoon();
		}
	}

	async function loadDrives() {
		try {
			if (!isTauriContext()) {
				// Use forward slashes in mocks to avoid backslash escaping issues, then normalize.
				const mocks: any[] = [
					{ name: 'Local Disk (C:)', path: 'C:/', drive_type: 'Fixed' },
					{ name: 'BOOT-REPAIR (D:)', path: 'D:/', drive_type: 'Removable' },
					{ name: 'USB Drive (F:)', path: 'F:/', drive_type: 'Removable' }
				];
				drives = mocks as any;
			} else {
				drives = await getDrives();
			}
		} catch (e) {
			log.warn(SCOPE, 'drives.error', 'Failed to get real drives, using mock', {
				error: String(e)
			});
			drives = [
				{ name: 'Local Disk (C:)', path: 'C:/', drive_type: 'Fixed' } as any,
				{ name: 'BOOT-REPAIR (D:)', path: 'D:/', drive_type: 'Removable' } as any,
				{ name: 'USB Drive (F:)', path: 'F:/', drive_type: 'Removable' } as any
			];
		}

		treeNodes = drives
			.filter((d: any) => d && d.path && d.name)
			.map((d: any) => {
				const path = toWinPath(d.path as string);
				return {
					item: { name: d.name as string, path, is_directory: true } as TItem,
					children: [],
					expanded: false,
					loading: false,
					isDrive: true,
					uid: uidFor(path) // 🔑 Generate stable UID
				};
			});
	}

	async function loadNodeChildren(node: TreeNode) {
		const path = node.item.path;

		log.debug(SCOPE, 'load.children', 'loadNodeChildren called', {
			name: node.item.name,
			path,
			isDrive: node.isDrive,
			hasCache: childrenCache.has(path),
			nodeLoading: node.loading
		});

		log.debug(SCOPE, 'load.children', 'loadNodeChildren called (duplicate)', {
			name: node.item.name,
			path,
			isDrive: node.isDrive,
			hasCache: childrenCache.has(path)
		});

		// Use cache if available
		if (childrenCache.has(path)) {
			// Using cached children
			log.debug(SCOPE, 'load.cache', 'Using cached children', { path });
			updateNode(path, (n) => ({
				...n,
				expanded: true,
				children: childrenCache.get(path)!,
				loading: false
			}));
			return;
		}

		// Mark loading immutably
		log.debug(SCOPE, 'load.loading', 'Setting loading state', { path });
		updateNode(path, (n) => ({ ...n, loading: true }));

		try {
			// ✅ Use universal async system with proper cancellation and timeout
			const result = await request.run(
				{ opName: 'fs.loadFolderContents', signal: ctl.signal },
				async (signal) => {
					log.debug(SCOPE, 'load.start', 'Loading children for path', { path });

					if (signal.aborted) throw new CanceledError();

					// Check if invoke is available (more direct Tauri check)
					const hasInvoke = isTauriContext() && typeof invoke === 'function';
					log.debug(SCOPE, 'load.tauri', 'Tauri context and invoke availability for children', {
						hasInvoke
					});

					let children: TreeNode[] = [];

					if (!hasInvoke) {
						log.debug(SCOPE, 'load.mock', 'No Tauri, using browser mode mock data', { path });
						const base = ensureTrailingBackslash(path);
						const names = ['Program Files', 'Users', 'Windows'];
						children = names.map((name) => {
							const childPath = base + name;
							return {
								item: { name, path: childPath, is_directory: true } as TItem,
								children: [],
								expanded: false,
								loading: false,
								isDrive: false,
								uid: uidFor(childPath) // 🔑 Generate stable UID
							};
						});
					} else {
						log.debug(SCOPE, 'load.real', 'Tauri available, trying real directory listing', {
							path
						});
						try {
							console.log('📅 [CONVERTED] MainPanels using list_dir for:', path);
							const contents: FileItem[] = await invoke('list_dir', { path });
							console.log(
								'📅 [CONVERTED] MainPanels received:',
								contents?.length || 0,
								'items, first dates:',
								contents?.[0] ? { mtime: contents[0].mtime, ctime: contents[0].ctime } : 'no items'
							);
							log.debug(SCOPE, 'load.contents', 'Real directory contents loaded', {
								path,
								count: contents?.length || 0
							});

							if (Array.isArray(contents)) {
								const folders = contents
									.filter((i) => i && i.is_directory && i.name && i.path)
									.sort((a, b) => collator.compare(a.name, b.name));
								log.debug(SCOPE, 'load.filter', 'Filtered folders count', {
									count: folders.length
								});

								children = folders.map((i) => ({
									item: { name: i.name, path: i.path, is_directory: true } as TItem,
									children: [],
									expanded: false,
									loading: false,
									isDrive: false,
									uid: uidFor(i.path) // 🔑 Generate stable UID
								}));
							} else {
								log.warn(
									SCOPE,
									'load.invalid',
									'Invalid directory contents response, using mock data'
								);
								const base = ensureTrailingBackslash(path);
								const names = ['Program Files', 'Users', 'Windows'];
								children = names.map((name) => {
									const childPath = base + name;
									return {
										item: { name, path: childPath, is_directory: true } as TItem,
										children: [],
										expanded: false,
										loading: false,
										isDrive: false,
										uid: uidFor(childPath) // 🔑 Generate stable UID
									};
								});
							}
						} catch (contentsError) {
							log.error(SCOPE, 'load.error', 'Failed to get real directory contents', {
								path,
								error: String(contentsError)
							});
							console.error('[MyPCPanel] getDirectoryContents error details:', {
								path,
								error: contentsError,
								errorMessage:
									contentsError instanceof Error ? contentsError.message : String(contentsError),
								errorStack: contentsError instanceof Error ? contentsError.stack : undefined
							});
							const base = ensureTrailingBackslash(path);
							const names = ['Program Files', 'Users', 'Windows'];
							children = names.map((name) => {
								const childPath = base + name;
								return {
									item: { name, path: childPath, is_directory: true } as TItem,
									children: [],
									expanded: false,
									loading: false,
									isDrive: false,
									uid: uidFor(childPath) // 🔑 Generate stable UID
								};
							});
						}
					}

					return children;
				}
			);

			childrenCache.set(path, result);
			log.debug(SCOPE, 'load.apply', 'Setting children and expanded state', {
				path,
				childCount: result.length
			});
			updateNode(path, (n) => ({ ...n, children: result, expanded: true, loading: false }));
			log.debug(SCOPE, 'load.complete', 'Directory data applied, node should be expanded now');
		} catch (e) {
			if (e instanceof CanceledError) {
				log.debug(SCOPE, 'load.cancel', 'Node children loading cancelled', { path });
				return; // Silent cancellation
			}
			if (e instanceof TimeoutError) {
				log.warn(SCOPE, 'load.timeout', 'Node children loading timed out', { path });
			} else {
				console.error('🔧 [MyPCPanel] loadNodeChildren error:', e);
				log.error(SCOPE, 'load.error', 'loadNodeChildren error', { error: String(e) });
			}
			// collapse on failure
			updateNode(path, (n) => ({ ...n, expanded: false }));
		} finally {
			updateNode(path, (n) => ({ ...n, loading: false }));
			log.debug(SCOPE, 'load.done', 'loadNodeChildren completed', { path });
		}
	}

	function toWinPath(p: string): string {
		return p.replace(/\//g, '\\');
	}
	function ensureTrailingBackslash(p: string): string {
		const w = toWinPath(p);
		return w.endsWith('\\') ? w : w + '\\';
	}
	function parentPathOf(p: string): string {
		const w = toWinPath(p);
		const idx = w.lastIndexOf('\\');
		return idx > 0 ? w.slice(0, idx) : w;
	}

	// Immutable deep update by path
	function updateNode(path: string, updater: (n: TreeNode) => TreeNode): void {
		function recur(list: TreeNode[]): TreeNode[] {
			return list.map((n) => {
				const nodeWithUID = ensureUID(n); // 🔑 Ensure node has UID
				if (nodeWithUID.item.path === path) {
					const updatedNode = updater({
						...nodeWithUID,
						children: [...(nodeWithUID.children || [])]
					});
					return ensureUID(updatedNode); // 🔑 Ensure updated node has UID
				}
				if (nodeWithUID.children?.length) {
					const childrenWithUIDs = recur(nodeWithUID.children);
					return { ...nodeWithUID, children: childrenWithUIDs };
				}
				return nodeWithUID;
			});
		}
		// Verbose updateNode logging disabled to reduce noise
		treeNodes = recur(treeNodes);
		// updateNode completed
	}

	// 🆕 helper: find a node by path (recursive)
	function findNodeByPath(list: TreeNode[], targetPath: string): TreeNode | null {
		for (const n of list) {
			if (n.item.path === targetPath) return n;
			if (n.children?.length) {
				const found = findNodeByPath(n.children, targetPath);
				if (found) return found;
			}
		}
		return null;
	}

	// 🆕 helper: Windows-safe join that mirrors your nodes' path style
	function joinWin(parent: string, child: string): string {
		if (!parent) return child;
		if (parent.endsWith('\\')) return parent + child;
		return parent + '\\' + child;
	}

	// 🆕 expand one node (load children if needed) using your existing loader
	async function ensureExpanded(path: string): Promise<TreeNode | null> {
		const node = findNodeByPath(treeNodes, path);
		if (!node) return null;
		if (!node.expanded) {
			await loadNodeChildren(node); // this sets expanded:true + children:[] immutably
		}
		return node;
	}

	// 🆕 Timing-resilient expandToPath with proper child lookup after parent expansion
	async function expandToPath(targetPath: string) {
		if (!targetPath) return;
		console.log('🔧 [MyPCPanel] expandToPath called:', targetPath);

		// Ensure drive exists
		const m = /^[A-Za-z]:\\/.exec(targetPath);
		if (!m) return;
		const driveRoot = m[0];

		// Expand drive
		let driveNode = findNodeByPath(treeNodes, driveRoot);
		if (!driveNode) {
			console.log('🔧 [MyPCPanel] Drive not found, loading drives:', driveRoot);
			await loadDrives();
			await tick();
			driveNode = findNodeByPath(treeNodes, driveRoot);
			if (!driveNode) return;
		}
		await ensureExpanded(driveRoot);
		await tick();

		// Walk segments
		const rest = targetPath.slice(driveRoot.length).split('\\').filter(Boolean);
		let current = driveRoot;

		for (const seg of rest) {
			const parentPath = current;
			current = joinWin(current, seg);

			// Parent must be expanded so its children are present
			await ensureExpanded(parentPath);
			await tick();

			// Re-lookup child AFTER expanding parent (previous lookup may be null)
			let childNode = findNodeByPath(treeNodes, current);
			if (!childNode) {
				// give the UI/state a moment
				await tick();
				childNode = findNodeByPath(treeNodes, current);
			}
			if (childNode && !childNode.expanded) {
				await ensureExpanded(current);
				await tick();
			}
		}

		console.log('🔧 [MyPCPanel] expandToPath completed for:', targetPath);
	}

	function isFolder(n: TreeNode) {
		return (n as any).isDrive || n.item.is_directory;
	}

	async function handleNewToggle(detail: { node: TreeNode; path?: string; expanded: boolean }) {
		const { node, expanded } = detail;
		log.debug(SCOPE, 'toggle', 'handleNewToggle called', {
			nodePath: node.item.path,
			nodeName: node.item.name,
			expanded,
			nodeExpanded: node.expanded,
			isFolder: isFolder(node),
			loading: node.loading
		});

		if (!isFolder(node) || node.loading) {
			return;
		}

		const path = node.item.path;
		if (expanded === false) {
			updateNode(path, (n) => ({ ...n, expanded: false }));
		} else if (expanded === true) {
			await loadNodeChildren(node);
		} else {
			if (node.expanded) {
				updateNode(path, (n) => ({ ...n, expanded: false }));
			} else {
				await loadNodeChildren(node);
			}
		}
	}

	async function onOpen(event: CustomEvent<{ node: TreeNode; item: FileItem }>) {
		console.log('🚪 [P1-DOUBLE-CLICK] onOpen handler called:', event.detail);
		const { node, item } = event.detail;

		// 🚀 FIX: Set manual double-click flag to prevent auto-expansion interference
		isManualDoubleClicking = true;

		try {
			// 🚀 FIX: P1 double-click should NOT select rows (no checkbox selection)
			// Only handle P2 navigation and P1 expansion

			// Always dispatch folderSelected for P2 navigation
			const detail = {
				path: item.path,
				name: item.name,
				isDirectory: !!item.is_directory,
				isDrive: node.isDrive
			};
			dispatch('folderSelected', detail);
			window.dispatchEvent(new CustomEvent('folderSelected', { detail }));

			// 🚀 FIX: Use the original node state from the double-click event (before auto-expansion)
			const originalExpanded = node.expanded;
			console.log('🚪 [P1-DOUBLE-CLICK] Using original node state:', {
				path: node.item.path,
				name: node.item.name,
				originalExpanded,
				hasChildren: node.children?.length || 0
			});

			// 🚀 FIX: Expand/collapse based on original state, not fresh lookup
			if (!originalExpanded) {
				console.log('🔄 [P1-DOUBLE-CLICK] Expanding node:', node.item.name);
				await handleNewToggle({ node, expanded: true });
			} else {
				console.log('🚪 [P1-DOUBLE-CLICK] Collapsing node:', node.item.name);
				await handleNewToggle({ node, expanded: false });
			}
		} finally {
			// 🚀 FIX: Clear the manual double-click flag after a short delay
			setTimeout(() => {
				isManualDoubleClicking = false;
				console.log('🚪 [P1-DOUBLE-CLICK] Manual double-click flag cleared');
			}, 100);
		}
	}

	function handleNewDoubleClick(detail: { node: TreeNode; event: MouseEvent }) {
		const { node } = detail;
		console.log('🚪 [P1-DOUBLE-CLICK] handleNewDoubleClick called:', {
			nodePath: node.item.path,
			nodeName: node.item.name,
			expanded: node.expanded
		});

		// Convert to old event format and call onOpen
		const adaptedEvent = new CustomEvent('open', {
			detail: { node, item: node.item }
		}) as CustomEvent<{ node: TreeNode; item: FileItem }>;
		onOpen(adaptedEvent);
	}

	function handleNewSelectNode(detail: { node: TreeNode; event?: MouseEvent; multi?: boolean }) {
		const { node, multi } = detail;
		if (!node) return;

		const key = node.item.path;

		// 🚀 FIX: P1 clicks should NOT select rows (no checkbox selection)
		// Only handle folder navigation and panel state updates

		if (node.item.is_directory || (node as any).isDrive) {
			const contextType = (node as any).isDrive ? 'drive' : 'folder';
			panelStateActions.setSelectedFolder('P1', key, contextType);

			// 🚀 FIX: Single click on folders should trigger P2 navigation
			// Dispatch "folderSelected" event just like onOpen does for double-click
			const detail = {
				path: node.item.path,
				name: node.item.name,
				isDirectory: !!node.item.is_directory,
				isDrive: (node as any).isDrive
			};
			dispatch('folderSelected', detail);
			window.dispatchEvent(new CustomEvent('folderSelected', { detail }));
		} else {
			const parent = parentPathOf(key);
			if (parent) panelStateActions.setSelectedFolder('P1', parent, 'file_parent');
		}
	}

	function handleSelectionChange(
		detail: { selection: any; action: string; keys: string[] }
	) {
		const { selection: selectionStore, action, keys } = detail;
		log.debug(SCOPE, 'selection', 'Selection changed', { action, count: keys.length });
		dispatch('selectionChange', { action, keys, selection: selectionStore });
	}

	function handlePanelKeydown(event: KeyboardEvent) {
		const isCtrlA =
			(event.ctrlKey || event.metaKey) &&
			(event.key.toLowerCase() === 'a' || event.code === 'KeyA');
		if (!isCtrlA) return;
		if (shouldIgnoreCtrlA(event, '.mypc-panel')) return;

		event.preventDefault();
		event.stopPropagation();

		const focusedPath =
			$P1_State.selectedFolder || ($selection as any)?.last || treeNodes[0]?.item.path;
		try {
			selectAllInTreeScope?.(selection as any, treeNodes as any, focusedPath as string);
		} catch (err) {
			const drive =
				treeNodes.find((d) => (focusedPath as string)?.startsWith(d.item.path)) ?? treeNodes[0];
			if (drive) selection.replace?.(drive.children.map((c) => c.item.path));
		}
	}

	function onPinnedFolderSelected(detail: { path: string; name: string; isDirectory: boolean; isPinned?: boolean }) {
		const { path, name } = detail;
		panelStateActions.setSelectedFolder('P1', path, 'folder');
		log.debug(SCOPE, 'pinned', 'Pinned folder selected', { path, name });
	}
</script>

<section class="mypc-panel" data-testid="mypc-panel-root">
	<div class="panel-content" role="tree" tabindex="0" onkeydown={handlePanelKeydown}>
		{#if !showFiles}
			<section class="pinned-block" aria-label="Pinned folders" data-testid="pinned-block">
				<PinnedFoldersSection
					bind:this={pinnedSectionRef}
					onpinnedFolderSelected={onPinnedFolderSelected}
				/>
			</section>

			{#if treeNodes.length === 0}
				<div class="p-3 text-center text-base-content/50 text-xs">No drive detected</div>
			{:else}
				<div class="folder-tree">
					{#key treeNodes.map((n) => n.uid).join(',')}
						<TreeNodeView
							nodes={treeNodes.map(ensureUID)}
							level={1}
							{selection}
							{showFiles}
							onselectNode={handleNewSelectNode}
							onselectionChange={handleSelectionChange}
							ontoggle={handleNewToggle}
							ondoubleClick={handleNewDoubleClick}
						/>
					{/key}
				</div>
			{/if}
		{/if}
	</div>
</section>

<style>
	.mypc-panel {
		user-select: none;
		display: flex;
		flex-direction: column;
	}
	.panel-content {
		display: flex;
		flex-direction: column;
		height: 100%;
	}
	.folder-tree {
		padding: 6px 6px 8px;
	}
	.pinned-block {
		padding: 8px 10px 6px;
		border-bottom: 1px solid hsl(var(--b3));
		background: hsl(var(--b1));
	}
</style>
