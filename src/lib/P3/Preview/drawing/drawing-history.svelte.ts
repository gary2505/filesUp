/**
 * FILE: src/lib/P3/Preview/drawing/drawing-history.svelte.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Provides undo/redo snapshot history for drawing layers.
 * TRIGGER: Controller pushes snapshots before mutating layers/items.
 * EVENT FLOW: draw mutation → history push → undo/redo → layers restore.
 * FUNCTIONS: push, undo, redo, clear, canUndo, canRedo
 * CRITICAL:
 * - Snapshot data remains serializable (deep-cloned plain objects).
 * - History capped for predictable memory usage.
 * - Undo/redo operates on full DocumentLayer[] snapshots for correct multi-layer undo.
 */

import type { DocumentLayer } from './document-model';

function cloneLayers(layers: DocumentLayer[]): DocumentLayer[] {
	return JSON.parse(JSON.stringify(layers)) as DocumentLayer[];
}

export class DrawingHistory {
	private past = $state<DocumentLayer[][]>([]);
	private future = $state<DocumentLayer[][]>([]);
	private readonly maxEntries: number;

	constructor(maxEntries = 120) {
		this.maxEntries = Math.max(10, maxEntries);
	}

	push(currentLayers: DocumentLayer[]): void {
		this.past = [...this.past, cloneLayers(currentLayers)];
		if (this.past.length > this.maxEntries) {
			this.past = this.past.slice(this.past.length - this.maxEntries);
		}
		this.future = [];
	}

	/** Remove the last pushed snapshot without restoring it (cancel a speculative push). */
	pop(): void {
		if (this.past.length > 0) {
			this.past = this.past.slice(0, -1);
		}
	}

	undo(currentLayers: DocumentLayer[]): DocumentLayer[] | null {
		if (!this.past.length) return null;
		const prev = this.past[this.past.length - 1];
		this.past = this.past.slice(0, -1);
		this.future = [...this.future, cloneLayers(currentLayers)];
		return cloneLayers(prev);
	}

	redo(currentLayers: DocumentLayer[]): DocumentLayer[] | null {
		if (!this.future.length) return null;
		const next = this.future[this.future.length - 1];
		this.future = this.future.slice(0, -1);
		this.past = [...this.past, cloneLayers(currentLayers)];
		return cloneLayers(next);
	}

	clear(): void {
		this.past = [];
		this.future = [];
	}

	get canUndo(): boolean {
		return this.past.length > 0;
	}

	get canRedo(): boolean {
		return this.future.length > 0;
	}
}
