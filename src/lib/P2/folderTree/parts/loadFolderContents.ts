import type { FileItem } from '$lib/shared/core-types';
import { request } from '$lib/system/async/request';
import { InflightGate } from '$lib/system/async/inflight-gate';
import { invokeOp } from '$lib/tauri/invoke-op';
import { CanceledError } from '$lib/system/async/errors';
import { dirCache } from '$lib/folderTree/cache/dirCache';
import { gps } from '$lib/system/GPS';
import { get } from 'svelte/store';
import { sortGroupStore } from '$lib/P2/store/sortGroup.store';
import { appSettings } from '$lib/features/settings/settings-store';

export const fsGate = new InflightGate(); // reuse per panel if you want "latest only"

export async function loadFolderContents(
	path: string,
	signal?: AbortSignal,
	panel: 'P1' | 'P2' | 'P3' = 'P2'
): Promise<FileItem[]> {
	console.log('[P2-LOAD] 🚀 START loadFolderContents:', path);

	// 🔥 Check cache first (instant return if hit)
	const cached = dirCache.get(path);
	if (cached) {
		console.log('[P2-LOAD] ⚡ CACHE HIT:', path, 'count:', cached.length);
		return cached;
	}

	console.log('[P2-LOAD] 💾 CACHE MISS - calling backend:', path);

	// 🔥 Calculate only_files flag based on current sort/group state
	const store = get(sortGroupStore);
	const onlyFiles =
		store.mode === 'group' &&
		(store.groupKey === 'dateModified' || store.groupKey === 'dateCreated') &&
		(store.groupOnlyFiles?.[store.groupKey as 'dateModified' | 'dateCreated'] ?? false);

	// 🔥 Get visibility settings
	const settings = get(appSettings);
	console.log('[P2-LOAD] 📋 SETTINGS READ:', {
		showHiddenFiles: settings.showHiddenFiles,
		showHiddenFolders: settings.showHiddenFolders,
		showDotFolders: settings.showDotFolders,
		showSystemFiles: settings.showSystemFiles,
		showProtectedSystemFolders: settings.showProtectedSystemFolders
	});

	// 🔥 Use new invokeOp with GPS tracking
	const op = invokeOp<FileItem[]>(
		'list_dir',
		{
			path,
			only_files: onlyFiles,
			showHiddenFiles: settings.showHiddenFiles,
			showHiddenFolders: settings.showHiddenFolders,
			showSystemFiles: settings.showSystemFiles,
			showProtectedSystemFolders: settings.showProtectedSystemFolders,
			showDotFolders: settings.showDotFolders
		},
		{
			opName: 'fs.loadFolder',
			panel,
			latestGate: fsGate,
			signal,
			timeoutMs: 30000 // 30 seconds for large folders
		}
	);

	console.log('[P2-LOAD] 📤 INVOKE SENT to backend');

	try {
		const data = await op.promise;

		console.log('[P2-LOAD] 📥 RECEIVED FROM BACKEND:', {
			path,
			itemCount: data.length,
			folderNames: data.filter((d: FileItem) => d.kind === 'folder').map((d: FileItem) => d.name),
			hasDotFolders: data.some((d: FileItem) => d.name.startsWith('.'))
		});

		// 🔥 Cache the result (30s TTL)
		dirCache.set(path, data);
		console.log('[P2-LOAD] 💾 CACHED:', path);

		return data;
	} catch (err) {
		console.error('❌ [LOAD ERROR]', path, err);
		throw err;
	}
}
