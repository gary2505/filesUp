/**
 * Coalescing scheduler with cancellation
 * Ensures only latest job runs for a given key (e.g., "expand", "sort")
 */

const pool = new Map<string, { abort: AbortController }>();

/**
 * Run job with automatic cancellation of previous job with same key
 * Use for operations that can be superseded (sort, expand-on-hover, etc.)
 */
export function latest<T>(key: string, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
	const prev = pool.get(key);
	if (prev) prev.abort.abort();

	const entry = { abort: new AbortController() };
	pool.set(key, entry);

	return job(entry.abort.signal).finally(() => {
		if (pool.get(key) === entry) pool.delete(key);
	});
}

/**
 * Cancel all pending jobs
 */
export function cancelAll() {
	for (const entry of pool.values()) {
		entry.abort.abort();
	}
	pool.clear();
}

/**
 * Cancel specific job by key
 */
export function cancel(key: string) {
	const entry = pool.get(key);
	if (entry) {
		entry.abort.abort();
		pool.delete(key);
	}
}

/**
 * Check if job is running
 */
export function isRunning(key: string): boolean {
	return pool.has(key);
}
