import { parentOf } from '../NavigationHistory/pathUtils';
import { normalizePathSafe } from '$lib/P2/utils/breadcrumbPath';

export interface NavigationActionsContext {
	navigateTo(path: string, name: string, skipHistory?: boolean): Promise<void>;
	extractFolderName(path: string): string;
	getCurrentPath(): string;
}

export function createNavigationActions(ctx: NavigationActionsContext) {
	async function goUp() {
		const currentPath = ctx.getCurrentPath();
		const parent = parentOf(currentPath);

		console.log('[P3-Navigation] goUp() called:', {
			currentPath,
			parent,
			hasParent: !!parent
		});

		if (!parent) {
			console.log('[P3-Navigation] ⚠️ No parent available (already at root)');
			return;
		}

		try {
			const parentName = ctx.extractFolderName(parent);
			console.log('[P3-Navigation] 📂 Extracting parent name:', { parent, parentName });

			console.log('[P3-Navigation] 🚀 Calling navigateTo with:', { parent, parentName });
			await ctx.navigateTo(parent, parentName, false);
			console.log('[P3-Navigation] ✅ Navigation completed successfully');
		} catch (err) {
			console.error('[P3-Navigation] ❌ Navigation failed:', err);
			throw err;
		}
	}

	async function handleBreadcrumbNavigate(path: string) {
		if (!path) return;
		const normalizedPath = normalizePathSafe(path) ?? path;
		const current = ctx.getCurrentPath();
		const normalizedCurrent = normalizePathSafe(current) ?? current;
		if (normalizedPath === normalizedCurrent) return;
		await ctx.navigateTo(normalizedPath, ctx.extractFolderName(normalizedPath));
	}

	return {
		goUp,
		handleBreadcrumbNavigate
	};
}
