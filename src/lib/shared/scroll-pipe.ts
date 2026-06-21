/**
 * This is src/lib/utils/scroll-pipe.ts
 * Used by: not used
 * Purpose: RAF-latched passive scroll handler
 * Trigger: Applied as use:scrollPipe in Svelte
 * Event Flow: Batches scroll events into rAF
 * List of functions: scrollPipe
 */

/**
 * Scroll Pipe - RAF-latched passive scroll handler
 * Prevents synchronous layout thrash by batching scroll events into rAF
 *
 * Usage:
 * <div use:scrollPipe={onScrollFrame}>...</div>
 */

type ScrollCallback = (e: Event) => void;

export function scrollPipe(node: HTMLElement, onFrame: ScrollCallback) {
	// Passive listener keeps scrolling smooth
	let scheduled = false;
	let lastEvent: Event | null = null;

	const onScroll = (e: Event) => {
		lastEvent = e;
		if (!scheduled) {
			scheduled = true;
			requestAnimationFrame(() => {
				scheduled = false;
				if (lastEvent) {
					onFrame(lastEvent);
				}
				lastEvent = null;
			});
		}
	};

	node.addEventListener('scroll', onScroll, { passive: true });

	return {
		destroy() {
			node.removeEventListener('scroll', onScroll as EventListener);
			// Cancel any pending frame
			if (scheduled) {
				scheduled = false;
				lastEvent = null;
			}
		}
	};
}
