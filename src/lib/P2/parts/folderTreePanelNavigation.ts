import { parentOf } from '$lib/P2/NavigationHistory/pathUtils';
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

		// console.log('[P2-Navigation] goUp() called:', {
		//   currentPath,
		//   parent,
		//   hasParent: !!parent
		// });

		if (!parent) {
			console.log('[P2-Navigation] ⚠️ No parent available (already at root)');
			return;
		}

		try {
			const parentName = ctx.extractFolderName(parent);
			// console.log('[P2-Navigation] 📂 Extracting parent name:', { parent, parentName });

			// console.log('[P2-Navigation] 🚀 Calling navigateTo with:', { parent, parentName });
			await ctx.navigateTo(parent, parentName, false);
			// console.log('[P2-Navigation] ✅ Navigation completed successfully');
		} catch (err) {
			console.error('[P2-Navigation] ❌ Navigation failed:', err);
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
