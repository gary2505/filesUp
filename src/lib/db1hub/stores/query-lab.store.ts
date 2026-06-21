// 🔍 SEARCH: "query-lab store" | "queryResult" | "runQuery" | "queryHistory"
// CRITICAL for next agent:
// 1) runQuery is a STUB — replace with safeInvoke('db_query', ...) from ../system/ipc when backend ready
// 2) columns/rows shape must stay stable — P3 ResultGrid reads it directly
// 3) queryHistory capped at MAX_HISTORY entries, newest first

import { writable, get } from 'svelte/store';
import { safeInvoke } from '../system/ipc';
import { db1hub } from '$lib/settings/registry';

export interface QueryRow { [col: string]: string | number | null }

export interface QueryResult {
	columns: string[];
	rows: QueryRow[];
	rowCount: number;
	durationMs: number;
	error: string | null;
}

export interface QueryHistoryEntry {
	id: string;
	sql: string;
	ranAt: number; // ms timestamp
	durationMs: number;
	rowCount: number;
	error: string | null;
}

const MAX_HISTORY = 50;

export const queryResult = writable<QueryResult | null>(null);
export const queryRunning = writable(false);
export const queryHistory = writable<QueryHistoryEntry[]>([]);

// 🔍 SEARCH: query history hydration via db1hub session module
void (async () => {
	try {
		const sf = await db1hub.loadSession();
		const stored = (sf.queryHistory as QueryHistoryEntry[]) ?? [];
		if (Array.isArray(stored)) queryHistory.set(stored.slice(0, MAX_HISTORY));
	} catch { /* keep defaults */ }
})();

function saveHistory(entries: QueryHistoryEntry[]): void {
	db1hub.saveSession({ queryHistory: entries });
}

function pushHistory(entry: QueryHistoryEntry): void {
	queryHistory.update((prev) => {
		const next = [entry, ...prev].slice(0, MAX_HISTORY);
		saveHistory(next);
		return next;
	});
}

export function clearHistory(): void {
	queryHistory.set([]);
	void setSetting('db1hubQueryHistory', []);
}

// 🔍 SEARCH: "runQuery real" - calls Rust db_query for real SQL execution
// CRITICAL for next agent:
// 1) connectionId MUST be set before running (no active connection → immediate error result)
// 2) safeInvoke returns null on backend error; fallback produces generic error message
// 3) Backend errors are logged to console via safeInvoke internals
export async function runQuery(sql: string, connectionId: string | null): Promise<void> {
	queryRunning.set(true);
	queryResult.set(null);
	const t0 = performance.now();
	let result: QueryResult;

	if (!connectionId) {
		result = { columns: [], rows: [], rowCount: 0, durationMs: 0, error: 'No active connection.' };
	} else {
		const raw = await safeInvoke<{ columns: string[]; rows: Record<string, unknown>[]; row_count: number; duration_ms: number } | null>(
			'db_query',
			{ connectionId, sql },
			() => null
		);
		result = raw
			? { columns: raw.columns, rows: raw.rows as QueryRow[], rowCount: raw.row_count, durationMs: raw.duration_ms, error: null }
			: { columns: [], rows: [], rowCount: 0, durationMs: Math.round(performance.now() - t0), error: 'Query failed — check console for details.' };
	}

	queryResult.set(result);
	pushHistory({
		id: crypto.randomUUID(),
		sql: sql.trim(),
		ranAt: Date.now(),
		durationMs: result.durationMs,
		rowCount: result.rowCount,
		error: result.error,
	});
	queryRunning.set(false);
}
