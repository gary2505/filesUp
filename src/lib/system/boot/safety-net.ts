/**
 * Global Safety Net - Catch all unhandled errors and promise rejections
 *
 * Prevents silent crashes by installing global error handlers that:
 * 1. Log errors to console for debugging
 * 2. Show user-friendly toast notifications
 * 3. Prevent default browser error behavior
 *
 * This is the first line of defense in the 7-layer bulletproof strategy.
 *
 * Install ONCE at app bootstrap before any other code runs.
 */

import { notifyHint } from '$lib/shared/ui/notify';

let installed = false;

/**
 * Install global error handlers to catch unhandled errors
 * Call this FIRST in main.ts bootstrap, before any other initialization
 */
export function installGlobalSafetyNet(): void {
	// Prevent double installation
	if (installed) {
		console.warn('[safety-net] Already installed, skipping');
		return;
	}

	// Catch unhandled promise rejections
	window.addEventListener('unhandledrejection', (event) => {
		console.error('[unhandledrejection]', event.reason);

		// Prevent default browser error display
		event.preventDefault();
	});

	// Catch global errors
	window.addEventListener('error', (event) => {
		// ✅ Suppress benign ResizeObserver loop error (harmless, expected during responsive layouts)
		const msg = event.message || (event.error && event.error.message) || '';
		if (msg.includes('ResizeObserver loop')) {
			event.preventDefault();
			return; // Silently ignore
		}

		console.error('[window.error]', {
			message: event.message,
			filename: event.filename,
			lineno: event.lineno,
			colno: event.colno,
			error: event.error
		});

		// Show user-friendly message (uses toast channel, not snackbar, for global errors)
		notifyHint({ messageKey: 'boot.safety_net' });
	});

	installed = true;
	console.log('[SYS] ✅ safety ✓');
}

/**
 * Check if safety net is installed
 */
export function isSafetyNetInstalled(): boolean {
	return installed;
}
