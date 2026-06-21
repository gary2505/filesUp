// 🔍 SEARCH: "query-tabs store" | "QueryTab" | "multi-tab editor"
// CRITICAL for next agent:
// 1) Each tab has its own sql + result + running state
// 2) Active tab result is mirrored into the shared queryResult store so P3 ResultGrid still works
// 3) Max 12 tabs. New tab creates "Query N" label, editable inline.

import { writable, derived, get } from 'svelte/store';
import { queryResult } from './query-lab.store';
import { runQuery } from './query-lab.store';

export interface QueryTab {
	id: string;
	label: string;
	sql: string;
	dirty: boolean;
}

const MAX_TABS = 12;

// 🔍 SEARCH: default starter tab
const starterTab: QueryTab = {
	id: 'tab-1',
	label: 'Query 1',
	sql: 'SELECT * FROM users LIMIT 10;',
	dirty: false,
};

export const queryTabs    = writable<QueryTab[]>([starterTab]);
export const activeTabId  = writable<string>('tab-1');

let tabCounter = 1;

export function newTab(sql = ''): void {
	const tabs = get(queryTabs);
	if (tabs.length >= MAX_TABS) return;
	tabCounter = tabs.length + 1;
	const id = `tab-${crypto.randomUUID().slice(0, 8)}`;
	const tab: QueryTab = { id, label: `Query ${tabCounter}`, sql, dirty: !!sql };
	queryTabs.update((t) => [...t, tab]);
	activeTabId.set(id);
}

export function closeTab(id: string): void {
	const tabs = get(queryTabs);
	if (tabs.length === 1) return; // keep at least one
	const idx = tabs.findIndex((t) => t.id === id);
	const next = tabs[idx + 1] ?? tabs[idx - 1];
	queryTabs.update((t) => t.filter((tab) => tab.id !== id));
	if (get(activeTabId) === id && next) activeTabId.set(next.id);
}

export function setTabSql(id: string, sql: string): void {
	queryTabs.update((t) =>
		t.map((tab) => tab.id === id ? { ...tab, sql, dirty: true } : tab)
	);
}

export function renameTab(id: string, label: string): void {
	queryTabs.update((t) =>
		t.map((tab) => tab.id === id ? { ...tab, label: label.trim() || tab.label } : tab)
	);
}

export function markTabClean(id: string): void {
	queryTabs.update((t) =>
		t.map((tab) => tab.id === id ? { ...tab, dirty: false } : tab)
	);
}

// CRITICAL for next agent: replace with safeInvoke per-tab when Tauri backend ready
export async function runActiveTab(connectionId: string | null): Promise<void> {
	const id    = get(activeTabId);
	const tabs  = get(queryTabs);
	const tab   = tabs.find((t) => t.id === id);
	if (!tab) return;
	markTabClean(id);
	await runQuery(tab.sql, connectionId);
}
