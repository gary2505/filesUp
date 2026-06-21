/**
 * FILE: src/lib/P3/Preview/crop-toolbar.store.ts
 * USED BY: crop-overlay.svelte (selection), global-crop-toolbar.svelte (toolbar), P3-preview.svelte, Tab1Layout.svelte
 * PURPOSE: Store bridge for the global crop floating toolbar (Dialog Pattern Rules).
 * TRIGGER: import — P3-preview opens crop mode, Tab1Layout mounts global toolbar
 * FUNCTIONS: openCropToolbar, closeCropToolbar, updateCropSelection, setCropAspectRatio
 * CRITICAL:
 *  - Toolbar is mounted globally in Tab1Layout (outside all stacking contexts)
 *  - Crop overlay keeps the selection UI on the image; toolbar floats globally
 *  - boundsEl should be the full preview panel, never the image element
 *  - aspectRatio is shared: toolbar writes, overlay reads
 *  - hasSelection is shared: overlay writes, toolbar reads
 * ====================================================================
 */
import { writable } from 'svelte/store';

export type AspectRatio = 'free' | 'original' | '1:1' | '2:1' | '4:5' | '2:3' | '3:2' | '4:3' | '16:9' | '9:16';

export interface CropToolbarCallbacks {
	onApply: () => void;
	onCancel: () => void;
	onUndo?: () => void;
	onClear: () => void;
}

export interface CropToolbarState {
	visible: boolean;
	aspectRatio: AspectRatio;
	hasSelection: boolean;
	applied: boolean;
	boundsEl: HTMLElement | null;
	callbacks: CropToolbarCallbacks | null;
	/** Trigger button rect (viewport coords) for initial placement. */
	triggerRect: DOMRect | null;
}

const initial: CropToolbarState = {
	visible: false,
	aspectRatio: 'free',
	hasSelection: false,
	applied: false,
	boundsEl: null,
	callbacks: null,
	triggerRect: null,
};

export const cropToolbarStore = writable<CropToolbarState>(initial);

/** Open the global floating crop toolbar. */
export function openCropToolbar(opts: {
	applied: boolean;
	callbacks: CropToolbarCallbacks;
	triggerRect: DOMRect | null;
	boundsEl?: HTMLElement | null;
}) {
	cropToolbarStore.set({
		visible: true,
		aspectRatio: 'free',
		hasSelection: false,
		applied: opts.applied,
		boundsEl: opts.boundsEl ?? null,
		callbacks: opts.callbacks,
		triggerRect: opts.triggerRect,
	});
}

/** Close the floating crop toolbar. */
export function closeCropToolbar() {
	cropToolbarStore.update((s) => {
		if (!s.visible) return s;
		return { ...s, visible: false };
	});
}

/** Overlay reports selection changes. */
export function updateCropSelection(hasSelection: boolean) {
	cropToolbarStore.update((s) => {
		if (s.hasSelection === hasSelection) return s;
		return { ...s, hasSelection };
	});
}

/** Toolbar sets aspect ratio (overlay reads it). */
export function setCropAspectRatio(ar: AspectRatio) {
	cropToolbarStore.update((s) => {
		if (s.aspectRatio === ar) return s;
		return { ...s, aspectRatio: ar };
	});
}

/** Live-update applied state (e.g. after crop save). */
export function updateCropApplied(applied: boolean) {
	cropToolbarStore.update((s) => {
		if (s.applied === applied) return s;
		return { ...s, applied };
	});
}
