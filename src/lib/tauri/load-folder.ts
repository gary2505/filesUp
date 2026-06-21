/**
 * =================================================================
 * loadFolder.ts - Chunked Directory Loading (Production Ready)
 * =================================================================
 *
 * Purpose: Stream directory contents in chunks for responsive UI
 * Benefits:
 *   - Large folders (10k+ files) start rendering immediately
 *   - UI stays responsive during loading
 *   - Memory-efficient (processes chunks incrementally)
 *   - Error-tolerant (bad entries don't crash the entire load)
 *
 * Usage:
 *   const unsubscribe = await loadFolderChunked(path, {
 *     chunkSize: 100,
 *     onChunk: (items) => { ... },
 *     onComplete: (total, errors) => { ... },
 *     onError: (err) => { ... }
 *   });
 *
 * =================================================================
 */

import { invoke } from '@tauri-apps/api/core';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { listen, type Event, type UnlistenFn } from '@tauri-apps/api/event';
import type { FileItem } from '$lib/shared/core-types';

export interface LoadFolderOptions {
	/** Number of files per chunk (default: 100) */
	chunkSize?: number;

	/** Called for each chunk of files received */
	onChunk?: (items: FileItem[]) => void;

	/** Called when loading is complete */
	onComplete?: (total: number, errors: number) => void;

	/** Called if an error occurs */
	onError?: (error: string) => void;
}

export interface ChunkEvent {
	payload: FileItem[];
}

export interface CompleteEvent {
	payload: {
		total: number;
		errors: number;
	};
}

export interface ErrorEvent {
	payload: string;
}

/**
 * Load a directory in chunks for responsive UI
 * Returns an unsubscribe function to cleanup event listeners
 */
export async function loadFolderChunked(
	path: string,
	options: LoadFolderOptions = {}
): Promise<UnlistenFn> {
	const { chunkSize = 100, onChunk, onComplete, onError } = options;

	// Track all listeners for cleanup
	const listeners: UnlistenFn[] = [];

	try {
		// Listen for chunk events
		if (onChunk) {
			const unlistenChunk = await listen<FileItem[]>('dir-chunk', (event: Event<FileItem[]>) => {
				onChunk(event.payload);
			});
			listeners.push(unlistenChunk);
		}

		// Listen for complete event
		if (onComplete) {
			const unlistenComplete = await listen<{ total: number; errors: number }>(
				'dir-complete',
				(event: Event<{ total: number; errors: number }>) => {
					onComplete(event.payload.total, event.payload.errors);
				}
			);
			listeners.push(unlistenComplete);
		}

		// Listen for error event
		if (onError) {
			const unlistenError = await listen<string>('dir-error', (event: Event<string>) => {
				onError(event.payload);
			});
			listeners.push(unlistenError);
		}

		// Start the streaming load
		await safeInvoke<void>('list_dir_chunked', { path, chunkSize }, () => {}, new CancelToken());

		// Return cleanup function
		return () => {
			for (const unlisten of listeners) {
				unlisten();
			}
		};
	} catch (error) {
		// Clean up any listeners that were registered
		for (const unlisten of listeners) {
			unlisten();
		}

		if (onError) {
			onError(error instanceof Error ? error.message : String(error));
		}

		// Return a no-op cleanup function
		return () => {};
	}
}

/**
 * Simple wrapper that collects all chunks into a single array
 * Use this for backward compatibility with existing code
 */
export async function loadFolderAll(path: string, chunkSize: number = 100): Promise<FileItem[]> {
	return new Promise((resolve, reject) => {
		const allItems: FileItem[] = [];

		loadFolderChunked(path, {
			chunkSize,
			onChunk: (items) => {
				allItems.push(...items);
			},
			onComplete: () => {
				resolve(allItems);
			},
			onError: (err) => {
				reject(new Error(err));
			}
		}).catch(reject);
	});
}

/**
 * Example usage in a Svelte component:
 *
 * ```typescript
 * import { loadFolderChunked } from '$lib/tauri/loadFolder';
 *
 * let items = $state<FileItem[]>([]);
 * let loading = $state(true);
 * let total = $state(0);
 *
 * async function loadFolder(path: string) {
 *   items = [];
 *   loading = true;
 *
 *   const cleanup = await loadFolderChunked(path, {
 *     chunkSize: 100,
 *     onChunk: (chunk) => {
 *       items = [...items, ...chunk]; // Trigger reactivity
 *     },
 *     onComplete: (totalFiles, errors) => {
 *       total = totalFiles;
 *       loading = false;
 *       if (errors > 0) {
 *         console.warn(`Loaded ${totalFiles} files with ${errors} errors`);
 *       }
 *     },
 *     onError: (err) => {
 *       console.error('Load error:', err);
 *       loading = false;
 *     }
 *   });
 *
 *   // Store cleanup for onDestroy
 *   onDestroy(cleanup);
 * }
 * ```
 */
