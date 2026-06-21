/**
 * Quiet UI coordination - pauses noisy systems during critical operations
 * Dispatches custom events and provides RAF-based sequencing with watchdog
 */

let depth = 0;
const listeners: Array<() => void> = [];

/**
 * Start quiet zone (can be nested)
 * Dispatches 'fu:quiet:start' on first call
 */
export async function start() {
	depth++;
	if (depth === 1) {
		dispatchEvent('fu:quiet:start');
	}
	await nextFrame();
}

/**
 * Apply phase (middle of quiet zone)
 * Dispatches 'fu:quiet:apply' after RAF
 */
export async function apply() {
	await nextFrame();
	dispatchEvent('fu:quiet:apply');
}

/**
 * End quiet zone (nested-aware)
 * Dispatches 'fu:quiet:end' when depth reaches 0
 */
export async function end() {
	depth = Math.max(0, depth - 1);
	if (depth === 0) {
		await nextFrame();
		dispatchEvent('fu:quiet:end');
	}
}

/**
 * Next animation frame with watchdog fallback (66ms timeout)
 * Ensures promise resolves even if RAF is starved
 */
function nextFrame(): Promise<void> {
	return new Promise((resolve) => {
		let settled = false;
		requestAnimationFrame(() => {
			settled = true;
			resolve();
		});
		// Watchdog: if RAF doesn't fire within 66ms, resolve anyway
		setTimeout(() => {
			if (!settled) resolve();
		}, 66);
	});
}

/**
 * Dispatch custom event to window
 */
function dispatchEvent(type: string) {
	if (typeof window !== 'undefined') {
		window.dispatchEvent(new CustomEvent(type));
	}
	// Also notify direct listeners
	for (const f of listeners) {
		try {
			f();
		} catch (err) {
			console.error('[QuietUI] Listener error:', err);
		}
	}
}

/**
 * Subscribe to quiet events (returns unsubscribe function)
 */
export function onQuietEvents(fn: () => void): () => void {
	listeners.push(fn);
	return () => {
		const idx = listeners.indexOf(fn);
		if (idx >= 0) listeners.splice(idx, 1);
	};
}

/**
 * Check if currently in quiet zone
 */
export function isQuiet(): boolean {
	return depth > 0;
}

/**
 * Get current depth (for debugging)
 */
export function getDepth(): number {
	return depth;
}
