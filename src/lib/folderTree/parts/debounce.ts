/**
 * This is src/lib/folderTree/parts/debounce.ts
 * Used by: src/lib/folderTree/parts/TreeNodeView.svelte
 * Purpose: Provides debounce and throttle utilities for performance optimization
 * Trigger: Imported and used to wrap functions that need rate limiting
 * Event Flow: Delays or limits function execution based on time intervals
 * List of functions: debounce, throttle
 */

// Simple debounce utility for performance optimization
export function debounce<T extends (...args: any[]) => any>(
	func: T,
	wait: number
): (...args: Parameters<T>) => void {
	let timeout: number | undefined;

	return function executedFunction(...args: Parameters<T>) {
		const later = () => {
			timeout = undefined;
			func(...args);
		};

		if (timeout !== undefined) {
			clearTimeout(timeout);
		}
		timeout = window.setTimeout(later, wait);
	};
}

// Throttle utility for limiting execution frequency
export function throttle<T extends (...args: any[]) => any>(
	func: T,
	wait: number
): (...args: Parameters<T>) => void {
	let timeout: number | undefined;
	let previous = 0;

	return function executedFunction(...args: Parameters<T>) {
		const now = Date.now();

		if (!previous) previous = now;
		const remaining = wait - (now - previous);

		if (remaining <= 0 || remaining > wait) {
			if (timeout) {
				clearTimeout(timeout);
				timeout = undefined;
			}
			previous = now;
			func(...args);
		} else if (!timeout) {
			timeout = window.setTimeout(() => {
				previous = Date.now();
				timeout = undefined;
				func(...args);
			}, remaining);
		}
	};
}
