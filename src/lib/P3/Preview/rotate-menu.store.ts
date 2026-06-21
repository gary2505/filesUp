/**
 * FILE: src/lib/P3/Preview/rotate-menu.store.ts
 * USED BY: rotate-menu.svelte (trigger), global-rotate-menu.svelte (toolbar), Tab1Layout.svelte
 * PURPOSE: Store bridge for the global rotate/flip floating toolbar (Dialog Pattern Rules).
 * TRIGGER: import — preview-toolbar opens, Tab1Layout mounts global toolbar
 * FUNCTIONS: openRotateMenu, closeRotateMenu, updateRotateMenuUndo
 * CRITICAL:
 *  - Toolbar is mounted globally in Tab1Layout (outside all stacking contexts)
 *  - Trigger button lives in preview-toolbar → calls store to open
 *  - boundsEl should be the full preview panel, never the image element
 * ====================================================================
 */
import { writable } from 'svelte/store';

export interface RotateMenuCallbacks {
	onRotateRight: () => void;
	onRotateLeft: () => void;
	onRotate180: () => void;
	onFlipH: () => void;
	onFlipV: () => void;
	onStraighten: () => void;
	onRevert: () => void;
}

export interface RotateMenuState {
	visible: boolean;
	pinned: boolean;
	hasUndo: boolean;
	callbacks: RotateMenuCallbacks | null;
	/** Trigger button rect (viewport coords) for initial placement. */
	triggerRect: DOMRect | null;
	/** Outermost preview panel element — drag bounds. */
	boundsEl: HTMLElement | null;
}

const initial: RotateMenuState = {
	visible: false,
	pinned: false,
	hasUndo: false,
	callbacks: null,
	triggerRect: null,
	boundsEl: null,
};

export const rotateMenuStore = writable<RotateMenuState>(initial);

/** Open the global floating toolbar pinned near the trigger button. */
export function openRotateMenu(opts: {
	hasUndo: boolean;
	callbacks: RotateMenuCallbacks;
	triggerRect: DOMRect;
	boundsEl?: HTMLElement | null;
}) {
	rotateMenuStore.set({
		visible: true,
		pinned: true,
		hasUndo: opts.hasUndo,
		callbacks: opts.callbacks,
		triggerRect: opts.triggerRect,
		boundsEl: opts.boundsEl ?? null,
	});
}

/** Close the floating toolbar. */
export function closeRotateMenu() {
	rotateMenuStore.update((s) => ({ ...s, visible: false, pinned: false }));
}

/** Live-update hasUndo while toolbar is open (e.g. after a transform). */
export function updateRotateMenuUndo(hasUndo: boolean) {
	rotateMenuStore.update((s) => ({ ...s, hasUndo }));
}
