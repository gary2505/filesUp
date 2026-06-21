/**
 * FILE: src/lib/P3/Preview/enhance-panel.store.ts
 * USED BY: enhance-panel.svelte (global host), preview-toolbar.svelte (trigger), Tab1Layout.svelte
 * PURPOSE: Store bridge for the global Enhance Panel (Dialog Pattern Rules).
 * TRIGGER: import — preview-toolbar opens, Tab1Layout mounts global panel
 * FUNCTIONS: openEnhancePanel, closeEnhancePanel
 * CRITICAL:
 *  - Panel is mounted globally in Tab1Layout (outside all stacking contexts)
 *  - Trigger button in preview-toolbar → calls openEnhancePanel()
 *  - Panel listens to store and self-renders when visible === true
 * ====================================================================
 */
import { writable } from 'svelte/store';

export interface EnhancePanelState {
	visible: boolean;
	/** Object URL or asset URL of the image to enhance. */
	imageUrl: string | null;
	imagePath: string | null;
	baseTransformCss: string;
}

const initial: EnhancePanelState = {
	visible: false,
	imageUrl: null,
	imagePath: null,
	baseTransformCss: 'none',
};

export const enhancePanelStore = writable<EnhancePanelState>(initial);

/** Open the global Enhance Panel with the given image. */
export function openEnhancePanel(opts: { imageUrl: string; imagePath: string; baseTransformCss?: string }) {
	const baseTransformCss = opts.baseTransformCss?.trim() ? opts.baseTransformCss : 'none';
	enhancePanelStore.set({ visible: true, imageUrl: opts.imageUrl, imagePath: opts.imagePath, baseTransformCss });
}

/** Close the global Enhance Panel. */
export function closeEnhancePanel() {
	enhancePanelStore.set(initial);
}
