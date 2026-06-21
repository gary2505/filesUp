/**
 * FILE: src/lib/features/clipboard/clipboard-messages.ts
 * USED BY: P2/P3/parts/folderTreePanelClipboard.ts, features/compare/p23-actions-panel.svelte, p23-transfer-validation.ts
 * PURPOSE: Shared messaging logic for clipboard operations (same-folder paste toast, recursion errors)
 * TRIGGER: Called when attempting to move items within same folder or into subfolder
 * FUNCTIONS: showSameFolderMoveMessage, showRecursivePasteError
 */

import { toast } from '$lib/shared/toast';
import { notifyHint } from '$lib/shared/ui/notify';
import { iconService } from '$lib/services/IconService';
import { showMessageToast, type MessageMediaPayload } from '$lib/features/toast/toast-center-store';

interface ClipboardItem {
	path: string;
	is_directory?: boolean;
}

interface NodeLookup {
	findNodeByPath?: (path: string) => { item?: { name?: string; is_directory?: boolean } } | undefined;
}

function basenameFromPath(path: string): string {
	if (!path) return '';
	return path.split(/[\\/]/).pop() || '';
}

/**
 * Show "Nothing to move" toast when attempting to paste cut items into their source folder
 * @param items - Array of clipboard items
 * @param context - Optional context for node lookup (for icon/name resolution)
 */
export async function showSameFolderMoveMessage(
	items: ClipboardItem[],
	context?: NodeLookup
): Promise<void> {
	if (!items?.length) return;

	const firstPath = items[0]?.path ?? '';
	const firstNode = firstPath && context?.findNodeByPath ? context.findNodeByPath(firstPath) : undefined;
	const rawName = firstNode?.item?.name ?? basenameFromPath(firstPath);
	const firstName = rawName || 'this item';
	const isDir = items[0]?.is_directory ?? firstNode?.item?.is_directory ?? false;
	const extraCount = items.length - 1;
	const extraLine =
		extraCount > 0 ? `+${extraCount} more item${extraCount === 1 ? '' : 's'}` : undefined;
	let media: MessageMediaPayload | undefined;

	if (firstPath) {
		try {
			const icon = await iconService.getIconFromPath(firstPath, isDir, {
				size: 48,
				preferThumbnail: !isDir,
				useOSIcons: true
			});
			if (icon?.url) {
				media = {
					kind: icon.type === 'thumbnail' ? 'thumbnail' : 'icon',
					url: icon.url,
					alt: firstName
				};
			}
		} catch (iconError) {
			console.warn('[ClipboardMessages] ⚠️ Failed to load icon for same-folder toast', iconError);
		}
	}

	showMessageToast({
		message: 'Nothing to move',
		details:
			items.length === 1
				? `"${firstName}" is already in this folder.`
				: 'Everything you cut is already in this folder.',
		extraLine,
		timeoutMs: 3000,
		media
	});
}

/**
 * Show error snackbar when attempting to paste folder into its own subfolder (recursion)
 * @param itemName - Name of the item being pasted
 */
export function showRecursivePasteError(itemName: string): void {
	notifyHint({
		channel: 'snackbar',
		severity: 'error',
		messageKey: 'clipboard.paste.recursive_error',
		params: { itemName }
	});
}
