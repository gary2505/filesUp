import type { FileItem } from '$lib/shared/core-types';
import { request } from '$lib/system/async/request';
import { InflightGate } from '$lib/system/async/inflight-gate';
import { invokeOp } from '$lib/tauri/invoke-op';
import { CanceledError } from '$lib/system/async/errors';
import { dirCache } from '$lib/folderTree/cache/dirCache';
import { gps } from '$lib/system/GPS';
import { appSettings } from '$lib/features/settings/settings-store';
import { get } from 'svelte/store';

export const fsGate = new InflightGate(); // reuse per panel if you want "latest only"

export async function loadFolderContents(
	path: string,
	signal?: AbortSignal,
	panel: 'P1' | 'P2' | 'P3' = 'P2'
): Promise<FileItem[]> {
	// console.log('📡 [FRONTEND] loadFolderContents CALLED for:', path);

	// 🔥 Check cache first (instant return if hit)
	const cached = dirCache.get(path);
	if (cached) {
		// console.log('⚡ [CACHE HIT] Returning cached data for:', path, { count: cached.length });
		return cached;
	}

	// console.log('💾 [CACHE MISS] Loading from backend:', path);

	const settings = get(appSettings);
	// console.log('[loadFolderContents] 🔍 CALLING list_dir with settings:', {
	//   path,
	//   showHiddenFiles: settings.showHiddenFiles,
	//   showHiddenFolders: settings.showHiddenFolders,
	//   showDotFolders: settings.showDotFolders,
	//   showSystemFiles: settings.showSystemFiles,
	//   showProtectedSystemFolders: settings.showProtectedSystemFolders
	// });

	// 🔥 Use new invokeOp with GPS tracking
	const op = invokeOp<FileItem[]>(
		'list_dir',
		{
			path,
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

	try {
		const data = await op.promise;

		console.log('📡 [FRONTEND] Received data:', {
			path,
			itemCount: data.length,
			firstItem: data[0],
			firstItemDates: data[0]
				? {
						mtime: (data[0] as any).mtime,
						ctime: (data[0] as any).ctime,
						modifiedAt: (data[0] as any).modifiedAt
					}
				: null
		});

		// 🔥 Cache the result (30s TTL)
		dirCache.set(path, data);
		console.log('💾 [CACHED] Stored in cache:', path);

		return data;
	} catch (err) {
		console.error('❌ [LOAD ERROR]', path, err);
		throw err;
	}
}
