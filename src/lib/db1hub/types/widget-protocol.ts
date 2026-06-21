// 🔍 SEARCH: "db1hub widget protocol" | "WidgetDescriptor" | "WidgetDataState"
// CRITICAL for next agent: all dashboard widgets MUST implement WidgetDescriptor<T>

export interface WidgetDataState<T = unknown> {
	data: T | null;
	loading: boolean;
	error: string | null;
	lastRefreshed: number | null; // ms timestamp
}

export interface WidgetDescriptor<T = unknown> {
	id: string;
	/** Renderer key — maps to a registered Svelte widget component */
	type: string;
	title: string;
	size: 'sm' | 'md' | 'lg';
	/** 0 = manual-only refresh. Default: 0 */
	refreshIntervalMs?: number;
	/** If true, fetch() will not be called until activeConnection is set */
	requiresConnection: boolean;
	/** Future: role-based guard list */
	permissions?: string[];
	fetch: (connectionId: string | null) => Promise<T>;
}

export type WidgetRegistry = Map<string, WidgetDescriptor>;
