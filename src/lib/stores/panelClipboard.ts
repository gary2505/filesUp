/**
 * Panel Clipboard Actions - Wrappers for global clipboard with panel context
 *
 * Provides copy/cut/paste actions that:
 * - Use the global clipboard store (shared across P1, P2, P3)
 * - Track which panel initiated the action
 * - Paste into the currently focused panel
 *
 * Usage:
 * ```typescript
 * import { createPanelClipboardActions } from '$lib/stores/panelClipboard';
 *
 * const clipboardActions = createPanelClipboardActions('P2');
 * await clipboardActions.copy(['/path/to/file']);
 * await clipboardActions.paste('/target/folder');
 * ```
 */

import {
	copyPaths,
	cutPaths,
	getClipboard,
	clearClipboard
} from '$lib/features/clipboard/clipboard.store';
import { currentPanelFocus } from '$lib/features/tabs/active-panel-store';
import { get } from 'svelte/store';
import type { PanelId } from '$lib/features/tabs/active-panel-store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('PanelClipboard');
const SCOPE = 'clipboard' as const;

export interface PanelClipboardActions {
	/**
	 * Copy paths to global clipboard
	 */
	copy(paths: string[]): Promise<boolean>;

	/**
	 * Cut paths to global clipboard
	 */
	cut(paths: string[]): Promise<boolean>;

	/**
	 * Paste from global clipboard to target directory
	 * Uses the paste implementation from the source panel
	 */
	paste(targetDir: string): Promise<boolean>;

	/**
	 * Clear global clipboard
	 */
	clear(): Promise<void>;

	/**
	 * Get current clipboard state
	 */
	getState(): ReturnType<typeof getClipboard>;
}

/**
 * Create clipboard actions for a specific panel
 */
export function createPanelClipboardActions(
	panelId: PanelId,
	pasteHandler?: (targetDir: string) => Promise<boolean>
): PanelClipboardActions {
	return {
		async copy(paths: string[]): Promise<boolean> {
			const uniquePaths = Array.from(new Set(paths.filter((p) => p && p.length > 0)));
			if (uniquePaths.length === 0) {
				log.warn(SCOPE, 'copy', `[${panelId}] No items to copy`);
				return false;
			}

			log.info(SCOPE, 'copy', `[${panelId}] Copying ${uniquePaths.length} items`, {
				paths: uniquePaths
			});
			return await copyPaths(uniquePaths, panelId);
		},

		async cut(paths: string[]): Promise<boolean> {
			const uniquePaths = Array.from(new Set(paths.filter((p) => p && p.length > 0)));
			if (uniquePaths.length === 0) {
				log.warn(SCOPE, 'cut', `[${panelId}] No items to cut`);
				return false;
			}

			log.info(SCOPE, 'cut', `[${panelId}] Cutting ${uniquePaths.length} items`, {
				paths: uniquePaths
			});
			return await cutPaths(uniquePaths, panelId);
		},

		async paste(targetDir: string): Promise<boolean> {
			const clipState = getClipboard();
			if (!clipState || clipState.items.length === 0) {
				log.warn(SCOPE, 'paste', `[${panelId}] Clipboard is empty`);
				return false;
			}

			log.info(
				SCOPE,
				'paste',
				`[${panelId}] Pasting ${clipState.items.length} items to ${targetDir}`,
				{
					kind: clipState.kind,
					sourcePanel: clipState.sourcePanel
				}
			);

			// If a paste handler is provided, use it
			if (pasteHandler) {
				return await pasteHandler(targetDir);
			}

			log.warn(SCOPE, 'paste', `[${panelId}] No paste handler provided`);
			return false;
		},

		async clear(): Promise<void> {
			log.info(SCOPE, 'clear', `[${panelId}] Clearing clipboard`);
			await clearClipboard();
		},

		getState() {
			return getClipboard();
		}
	};
}

/**
 * Get the currently focused panel ID
 */
export function getFocusedPanel(): PanelId {
	return get(currentPanelFocus);
}
