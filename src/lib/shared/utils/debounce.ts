/**
 * FILE: src/lib/shared/utils/debounce.ts
 * PURPOSE: Debounce utility for delaying rapid function calls (Phase 6)
 * USED BY: FolderTreePanel sort changes, search input, resize handlers
 * TRIGGER: import { debounce } from '$lib/shared/utils/debounce'
 * 
 * What: Delays function execution until after wait period of inactivity
 * Why: Prevents expensive operations (sorting 165K items) from running on every keystroke/click
 * 
 * Example:
 * ```ts
 * const debouncedSort = debounce((items) => {
 *   expensiveSort(items); // Only runs 300ms after last call
 * }, 300);
 * 
 * // User clicks rapidly:
 * debouncedSort(items); // Scheduled
 * debouncedSort(items); // Cancelled previous, scheduled again
 * debouncedSort(items); // Cancelled previous, scheduled again
 * // ... 300ms passes with no calls ...
 * // NOW expensiveSort() finally executes (once)
 * ```
 */

export function debounce<T extends (...args: any[]) => any>(
	func: T,
	wait: number
): (...args: Parameters<T>) => void {
	let timeout: ReturnType<typeof setTimeout> | null = null;

	return function (this: any, ...args: Parameters<T>) {
		const context = this;

		if (timeout !== null) {
			clearTimeout(timeout);
		}

		timeout = setTimeout(() => {
			func.apply(context, args);
		}, wait);
	};
}

/**
 * Debounce with leading edge (immediate first call)
 * 
 * Example:
 * ```ts
 * const debouncedSave = debounceLeading((data) => {
 *   saveToServer(data); // Runs immediately on first call, then debounced
 * }, 1000);
 * 
 * debouncedSave(data); // Executes immediately
 * debouncedSave(data); // Ignored (within 1s)
 * debouncedSave(data); // Ignored (within 1s)
 * // ... 1s passes ...
 * debouncedSave(data); // Executes immediately (1s since last call)
 * ```
 */
export function debounceLeading<T extends (...args: any[]) => any>(
	func: T,
	wait: number
): (...args: Parameters<T>) => void {
	let timeout: ReturnType<typeof setTimeout> | null = null;

	return function (this: any, ...args: Parameters<T>) {
		const context = this;
		const callNow = timeout === null;

		if (timeout !== null) {
			clearTimeout(timeout);
		}

		timeout = setTimeout(() => {
			timeout = null;
		}, wait);

		if (callNow) {
			func.apply(context, args);
		}
	};
}
