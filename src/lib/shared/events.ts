/**
 * This is src/lib/utils/events.ts
 * Used by: not used
 * Purpose: Provides a simple event emitter for dispatching custom events on window
 * Trigger: Called to emit custom events
 * Event Flow: Dispatches CustomEvent on window
 * List of functions: emit
 */

// Native, no-runes event emitter. Parents (or siblings) listen on window.
export function emit<K extends string, T = unknown>(type: K, detail: T) {
	window.dispatchEvent(new CustomEvent(type, { detail, bubbles: false }));
}
