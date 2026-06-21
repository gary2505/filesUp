<!--
FILE: src/lib/features/panels/p23-actions-panel.svelte
USED BY: Tab1Layout.svelte
PURPOSE: P23 compare control surface (2-way + 3-way) for P2/P3 (and optional P1).
TRIGGER: Mounted when p23ShouldShow=true.
EVENT FLOW: P23 click → compareStore.start → Flow → Rust emits → store updates → (row overlays read store)
FUNCTIONS: onStart, onStop
CRITICAL:
- Disable Compare unless required panel paths are present.
- Keep UI narrow; use dropdown/popover for settings.
====================================================================
-->

<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { compareStore } from '$lib/features/compare/compare-store.svelte';
	import { enterCompareMode, consumeRescanRequest } from '$lib/features/compare/compare-mode-controller.svelte';
	import { p23Actions, p23SuppressAutoHide } from '$lib/stores/p23-panel.store';
	import type { Criteria, CompareMode, CompareRequest, ScanMode, CompareFilter } from '$lib/features/compare/compare-types';

	// Panel path sources (Svelte 4 stores – cannot use runes alongside $store)
	import { P1_State, P2_State } from '$lib/features/sidepanel/side-panel-store';
	import { p3CurrentPath } from '$lib/P3/Preview/stores/p3.store';
	
	// Transfer block dependencies
	import { currentPanelFocus } from '$lib/features/tabs/active-panel-store';
	import { canPaste, globalClipboard, setClipboard, clearClipboard } from '$lib/features/clipboard/clipboard.store';
	import { pasteAndWait } from '$lib/features/clipboard/clipboard';
	import { getClipboard } from '$lib/features/clipboard/clipboard.store';
	import { getCached as getFolderStatsCached } from '$lib/folderTree/properties/folder-stats-cache';
	import { notifyHint } from '$lib/shared/ui/notify';
	import { dirCache } from '$lib/folderTree/cache/dirCache';
	import { getDirectoryContents } from '$lib/shared/fs.wrapped';
	import { globalSelection } from '$lib/stores/globalSelection.store';
	import { addItemsToRoot as p2AddItems, removePathsFromRoot as p2RemovePaths } from '$lib/P2/store/tree.store';
	import { addItemsToRoot as p3AddItems, removePathsFromRoot as p3RemovePaths } from '$lib/P3/store/tree.store';
	import { suppressWatcherRefresh, clearWatcherSuppression } from '$lib/services/fsWatcher';
	import type { FileItem } from '$lib/shared/core-types';
	import { toast } from '$lib/shared/toast';
	import { validateCopyOperation, validateMoveOperation } from './p23-transfer-validation';
	import { llog } from '$lib/system/logging/llog';
	import { invoke } from '$lib/tauri/ipc';
	import { openConflictDialog, type ConflictFacts, type ConflictDecision } from '$lib/folderTree/contextMenu/conflictService';
	import type { CollisionPolicy } from '$lib/features/clipboard/clipboard';
	import { showSameFolderMoveMessage, showRecursivePasteError } from '$lib/features/clipboard/clipboard-messages';
	import { showErrorModal } from '$lib/features/ui/ErrorModal.svelte';

	let p2Path = $derived($P2_State?.currentFolder ?? '');
	let p1Path = $derived($P1_State?.currentFolder ?? $P1_State?.selectedFolder ?? '');
	let p3Path = $derived($p3CurrentPath ?? '');
	
	// Debug: Log reactive path changes
	$effect(() => {llog('P23-Reactive', 'P2_PATH_CHANGE', p2Path); });
	$effect(() => {llog('P23-Reactive', 'P3_PATH_CHANGE', p3Path); });

	let mode: CompareMode = $state('two-way');
	let scanMode: ScanMode = $state('quick');
	let criteria: Criteria = $state('name-size-date');
	
	// Match criteria checkboxes
	let matchName = $state(true);
	let matchDate = $state(true);
	let matchSize = $state(true);
	let matchCrtDate = $state(false);
	let matchHash = $state(false);
	
	// Build criteria string from checkboxes
	$effect(() => {
		const parts: string[] = [];
		if (matchName) parts.push('name');
		if (matchSize) parts.push('size');
		if (matchDate) parts.push('date');
		if (matchCrtDate) parts.push('crtdate');
		if (matchHash) parts.push('hash');
		
		if (parts.length === 0) {
			criteria = 'name';
		} else if (parts.length === 1) {
			criteria = parts[0] as Criteria;
		} else {
			// Build combined criteria string
			const hasName = parts.includes('name');
			const hasSize = parts.includes('size');
			const hasDate = parts.includes('date');
			const hasHash = parts.includes('hash');
			
			if (hasHash) {
				criteria = 'name-hash';
				scanMode = 'deep'; // Force deep scan for hash
			} else if (hasName && hasSize && hasDate) {
				criteria = 'name-size-date';
			} else if (hasName && hasSize) {
				criteria = 'name-size';
			} else if (hasName && hasDate) {
				criteria = 'name-date';
			} else if (hasName) {
				criteria = 'name';
			} else {
				criteria = 'name-size-date';
			}
		}
	});

	let includeGlobsText = $state('**/*');
	let excludeGlobsText = $state('.git/**\nnode_modules/**\n.DS_Store\nThumbs.db');

	// 🔍 SEARCH: "p23 comparison toggle" - show/hide comparison block
	// Auto-open if returning from Rescan (consumeRescanRequest is one-shot)
	let showComparison = $state(consumeRescanRequest());
	let matchDropdownOpen = $state(false);
	
	// Local filter synced with store
	let filter: CompareFilter = $state('diffs');
	$effect(() => { compareStore.setFilter(filter); });

	let pathsReady = $derived(mode === 'two-way' ? !!p2Path && !!p3Path : !!p1Path && !!p2Path && !!p3Path);
	
	// 🔍 SEARCH: "p23 arrow activation" - arrows enable when panel has selected items
	let isP2Active = $derived($currentPanelFocus === 'P2');
	let isP3Active = $derived($currentPanelFocus === 'P3');
	let p2HasSelection = $derived($globalSelection.activeSelectionPanel === 'P2' && $globalSelection.selectionCount > 0);
	let p3HasSelection = $derived($globalSelection.activeSelectionPanel === 'P3' && $globalSelection.selectionCount > 0);
	let rightEnabled = $derived(p2HasSelection); // P2 has selected items → can copy/move P2→P3 (user can navigate P3 for destination)
	let leftEnabled = $derived(p3HasSelection);  // P3 has selected items → can copy/move P3→P2 (user can navigate P2 for destination)

	// ─── Transfer progress animation on arrow buttons ───
	let transferProgress = $state<{ direction: 'right' | 'left'; type: 'copy' | 'move'; percent: number } | null>(null);
	let transferInterval: ReturnType<typeof setInterval> | null = null;

	/** Start fake progress animation at ~700 MB/s rate, then slow-crawl toward 99% */
	function startTransferProgress(direction: 'right' | 'left', type: 'copy' | 'move', sizeBytes: number) {
		stopTransferProgress();
		const MB = 1024 * 1024;
		const totalMB = Math.max(1, sizeBytes / MB);
		const rateMBps = 700;
		const durationSec = totalMB / rateMBps;
		const stepMs = 200;
		const fastStep = (stepMs / 1000) / durationSec * 100;
		transferProgress = { direction, type, percent: 0 };
		transferInterval = setInterval(() => {
			if (!transferProgress) return;
			const cur = transferProgress.percent;
			// Fast phase: rush to 90% at estimated rate
			// Slow phase: asymptotically crawl toward 99% (never stalls visually)
			const next = cur < 90
				? Math.min(90, cur + fastStep)
				: cur + (99 - cur) * 0.03;           // closes ~3% of remaining gap each tick
			transferProgress = { ...transferProgress, percent: next };
		}, stepMs);
	}

	function stopTransferProgress() {
		if (transferInterval) { clearInterval(transferInterval); transferInterval = null; }
		transferProgress = null;
	}

	function completeTransferProgress() {
		if (transferProgress) {
			transferProgress = { ...transferProgress, percent: 100 };
		}
		if (transferInterval) { clearInterval(transferInterval); transferInterval = null; }
		setTimeout(() => { transferProgress = null; }, 400);
	}

	onDestroy(() => { stopTransferProgress(); });

	function parseLines(s: string): string[] {
		return s
			.split('\n')
			.map((x) => x.trim())
			.filter(Boolean);
	}

	// 🔍 SEARCH: "compare request builder" - maps UI fields into CompareRequest
	function buildRequest(): CompareRequest {
		const includeGlobs = parseLines(includeGlobsText.replace(/,/g, '\n'));
		const excludeGlobs = parseLines(excludeGlobsText);

		const options = {
			mode,
			scanMode,
			criteria,
			includeGlobs,
			excludeGlobs,
			matchCase: false,
			ignoreHidden: true,
			followSymlinks: false,
			excludeOsMeta: true,
			excludeBackup: true,
			excludeVcs: true,
			mtimeToleranceSecs: 2,
			maxHashBytes: 512 * 1024 * 1024
		} as const;

		return mode === 'two-way'
			? { mode, leftPath: p2Path, rightPath: p3Path, options }
			: { mode, leftPath: p1Path, basePath: p2Path, rightPath: p3Path, options };
	}

	async function onStart() {
		if (!pathsReady) return;
		const req = buildRequest();
		await compareStore.start(req);
		// Switch P2+P3 to Details view, hide P23, activate sync scroll
		enterCompareMode();
	}

	async function onStop() {
		await compareStore.stop();
	}
	
	// Click outside to close Match dropdown
	function handleClickOutside(e: MouseEvent) {
		if (!matchDropdownOpen) return;
		const target = e.target as HTMLElement;
		if (!target.closest('.dropdown')) {
			matchDropdownOpen = false;
		}
	}
	
	onMount(() => {
		document.addEventListener('click', handleClickOutside);
	});
	
	onDestroy(() => {
		document.removeEventListener('click', handleClickOutside);
	});
	
	/** Build FileItem[] for the destination from clipboard items */
	function buildDestItems(selectedPaths: string[], destDir: string, nameOverride?: string): FileItem[] {
		const clip = getClipboard();
		
		const now = Date.now();
		return selectedPaths.map((srcPath, idx) => {
			const originalName = srcPath.split(/[\\/]/).pop() || '';
			// Use nameOverride for single-item pastes with conflict rename
			const name = (selectedPaths.length === 1 && nameOverride) ? nameOverride : originalName;
			const destPath = `${destDir}\\${name}`;
			const clipItem = clip.items.find(i => i.path === srcPath);
			const isDir = clipItem ? clipItem.kind === 'folder' : !name.includes('.');
			const size = clipItem?.sizeBytes ?? 0;
			return {
				id: destPath, path: destPath, name,
				kind: isDir ? 'folder' : 'file',
				is_directory: isDir,
				size,
				ext: name.includes('.') ? name.split('.').pop() || '' : '',
				mtime: now, ctime: now,
				modified: new Date().toISOString()
			} as FileItem;
		});
	}

	/** After paste: surgical add to dest panel, remove from source (move only), invalidate cache */
	function updateTreesAfterCopy(selectedPaths: string[], destDir: string, destPanel: 'P2' | 'P3', nameOverride?: string) {
		
		const items = buildDestItems(selectedPaths, destDir, nameOverride);
		const addFn = destPanel === 'P3' ? p3AddItems : p2AddItems;
		addFn(items);
		dirCache.invalidate(destDir);
		
		// After copy, clear clipboard + selection so arrows disable (same as move)
		p23SuppressAutoHide.set(true);
		clearClipboard();
		globalSelection.clearAll();
		setTimeout(() => { p23SuppressAutoHide.set(false); }, 200);
	}

	function updateTreesAfterMove(selectedPaths: string[], srcDir: string, destDir: string, srcPanel: 'P2' | 'P3', destPanel: 'P2' | 'P3', nameOverride?: string) {
		
		const items = buildDestItems(selectedPaths, destDir, nameOverride);
		const addFn = destPanel === 'P3' ? p3AddItems : p2AddItems;
		const removeFn = srcPanel === 'P2' ? p2RemovePaths : p3RemovePaths;
		addFn(items);
		removeFn(selectedPaths);
		dirCache.invalidate(destDir);
		dirCache.invalidate(srcDir);
		
		// After move, source files are gone — clear clipboard + selection so arrows disable
		// But keep P23 panel open (Tab1Layout auto-hide is suppressed via p23KeepOpen flag)
		p23SuppressAutoHide.set(true);
		clearClipboard();
		globalSelection.clearAll();
		setTimeout(() => { p23SuppressAutoHide.set(false); }, 200);
	}

	/** Normalize path for simple comparison: lowercase, backslash, strip trailing sep */
	function normPath(p: string): string {
		return (p || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
	}

	/** Check if two panel paths point to the same folder */
	function isSameDir(a: string, b: string): boolean {
		return !!a && !!b && normPath(a) === normPath(b);
	}

	/** Suggest a 'keep both' name: file.jpg → file (2).jpg */
	function suggestKeepBothName(filename: string): string {
		if (!filename) return 'copy';
		return filename.replace(/\.(?=[^.]+$)/, ' (2).') || `${filename} (2)`;
	}

	/** Probe destination for conflict, show dialog, return collision policy */
	async function resolveConflicts(
		selectedPaths: string[],
		destDir: string
	): Promise<{ skip: boolean; collision: CollisionPolicy; nameOverride?: string } | null> {
		for (const srcPath of selectedPaths) {
			const name = srcPath.split(/[\\/]/).pop() || '';
			try {
				const conflict = await invoke<ConflictFacts>('probe_single_conflict', {
					srcPath,
					targetDir: destDir,
					desiredName: name
				});
				if (!conflict?.exists) continue;

				const decision = await openConflictDialog(conflict).catch(() => null);
				if (!decision) return { skip: true, collision: 'Skip' };

				switch (decision.decision) {
					case 'keep_source':
						return { skip: false, collision: 'Overwrite' };
					case 'keep_destination':
						return { skip: true, collision: 'Skip' };
					case 'keep_both':
						return {
							skip: false,
							collision: 'Skip',
							nameOverride: decision.name || conflict.suggested_name || suggestKeepBothName(conflict.filename)
						};
					case 'rename':
						return { skip: false, collision: 'Skip', nameOverride: decision.name || conflict.filename };
					default:
						return { skip: false, collision: 'SmartRename' };
				}
			} catch (err) {
				console.warn('[P23] Conflict probe failed for', name, err);
			}
		}
		return null; // no conflicts
	}

	/** Format disk space error message with drive letter */
	function formatDiskSpaceMessage(mountPoint: string): string {
		return `There isn't enough space on ${mountPoint} to copy these items.\nFree up some space and try again.`;
	}

	/** Format disk space details: Free/Required in GB */
	function formatDiskSpaceDetails(details: any): string {
		if (!details?.freeBytes || !details?.requiredBytes) return '';
		const freeGB = (details.freeBytes / (1024 ** 3)).toFixed(2);
		const reqGB = (details.requiredBytes / (1024 ** 3)).toFixed(2);
		return `Free space: ${freeGB} GB\nRequired: ${reqGB} GB`;
	}

	/**
	 * Gather sizes and types for selected paths.
	 * Tries dirCache first, falls back to fetching from backend on cache miss.
	 */
	async function gatherSizesAndTypes(
		paths: string[]
	): Promise<{ sizes: Map<string, number>; kinds: Map<string, string> }> {
		const sizes = new Map<string, number>();
		const kinds = new Map<string, string>();

		// Group paths by parent directory to batch lookups
		const byParent = new Map<string, string[]>();
		for (const p of paths) {
			const lastSep = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
			if (lastSep === -1) continue;
			let parent = p.substring(0, lastSep);
			// Drive roots: "D:" → "D:\\"
			if (parent.length === 2 && parent.charAt(1) === ':') parent += '\\';
			if (!byParent.has(parent)) byParent.set(parent, []);
			byParent.get(parent)!.push(p);
		}

		for (const [parentPath, childPaths] of byParent) {
			// Try cache first, fetch on miss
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
				let size = item.size;
				if (!size && isFolder) {
					const folderStats = getFolderStatsCached(filePath);
					if (folderStats?.stats?.size_bytes) size = folderStats.stats.size_bytes;
				}
				if (size && size > 0) sizes.set(filePath, size);
			}
		}

		return { sizes, kinds };
	}

	/** Atomic paste: set clipboard → invoke backend → wait for done */
	async function atomicPaste(destDir: string, collision?: CollisionPolicy, nameOverride?: string): Promise<void> {
		const [opId, waitPromise] = await pasteAndWait({
			targetDir: destDir,
			...(collision ? { collision } : {}),
			...(nameOverride ? { targetNameOverride: nameOverride } : {})
		});
		await waitPromise;
	}

	// Transfer handlers - validate, copy/cut selection, then paste to target panel
	async function handleCopyRight() {
		// Read fresh store values at click time to avoid stale reactive variables
		const freshP2Path = get(P2_State)?.currentFolder ?? '';
		const freshP3Path = get(p3CurrentPath) ?? '';
		
		
		// Use fresh values for all operations
		const targetPath = freshP3Path;
		const sourcePath = freshP2Path;
		
		if (!rightEnabled || !targetPath) {
			return;
		}
		const selectedPaths = globalSelection.getSelectedPaths('P2');
		if (selectedPaths.length === 0) {
			notifyHint({ messageKey: 'paste.copy_no_selection' });
			return;
		}

		const validation = await validateCopyOperation(selectedPaths, sourcePath, targetPath);
		if (!validation.valid) {
			if (validation.errorType === 'subfolder-recursion') {
				const itemName = (validation.details?.sourcePath as string)?.split(/[\/]/).pop() || 'folder';
				showRecursivePasteError(itemName);
			} else if (validation.errorType === 'disk-space') {
				const mountPoint = (validation.details?.mountPoint as string) || 'the target drive';
				showErrorModal({
					title: 'Not enough disk space',
					message: formatDiskSpaceMessage(mountPoint),
					details: formatDiskSpaceDetails(validation.details)
				});
			} else {
				notifyHint({ messageKey: 'p23.copy.not_allowed' });
			}
			return;
		}
		if (validation.details?.sameFolderCopy) {
			notifyHint({ messageKey: 'compare.same_folder_copy' });
		}

		const conflictResult = await resolveConflicts(selectedPaths, targetPath);
		if (conflictResult?.skip) return;
		
		// Gather sizes from dirCache before setting clipboard
		const { sizes, kinds } = await gatherSizesAndTypes(selectedPaths);
		
		await setClipboard('Copy', selectedPaths, 'P2', sizes, kinds);
		// Suppress watcher BEFORE paste to prevent full refresh race
		suppressWatcherRefresh([targetPath], 5000);
		const totalBytes = [...sizes.values()].reduce((a, b) => a + b, 0);
		startTransferProgress('right', 'copy', totalBytes);
		try {
			const pasteStart = performance.now();
			await atomicPaste(targetPath, conflictResult?.collision, conflictResult?.nameOverride);
			const pasteDuration = performance.now() - pasteStart;
			completeTransferProgress();
			updateTreesAfterCopy(selectedPaths, targetPath, 'P3', conflictResult?.nameOverride);
		} catch (e: any) {
			console.error('[P23] Copy right failed:', e);
			stopTransferProgress();
			notifyHint({ messageKey: 'p23.copy.failed' });
		}
	}

		async function handleCopyLeft() {
		// Read fresh store values at click time
		const freshP2Path = get(P2_State)?.currentFolder ?? '';
		const freshP3Path = get(p3CurrentPath) ?? '';
		
		
		const targetPath = freshP2Path;
		const sourcePath = freshP3Path;
		
		if (!leftEnabled || !targetPath) {
			return;
		}
		const selectedPaths = globalSelection.getSelectedPaths('P3');
		if (selectedPaths.length === 0) {
			notifyHint({ messageKey: 'paste.copy_no_selection' });
			return;
		}

		const validation = await validateCopyOperation(selectedPaths, sourcePath, targetPath);
		if (!validation.valid) {
			if (validation.errorType === 'subfolder-recursion') {
				const itemName = (validation.details?.sourcePath as string)?.split(/[\/]/).pop() || 'folder';
				showRecursivePasteError(itemName);
			} else if (validation.errorType === 'disk-space') {
				const mountPoint = (validation.details?.mountPoint as string) || 'the target drive';
				showErrorModal({
					title: 'Not enough disk space',
					message: formatDiskSpaceMessage(mountPoint),
					details: formatDiskSpaceDetails(validation.details)
				});
			} else {
				notifyHint({ messageKey: 'p23.copy.not_allowed' });
			}
			return;
		}
		if (validation.details?.sameFolderCopy) {
			notifyHint({ messageKey: 'compare.same_folder_copy' });
		}

		const conflictResult = await resolveConflicts(selectedPaths, targetPath);
		if (conflictResult?.skip) return;
		
		// Gather sizes from dirCache before setting clipboard
		const { sizes, kinds } = await gatherSizesAndTypes(selectedPaths);
		await setClipboard('Copy', selectedPaths, 'P3', sizes, kinds);
		// Suppress watcher BEFORE paste to prevent full refresh race
		suppressWatcherRefresh([targetPath], 5000);
		const totalBytes = [...sizes.values()].reduce((a, b) => a + b, 0);
		startTransferProgress('left', 'copy', totalBytes);
		try {
			const pasteStart = performance.now();
			await atomicPaste(targetPath, conflictResult?.collision, conflictResult?.nameOverride);
			const pasteDuration = performance.now() - pasteStart;
			completeTransferProgress();
			updateTreesAfterCopy(selectedPaths, targetPath, 'P2', conflictResult?.nameOverride);
		} catch (e: any) {
			console.error('[P23] Copy left failed:', e);
			stopTransferProgress();
			notifyHint({ messageKey: 'p23.copy.failed' });
		}
	}

	async function handleMoveRight() {
		// Read fresh store values at click time
		const freshP2Path = get(P2_State)?.currentFolder ?? '';
		const freshP3Path = get(p3CurrentPath) ?? '';
		
		
		const targetPath = freshP3Path;
		const sourcePath = freshP2Path;
		
		if (!rightEnabled || !targetPath) {
			return;
		}
		const selectedPaths = globalSelection.getSelectedPaths('P2');
		if (selectedPaths.length === 0) {
			notifyHint({ messageKey: 'paste.cut_no_selection' });
			return;
		}
		if (isSameDir(sourcePath, targetPath)) {
			const clipItems = selectedPaths.map(path => ({ path, is_directory: false }));
			await showSameFolderMoveMessage(clipItems);
			return;
		}

		const validation = await validateMoveOperation(selectedPaths, sourcePath, targetPath);
		if (!validation.valid) {
			if (validation.errorType === 'subfolder-recursion') {
				const itemName = (validation.details?.sourcePath as string)?.split(/[\\/]/).pop() || 'folder';
				showRecursivePasteError(itemName);
			} else if (validation.errorType === 'disk-space') {
				const mountPoint = (validation.details?.mountPoint as string) || 'the target drive';
				showErrorModal({
					title: 'Not enough disk space',
					message: formatDiskSpaceMessage(mountPoint),
					details: formatDiskSpaceDetails(validation.details)
				});
			} else {
				notifyHint({ messageKey: 'p23.move.not_allowed' });
			}
			return;
		}

		const conflictResult = await resolveConflicts(selectedPaths, targetPath);
		if (conflictResult?.skip) return;
		
		// Gather sizes from dirCache before setting clipboard
		const { sizes, kinds } = await gatherSizesAndTypes(selectedPaths);
		await setClipboard('Cut', selectedPaths, 'P2', sizes, kinds);
		// Suppress watcher BEFORE paste to prevent full refresh race
		suppressWatcherRefresh([sourcePath, targetPath], 5000);
		const totalBytes = [...sizes.values()].reduce((a, b) => a + b, 0);
		startTransferProgress('right', 'move', totalBytes);
		try {
			const pasteStart = performance.now();
			//'P23-Perf', 'PASTE_START', `dest=${targetPath}|count=${selectedPaths.length}`);
			await atomicPaste(targetPath, conflictResult?.collision, conflictResult?.nameOverride);
			const pasteDuration = performance.now() - pasteStart;
			completeTransferProgress();
			updateTreesAfterMove(selectedPaths, sourcePath, targetPath, 'P2', 'P3', conflictResult?.nameOverride);
		} catch (e: any) {
			console.error('[P23] Move right failed:', e);
			stopTransferProgress();
			notifyHint({ messageKey: 'p23.move.failed' });
		}
	}

	async function handleMoveLeft() {
		// Read fresh store values at click time
		const freshP2Path = get(P2_State)?.currentFolder ?? '';
		const freshP3Path = get(p3CurrentPath) ?? '';
		
		
		const targetPath = freshP2Path;
		const sourcePath = freshP3Path;
		
		if (!leftEnabled || !targetPath) {
			return;
		}
		const selectedPaths = globalSelection.getSelectedPaths('P3');
		if (selectedPaths.length === 0) {
			notifyHint({ messageKey: 'paste.cut_no_selection' });
			return;
		}
		if (isSameDir(sourcePath, targetPath)) {
			const clipItems = selectedPaths.map(path => ({ path, is_directory: false }));
			await showSameFolderMoveMessage(clipItems);
			return;
		}

		const validation = await validateMoveOperation(selectedPaths, sourcePath, targetPath);
		if (!validation.valid) {
			if (validation.errorType === 'subfolder-recursion') {
				const itemName = (validation.details?.sourcePath as string)?.split(/[\\/]/).pop() || 'folder';
				showRecursivePasteError(itemName);
			} else if (validation.errorType === 'disk-space') {
				const mountPoint = (validation.details?.mountPoint as string) || 'the target drive';
				showErrorModal({
					title: 'Not enough disk space',
					message: formatDiskSpaceMessage(mountPoint),
					details: formatDiskSpaceDetails(validation.details)
				});
			} else {
				notifyHint({ messageKey: 'p23.move.not_allowed' });
			}
			return;
		}

		const conflictResult = await resolveConflicts(selectedPaths, targetPath);
		if (conflictResult?.skip) return;
		
		// Gather sizes from dirCache before setting clipboard
		const { sizes, kinds } = await gatherSizesAndTypes(selectedPaths);
		await setClipboard('Cut', selectedPaths, 'P3', sizes, kinds);
		// Suppress watcher BEFORE paste to prevent full refresh race
		suppressWatcherRefresh([sourcePath, targetPath], 5000);
		const totalBytes = [...sizes.values()].reduce((a, b) => a + b, 0);
		startTransferProgress('left', 'move', totalBytes);
		try {
			const pasteStart = performance.now();
			await atomicPaste(targetPath, conflictResult?.collision, conflictResult?.nameOverride);
			const pasteDuration = performance.now() - pasteStart;
			completeTransferProgress();
			updateTreesAfterMove(selectedPaths, sourcePath, targetPath, 'P3', 'P2', conflictResult?.nameOverride);
		} catch (e: any) {
			console.error('[P23] Move left failed:', e);
			stopTransferProgress();
			notifyHint({ messageKey: 'p23.move.failed' });
		}
	}
</script>

<div class="h-full w-full flex flex-col items-center gap-2 py-2 border-l border-r border-base-300 bg-base-100 relative">
	<!-- Close button (top-right) -->
	<button
		class="p23-close-btn"
		title="Close actions panel"
		aria-label="Close actions panel"
		onclick={() => p23Actions.userClose()}
	>
		<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
			<path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
		</svg>
	</button>

	<!-- ═══════════════════════════════════════════ -->
	<!-- COMPARISON BLOCK (collapsible)             -->
	<!-- ═══════════════════════════════════════════ -->
	<div class="flex flex-col gap-1 w-full items-center">
		<!-- Toggle button -->
		<button
			class="compare-toggle-btn"
			title={showComparison ? 'Click to hide comparison settings' : 'Click to show comparison settings'}
			onclick={() => (showComparison = !showComparison)}
		>
			<span>⇌</span>
		</button>

		{#if showComparison}
			<div class="flex flex-col gap-2 w-full items-center px-1">
				<!-- Mode -->
			<select bind:value={mode} class="select select-bordered select-xs w-full max-w-xs">
				<option value="two-way">2-way (P2 ↔ P3)</option>
				<option value="three-way">3-way (P1 ↔ P2 ↔ P3)</option>
			</select>
				<!-- Scan -->
			<select bind:value={scanMode} class="select select-bordered select-xs w-full max-w-xs">
				<option value="quick">Quick</option>
				<option value="deep">Deep (hash)</option>
			</select>
				<!-- Filter -->
			<select bind:value={filter} class="select select-bordered select-xs w-full max-w-xs">
				<option value="all">All</option>
				<option value="diffs">Diffs</option>
				<option value="same">Same</option>
				<option value="left-only">Left-only</option>
				<option value="right-only">Right-only</option>
				<option value="errors">Errors</option>
				{#if mode === 'three-way'}
					<option value="conflicts">Conflicts</option>
				{/if}
			</select>
				<!-- Match -->
				<div class="dropdown dropdown-bottom" class:dropdown-open={matchDropdownOpen}>
					<button tabindex="0" class="btn btn-xs btn-ghost" onclick={() => matchDropdownOpen = !matchDropdownOpen}>Match</button>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div tabindex="0" class="dropdown-content absolute z-[59] p-2 shadow bg-base-100 rounded-box w-auto min-w-fit left-1/2 -translate-x-1/2" onkeydown={(e) => e.key === 'Escape' && (matchDropdownOpen = false)}>
						<div class="form-control">
							<label class="label cursor-pointer py-1 justify-start gap-2">
								<input type="checkbox" bind:checked={matchName} class="checkbox checkbox-xs" />
								<span class="label-text text-xs">Name</span>
							</label>
							<label class="label cursor-pointer py-1 justify-start gap-2">
								<input type="checkbox" bind:checked={matchDate} class="checkbox checkbox-xs" />
								<span class="label-text text-xs">Date</span>
							</label>
							<label class="label cursor-pointer py-1 justify-start gap-2">
								<input type="checkbox" bind:checked={matchSize} class="checkbox checkbox-xs" />
								<span class="label-text text-xs">Size</span>
							</label>
							<label class="label cursor-pointer py-1 justify-start gap-2">
								<input type="checkbox" bind:checked={matchCrtDate} class="checkbox checkbox-xs" />
								<span class="label-text text-xs">CRT Date</span>
							</label>
							<label class="label cursor-pointer py-1 justify-start gap-2">
								<input type="checkbox" bind:checked={matchHash} class="checkbox checkbox-xs" />
								<span class="label-text text-xs">HASH</span>
							</label>
						</div>
					</div>
				</div>

				<!-- Patterns -->
				<div class="dropdown dropdown-right">
					<div tabindex="0" role="button" class="btn btn-xs btn-ghost">Globs</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<div tabindex="0" class="dropdown-content fixed z-[59] p-3 shadow bg-base-100 rounded-box w-72">
						<div class="form-control">
							<label class="text-xs opacity-70">
								<span>Include (comma or newline)</span>
								<textarea class="textarea textarea-bordered textarea-xs w-full mt-1" rows="3" bind:value={includeGlobsText}></textarea>
							</label>
						</div>
						<div class="form-control mt-2">
							<label class="text-xs opacity-70">
								<span>Exclude (newline)</span>
								<textarea class="textarea textarea-bordered textarea-xs w-full mt-1" rows="5" bind:value={excludeGlobsText}></textarea>
							</label>
						</div>
					</div>
				</div>

				<!-- Compare start/stop -->
				<button
					class="start-compare-btn"
					class:active={compareStore.active}
					disabled={!pathsReady}
					onclick={compareStore.active ? onStop : onStart}
				>
					{compareStore.active ? 'Stop' : 'Start'}
				</button>

				<!-- Status -->
				<div class="w-full px-1 text-[10px] opacity-70 leading-tight text-center">
					<div>{compareStore.active ? 'Active' : 'Idle'}</div>
					<div>{compareStore.progress.scanned} scan</div>
					<div>{compareStore.progress.hashed} hash</div>
				</div>
			</div>
		{/if}
	</div>

	<div class="divider my-1 h-px w-full"></div>

	<!-- ═══════════════════════════════════════════ -->
	<!-- TRANSFER BLOCK                              -->
	<!-- ═══════════════════════════════════════════ -->
	<div class="flex flex-col gap-2 w-full items-center">
		<!-- Copy section -->
		<span class="text-[10px] font-semibold text-base-content/50 uppercase tracking-wider px-1 text-center w-full">Copy</span>
		<div class="flex flex-col gap-1 items-center">
			<button
				class="arrow-btn {rightEnabled && !transferProgress ? 'arrow-active' : 'arrow-inactive'}"
				title="Copy to Right (P3)"
				disabled={!rightEnabled || !!transferProgress}
				onclick={handleCopyRight}
			>
				{#if transferProgress?.direction === 'right' && transferProgress?.type === 'copy'}
					<div class="arrow-progress-fill" style="width: {transferProgress.percent}%"></div>
					<span class="arrow-progress-text">{Math.round(transferProgress.percent)}%</span>
				{:else}
					<svg class="w-6 h-6" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="0.5">
						<path d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z" transform="rotate(90 12 12)" />
					</svg>
				{/if}
			</button>
			<button
				class="arrow-btn {leftEnabled && !transferProgress ? 'arrow-active' : 'arrow-inactive'}"
				title="Copy to Left (P2)"
				disabled={!leftEnabled || !!transferProgress}
				onclick={handleCopyLeft}
			>
				{#if transferProgress?.direction === 'left' && transferProgress?.type === 'copy'}
					<div class="arrow-progress-fill" style="width: {transferProgress.percent}%"></div>
					<span class="arrow-progress-text">{Math.round(transferProgress.percent)}%</span>
				{:else}
					<svg class="w-6 h-6" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="0.5">
						<path d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z" transform="rotate(-90 12 12)" />
					</svg>
				{/if}
			</button>
		</div>

		<!-- Separator between Copy and Move -->
		<div class="divider my-2 h-px w-full"></div>

		<!-- Move section -->
		<span class="text-[10px] font-semibold text-base-content/50 uppercase tracking-wider px-1 text-center w-full">Move</span>
		<div class="flex flex-col gap-1 items-center">
			<button
				class="arrow-btn {rightEnabled && !transferProgress ? 'arrow-active' : 'arrow-inactive'}"
				title="Move to Right (P3)"
				disabled={!rightEnabled || !!transferProgress}
				onclick={handleMoveRight}
			>
				{#if transferProgress?.direction === 'right' && transferProgress?.type === 'move'}
					<div class="arrow-progress-fill" style="width: {transferProgress.percent}%"></div>
					<span class="arrow-progress-text">{Math.round(transferProgress.percent)}%</span>
				{:else}
					<svg class="w-6 h-6" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="0.5">
						<path d="M14 4l-1.41 1.41L17.17 10H2v2h15.17l-4.58 4.59L14 18l6-6-6-6z" />
					</svg>
				{/if}
			</button>
			<button
				class="arrow-btn {leftEnabled && !transferProgress ? 'arrow-active' : 'arrow-inactive'}"
				title="Move to Left (P2)"
				disabled={!leftEnabled || !!transferProgress}
				onclick={handleMoveLeft}
			>
				{#if transferProgress?.direction === 'left' && transferProgress?.type === 'move'}
					<div class="arrow-progress-fill" style="width: {transferProgress.percent}%"></div>
					<span class="arrow-progress-text">{Math.round(transferProgress.percent)}%</span>
				{:else}
					<svg class="w-6 h-6" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="0.5">
						<path d="M10 4l1.41 1.41L6.83 10H22v2H6.83l4.58 4.59L10 18l-6-6 6-6z" />
					</svg>
				{/if}
			</button>
		</div>
	</div>
</div>

<style>
	.divider {
		border-top: 1px solid oklch(var(--bc) / 0.1);
	}

	/* Compare toggle button - center icon vertically and horizontally */
	.compare-toggle-btn {
		width: 100%;
		height: 32px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: transparent;
		border: none;
		cursor: pointer;
		padding: 0;
		margin: 0;
	}
	.compare-toggle-btn span {
		font-size: 1.5rem;
		line-height: 1;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.compare-toggle-btn:hover span {
		color: rgb(59 130 246); /* blue-500 */
	}

	/* Start Compare button */
	.start-compare-btn {
		width: 100%;
		max-width: 12rem;
		height: 1.75rem;
		padding: 0 0.75rem;
		border: 1px solid oklch(var(--bc) / 0.2);
		border-radius: 0.375rem;
		background: oklch(var(--b1));
		color: oklch(var(--bc));
		font-size: 0.875rem;
		cursor: pointer;
		transition: color 0.15s ease, border-color 0.15s ease;
	}
	.start-compare-btn:hover {
		color: rgb(59 130 246); /* blue-500 */
		border-color: rgb(59 130 246);
	}
	.start-compare-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.start-compare-btn.active {
		color: oklch(var(--er));
		border-color: oklch(var(--er));
	}
	.start-compare-btn.active:hover {
		color: oklch(var(--er));
	}

	/* Close button - top right corner */
	.p23-close-btn {
		position: absolute;
		top: 2px;
		right: 2px;
		width: 20px;
		height: 20px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: transparent;
		border: none;
		cursor: pointer;
		border-radius: 0.25rem;
		color: oklch(var(--bc) / 0.4);
		transition: color 0.15s ease, background 0.15s ease;
	}
	.p23-close-btn:hover {
		color: oklch(var(--er));
		background: oklch(var(--er) / 0.1);
	}

	/* Arrow buttons: transparent bg, bold icon */
	.arrow-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 36px;
		border-radius: 0.375rem;
		background: transparent;
		border: none;
		cursor: pointer;
		transition: color 0.15s ease, opacity 0.15s ease;
		position: relative;
		overflow: hidden;
	}

	/* Progress fill bar inside arrow button */
	.arrow-progress-fill {
		position: absolute;
		top: 0;
		left: 0;
		height: 100%;
		background: oklch(var(--p) / 0.25);
		transition: width 0.2s ease;
		border-radius: 0.375rem;
		pointer-events: none;
	}
	.arrow-progress-text {
		position: relative;
		z-index: 1;
		font-size: 9px;
		font-weight: 700;
		color: oklch(var(--p));
		pointer-events: none;
	}

	/* Active: blue bold on transparent */
	.arrow-active {
		color: oklch(var(--p));
		font-weight: 700;
	}
	.arrow-active:hover {
		color: oklch(var(--pf));
		background: oklch(var(--p) / 0.1);
	}

	/* Inactive: gray bold on transparent */
	.arrow-inactive {
		color: oklch(var(--bc) / 0.25);
		cursor: not-allowed;
		opacity: 0.6;
	}
</style>
