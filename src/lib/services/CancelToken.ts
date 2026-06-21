/**
 * CancelToken - Cooperative cancellation token for async operations
 *
 * Enables graceful cancellation of in-flight IPC operations:
 * 1. Each operation gets a unique token with UUID
 * 2. Frontend can check if cancelled and abort early
 * 3. Backend can check cancellation and return E_CANCELED
 *
 * Part of the bulletproof GPS (Global Priority Scheduler) system.
 *
 * Usage:
 * ```typescript
 * const token = new CancelToken();
 * const result = await safeInvoke('command', args, fallback, token);
 * // Later: cancel it
 * await cancelInvoke(token);
 * ```
 */

export class CancelToken {
	/** Unique identifier for this operation */
	public readonly id: string;

	/** Internal cancellation flag */
	private _cancelled: boolean = false;

	/**
	 * Create a new cancel token
	 * @param id - Optional ID (defaults to UUID)
	 */
	constructor(id?: string) {
		this.id = id ?? crypto.randomUUID();
	}

	/**
	 * Mark this token as cancelled
	 */
	cancel(): void {
		this._cancelled = true;
	}

	/**
	 * Check if this token has been cancelled
	 * @returns true if cancelled, false otherwise
	 */
	isCancelled(): boolean {
		return this._cancelled;
	}

	/**
	 * Throw error if cancelled (for early exit)
	 * @throws Error with message 'E_CANCELED' if cancelled
	 */
	throwIfCancelled(): void {
		if (this._cancelled) {
			throw new Error('E_CANCELED');
		}
	}
}
