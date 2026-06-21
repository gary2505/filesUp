/**
 * This is src/lib/utils/rafThrottle.ts
 * Used by: not used
 * Purpose: Throttles function calls to once per animation frame
 * Trigger: Wraps functions to prevent event storms
 * Event Flow: Queues calls, executes on next RAF
 * List of functions: rafThrottle
 */

/**
 * RAF-throttled function wrapper
 * Ensures the function runs at most once per animation frame
 * Prevents event storms from blocking the main thread
 * Returns a throttled function with a cancel() method
 */
export function rafThrottle<T extends (...args: any[]) => void>(fn: T) {
	let ticking = false;
	let lastArgs: any[] | null = null;
	let rafId: number | null = null;

	const throttled = function (this: any, ...args: any[]) {
		lastArgs = args;
		if (!ticking) {
			ticking = true;
			rafId = requestAnimationFrame(() => {
				ticking = false;
				rafId = null;
				const a = lastArgs!;
				lastArgs = null;
				fn.apply(this, a);
			});
		}
	} as T & { cancel: () => void };

	// Add cancel method to abort pending RAF callback
	throttled.cancel = () => {
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
		ticking = false;
		lastArgs = null;
	};

	return throttled;
}
