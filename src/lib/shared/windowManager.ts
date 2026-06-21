/**
 * This is src/lib/utils/windowManager.ts
 * Used by: not used
 * Purpose: Tauri v2 window management utilities with destroy protection
 * Trigger: Called for window operations
 * Event Flow: Safely closes window using close() instead of destroy()
 * List of functions: closeWindow, destroyWindow, isTauriWindow, getCurrentWindowSafely
 */

/**
 * Tauri v2 Window Management Utilities
 *
 * CRITICAL RULE: NO DESTROY, ONLY CLOSE!
 *
 * In Tauri v2, window.destroy() requires special permissions and can cause
 * "unregisterListener" errors. Use window.close() instead for normal shutdown.
 *
 * WHY CLOSE() INSTEAD OF DESTROY():
 * - close() triggers onCloseRequested handlers (saves session data in SessionManager)
 * - destroy() bypasses onCloseRequested handlers (loses session data)
 * - close() works without special permissions
 * - destroy() requires core:window:allow-destroy permission
 */

import { getCurrentWindow } from '@tauri-apps/api/window';
import { createComponentLogger } from '$lib/system/logging/unified-logger';

const logger = createComponentLogger('WindowManager');

/**
 * Note: Removed overly aggressive global destroy() guard that was breaking window events.
 * Protection is now handled through safe wrapper functions and proper imports.
 */

/**
 * Safely closes the current window using Tauri v2 best practices.
 * Uses close() instead of destroy() to avoid permission issues.
 */
export async function closeWindow(): Promise<void> {
	try {
		if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
			const appWindow = getCurrentWindow();
			logger.debug('Closing window using appWindow.close()');

			// ✅ Use close() - triggers onCloseRequested handlers and doesn't require permissions
			await appWindow.close();
		} else {
			logger.debug('Not in Tauri context, using window.close()');
			window.close();
		}
	} catch (error) {
		logger.error('Error closing window:', error);
		// Fallback to standard window.close()
		try {
			window.close();
		} catch (fallbackError) {
			logger.error('Fallback window.close() also failed:', fallbackError);
		}
	}
}

/**
 * DO NOT USE: destroy() requires special permissions in Tauri v2
 * Use closeWindow() instead.
 *
 * @deprecated Use closeWindow() instead to avoid permission errors and preserve session data
 */
export async function destroyWindow(): Promise<never> {
	logger.error('destroyWindow() called - this is dangerous in Tauri v2!');
	logger.error('destroy() bypasses onCloseRequested handlers - session data will be lost!');
	logger.info('Redirecting to closeWindow() to preserve session data...');

	// Redirect to safe close operation that preserves session data
	await closeWindow();

	// This should never be reached, but TypeScript requires it
	throw new Error(
		'destroyWindow() is not supported. Use closeWindow() instead to preserve session data. ' +
			'The window has been closed safely using close() instead of destroy().'
	);
}

/**
 * Check if we're running in a Tauri context
 */
export function isTauriWindow(): boolean {
	return typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
}

/**
 * Get current window safely with destroy() protection
 */
export function getCurrentWindowSafely() {
	if (!isTauriWindow()) {
		throw new Error('Not running in Tauri context');
	}

	// Return the original window object without modification
	// Protection is now handled through proper code patterns and imports
	return getCurrentWindow();
}
