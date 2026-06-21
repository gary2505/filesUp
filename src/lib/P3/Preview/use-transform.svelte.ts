/**
 * FILE: src/lib/P3/Preview/use-transform.svelte.ts
 * Transform controller — rotate, flip, straighten + deferred save.
 * Uses Svelte 5 class-runes pattern.
 *
 * Save fires after 30 s of inactivity, on tool-exit, or on file-navigate.
 * Calls Tauri `transform_image` command which applies all transforms at once.
 *
 * USED BY: P3-preview.svelte, preview-toolbar.svelte, rotate-menu.svelte
 */

import { invoke } from '@tauri-apps/api/core';
import { suppressWatcherRefresh } from '$lib/services/fsWatcher';

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved';

/** Mirrors TransformRequest in rotate.rs */
interface TransformRequest {
	path:              string;
	rotate_degrees:    number;   // 0 | 90 | 180 | 270
	straighten_degrees: number;  // -45..45
	flip_h:            boolean;
	flip_v:            boolean;
}

interface RotateResult {
	new_path:    string;
	backup_path: string;
}

interface TransformSnapshot {
	viewRotation: 0 | 90 | 180 | 270;
	flipH: boolean;
	flipV: boolean;
	straightenAngle: number;
	straightenOpen: boolean;
}

const SAVE_DELAY_MS = 2_000;  // save 2 s after last transform (immediate on navigate/destroy)

/** After a manual save, we wait for the image to reload before clearing CSS state */
type PostSaveCallback = () => void;

export class TransformController {
	viewRotation    = $state<0 | 90 | 180 | 270>(0);
	flipH           = $state(false);
	flipV           = $state(false);
	straightenAngle = $state(0);   // degrees, -45..45
	straightenOpen  = $state(false);
	saveStatus      = $state<SaveStatus>('idle');
	undoInfo        = $state<{ originalPath: string; backupPath: string } | null>(null);
	private undoStack = $state<TransformSnapshot[]>([]);
	private redoStack = $state<TransformSnapshot[]>([]);
	private lastHistoryKind: 'rotate' | 'flip' | 'straighten' | null = null;

	hasPendingChanges = $derived(
		this.viewRotation !== 0 ||
		this.flipH ||
		this.flipV ||
		this.straightenAngle !== 0
	);

	get cssTransformStyle(): string {
		const parts: string[] = [];
		if (this.flipH)            parts.push('scaleX(-1)');
		if (this.flipV)            parts.push('scaleY(-1)');
		if (this.viewRotation)     parts.push(`rotate(${this.viewRotation}deg)`);
		if (this.straightenAngle)  parts.push(`rotate(${this.straightenAngle}deg)`);
		return parts.length ? parts.join(' ') : 'none';
	}

	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	/** Set to true after a successful commitSave; cleared by the caller once the reloaded image arrives */
	awaitingReload = $state(false);

	constructor(
		private getPath: () => string | null,
		private onSaved: (result: RotateResult, clearState: PostSaveCallback) => void
	) {}

	// ─── Reset ───────────────────────────────────────────────────────────────

	resetForNewPath() {
		this.cancelTimer();
		this.viewRotation    = 0;
		this.flipH           = false;
		this.flipV           = false;
		this.straightenAngle = 0;
		this.straightenOpen  = false;
		this.saveStatus      = 'idle';
		this.undoInfo        = null;
		this.undoStack       = [];
		this.redoStack       = [];
		this.lastHistoryKind = null;
	}

	private snapshot(): TransformSnapshot {
		return {
			viewRotation: this.viewRotation,
			flipH: this.flipH,
			flipV: this.flipV,
			straightenAngle: this.straightenAngle,
			straightenOpen: this.straightenOpen,
		};
	}

	private applySnapshot(s: TransformSnapshot) {
		this.viewRotation = s.viewRotation;
		this.flipH = s.flipH;
		this.flipV = s.flipV;
		this.straightenAngle = s.straightenAngle;
		this.straightenOpen = s.straightenOpen;
	}

	// 🔍 SEARCH: "transform history record" - push pre-change state for undo/redo stack
	// Intent: Every user transform action can be undone/redone without touching disk.
	private recordHistory(kind: 'rotate' | 'flip' | 'straighten') {
		if (kind === 'straighten' && this.lastHistoryKind === 'straighten') return;
		this.undoStack = [...this.undoStack, this.snapshot()];
		if (this.undoStack.length > 80) this.undoStack = this.undoStack.slice(this.undoStack.length - 80);
		this.redoStack = [];
		this.lastHistoryKind = kind;
	}

	// ─── Rotate ──────────────────────────────────────────────────────────────

	rotateRight()  { this.recordHistory('rotate'); this.viewRotation = ((this.viewRotation + 90)  % 360) as 0|90|180|270; this.markPending(); }
	rotateLeft()   { this.recordHistory('rotate'); this.viewRotation = ((this.viewRotation + 270) % 360) as 0|90|180|270; this.markPending(); }
	rotate180()    { this.recordHistory('rotate'); this.viewRotation = ((this.viewRotation + 180) % 360) as 0|90|180|270; this.markPending(); }

	// ─── Flip ────────────────────────────────────────────────────────────────

	flipHorizontal() { this.recordHistory('flip'); this.flipH = !this.flipH; this.markPending(); }
	flipVertical()   { this.recordHistory('flip'); this.flipV = !this.flipV; this.markPending(); }

	// ─── Straighten ──────────────────────────────────────────────────────────

	setStraightenAngle(deg: number) {
		const next = Math.max(-45, Math.min(45, deg));
		if (Math.abs(next - this.straightenAngle) > 0.001) {
			this.recordHistory('straighten');
		}
		this.straightenAngle = Math.max(-45, Math.min(45, deg));
		this.markPending();
	}

	toggleStraighten() {
		this.straightenOpen = !this.straightenOpen;
	}

	// ─── Save machinery ──────────────────────────────────────────────────────

	private markPending() {
		this.saveStatus = 'pending';
		if (this.lastHistoryKind !== 'straighten') this.lastHistoryKind = null;
		// No auto-save timer — saves happen only on navigate/exit/explicit commitSave.
		// This avoids the visual flicker of CSS-transform resetting while the image
		// is still showing the cached (pre-save) pixels.
	}

	private cancelTimer() {
		if (this.saveTimer != null) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
	}

	async commitSave(pathOverride?: string): Promise<void> {
		const path = pathOverride ?? this.getPath();
		const pending = this.hasPendingChanges;
		if (!path || !pending) return;
		this.cancelTimer();
		this.saveStatus = 'saving';
		try {
			const req: TransformRequest = {
				path,
				rotate_degrees:     this.viewRotation,
				straighten_degrees: this.straightenAngle,
				flip_h:             this.flipH,
				flip_v:             this.flipV,
			};
		suppressWatcherRefresh([path], 5000);
		const result = await invoke<RotateResult>('transform_image', { req });
			// Re-suppress after write — watcher event may arrive after initial window
			suppressWatcherRefresh([result.new_path], 5000);
			this.undoInfo = { originalPath: result.new_path, backupPath: result.backup_path };
			this.saveStatus = 'saved';
			this.undoStack = [];
			this.redoStack = [];
			this.lastHistoryKind = null;
			// Don't reset flipH/flipV/rotation yet — the browser is still showing the
			// cached image. Pass a callback that P3-preview calls after the reload
			// finishes (onImageLoad), so CSS and pixels flip simultaneously.
			this.awaitingReload = true;
			this.onSaved(result, () => {
				this.viewRotation    = 0;
				this.flipH           = false;
				this.flipV           = false;
				this.straightenAngle = 0;
				this.awaitingReload  = false;
			});
			// Auto-clear badge after 4 s
			setTimeout(() => { if (this.saveStatus === 'saved') this.saveStatus = 'idle'; }, 4000);
		} catch (err) {
			console.error('[TransformController] commitSave failed:', err);
			this.saveStatus = 'pending'; // allow retry
			// Don't restart timer — user must navigate/exit to retry
		}
	}

	/** Call on tool-switch or file-navigate so pending changes are not lost.
	 *  Snapshots state synchronously so the caller can immediately call resetForNewPath().
	 *  Pass the old path explicitly when navigating (getPath() may already have the new path). */
	flushOnExit(pathOverride?: string): void {
		const path = pathOverride ?? this.getPath();
		const pending = this.hasPendingChanges;
		if (!pending || !path) { this.cancelTimer(); return; }

		// Snapshot all state before any reset can clear it
		const snap = {
			path,
			rotate_degrees:     this.viewRotation as number,
			straighten_degrees: this.straightenAngle,
			flip_h:             this.flipH,
			flip_v:             this.flipV,
		};
		this.cancelTimer();
		// Fire-and-forget detached save — does not touch reactive state after reset
		suppressWatcherRefresh([path], 30000);
		invoke<RotateResult>('transform_image', { req: snap })
			.then((result) => {
				// Re-suppress after write completes — the watcher fires on disk write
				suppressWatcherRefresh([result.new_path], 5000);
				// Do NOT call onSaved/reload — the file has already changed in the viewer
			})
			.catch((err) => {
				console.error('[TransformController] flushOnExit save failed:', err);
			});
	}

	// ─── Revert ──────────────────────────────────────────────────────────────

	async revertToOriginal(): Promise<void> {
		// Case 1: revert a saved transform from backup
		if (this.undoInfo) {
			const { originalPath, backupPath } = this.undoInfo;
			try {
				suppressWatcherRefresh([originalPath], 5000);
				await invoke<void>('rotate_undo', { originalPath, backupPath });
				this.undoInfo   = null;
				this.saveStatus = 'idle';
				this.viewRotation    = 0;
				this.flipH           = false;
				this.flipV           = false;
				this.straightenAngle = 0;
				this.straightenOpen  = false;
				this.undoStack       = [];
				this.redoStack       = [];
				this.lastHistoryKind = null;
				this.onSaved({ new_path: originalPath, backup_path: backupPath }, () => {});
			} catch (err) {
				console.error('[TransformController] revert failed:', err);
			}
			return;
		}
		// Case 2: discard pending (unsaved) CSS-only transforms
		if (this.hasPendingChanges) {
			this.cancelTimer();
			this.viewRotation    = 0;
			this.flipH           = false;
			this.flipV           = false;
			this.straightenAngle = 0;
			this.straightenOpen  = false;
			this.saveStatus      = 'idle';
			this.undoStack       = [];
			this.redoStack       = [];
			this.lastHistoryKind = null;
		}
	}

	get canUndo(): boolean {
		return this.undoStack.length > 0 || this.hasUndo;
	}

	get canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	// 🔍 SEARCH: "transform undo action" - restore previous in-memory transform state
	// Intent: Undo should be instant and non-destructive while user is still in preview edit session.
	undo() {
		if (this.undoStack.length > 0) {
			const prev = this.undoStack[this.undoStack.length - 1];
			this.undoStack = this.undoStack.slice(0, -1);
			this.redoStack = [...this.redoStack, this.snapshot()];
			this.applySnapshot(prev);
			this.saveStatus = this.hasPendingChanges ? 'pending' : 'idle';
			this.lastHistoryKind = null;
			return;
		}
		if (this.hasUndo) {
			void this.revertToOriginal();
		}
	}

	// 🔍 SEARCH: "transform redo action" - re-apply next in-memory transform state
	// Intent: Redo should mirror undo and remain in preview-only state until explicit save.
	redo() {
		if (this.redoStack.length === 0) return;
		const next = this.redoStack[this.redoStack.length - 1];
		this.redoStack = this.redoStack.slice(0, -1);
		this.undoStack = [...this.undoStack, this.snapshot()];
		this.applySnapshot(next);
		this.saveStatus = this.hasPendingChanges ? 'pending' : 'idle';
		this.lastHistoryKind = null;
	}

	get hasUndo(): boolean { return this.undoInfo != null || this.hasPendingChanges; }
}
