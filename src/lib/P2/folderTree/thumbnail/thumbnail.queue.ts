// Thumbnail Queue Manager - Generation-based queue with HMR protection
// Implements batched loading with proper abort handling for folder switches
// ✅ OPTIMIZED: Pauses during scroll/resize to prevent main thread starvation

import type { GridSize, ThumbnailResultWire } from './thumbnail.types';
import { THUMBNAIL_DEFAULTS, DEBUG_THUMBS } from './thumbnail.types';
import { logRequestError } from '$lib/system/async/logger';
import { scrollActivity } from '$lib/shared/scrollActivity';
import { resizeActivity } from '$lib/features/resizer/resize-activity';

// Gated logging helpers to prevent console spam
const qlog = (...args: any[]) => {
	if (DEBUG_THUMBS) console.log(...args);
};
const qwarn = (...args: any[]) => {
	if (DEBUG_THUMBS) console.warn(...args);
};
const qerror = (...args: any[]) => {
	if (DEBUG_THUMBS) console.error(...args);
};

type ThumbKey = string; // `${folder}|${name}`
type TaskState = 'queued' | 'running';

interface QueuedTask {
	state: TaskState;
	run: (signal: AbortSignal) => Promise<void>;
	signal: AbortController;
	gen: number;
}

// Queue configuration
const MAX_CONCURRENCY = 3; // Conservative to prevent overheating WebView/CPU
const BATCH_SIZE = 5; // Process thumbnails in small batches

class ThumbnailQueueManager {
	private gen = 0;
	private active = 0;
	private tasks = new Map<ThumbKey, QueuedTask>();
	private suspended = false; // Pause during scroll bursts
	private pendingDuringScroll = new Set<ThumbKey>(); // ✅ Track requests made during scroll
	private visibleKeys = new Set<ThumbKey>(); // ✅ Track currently visible items (viewport-only)
	private lastVisibleMarkAt = 0; // ✅ FIX C: Timestamp when markVisible() was last called

	constructor() {
		// Dev-only guard to recover from stuck queues
		if (DEBUG_THUMBS) {
			this.startDevGuard();
		}

		// ✅ Pause thumbnails while user is actively scrolling OR resizing
		if (typeof window !== 'undefined') {
			let lastActivityType: 'scroll' | 'resize' | null = null;

			const updateSuspendedState = () => {
				const nowScrolling = scrollActivity.isScrolling();
				const nowResizing = resizeActivity.isResizing();
				const shouldSuspend = nowScrolling || nowResizing;

				if (shouldSuspend !== this.suspended) {
					this.suspended = shouldSuspend;
					if (this.suspended) {
						// Track which activity is happening
						lastActivityType = nowScrolling ? 'scroll' : 'resize';
						qlog(`⏸️ [ThumbnailQueue] Paused during ${lastActivityType}`);
					} else {
						qlog(
							`▶️ [ThumbnailQueue] Resumed after ${lastActivityType}, tasks queued:`,
							this.tasks.size
						);

						// ✅ CRITICAL: Only cancel non-visible on SCROLL stop, not RESIZE stop
						// On resize, the column layout changes, so old tasks are still valid!
						if (lastActivityType === 'scroll') {
							this.cancelNonVisible('scroll-stopped');
						}

						// Clear pending tracker
						this.pendingDuringScroll.clear();

						// ⚡ BUGFIX: Defer tick() to prevent freeze on activity stop
						// Resume processing on next frame (after handler completes)
						if (!this.suspended) {
							queueMicrotask(() => this.tick());
						}

						lastActivityType = null;
					}
				}
			};

			scrollActivity.onChange(updateSuspendedState);
			resizeActivity.onChange(updateSuspendedState);
		}
	}

	/**
	 * Enqueue a thumbnail task
	 */
	enqueue(key: ThumbKey, run: (signal: AbortSignal) => Promise<void>): void {
		const gen = this.gen;

		// Skip if already queued for current generation
		if (this.tasks.has(key)) {
			return; // Silent skip for duplicates
		}

		// ✅ If scrolling/resizing, add to queue but mark as pending
		if (this.suspended) {
			this.pendingDuringScroll.add(key);
			// Only log once per suspended session
			if (this.pendingDuringScroll.size === 1) {
				qlog('⏸️ [ThumbnailQueue] Queuing requests during UI activity...');
			}
		}

		const ctrl = new AbortController();
		this.tasks.set(key, {
			state: 'queued',
			run,
			signal: ctrl,
			gen
		});

		// ⚡ BUGFIX: Always defer tick() to prevent synchronous recursion
		// Even without scrolling, multiple enqueue() calls can cause stack overflow
		if (!this.suspended) {
			queueMicrotask(() => this.tick());
		}
	}

	/**
	 * Cancel all tasks and bump generation (call on folder change)
	 */
	bumpGeneration(reason = 'folder-changed'): void {
		this.gen++;
		qlog('🔄 [ThumbnailQueue] Generation bumped:', {
			newGen: this.gen,
			reason,
			cancelledTasks: this.tasks.size
		});

		// Abort all existing work (queued + running)
		this.cancelAll(reason);
	}

	/**
	 * Cancel all tasks
	 */
	cancelAll(reason: string): void {
		for (const [key, task] of this.tasks) {
			task.signal.abort(reason);
		}
		this.tasks.clear();
		this.active = 0;

		qlog('🔄 [ThumbnailQueue] Cancelled all tasks:', { reason });
	}

	/**
	 * Mark which thumbnail keys are currently visible in the viewport.
	 * Called by ThumbGrid when the visible range changes.
	 *
	 * @param keys - Array of thumbnail keys (paths) currently visible
	 */
	markVisible(keys: ThumbKey[]): void {
		this.visibleKeys.clear();
		keys.forEach((key) => this.visibleKeys.add(key));
		this.lastVisibleMarkAt = Date.now(); // ✅ FIX C: Track when visibility data was last updated

		qlog('👁️ [ThumbnailQueue] Marked visible:', {
			count: keys.length,
			sample: keys.slice(0, 3)
		});
	}

	/**
	 * Cancel all tasks for items NOT currently visible in the viewport.
	 * Called when scroll stops to prevent loading 100+ off-screen thumbnails.
	 *
	 * @param reason - Abort reason for logging
	 */
	cancelNonVisible(reason = 'off-screen'): void {
		// ✅ Safety: Don't cancel if we don't know what's visible yet
		if (this.visibleKeys.size === 0) {
			qlog('⚠️ [ThumbnailQueue] No visible keys marked yet, skipping cancelNonVisible');
			return;
		}

		// ✅ FIX C: Don't cancel on stale visibility data (give grid time to update)
		const age = Date.now() - this.lastVisibleMarkAt;
		if (age < 100) {
			// Visibility data is fresh (<100ms), defer to let ThumbGrid call markVisible() with fresh keys
			qlog(
				'⏳ [ThumbnailQueue] Visibility data only ' + age + 'ms old, deferring cancelNonVisible'
			);
			queueMicrotask(() => this.cancelNonVisible(reason));
			return;
		}

		let cancelled = 0;

		for (const [key, task] of this.tasks) {
			// Keep tasks for visible items, cancel everything else
			if (!this.visibleKeys.has(key)) {
				task.signal.abort(reason);
				this.tasks.delete(key);
				cancelled++;
			}
		}

		if (cancelled > 0) {
			qlog('🗑️ [ThumbnailQueue] Cancelled non-visible tasks:', {
				cancelled,
				remaining: this.tasks.size,
				visible: this.visibleKeys.size
			});
		} else {
			qlog('✅ [ThumbnailQueue] All queued tasks are visible, none cancelled');
		}
	}

	/**
	 * Legacy abort method for backward compatibility
	 */
	abort(reason = 'Aborted'): void {
		this.cancelAll(reason);
	}

	/**
	 * Start queued tasks up to concurrency limit
	 */
	private tick(): void {
		// ✅ Don't start new tasks while scrolling
		if (this.suspended) {
			// Silent - tick skipped (too noisy during scroll)
			return;
		}

		// Start tasks up to concurrency limit
		while (this.active < MAX_CONCURRENCY) {
			// Find next queued task for current generation
			const next = [...this.tasks].find(
				([, task]) => task.state === 'queued' && task.gen === this.gen
			);

			if (!next) break;

			const [key, task] = next;
			task.state = 'running';
			this.active++;

			// Only log first task in a batch
			if (this.active === 1) {
				qlog('🖼️ [ThumbnailQueue] Processing batch...', {
					queueSize: this.tasks.size
				});
			}

			task
				.run(task.signal.signal)
				.catch((error) => {
					// Errors are handled upstream, just log for debugging
					if (!task.signal.signal.aborted) {
						qwarn('⚠️ [ThumbnailQueue] Task failed:', { key, error });
					}
				})
				.finally(() => {
					// Remove regardless of outcome
					this.tasks.delete(key);
					this.active--;

					// ⚡ BUGFIX: Defer tick() to next microtask to prevent stack overflow
					// Without this, 100+ thumbnails cause infinite synchronous recursion
					if (!this.suspended) {
						queueMicrotask(() => this.tick());
					}
				});
		}
	}

	/**
	 * Get queue statistics
	 */
	getStats() {
		let queued = 0;
		for (const [, task] of this.tasks) {
			if (task.state === 'queued') queued++;
		}

		return {
			size: this.tasks.size,
			active: this.active,
			queued,
			gen: this.gen
		};
	}

	/**
	 * Dev-only guard to recover from stuck queues
	 */
	private startDevGuard(): void {
		let lastWarnTime = 0;
		setInterval(() => {
			const stats = this.getStats();
			if (stats.size > 0 && stats.active === 0 && stats.queued > 0) {
				// Only warn once every 10 seconds to reduce noise
				const now = Date.now();
				if (now - lastWarnTime > 10000) {
					qwarn('🔄 [ThumbnailQueue] Queue appears stuck, nudging...', stats);
					lastWarnTime = now;
				}
				// ⚡ BUGFIX: Defer tick() even in dev guard for consistency
				if (!this.suspended) {
					queueMicrotask(() => this.tick());
				}
			}
		}, 1000);
	}

	/**
	 * Legacy compatibility method
	 */
	async enqueue_legacy(
		path: string,
		size: GridSize,
		maxSide: number,
		signal: AbortSignal,
		producer: (path: string, maxSide: number, signal: AbortSignal) => Promise<ThumbnailResultWire>
	): Promise<ThumbnailResultWire> {
		const key = `${path}|${size}|${maxSide}`;

		return new Promise((resolve, reject) => {
			this.enqueue(key, async (taskSignal) => {
				try {
					// Combine the task signal with the provided signal
					const combined = this.combineAbortSignals([signal, taskSignal]);
					const result = await producer(path, maxSide, combined);
					resolve(result);
				} catch (error) {
					reject(error);
				}
			});
		});
	}

	/**
	 * Combine multiple abort signals
	 */
	private combineAbortSignals(signals: AbortSignal[]): AbortSignal {
		const controller = new AbortController();

		for (const signal of signals) {
			if (signal.aborted) {
				controller.abort();
				break;
			}
			signal.addEventListener('abort', () => controller.abort());
		}

		return controller.signal;
	}
}

// Global singleton instance
export const thumbnailQueue = new ThumbnailQueueManager();
