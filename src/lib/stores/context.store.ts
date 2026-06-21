/**
 * FILE: src/lib/stores/context.store.ts
 * USED BY: unified-logger.ts, unilog.ts
 * PURPOSE: Tracks current UI context (panel, path, selection) for log enrichment
 * TRIGGER: Panel focus, navigation, selection changes update context
 * FUNCTIONS: setPanel, setPath, setSelection, getContext, resetContext
 */

import { writable, get } from 'svelte/store';

interface LogContext {
	panel?: string; // Current active panel (P1/P2/P3)
	path?: string; // Current folder path
	selection?: number; // Number of selected items
	route?: string; // Current route/view
}

const initialContext: LogContext = {};

const contextStore = writable<LogContext>(initialContext);

/**
 * Set current active panel
 */
export function setPanel(panel: string | null): void {
	contextStore.update((ctx) => ({
		...ctx,
		panel: panel || undefined
	}));
}

/**
 * Set current folder path
 */
export function setPath(path: string | null): void {
	contextStore.update((ctx) => ({
		...ctx,
		path: path || undefined
	}));
}

/**
 * Set selection count
 */
export function setSelection(count: number): void {
	contextStore.update((ctx) => ({
		...ctx,
		selection: count > 0 ? count : undefined
	}));
}

/**
 * Set current route
 */
export function setRoute(route: string | null): void {
	contextStore.update((ctx) => ({
		...ctx,
		route: route || undefined
	}));
}

/**
 * Get current context for logging
 */
export function getContext(): LogContext {
	return get(contextStore);
}

/**
 * Reset context (optional cleanup)
 */
export function resetContext(): void {
	contextStore.set({});
}

/**
 * Update multiple context fields at once
 */
export function updateContext(updates: Partial<LogContext>): void {
	contextStore.update((ctx) => ({
		...ctx,
		...updates
	}));
}

export { contextStore };
