/**
 * Empty-space click detection for list/details panels
 * Single click → clear selection
 * Double click → go up one level
 */

export interface EmptyClickStamp {
	t: number; // time (ms)
	x: number; // clientX
	y: number; // clientY
}

export interface EmptySpaceDetectorConfig {
	doubleClickMs?: number; // default 300ms
	doubleClickPx?: number; // default 6px movement threshold
	panelId?: string; // for logging
}

const DEFAULT_DBL_MS = 300;
const DEFAULT_DBL_PX = 6;

export function isEmptyListSpace(
	ev: MouseEvent,
	treeContainer: HTMLElement | null,
	viewMode: string,
	isLoading: boolean,
	hasError: boolean,
	nodeCount: number,
	panelId?: string
): boolean {
	const pid = panelId || 'Unknown';

	if (!treeContainer) {
		// console.log(`[EmptySpace-${pid}] ❌ No treeContainer`);
		return false;
	}
	// NOTE: Removed grid mode check - now supporting empty-space detection in grid view too
	if (isLoading) {
		// console.log(`[EmptySpace-${pid}] ❌ Loading state`);
		return false;
	}
	if (hasError) {
		// console.log(`[EmptySpace-${pid}] ❌ Error state`);
		return false;
	}
	// NOTE: Allow empty folders - user should be able to double-click up
	// if (nodeCount === 0) {
	//   console.log(`[EmptySpace-${pid}] ❌ Empty list (nodeCount=0)`);
	//   return false;
	// }
	if (ev.button !== 0) {
		// console.log(`[EmptySpace-${pid}] ❌ Not left click (button=${ev.button})`);
		return false; // Left click only
	}

	const target = ev.target as HTMLElement | null;
	if (!target) {
		// console.log(`[EmptySpace-${pid}] ❌ No target element`);
		return false;
	}

	// Restrict to virtual list viewport
	const vhost = treeContainer.querySelector<HTMLElement>('.vhost') ?? treeContainer;
	if (!vhost.contains(target)) {
		// console.log(`[EmptySpace-${pid}] ❌ Click outside vhost viewport`);
		return false;
	}

	// Not on a row
	if (target.closest('.tree-row')) {
		// console.log(`[EmptySpace-${pid}] ❌ Click on tree-row`);
		return false;
	}

	// Not on interactive controls
	const controlEl = target.closest(
		'button,a,input,textarea,select,[role="button"],[contenteditable="true"]'
	);
	if (controlEl) {
		// console.log(`[EmptySpace-${pid}] ❌ Click on control element`, controlEl.tagName);
		return false;
	}

	// Ignore scrollbar gutter (Windows WebView2)
	const rect = vhost.getBoundingClientRect();
	const sbW = vhost.offsetWidth - vhost.clientWidth; // vertical scrollbar width
	const sbH = vhost.offsetHeight - vhost.clientHeight; // horizontal scrollbar height
	if (sbW > 0 && ev.clientX >= rect.right - sbW) {
		// console.log(`[EmptySpace-${pid}] ❌ Click on vertical scrollbar gutter (sbW=${sbW})`);
		return false;
	}
	if (sbH > 0 && ev.clientY >= rect.bottom - sbH) {
		// console.log(`[EmptySpace-${pid}] ❌ Click on horizontal scrollbar gutter (sbH=${sbH})`);
		return false;
	}

	// console.log(`[EmptySpace-${pid}] ✅ IS EMPTY SPACE at (${ev.clientX}, ${ev.clientY}), viewMode=${viewMode}, nodeCount=${nodeCount}`);
	return true;
}

export function detectEmptySpaceAction(
	ev: MouseEvent,
	lastEmptyClick: EmptyClickStamp | null,
	config: EmptySpaceDetectorConfig = {}
): 'single' | 'double' | null {
	const dblMs = config.doubleClickMs ?? DEFAULT_DBL_MS;
	const dblPx = config.doubleClickPx ?? DEFAULT_DBL_PX;
	const pid = config.panelId || 'Unknown';

	const now = performance.now();
	const prev = lastEmptyClick;

	if (!prev) {
		// console.log(`[EmptySpace-${pid}] 🔔 First click (single)`);
		return 'single';
	}

	const timeDiff = now - prev.t;
	const posDiff = Math.hypot(ev.clientX - prev.x, ev.clientY - prev.y);
	const isDouble = timeDiff < dblMs && posDiff <= dblPx;

	// console.log(`[EmptySpace-${pid}] 🔔 Click detected:`, {
	//   timeDiff: `${timeDiff.toFixed(1)}ms (threshold: ${dblMs}ms)`,
	//   posDiff: `${posDiff.toFixed(1)}px (threshold: ${dblPx}px)`,
	//   isDouble,
	//   action: isDouble ? 'double' : 'single',
	//   prevPos: `(${prev.x}, ${prev.y})`,
	//   currPos: `(${ev.clientX}, ${ev.clientY})`
	// });

	return isDouble ? 'double' : 'single';
}

export function updateEmptyClickStamp(ev: MouseEvent): EmptyClickStamp {
	console.log(
		`[EmptyClickStamp] 📍 Updated click position: (${ev.clientX}, ${ev.clientY}) at ${performance.now().toFixed(0)}ms`
	);
	return {
		t: performance.now(),
		x: ev.clientX,
		y: ev.clientY
	};
}
