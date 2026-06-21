// =============================================
// Context Menu Hit Detection
// Determines WHERE user right-clicked (empty, icon, name, chevron, column)
// =============================================

export type HitZone = 'empty' | 'chevron' | 'icon' | 'name' | 'column';

export interface ContextHit {
	zone: HitZone;
	itemPath: string | null;
	isFolder: boolean;
}

/**
 * Detect where user right-clicked by traversing DOM ancestors
 * Returns hit zone + item path (if any)
 */
export function detectContextHit(event: MouseEvent): ContextHit {
	let target = event.target as HTMLElement | null;

	// Traverse up to find first element with data-hit-zone
	while (target && target !== document.body) {
		const zone = target.getAttribute('data-hit-zone') as HitZone | null;

		if (zone) {
			const itemPath = target.getAttribute('data-item-path');
			const isFolder = target.getAttribute('data-is-folder') === 'true';

			return {
				zone,
				itemPath: itemPath || null,
				isFolder
			};
		}

		target = target.parentElement;
	}

	// Default: clicked on empty space
	return {
		zone: 'empty',
		itemPath: null,
		isFolder: false
	};
}

/**
 * Resolve paste target based on hit zone
 */
export function resolvePasteTarget(hit: ContextHit, currentFolder: string): string {
	// Empty space → current folder
	if (hit.zone === 'empty' || !hit.itemPath) {
		return currentFolder;
	}

	// Folder → inside that folder
	if (hit.isFolder) {
		return hit.itemPath;
	}

	// File → parent folder (same level)
	return currentFolder;
}

/**
 * Check if clipboard operation can paste to target
 */
export function canPaste(
	clipState: { kind: string | null; items: any[] },
	hit: ContextHit,
	currentFolder: string
): boolean {
	if (!clipState.items?.length || !clipState.kind) return false;

	const target = resolvePasteTarget(hit, currentFolder);

	// For Cut: prevent moving to same parent (no-op)
	if (clipState.kind === 'Cut') {
		const allSameParent = clipState.items.every((item) => {
			const parent = item.path.split(/[\\/]/).slice(0, -1).join('/');
			return parent === target.replace(/\\/g, '/');
		});
		if (allSameParent) return false;
	}

	return true;
}

/**
 * Determine which menu actions to show based on hit zone
 */
export function getMenuActions(
	hit: ContextHit,
	hasSelection: boolean,
	hasClipboard: boolean
): {
	showCopy: boolean;
	showCut: boolean;
	showPaste: boolean;
	showDelete: boolean;
	showRename: boolean;
	showCancel: boolean;
	showPermanentDelete: boolean;
} {
	// Empty space
	if (hit.zone === 'empty') {
		return {
			showCopy: hasSelection, // Show if items selected
			showCut: hasSelection,
			showPaste: hasClipboard,
			showDelete: hasSelection,
			showRename: hasSelection,
			showCancel: hasClipboard && !hasSelection, // Show cancel when only Paste visible
			showPermanentDelete: hasSelection
		};
	}

	// Item clicked (chevron, icon, name, column)
	// Toggle: clipboard full → ONLY Paste+✖; clipboard empty → Copy/Cut/Rename/Delete
	if (hasClipboard) {
		return {
			showCopy: false,
			showCut: false,
			showPaste: true,
			showDelete: false,
			showRename: false,
			showCancel: true, // Show ✖ button to clear clipboard
			showPermanentDelete: false
		};
	}

	// No clipboard: show Copy/Cut/Rename/Delete, HIDE Paste
	return {
		showCopy: true,
		showCut: true,
		showPaste: false, // Hidden when clipboard empty
		showDelete: true,
		showRename: true,
		showCancel: false,
		showPermanentDelete: true
	};
}
