/**
 * This is expandUtils.ts
 * Used by: $lib/P1/MyPCPanel.svelte
 * Purpose: Provides bulletproof chevron expansion utilities with per-path FIFO mutex serialization and AbortController-based request cancellation to prevent race conditions
 * Trigger: User clicks chevron to expand/collapse tree nodes in MyPCPanel
 * Event Flow: guardedExpand(path, load) → acquire runExclusive mutex → beginPathRequest() aborts previous → execute load(signal) → catch abort or error → endPathRequest() cleanup → release mutex
 * Functions: guardedExpand(path, load) - serialized expand with abort support, beginPathRequest(path) - creates AbortSignal and cancels previous, endPathRequest(path) - cleanup, onAbortOnce(signal, fn) - safe one-shot abort listener
 */

// src/lib/tree/expandUtils.ts
// Drop-in utility to make chevron expansion bulletproof.
// - Serializes expand/collapse per path (FIFO), using runExclusive()
// - Rapid-repeat protection handled at ExpandButton level (singleFlight)
// - Ensures only one in-flight request per path; cancels older ones cleanly.

import { runExclusive } from '$lib/system/ux-controller/race-ops';
import { createDebugLogger, logger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('expandUtils');
const SCOPE = 'tree' as const;

type Inflight = {
	controller: AbortController;
	promise: Promise<void> | null;
};

const inflight = new Map<string, Inflight>();

/** Ensure a single AbortController per path at a time. New request aborts the previous one. */
export function beginPathRequest(path: string): AbortSignal {
	const prev = inflight.get(path);
	if (prev) {
		try {
			prev.controller.abort('superseded');
		} catch {}
	}
	const controller = new AbortController();
	inflight.set(path, { controller, promise: null });
	return controller.signal;
}

/** Clear in-flight entry for a path (call in finally). */
export function endPathRequest(path: string) {
	inflight.delete(path);
}

/**
 * Wrap an expand/collapse load with:
 *  - per-path FIFO mutex (runExclusive)
 *  - single in-flight request with AbortController
 * Note: Rapid-repeat guard handled at ExpandButton level
 */
export async function guardedExpand<T>(
	path: string,
	load: (signal: AbortSignal) => Promise<T>
): Promise<T | undefined> {
	// Note: Rapid-repeat protection is handled by ExpandButton's singleFlight, not here
	// to avoid double-blocking with the same key pattern
	console.log(`🛡️ [guardedExpand] Entry for path: ${path}`);
	console.log(`🔐 [guardedExpand] Attempting to acquire mutex for expand:${path}...`);

	return runExclusive(`expand:${path}`, 'tree', 'expand', async () => {
		console.log(`🔓 [guardedExpand] Mutex acquired for path: ${path}, starting expand operation`);
		const signal = beginPathRequest(path);
		try {
			const result = await load(signal);
			console.log(`✅ [guardedExpand] Expand operation completed successfully for path: ${path}`);
			return result;
		} catch (e: any) {
			if (signal.aborted) {
				log.info(SCOPE, 'expand.aborted', `expand aborted for path: ${path}, reason: ${signal.reason ?? 'aborted'}`);
				console.log(`⚠️ [guardedExpand] Expand aborted for path: ${path}`);
				return undefined;
			}
			console.log(`❌ [guardedExpand] Expand operation failed for path: ${path}`, e);
			throw e;
		} finally {
			endPathRequest(path);
			console.log(`🔐 [guardedExpand] Mutex released for path: ${path}`);
		}
	});
}

// Small helper to safely add a one-shot abort listener without triggering duplicate-listener warnings.
export function onAbortOnce(signal: AbortSignal, fn: () => void) {
	const handler = () => {
		try {
			fn();
		} finally {
			signal.removeEventListener('abort', handler);
		}
	};
	signal.addEventListener('abort', handler, { once: true });
}
