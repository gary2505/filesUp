/**
 * Centralized Tauri IPC wrapper
 * All invoke calls should go through this module for consistent error handling
 * and capability gating.
 */
import { invoke as tauriInvoke } from '@tauri-apps/api/core';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { globalIsTauri } from '$lib/stores/platform-store';

export class AppError extends Error {
	constructor(
		public code: string,
		message: string,
		public hint?: string
	) {
		super(message);
		this.name = 'AppError';
	}
}

/**
 * Centralized invoke wrapper with error mapping
 */
export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	// Gate by platform - prevent calls in non-Tauri contexts
	if (!globalIsTauri) {
		throw new AppError(
			'NOT_TAURI',
			'Tauri commands are not available in this environment',
			'This operation requires the Tauri runtime'
		);
	}

	try {
		return await tauriInvoke<T>(command, args);
	} catch (error: any) {
		// Map Tauri errors to AppError format
		if (typeof error === 'string') {
			throw new AppError('TAURI_ERROR', error);
		}

		if (error?.message) {
			throw new AppError(error.code || 'UNKNOWN_ERROR', error.message, error.hint);
		}

		throw new AppError(
			'UNKNOWN_ERROR',
			'An unknown error occurred',
			'Check console for more details'
		);
	}
}

/**
 * Retry wrapper for operations that might need retries
 */
export async function invokeWithRetry<T>(
	command: string,
	args?: Record<string, unknown>,
	maxRetries: number = 3,
	delayMs: number = 1000
): Promise<T> {
	let lastError: AppError;

	for (let attempt = 1; attempt <= maxRetries; attempt++) {
		try {
			return await invoke<T>(command, args);
		} catch (error) {
			lastError = error as AppError;

			if (attempt === maxRetries) {
				throw lastError;
			}

			// Exponential backoff
			await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
		}
	}

	throw lastError!;
}

/**
 * Check if a Tauri command is available
 */
export async function isCommandAvailable(command: string): Promise<boolean> {
	if (!globalIsTauri) {
		return false;
	}

	try {
		// Try to invoke with minimal args to check availability
		await safeInvoke<void>('ping', {}, () => {}, new CancelToken());
		return true;
	} catch {
		return false;
	}
}
