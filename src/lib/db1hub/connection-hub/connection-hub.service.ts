// 🔍 SEARCH: "connection-hub service" | "addConnection" | "removeConnection" | "pingConnection"
// CRITICAL for next agent:
// 1) pingConnection is a STUB — replace with safeInvoke('db_ping', { id }) from ../system/ipc when backend ready
// 2) STORAGE_KEY must not be renamed (breaks persisted user connections)
// 3) No circular deps: this file imports FROM connection.store, store does NOT import from here
// 4) recentProfiles is a SEPARATE store — removeConnection does NOT touch it (recent survives disconnect)

import { writable } from 'svelte/store';
import { connections, activeConnection, activeLatencyMs } from '../stores/connection.store';
import { get } from 'svelte/store';
import type { ConnectionProfile } from '../types/db1hub.types';
import { createDebugLogger } from '../system/logger';
import { safeInvoke } from '../system/ipc';
import { llog } from '$lib/system/logging/llog';
import { invoke } from '@tauri-apps/api/core';
import { db1hub } from '$lib/settings/registry';

const RECENT_MAX = 20;

const log = createDebugLogger('connection-hub');
const connectionOpenInflight = new Map<string, Promise<boolean>>();

// 🔍 SEARCH: "recentProfiles" writable store - read by AddConnectionModal for "Recent connect" panel
export const recentProfiles = writable<ConnectionProfile[]>([]);

// 🔍 SEARCH: connection-hub db1hub module persist
function save(conns: ConnectionProfile[]): void {
	void db1hub.saveSettings({ connections: conns });
}

function saveRecent(list: ConnectionProfile[]): void {
	db1hub.saveSession({ recent: list });
}

export function loadConnections(): void {
	void (async () => {
		try {
			const file = await db1hub.loadSettings();
			const raw = (file.connections as ConnectionProfile[]) ?? [];
			if (Array.isArray(raw) && raw.length > 0) {
				const normalized = raw.map((profile) => ({ ...profile, status: 'disconnected' as const, lastError: null }));
				connections.set(normalized);
				save(normalized);
				log.info('ops', 'loaded', `count=${normalized.length}`);
			}
		} catch {
			log.warn('ops', 'load-failed', 'db1hub.loadSettings read failed');
		}
		try {
			const sf = await db1hub.loadSession();
			const recent = (sf.recent as ConnectionProfile[]) ?? [];
			if (Array.isArray(recent)) recentProfiles.set(recent);
		} catch { /* ignore */ }
	})();
}

// 🔍 SEARCH: "addConnection dedup key" - file-based drivers dedup by path, server-based by host+port
// CRITICAL for next agent:
// 1) FILE_BASED_DRIVERS use database (file path) as dedup key — one entry per file
// 2) server-based DBs dedup by driver+host+port — one entry per server
// 3) old matching entry is removed and replaced with the new one (preserves order: newest last)
const FILE_BASED_DRIVERS = new Set(['sqlite', 'duckdb']);

// 🔍 SEARCH: "connection dedup key" - shared for live list and recent profiles
// CRITICAL for next agent:
// 1) file DBs dedup by database path; server DBs dedup by driver+host+port
// 2) navigator and modal recent sections must reuse this exact helper
// 3) changing this key changes persistence behavior for both live and recent lists
export function connectionDedupKey(profile: Pick<ConnectionProfile, 'driver' | 'host' | 'port' | 'database'>): string {
	if (FILE_BASED_DRIVERS.has(profile.driver)) {
		return `${profile.driver}::${profile.database}`;
	}
	return `${profile.driver}::${profile.host}::${profile.port}`;
}

export function addConnection(profile: Omit<ConnectionProfile, 'id' | 'status'>): ConnectionProfile {
	const newProfile: ConnectionProfile = {
		...profile,
		id: crypto.randomUUID(),
		status: 'disconnected',
		lastError: null,
	};
	const key = connectionDedupKey(newProfile);
	connections.update((list) => {
		// Remove any existing entry with the same dedup key, then append new one
		const deduped = list.filter((c) => connectionDedupKey(c) !== key);
		const updated = [...deduped, newProfile];
		save(updated);
		return updated;
	});
	// 🔍 SEARCH: "addConnection recent" - also push to recentProfiles (separate from active list)
	// CRITICAL for next agent: recentProfiles is NOT affected by removeConnection
	recentProfiles.update((list) => {
		const deduped = list.filter((c) => connectionDedupKey(c) !== key);
		const updated = [...deduped, newProfile].slice(-RECENT_MAX);
		saveRecent(updated);
		return updated;
	});
	log.info('ops', 'added', `id=${newProfile.id} label=${newProfile.label}`);
	return newProfile;
}

// 🔍 SEARCH: "ensureConnectionOpen" - shared live/recent connect path with inflight dedupe
// CRITICAL for next agent:
// 1) use this for navigator expand/select and reconnect flows so schema waits for a real pool
// 2) dedupe by connection id to prevent duplicate db_connect calls while the modal or tree is already opening
// 3) requires keyring secret to exist first; this helper does NOT write credentials
export async function ensureConnectionOpen(profileOrId: ConnectionProfile | string): Promise<boolean> {
	const profile = typeof profileOrId === 'string'
		? get(connections).find((item) => item.id === profileOrId) ?? null
		: profileOrId;
	if (!profile) {
		return false;
	}

	const existing = connectionOpenInflight.get(profile.id);
	if (existing) {
		return existing;
	}

	// 🔍 SEARCH: "ensureConnectionOpen early-exit connected"
	// CRITICAL for next agent: skip re-invoke when already connected — inflight map only guards
	// concurrent calls, not repeat calls after completion (second call shows st=connected in llog)
	if (profile.status === 'connected') {
		return true;
	}

	updateConnection(profile.id, { lastError: null });
	// 🔍 SEARCH: "db_connect camelCase IPC" - Tauri 2 requires camelCase keys from frontend
	// CRITICAL for next agent:
	// 1) Tauri 2 IPC maps Rust snake_case param names to camelCase on the JS side
	// 2) sending connection_id (snake_case) causes "missing required key connectionId" error
	// 3) ALL invoke args for db1hub commands must use camelCase (connectionId, latencyMs, etc.)
	const request = invoke<{ ok: boolean; latency_ms: number }>('db_connect', {
		connectionId: profile.id,
		driver: profile.driver,
		host: profile.host,
		port: profile.port,
		database: profile.database,
		username: profile.username ?? '',
		mssqlAuthType: (profile as { mssqlAuthType?: string }).mssqlAuthType ?? 'sql',
	}).then((result) => {
		updateConnection(profile.id, { status: result?.ok ? 'connected' : 'error', lastError: result?.ok ? null : 'connect returned not ok' });
		log.info('ops', result?.ok ? 'connect-ok' : 'connect-fail', `id=${profile.id}`);
		return !!result?.ok;
	}).catch((error) => {
		const message = String(error?.message ?? error).replace(/\s+/g, ' ').trim();
		updateConnection(profile.id, { status: 'error', lastError: message || 'db_connect invoke failed' });
		log.warn('ops', 'connect-ex', `id=${profile.id} err=${message}`);
		return false;
	}).finally(() => {
		if (connectionOpenInflight.get(profile.id) === request) {
			connectionOpenInflight.delete(profile.id);
		}
	});

	connectionOpenInflight.set(profile.id, request);
	return request;
}

// 🔍 SEARCH: "reconnectRecentProfile" - restore recent profile into live list using same id/keyring secret
// CRITICAL for next agent:
// 1) keep the same recent profile id so existing keyring credentials still match
// 2) upsert into connections before db_connect so setActiveConnection resolves correctly
// 3) this restores recent into the live tree without mutating recentProfiles
export async function reconnectRecentProfile(profile: ConnectionProfile): Promise<void> {
	const key = connectionDedupKey(profile);
	const restored: ConnectionProfile = { ...profile, status: 'disconnected' };
	connections.update((list) => {
		const deduped = list.filter((c) => c.id !== restored.id && connectionDedupKey(c) !== key);
		const updated = [...deduped, restored];
		save(updated);
		return updated;
	});
	setActiveConnection(restored.id);
	const ok = await ensureConnectionOpen(restored);
	log.info('ops', ok ? 'recent-reconnect-ok' : 'recent-reconnect-fail', `id=${restored.id}`);
}

export function removeConnection(id: string): void {
	// 🔍 SEARCH: "removeConnection" - removes from active P1 list ONLY; recentProfiles NOT affected
	// CRITICAL for next agent: do NOT call saveRecent here — recent list must survive disconnect
	connections.update((list) => {
		const updated = list.filter((c) => c.id !== id);
		save(updated);
		return updated;
	});
	activeConnection.update((ac) => (ac?.id === id ? null : ac));
	log.info('ops', 'removed', `id=${id}`);
}

// 🔍 SEARCH: "removeRecentProfile" - removes from modal Recent panel only, not from active connections
export function removeRecentProfile(id: string): void {
	recentProfiles.update((list) => {
		const updated = list.filter((c) => c.id !== id);
		saveRecent(updated);
		return updated;
	});
}

export function updateConnection(id: string, patch: Partial<ConnectionProfile>): void {
	connections.update((list) => {
		const updated = list.map((c) => (c.id === id ? { ...c, ...patch } : c));
		save(updated);
		return updated;
	});
}

// 🔍 SEARCH: "pingConnection real" - calls Rust db_ping (SELECT 1) to verify live session
// CRITICAL for next agent:
// 1) db_ping requires an active pool — call db_connect first or it returns ok=false
// 2) status updated to 'error' on false/null; 'connected' on true
export async function pingConnection(id: string): Promise<void> {
	const t0 = performance.now();
	const result = await safeInvoke<{ ok: boolean; latency_ms: number } | null>(
		'db_ping',
		{ connectionId: id },
		() => null
	);
	const latency = result?.latency_ms ?? Math.round(performance.now() - t0);
	const status = result?.ok ? 'connected' : 'error';
	updateConnection(id, { status });
	const active = get(activeConnection);
	if (active?.id === id) activeLatencyMs.set(latency);
	log.info('ops', result?.ok ? 'ping-ok' : 'ping-fail', `id=${id} latency=${latency}ms`);
}

export function setActiveConnection(id: string): void {
	const list = get(connections);
	const profile = list.find((c) => c.id === id) ?? null;
	activeConnection.set(profile);
	activeLatencyMs.set(null); // reset until next ping
	log.info('ops', 'active-set', `id=${id}`);
}

// 🔍 SEARCH: auto-ping interval for active connection health
// CRITICAL for next agent: replace pingConnection stub with safeInvoke when backend ready
let _autoPingTimer: ReturnType<typeof setInterval> | null = null;

export function startAutoPing(intervalMs = 30_000): void {
	stopAutoPing();
	_autoPingTimer = setInterval(() => {
		const active = get(activeConnection);
		if (active) pingConnection(active.id);
	}, intervalMs);
	log.info('ops', 'started', `intervalMs=${intervalMs}`);
}

export function stopAutoPing(): void {
	if (_autoPingTimer !== null) {
		clearInterval(_autoPingTimer);
		_autoPingTimer = null;
		log.info('ops', 'stopped', 'cleared');
	}
}
