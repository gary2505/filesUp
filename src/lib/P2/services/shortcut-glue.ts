/**
 * This is shortcut-glue.ts
 * Used by: $lib/P2/FolderTreePanel.svelte
 * Purpose: Centralized keyboard shortcut handler for Ctrl+C/X/V clipboard operations with latest-wins scheduling to prevent interleaved operations
 * Trigger: User presses Ctrl+C/X/V in P2 panel
 * Event Flow: Keydown → shouldHandle checks key → runLatest cancels previous op → getContext() resolves state → onCopy/onCut/onPaste callback with AbortSignal → error handling
 * Functions: createClipboardShortcutHandler(options), shouldHandle(event, key), runLatest(key, task)
 */

// src/lib/clipboard/shortcut-glue.ts
// Thin glue to centralise Ctrl+C / Ctrl+X / Ctrl+V keyboard handling.
// This module never duplicates business logic – it simply delegates to
// the provided callbacks using latest-wins scheduling so rapid key
// presses cannot interleave operations.

import { latest } from '$lib/P2/services/scheduler';

export interface ClipboardShortcutContext {
	selectedPaths: string[];
	currentPath: string;
}

export interface ClipboardShortcutOptions {
	/** Lazily resolve state right before handling the shortcut. */
	getContext: () => ClipboardShortcutContext;
	/** Optional guards (return true to skip handling). */
	isDisabled?: (event: KeyboardEvent) => boolean;
	/** Optional hook invoked when the shortcut fires. */
	onCopy?: (ctx: ClipboardShortcutContext, signal: AbortSignal) => Promise<void> | void;
	onCut?: (ctx: ClipboardShortcutContext, signal: AbortSignal) => Promise<void> | void;
	onPaste?: (ctx: ClipboardShortcutContext, signal: AbortSignal) => Promise<void> | void;
}

function shouldHandle(event: KeyboardEvent, key: string) {
	const raw = event.key;
	if (!raw) return false;
	if (raw === key || raw === key.toUpperCase()) return true;
	return raw.toLowerCase() === key.toLowerCase();
}

function runLatest(key: string, task: ((signal: AbortSignal) => Promise<void> | void) | undefined) {
	if (!task) return;
	latest(key, async (signal) => {
		if (signal.aborted) return;
		await task(signal);
	}).catch((err) => {
		console.error(`[clipboard-shortcut] ${key} handler failed`, err);
	});
}

export function createClipboardShortcutHandler(options: ClipboardShortcutOptions) {
	return function handleClipboardShortcut(event: KeyboardEvent) {
		const ctrlPressed = event.ctrlKey || event.metaKey;
		if (!ctrlPressed) return;

		const disabled = options.isDisabled?.(event);
		console.log('[clipboard-shortcut] keydown:', {
			key: event.key,
			ctrlPressed,
			disabled,
			target: (event.target as HTMLElement)?.tagName
		});

		if (disabled) return;

		if (shouldHandle(event, 'c') && options.onCopy) {
			// ✅ Allow native browser copy if user has text selected
			const selection = window.getSelection();
			if (selection && selection.toString().length > 0) {
				return; // Let browser handle text copy
			}

			event.preventDefault();
			runLatest('clipboard-copy', async (signal) => {
				if (signal.aborted) return;
				const ctx = options.getContext();
				if (signal.aborted) return;
				await options.onCopy?.(ctx, signal);
			});
			return;
		}

		if (shouldHandle(event, 'x') && options.onCut) {
			// ✅ Allow native browser copy if user has text selected
			const selection = window.getSelection();
			if (selection && selection.toString().length > 0) {
				return; // Let browser handle text copy
			}

			event.preventDefault();
			runLatest('clipboard-cut', async (signal) => {
				if (signal.aborted) return;
				const ctx = options.getContext();
				if (signal.aborted) return;
				await options.onCut?.(ctx, signal);
			});
			return;
		}

		if (shouldHandle(event, 'v') && options.onPaste) {
			event.preventDefault();
			runLatest('clipboard-paste', async (signal) => {
				if (signal.aborted) return;
				const ctx = options.getContext();
				if (signal.aborted) return;
				await options.onPaste?.(ctx, signal);
			});
		}
	};
}
