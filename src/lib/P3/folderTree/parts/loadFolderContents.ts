import type { FileItem } from '$lib/shared/core-types';
import { invokeSafe } from '$lib/shared/invokeSafe';
import { get } from 'svelte/store';
import { sortGroupStore } from '$lib/P3/store/sortGroup.store';
import { appSettings } from '$lib/features/settings/settings-store';

/**
 * Load folder contents for P3
 * P3 uses a different architecture than P2, so has its own loader
 * Supports only_files parameter for filtering folders when grouping
 */
export async function loadFolderContents(path: string, timeoutMs = 10000): Promise<FileItem[]> {
	// 🔥 Calculate only_files flag based on current sort/group state
	const store = get(sortGroupStore);
	const onlyFiles =
		store.mode === 'group' &&
		(store.groupKey === 'dateModified' || store.groupKey === 'dateCreated') &&
		(store.groupOnlyFiles?.[store.groupKey as 'dateModified' | 'dateCreated'] ?? false);

	// 🔥 Get visibility settings (same as P2)
	const settings = get(appSettings);

	// ✅ Call list_dir with visibility settings (matches P2 behavior)
	const res = await invokeSafe<FileItem[]>(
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
		{ timeoutMs }
	);

	return Array.isArray(res) ? res : [];
}
