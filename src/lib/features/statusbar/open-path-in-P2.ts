/**
 * openPathInP2.ts
 * Used by: StatusBar.svelte
 * Purpose: Navigates P2 panel to a specified folder path by dispatching a folderSelected custom event
 * Trigger: User clicks disk mount point in status bar system metrics
 * Event Flow: openPathInP2(path) → parse drive/folder name → dispatch folderSelected event → P2 panel listener navigates to path
 * Functions: openPathInP2(path) - dispatches folderSelected event with path details
 */

export function openPathInP2(path: string) {
	if (typeof window === 'undefined') {
		return;
	}

	const isDrive = /:\\$/.test(path);
	const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;

	window.dispatchEvent(
		new CustomEvent('folderSelected', {
			detail: {
				path,
				name,
				isDirectory: true,
				isDrive
			}
		})
	);
}
