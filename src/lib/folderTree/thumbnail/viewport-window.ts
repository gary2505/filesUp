/**
 * viewportWindow.ts
 * Compute visible index window for a fixed-height grid (virtualization).
 *
 * Used by ThumbGrid to determine which items are visible in the viewport
 * for viewport-only thumbnail loading.
 *
 * Performance: O(1) arithmetic, no DOM queries.
 */

export interface WindowArgs {
	scrollTop: number; // Current scroll position (px)
	clientHeight: number; // Viewport height (px)
	rowHeight: number; // Grid row height (px)
	itemCount: number; // Total number of items
	itemsPerRow: number; // Grid columns (>= 1)
	bufferRows?: number; // Overscan rows above/below viewport (default 1)
}

export interface WindowRange {
	start: number; // First visible item index (inclusive)
	end: number; // Last visible item index (inclusive)
}

/**
 * Compute the visible item range from scroll state.
 *
 * @param args - Viewport and grid configuration
 * @returns Inclusive range of visible item indices
 *
 * @example
 * ```typescript
 * const range = computeWindow({
 *   scrollTop: 500,
 *   clientHeight: 600,
 *   rowHeight: 180,
 *   itemCount: 149,
 *   itemsPerRow: 4,
 *   bufferRows: 1
 * });
 * // range = { start: 8, end: 31 } (24 items visible)
 * ```
 */
export function computeWindow(args: WindowArgs): WindowRange {
	const { scrollTop, clientHeight, rowHeight, itemCount, itemsPerRow, bufferRows = 1 } = args;

	// Sanitize inputs to prevent divide-by-zero or negative values
	const safeRowH = Math.max(1, rowHeight | 0);
	const perRow = Math.max(1, itemsPerRow | 0);
	const totalRows = Math.ceil(itemCount / perRow);

	// Calculate visible row range with buffer
	const firstRow = Math.max(0, Math.floor(scrollTop / safeRowH) - bufferRows);
	const lastRow = Math.min(
		totalRows - 1,
		Math.floor((scrollTop + clientHeight) / safeRowH) + bufferRows
	);

	// Convert row range to item indices
	const start = Math.min(itemCount, Math.max(0, firstRow * perRow));
	const end = Math.min(itemCount - 1, Math.max(start, (lastRow + 1) * perRow - 1));

	return { start, end };
}
