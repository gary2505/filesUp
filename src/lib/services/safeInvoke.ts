/**
 * safeInvoke - Safe IPC wrapper with cancellation and error handling
 *
 * Provides bulletproof IPC calls to Tauri backend with:
 * 1. Cooperative cancellation via CancelToken
 * 2. Error taxonomy (E_PERM, E_TIMEOUT, E_NOTFOUND, etc.)
 * 3. Safe fallback values instead of crashes
 * 4. Automatic request_id tracking
 *
 * Part of the 7-layer bulletproof defense strategy.
 *
 * CRITICAL: This function does NOT show UI notifications (snackbar/toast).
 * Callers should check if the returned value is the fallback and call notifyError if needed.
 *
 * Usage:
 * ```typescript
 * const token = new CancelToken();
 * const files = await safeInvoke(
 *   'list_dir',
 *   { path: '/some/path' },
 *   () => [], // Fallback: empty array
 *   token
 * );
 * // If you get [], check if it's a real empty dir or a fallback due to error
 * ```
 */

import { invoke } from '@tauri-apps/api/core';
import { CancelToken } from './CancelToken';

// Re-export CancelToken for convenience
export { CancelToken } from './CancelToken';

/** Fallback function that returns safe default value */
export type Fallback<T> = () => T | Promise<T>;

/** IPC arguments with optional request_id */
export type InvokeArgs = Record<string, unknown> & { request_id?: string };

/**
 * Safe invoke wrapper with cancellation and error handling
 *
 * @param cmd - Tauri command name (e.g., 'list_dir')
 * @param args - Command arguments (request_id will be added automatically)
 * @param fallback - Function to return safe default on error or cancellation
 * @param token - Optional cancel token for cooperative cancellation
 * @returns Result from backend, or fallback value on error/cancel
 */
export async function safeInvoke<T>(
	cmd: string,
	args: InvokeArgs,
	fallback: Fallback<T>,
	token: CancelToken = new CancelToken()
): Promise<T> {
	const request_id = token.id;

	try {
		// Check if already cancelled before invoke
		if (token.isCancelled()) {
			console.log(`[safeInvoke] ${cmd} already cancelled`);
			return await Promise.resolve(fallback());
		}

		// Add request_id to all IPC calls for backend tracking
		const result = await invoke<T>(cmd, { ...args, request_id });
		return result;
	} catch (e: any) {
		// Check if cancelled during invoke
		if (token.isCancelled()) {
			console.log(`[safeInvoke] ${cmd} cancelled during execution`);
			return await Promise.resolve(fallback());
		}

		// Normalize error for logging
		const message = normalizeIpcError(e);

		// Log error (UI layer decides if/how to show notifications)
		if (!isPermissionError(e) && !isNotFoundError(e)) {
			console.error(`[safeInvoke] ${cmd} failed:`, message, e);
		}

		// Return safe default instead of throwing
		return await Promise.resolve(fallback());
	}
}

/**
 * Cancel an in-flight IPC operation
 *
 * @param token - Cancel token to cancel
 */
export async function cancelInvoke(token: CancelToken): Promise<void> {
	try {
		token.cancel(); // Mark as cancelled locally
		await invoke('cancel_operation', { request_id: token.id });
		console.log(`[cancelInvoke] Cancelled operation: ${token.id}`);
	} catch (e) {
		// Ignore cancellation errors (operation might already be done)
		console.warn('[cancelInvoke] Failed to cancel (operation may be complete):', e);
	}
}

/**
 * Check if error is a permission/access denied error
 */
function isPermissionError(e: any): boolean {
	const msg = String(e?.message ?? e).toLowerCase();
	return (
		msg.includes('permission') ||
		msg.includes('denied') ||
		msg.includes('e_perm') ||
		msg.includes('os error 5')
	); // Windows "Access is denied"
}

/**
 * Check if error is a file-not-found error (expected on first run, suppress noise)
 */
function isNotFoundError(e: any): boolean {
	const msg = String(e?.message ?? e).toLowerCase();
	return (
		msg.includes('cannot find the file') ||
		msg.includes('no such file') ||
		msg.includes('os error 2') ||
		msg.includes('e_notfound') ||
		msg.includes('not found')
	);
}

/**
 * Map backend errors to user-friendly messages
 *
 * Error Taxonomy:
 * - E_PERM / permission denied → "Access denied"
 * - E_NOTFOUND / not found → "Path not found"
 * - E_TIMEOUT / timeout → "Operation timed out"
 * - E_PANIC / panic → "Backend error occurred"
 * - E_CANCELED / canceled → "Operation cancelled"
 * - Unknown → "Operation failed"
 *
 * @param e - Error from backend
 * @returns User-friendly error message
 */
function normalizeIpcError(e: any): string {
	const msg = String(e?.message ?? e).toLowerCase();

	// Permission errors
	if (msg.includes('permission') || msg.includes('denied') || msg.includes('e_perm')) {
		return 'Access denied';
	}

	// Not found errors
	if (msg.includes('not found') || msg.includes('notfound') || msg.includes('e_notfound')) {
		return 'Path not found';
	}

	// Timeout errors
	if (msg.includes('timeout') || msg.includes('e_timeout')) {
		return 'Operation timed out';
	}

	// Backend panic errors
	if (msg.includes('panic') || msg.includes('e_panic')) {
		return 'Backend error occurred';
	}

	// Cancellation (don't show toast for this - it's expected)
	if (msg.includes('canceled') || msg.includes('cancelled') || msg.includes('e_canceled')) {
		return 'Operation cancelled';
	}

	// Unknown error
	return 'Operation failed';
}
