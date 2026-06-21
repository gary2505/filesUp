/**
 * FILE: src/lib/stores/trace.store.ts
 * USED BY: unified-logger.ts, unilog.ts
 * PURPOSE: Tracks trace context (sid, rid, span) for causality tracing across logs
 * TRIGGER: App boot generates sid, user actions generate rid, log calls increment span
 * FUNCTIONS: generateSessionId, startRequest, nextSpan, getTrace, resetRequest
 */

import { writable, get } from 'svelte/store';

interface TraceContext {
	sid: string; // session ID (generated on boot)
	rid: string; // request ID (generated on user action)
	span: number; // span counter (increments per log in request)
	p?: number; // parent span (for nested operations)
}

interface TraceState {
	sid: string;
	rid: string | null;
	span: number;
	parentSpan: number | null;
}

// Generate unique IDs
function generateId(prefix: string): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

// Initialize session ID on boot
const sessionId = generateId('ses');

// Store state
const initialState: TraceState = {
	sid: sessionId,
	rid: null,
	span: 0,
	parentSpan: null
};

const traceStore = writable<TraceState>(initialState);

/**
 * Start a new request (user action)
 * Generates new rid and resets span counter
 */
export function startRequest(actionName?: string): string {
	const rid = generateId(actionName || 'req');
	traceStore.update((state) => ({
		...state,
		rid,
		span: 0,
		parentSpan: null
	}));
	return rid;
}

/**
 * Get next span number and increment counter
 * Returns current span before incrementing
 */
export function nextSpan(parentSpan?: number): number {
	const current = get(traceStore);
	const span = current.span;
	traceStore.update((state) => ({
		...state,
		span: state.span + 1,
		parentSpan: parentSpan ?? null
	}));
	return span;
}

/**
 * Get current trace context for logging
 */
export function getTrace(): TraceContext {
	const current = get(traceStore);
	const trace: TraceContext = {
		sid: current.sid,
		rid: current.rid || 'no-req',
		span: current.span
	};
	if (current.parentSpan !== null) {
		trace.p = current.parentSpan;
	}
	return trace;
}

/**
 * Reset request context (optional cleanup)
 */
export function resetRequest(): void {
	traceStore.update((state) => ({
		...state,
		rid: null,
		span: 0,
		parentSpan: null
	}));
}

/**
 * Get session ID
 */
export function getSessionId(): string {
	return sessionId;
}

/**
 * Wrap user action to auto-generate request ID
 */
export function withTrace<T>(actionName: string, fn: () => T): T {
	startRequest(actionName);
	try {
		return fn();
	} finally {
		// Don't reset - let spans accumulate for the request
	}
}

/**
 * Async wrapper for user actions
 */
export async function withTraceAsync<T>(actionName: string, fn: () => Promise<T>): Promise<T> {
	startRequest(actionName);
	try {
		return await fn();
	} finally {
		// Don't reset - let spans accumulate for the request
	}
}

export { traceStore };
