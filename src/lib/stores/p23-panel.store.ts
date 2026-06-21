/**
 * FILE: src/lib/stores/p23-panel.store.ts
 * USED BY: Tab1Layout.svelte, files-nav-bar.svelte, p23-actions-panel.svelte
 * PURPOSE: Controls P23 Actions panel visibility between P2 and P3.
 *          Auto-shows when P2+P3 open + clipboard has items + user hasn't closed it.
 * TRIGGER: Store subscriptions in Tab1Layout + nav bar toggle button
 * FUNCTIONS: p23Actions.show, p23Actions.hide, p23Actions.userClose, p23Actions.resetUserClose
 * CRITICAL:
 * - isUserClosedP23 is sticky per session (not persisted to disk)
 * - p23ShouldShow is the single source of truth for rendering
 * ====================================================================
 */

import { writable, derived } from 'svelte/store';
import { canPaste } from '$lib/features/clipboard/clipboard.store';
import { isP3Open } from '$lib/features/tabs/active-panel-store';
import { panelVisibilityActions } from './panelVisibility.store';

// 🔍 SEARCH: "p23 visibility" - controls P23 actions panel show/hide
export const p23Visible = writable(false);

// 🔍 SEARCH: "p23 user close" - sticky flag: user explicitly closed the panel
export const isUserClosedP23 = writable(false);

// 🔍 SEARCH: "p23 suppress auto-hide" - temporary flag to prevent auto-hide after move
export const p23SuppressAutoHide = writable(false);

// 🔍 SEARCH: "p23 auto show" - derived: should the panel be visible?
export const p23ShouldShow = derived(
	[p23Visible, isUserClosedP23],
	([$visible, $userClosed]) => $visible && !$userClosed
);

// 🔍 SEARCH: "p23 auto conditions" - derived: are conditions met to auto-open?
export const p23CanAutoShow = derived(
	[canPaste, isP3Open, isUserClosedP23],
	([$canPaste, $isP3Open, $userClosed]) => $canPaste && $isP3Open && !$userClosed
);

export const p23Actions = {
	show(): void {
		p23Visible.set(true);
		panelVisibilityActions.autoHideForP23();
	},
	hide(): void {
		p23Visible.set(false);
		panelVisibilityActions.restoreAfterP23();
	},
	/** User clicked the X button — sticky until next explicit open */
	userClose(): void {
		isUserClosedP23.set(true);
		p23Visible.set(false);
		panelVisibilityActions.restoreAfterP23();
	},
	/** Reset user-close flag (e.g. when user clicks "Show Action tools" button) */
	resetUserClose(): void {
		isUserClosedP23.set(false);
	},
	/** Toggle from nav bar button */
	toggle(): void {
		p23Visible.update((v) => {
			const opening = !v;
			if (opening) {
				// Opening — reset user close flag and auto-hide side panels
				isUserClosedP23.set(false);
				panelVisibilityActions.autoHideForP23();
			} else {
				// Closing — restore side panels
				panelVisibilityActions.restoreAfterP23();
			}
			return opening;
		});
	}
};
