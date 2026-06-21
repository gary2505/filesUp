/**
 * This is src/lib/utils/mutex.ts
 * Used by: not used
 * Purpose: Creates a mutex for serializing async operations
 * Trigger: Called to create a mutex instance
 * Event Flow: run() queues functions to execute serially
 * List of functions: createMutex
 */

// src/lib/utils/mutex.ts
export function createMutex() {
	let p: Promise<void> = Promise.resolve();
	return {
		run<T>(fn: () => Promise<T>): Promise<T> {
			const run = p.then(fn, fn);
			p = run.then(
				() => {},
				() => {}
			); // keep chain alive
			return run;
		}
	};
}
