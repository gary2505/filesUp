/**
====================================================================
FILE: src/lib/folderTree/thumbnail/use-thumbnail.ts
LINES: ~428
USED BY: ThumbTile.svelte (use:useThumbnail directive) | NOT USED elsewhere
PURPOSE: Svelte action for lazy-loading thumbnail images; queues requests with size-aware concurrency caps; caches results; emits thumbload/thumberror events
TRIGGER: Mounted on <div use:useThumbnail={{path, size, lazy, ttlMs, ioRoot}}>; IntersectionObserver fires when element enters viewport (lazy=true)
EVENT FLOW: Element mounted → (lazy) IntersectionObserver → acquire() semaphore → thumbnailQueue.enqueue() → backend → cache store → dispatch thumbload/thumberror
FUNCTIONS: useThumbnail action, acquire(), suspendThumbLoads(), maybeLogBatchSummary(), generateThumbnail(), handleResult(), cleanup/destroy
CRITICAL:
  - Semaphore pattern: size-aware concurrency limits (S=6, M=4, L=2 concurrent) prevent decode pileup; queue holds pending requests
  - IntersectionObserver + lazy mode: thumbnails only load when scrolled into viewport; ioRoot passed from parent for virtual scroll root
  - Cache key: makeCacheKey(path, size); results stored in thumbnails store; 5min TTL for disk-based cache (backend)
  - ThumbTile subscribes to store for reactive updates; cleanup removes observer + clears pending requests on destroy
====================================================================
*/
// src/lib/actions/useThumbnail.ts
import type { GridSize, ThumbnailResultWire } from '$lib/folderTree/thumbnail/thumbnail.types';
import {
	GRID_SIZE_CONFIG,
	THUMBNAIL_DEFAULTS,
	DEBUG_THUMBS,
	makeCacheKey
} from '$lib/folderTree/thumbnail/thumbnail.types';
import { thumbnails } from '$lib/stores/thumbnails.store';
import { ThumbnailError } from '$lib/folderTree/thumbnail/thumbnail.types';
import { logRequestError } from '$lib/system/async/logger';

// --- Local, cheap log gates (no-ops when DEBUG_THUMBS is false) ---
const ulog = (...args: any[]) => {
	if (DEBUG_THUMBS) console.log(...args);
};
const uwarn = (...args: any[]) => {
	if (DEBUG_THUMBS) console.warn(...args);
};

// ⚡ FIX 2: Semaphore to cap concurrent thumbnail requests (prevents decode pileup)
// ⚡ FIX: Size-aware concurrency (GPT5 optimization)
let inflight = 0;
const queue: Array<() => void> = [];

// ⚡ FIX: Suspend mechanism for bulk UI ops (Select All, Sort)
let loadsSuspended = false;
export function suspendThumbLoads(v: boolean) {
	loadsSuspended = v;
}

// 🔍 SEARCH: "clear thumbnail queue" - Abort all pending thumbnail requests on navigation
export function clearThumbnailQueue() {
	// Clear pending queue callbacks
	queue.length = 0;
	// Reset inflight counter (requests will abort naturally via AbortController)
	inflight = 0;
}

function acquire(size: GridSize = 'M'): Promise<() => void> {
	// Size-aware concurrency: Match backend thread pool (8 workers)
	// Lower values = less queue buildup, fewer timeouts
	const MAX_CONCURRENT = size === 'S' ? 6 : size === 'M' ? 4 : 2;

	return new Promise((resolve) => {
		const tryGrant = () => {
			if (inflight < MAX_CONCURRENT) {
				inflight++;
				resolve(() => {
					inflight--;
					const next = queue.shift();
					if (next) next();
				});
			} else {
				queue.push(tryGrant);
			}
		};
		tryGrant();
	});
}

// --- Batch logging counters to reduce console spam ---
let thumbnailStartCount = 0;
let thumbnailCompleteCount = 0;
let thumbnailErrorCount = 0;
let lastBatchLogTime = 0;
const BATCH_LOG_INTERVAL_MS = 2000; // Log summary every 2 seconds

function maybeLogBatchSummary(force = false) {
	const now = Date.now();
	if (force || now - lastBatchLogTime > BATCH_LOG_INTERVAL_MS) {
		if (thumbnailStartCount > 0 || thumbnailCompleteCount > 0 || thumbnailErrorCount > 0) {
			ulog(
				`🖼️ [useThumbnail] Batch summary: ${thumbnailCompleteCount} completed, ${thumbnailStartCount - thumbnailCompleteCount} in progress, ${thumbnailErrorCount} errors`
			);
			thumbnailStartCount = 0;
			thumbnailCompleteCount = 0;
			thumbnailErrorCount = 0;
			lastBatchLogTime = now;
		}
	}
}

type Producer = (
	path: string,
	maxSide: number,
	signal: AbortSignal
) => Promise<ThumbnailResultWire>;

export interface ThumbnailActionOptions {
	/** Absolute file path to thumbnail. */
	path: string;
	/** Grid size variant; default 'M'. */
	size?: GridSize;
	/** Override pixel side; default from GRID_SIZE_CONFIG[size].thumbnailSize. */
	maxSide?: number;
	/** Keep ObjectURL in memory this long; default 5 min. */
	ttlMs?: number;
	/** Timeout for producing; default THUMBNAIL_DEFAULTS.timeoutMs. */
	timeoutMs?: number;
	/** External abort (route change, etc.). */
	signal?: AbortSignal;
	/** Lazy load via IntersectionObserver; default true. */
	lazy?: boolean;
	/** IO rootMargin; default '200px'. */
	rootMargin?: string;
	/** IO root element for intersection; default null (viewport). */
	ioRoot?: Element | null;
	/** Placeholder while loading (e.g., data URL or local asset). */
	placeholderSrc?: string;
	/** Fallback image on error. */
	fallbackSrc?: string;
	/** Scale `maxSide` by devicePixelRatio; default true. */
	scaleForDPR?: boolean;
	/** Custom producer (e.g., test or different command). */
	producer?: Producer;
}

function invokeWithAbort<T>(signal: AbortSignal, p: Promise<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(new ThumbnailError('Aborted', 'ABORTED' as any));
		if (signal.aborted) return onAbort();
		signal.addEventListener('abort', onAbort, { once: true });
		p.then((v) => {
			signal.removeEventListener('abort', onAbort);
			if (signal.aborted) return reject(new ThumbnailError('Aborted', 'ABORTED' as any));
			resolve(v);
		}).catch((err) => {
			signal.removeEventListener('abort', onAbort);
			reject(err);
		});
	});
}

/** Resolve a default producer. Tries your project wrapper first, then Tauri core. */
async function defaultProducer(): Promise<Producer> {
	try {
		// Prefer your app's IPC wrapper if it exists.
		const { invoke } = await import('$lib/tauri/ipc');
		return (path, maxSide, signal) =>
			invokeWithAbort(signal, invoke<ThumbnailResultWire>('fs_get_thumbnail', { path, maxSide }));
	} catch {
		// Fallback to Tauri v2 core API.
		const { invoke } = await import('@tauri-apps/api/core');
		return (path, maxSide, signal) =>
			invokeWithAbort(signal, invoke<ThumbnailResultWire>('fs_get_thumbnail', { path, maxSide }));
	}
}

export function useThumbnail(node: HTMLElement, opts: ThumbnailActionOptions) {
	let options = normalize(opts);
	let io: IntersectionObserver | null = null;
	let aborted = new AbortController();
	let inViewport = !options.lazy; // If not lazy, treat as visible immediately.
	let currentSrc: string | null = null;
	let ensureNowTick: number | null = null;
	let lastRequestedKey: string | null = null;

	// Markers for styling
	const setState = (loading: boolean, error = false) => {
		node.toggleAttribute('data-thumb-loading', loading);
		node.toggleAttribute('data-thumb-error', error);
	};

	// If it's an <img>, we assign .src; otherwise we set background-image.
	const isImg = node instanceof HTMLImageElement;
	const setImage = (url: string | null) => {
		if (isImg) {
			(node as HTMLImageElement).src = url ?? '';
		} else {
			(node as HTMLElement).style.backgroundImage = url ? `url("${url}")` : '';
			(node as HTMLElement).style.backgroundSize = 'cover';
			(node as HTMLElement).style.backgroundPosition = 'center';
		}
		currentSrc = url;
	};

	// Placeholder on init
	if (options.placeholderSrc && !currentSrc) setImage(options.placeholderSrc);

	// Lazy observer
	if (options.lazy) {
		io = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					if (e.isIntersecting) {
						inViewport = true;
						scheduleEnsureNow(); // kick off load (debounced)
						io?.disconnect();
						io = null;
						break;
					}
				}
			},
			{ root: options.ioRoot, rootMargin: options.rootMargin, threshold: 0.1 }
		);
		io.observe(node);
	} else {
		scheduleEnsureNow();
	}

	function scheduleEnsureNow() {
		// debounce to coalesce mount storms
		if (ensureNowTick != null) cancelIdleCallback(ensureNowTick as unknown as number);
		ensureNowTick = requestIdleCallback(
			() => {
				ensureNowTick = null;
				void ensureNow();
			},
			{ timeout: 120 }
		) as unknown as number; // ⚡ FIX 6: Increased from 50ms (better coalescing)
	}

	async function ensureNow() {
		// ⚡ FIX: Skip new loads during bulk UI ops (Select All, Sort)
		if (loadsSuspended) return;

		if (!options.path) {
			uwarn('🖼️ [useThumbnail] No path provided');
			return;
		}
		if (!inViewport) {
			ulog('🖼️ [useThumbnail] Not in viewport, skipping:', options.path);
			return;
		}

		// Dedupe by stable key (prevents duplicate calls on tiny prop flaps)
		const key = makeCacheKey(options.path, options.size || 'M', effectiveMaxSide(options));
		if (key === lastRequestedKey) {
			// Reorder or unrelated prop change — nothing to do.
			return;
		}
		lastRequestedKey = key;

		const startTime = performance.now();

		// Batch logging: increment counter and log summary periodically
		thumbnailStartCount++;
		if (thumbnailStartCount === 1) {
			// Log first thumbnail in batch
			ulog('🖼️ [useThumbnail] Starting thumbnail batch for:', {
				firstPath: options.path,
				size: options.size,
				maxSide: effectiveMaxSide(options)
			});
		}
		maybeLogBatchSummary();

		setState(true, false);

		// Abort any in-flight attempt ONLY when we truly start a new request
		if (aborted) aborted.abort();
		aborted = new AbortController();

		const setupTime = performance.now();
		const effMaxSide = effectiveMaxSide(options);
		const producer = options.producer ?? (await defaultProducer());
		const setupDuration = performance.now() - setupTime;

		// Log only if setup is unusually slow
		if (setupDuration > 50) {
			uwarn(`🖼️ [useThumbnail] ⚠️ Slow producer setup: ${setupDuration.toFixed(2)}ms`);
		}

		try {
			// ⚡ FIX 2: Acquire semaphore before calling producer (prevents decode pileup)
			// ⚡ FIX: Pass size for size-aware concurrency
			const release = await acquire(options.size);

			try {
				const storeRequestStart = performance.now();
				const entry = await thumbnails.ensure(
					options.path,
					options.size,
					effMaxSide,
					(signal) => {
						const producerCallStart = performance.now();
						// Silent - too noisy for batches
						// ulog('🖼️ [useThumbnail] 🔄 Calling producer for path:', options.path);
						return producer(options.path, effMaxSide, signal).then((result) => {
							const producerCallDuration = performance.now() - producerCallStart;
							// Silent - too noisy for batches
							// ulog('🖼️ [useThumbnail] ✅ Producer completed:', {
							//   path: options.path,
							//   producerDuration: `${producerCallDuration.toFixed(2)}ms`
							// });
							return result;
						});
					},
					{
						ttlMs: options.ttlMs,
						timeoutMs: options.timeoutMs,
						signal: options.signal ?? aborted.signal
					}
				);
				const storeRequestDuration = performance.now() - storeRequestStart;

				const endTime = performance.now();
				const duration = endTime - startTime;

				// Batch logging: increment complete counter
				thumbnailCompleteCount++;

				// Log stats for first thumbnail only
				if (thumbnailCompleteCount === 1) {
					ulog(`🖼️ [useThumbnail] First thumbnail complete:`, {
						path: options.path,
						duration: `${duration.toFixed(0)}ms`,
						size: `${entry.width}×${entry.height}`,
						is_video: entry.is_video
					});
				}

				// Log individual thumbnail only if very slow (>500ms)
				if (duration > 500 && thumbnailCompleteCount > 1) {
					const fileName = options.path.split(/[/\\]/).pop() || options.path;
					uwarn(
						`🖼️ 🔴 SLOW thumbnail: ${fileName} → ${duration.toFixed(0)}ms (${entry.width}×${entry.height})`
					);
				}

				// Log batch summary periodically
				maybeLogBatchSummary();

				if (currentSrc !== entry.url) {
					setImage(entry.url);
				}

				setState(false, false);
				node.dispatchEvent(
					new CustomEvent('thumbload', {
						detail: {
							path: options.path,
							size: options.size,
							width: entry.width,
							height: entry.height,
							is_video: entry.is_video
						}
					})
				);
			} finally {
				release();
			}
		} catch (err) {
			const endTime = performance.now();
			const duration = endTime - startTime;

			// Batch logging: increment error counter
			thumbnailErrorCount++;
			maybeLogBatchSummary();

			// 🔧 FIX: Swallow expected/benign errors quietly to prevent console noise
			const isBenignError =
				// Aborts and timeouts
				(err instanceof ThumbnailError && (err.code === 'ABORTED' || err.code === 'TIMEOUT')) ||
				(err as any)?.name === 'AbortError' ||
				(err as any)?.name === 'TimeoutError' ||
				// Expected failures (folders, unsupported formats, etc.)
				(err instanceof ThumbnailError &&
					(err.code === 'UNSUPPORTED_FORMAT' || err.code === 'FILE_NOT_FOUND'));

			if (isBenignError) {
				// Silent for benign errors in batch mode
				setState(false, false);
				if (options.fallbackSrc) {
					setImage(options.fallbackSrc);
				}
				return;
			}

			// Only log unexpected errors
			logRequestError('useThumbnail.ensureNow', err);
			if (options.fallbackSrc) {
				ulog('🖼️ [useThumbnail] Using fallback image for:', options.path);
				setImage(options.fallbackSrc);
			}
			setState(false, true);
			node.dispatchEvent(
				new CustomEvent('thumberror', { detail: { error: err, path: options.path } })
			);
		}
	}

	function update(next: ThumbnailActionOptions) {
		const prev = options;
		options = normalize(next);

		const pathChanged = prev.path !== options.path;
		const sizeChanged =
			prev.size !== options.size ||
			prev.maxSide !== options.maxSide ||
			prev.scaleForDPR !== options.scaleForDPR;

		// Reset placeholder if path changed
		if (pathChanged && options.placeholderSrc) setImage(options.placeholderSrc);

		// Recreate observer if lazy flag toggled
		if (prev.lazy !== options.lazy) {
			io?.disconnect();
			io = null;
			inViewport = !options.lazy;
			if (options.lazy) {
				io = new IntersectionObserver(
					(entries) => {
						for (const e of entries) {
							if (e.isIntersecting) {
								inViewport = true;
								scheduleEnsureNow();
								io?.disconnect();
								io = null;
								break;
							}
						}
					},
					{ root: null, rootMargin: options.rootMargin, threshold: 0.1 }
				);
				io.observe(node);
			}
		}

		if (pathChanged || sizeChanged) {
			scheduleEnsureNow();
		}
	}

	function destroy() {
		io?.disconnect();
		aborted.abort();
		if (ensureNowTick != null) {
			cancelIdleCallback(ensureNowTick as unknown as number);
			ensureNowTick = null;
		}
		// Note: we DO NOT revoke currentSrc here; the LRU cache owns revocation.
		// Just clear loading markers.
		setState(false, false);
	}

	return { update, destroy };
}

/* ---------- helpers ---------- */

// ✅ OPTIMIZED: Always use 96px regardless of size mode for instant size changes
function normalize(
	o: ThumbnailActionOptions
): Omit<Required<ThumbnailActionOptions>, 'producer'> & { producer?: Producer } {
	const size = o.size ?? 'M';
	return {
		path: o.path,
		size,
		maxSide: o.maxSide ?? 96, // ✅ Fixed 96px for all modes
		ttlMs: o.ttlMs ?? 5 * 60_000,
		timeoutMs: o.timeoutMs ?? THUMBNAIL_DEFAULTS.timeoutMs,
		signal: o.signal ?? new AbortController().signal,
		lazy: o.lazy ?? true,
		rootMargin: o.rootMargin ?? '80px', // ⚡ FIX 3: Reduced from 200px (less eager loading)
		ioRoot: o.ioRoot ?? null,
		placeholderSrc: o.placeholderSrc ?? '',
		fallbackSrc: o.fallbackSrc ?? '',
		scaleForDPR: o.scaleForDPR ?? false, // Disable DPR scaling for predictable sizes
		producer: o.producer
	};
}

// ✅ OPTIMIZED: DPR scaling disabled for consistency (always 96px)
function effectiveMaxSide(
	o: Omit<Required<ThumbnailActionOptions>, 'producer'> & { producer?: Producer }
): number {
	// Use fixed 96px without DPR scaling for consistent cache keys and manageable memory
	return 96;
}
