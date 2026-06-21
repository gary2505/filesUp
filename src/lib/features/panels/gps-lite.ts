/**
 * This is gps-lite.ts
 * Used by: $lib/components/panels/NavigableFileViewPanel.svelte
 * Purpose: Global Priority Scheduler (lite) providing "last-only" operation cancellation for preventing race conditions when users rapidly trigger actions
 * Trigger: User rapidly changes sort, navigates folders, or spams actions
 * Event Flow: start(key) → cancel previous operation → create CancelToken → store proc → operation executes → end(key, id) cleanup or cancelAll(prefix) bulk cancel
 * Functions: start(key) - starts operation with auto-cancel of previous, end(key, id) - cleanup, cancelAll(prefix) - bulk cancel, getCurrent(key), isActive(key), getActiveKeys()
 *
 * GPS Lite - Global Priority Scheduler (Simplified)
 *
 * Extends the existing singleFlight pattern with cancellation:
 * - singleFlight.ts: COALESCES duplicate calls (reuses in-flight promise)
 * - gps-lite.ts: CANCELS previous call and starts fresh
 *
 * Use Cases:
 * - User rapidly changes sort → cancel old sort, run new one
 * - User rapidly navigates folders → cancel old load, run new one
 * - User spams actions → only last action completes
 *
 * Pattern:
 * ```typescript
 * const proc = start('P2:load-dir');
 * try {
 *   const files = await safeInvoke('list_dir', { path }, () => [], proc.token);
 *   // Use files...
 * } finally {
 *   end('P2:load-dir', proc.id);
 * }
 * ```
 */

import { CancelToken, cancelInvoke } from '../../services/safeInvoke';

/** Process handle with cancellation token */
interface Proc {
	id: string;
	token: CancelToken;
}

/** Track in-flight operations by key */
const procs = new Map<string, Proc>();

/**
 * Start a new operation, cancelling previous if exists
 *
 * This implements "last-only" behavior: only the most recent
 * operation on a given key will complete. Previous operations
 * are cancelled automatically.
 *
 * @param key - Unique key for operation type (e.g., "P2:load-dir", "P2:sort", "thumbs:load")
 * @returns Process handle with token for cooperative cancellation
 *
 * @example
 * ```typescript
 * // In component when user changes directory
 * const proc = start('P2:load-dir');
 * try {
 *   const files = await safeInvoke('list_dir', { path }, () => [], proc.token);
 *   // Only the last directory load will reach here
 * } finally {
 *   end('P2:load-dir', proc.id);
 * }
 * ```
 */
export function start(key: string): Proc {
	// Cancel previous operation on same key
	const prev = procs.get(key);
	if (prev) {
		console.log(`[gps-lite] ⚡ Cancelling previous: ${key} (id: ${prev.id.slice(0, 8)}...)`);
		cancelInvoke(prev.token);
	}

	// Create new token and register
	const token = new CancelToken();
	const proc = { id: token.id, token };
	procs.set(key, proc);

	console.log(`[gps-lite] ▶️  Started: ${key} (id: ${proc.id.slice(0, 8)}...)`);

	// Auto-cancel after 15 seconds (safety timeout)
	setTimeout(() => {
		if (procs.get(key)?.id === proc.id) {
			console.warn(`[gps-lite] ⏱️  Auto-cancelling stale operation: ${key}`);
			cancelInvoke(token);
			procs.delete(key);
		}
	}, 15000);

	return proc;
}

/**
 * Mark operation as complete
 *
 * Call this in `finally` block to clean up after operation completes.
 * Verifies the proc ID to ensure we're ending the current operation,
 * not a stale one that was already cancelled.
 *
 * @param key - Operation key
 * @param id - Process ID to verify it's the current one
 *
 * @example
 * ```typescript
 * const proc = start('P2:sort');
 * try {
 *   await sortFiles();
 * } finally {
 *   end('P2:sort', proc.id); // Always cleanup
 * }
 * ```
 */
export function end(key: string, id: string): void {
	const current = procs.get(key);
	if (current?.id === id) {
		procs.delete(key);
		console.log(`[gps-lite] ✅ Completed: ${key} (id: ${id.slice(0, 8)}...)`);
	} else {
		// Stale ID - operation was already cancelled
		console.log(`[gps-lite] ⚠️  Stale end: ${key} (id: ${id.slice(0, 8)}...) - already cancelled`);
	}
}

/**
 * Cancel all operations with given prefix
 *
 * Useful for cleanup when unmounting components.
 *
 * @param prefix - Key prefix (e.g., "P2:" to cancel all P2 operations)
 *
 * @example
 * ```typescript
 * // In Svelte component onDestroy
 * onDestroy(() => {
 *   cancelAll('P2:'); // Cancel all P2 panel operations
 * });
 * ```
 */
export function cancelAll(prefix: string): void {
	let count = 0;
	for (const [key, proc] of procs.entries()) {
		if (key.startsWith(prefix)) {
			console.log(`[gps-lite] ❌ Cancelling: ${key}`);
			cancelInvoke(proc.token);
			procs.delete(key);
			count++;
		}
	}
	if (count > 0) {
		console.log(`[gps-lite] 🧹 Cancelled ${count} operation(s) with prefix: ${prefix}`);
	}
}

/**
 * Get current operation for a key (for debugging)
 *
 * @param key - Operation key
 * @returns Proc if operation is in-flight, undefined otherwise
 */
export function getCurrent(key: string): Proc | undefined {
	return procs.get(key);
}

/**
 * Check if an operation is in-flight
 *
 * @param key - Operation key
 * @returns true if operation is currently running
 */
export function isActive(key: string): boolean {
	return procs.has(key);
}

/**
 * Get all active operation keys (for debugging)
 *
 * @returns Array of active operation keys
 */
export function getActiveKeys(): string[] {
	return Array.from(procs.keys());
}
