// 🔍 SEARCH: "prompt-sync service" | "remote prompt update" | "ai prompts versioning"
// CRITICAL for next agent:
// 1) Load order: remote URL → active cached version → bundled /ai-prompts/{version}.json → hardcoded fallback
// 2) All versioned caches consolidated into single 'db1hubAiPromptsCache' setting key
// 3) Shape: { versions: Record<string, AIPromptsPayload>, active: string|null, prev: string|null }
// 4) rollbackPrompts() swaps active ↔ prev — safe fallback when a new version misbehaves
// 5) Future push/subscribe: call applyRemotePromptPayload(payload) from WebSocket/SSE handler
//    Payload shape must be { version: string; drivers: Record<string, string> }
// 6) Never trust remote payload without shape validation (OWASP A03)

import { writable, get } from 'svelte/store';
import { db1hub } from '$lib/settings/registry';

export interface AIPromptsPayload {
	version: string;
	drivers: Record<string, string>;
}

// ── Cache shape ───────────────────────────────────────────────────────────
interface PromptsCache {
	versions: Record<string, AIPromptsPayload>;
	active: string | null;
	prev: string | null;
}

let _cache: PromptsCache = { versions: {}, active: null, prev: null };
let _cacheLoaded = false;

async function ensureCacheLoaded(): Promise<void> {
	if (_cacheLoaded) return;
	_cacheLoaded = true;
	try {
		const sf = await db1hub.loadSession();
		const stored = sf.aiPromptsCache as PromptsCache ?? null;
		if (stored && typeof stored === 'object') _cache = stored as PromptsCache;
	} catch { /* keep defaults */ }
}

function saveCache(): void {
	db1hub.saveSession({ aiPromptsCache: _cache });
}

// ── Versioned cache helpers ───────────────────────────────────────────────
function loadVersion(version: string): AIPromptsPayload | null {
	const p = _cache.versions[version];
	return p && isValidPayload(p) ? p : null;
}

function saveVersion(payload: AIPromptsPayload): void {
	_cache.versions[payload.version] = payload;
	saveCache();
}

function getActiveVersion(): string | null {
	return _cache.active;
}

function getPrevVersion(): string | null {
	return _cache.prev;
}
// When shipping a new app build, create static/ai-prompts/{version}.json and
// update BUNDLED_PROMPTS_VERSION. Old versions remain on disk as-is.
const BUNDLED_PROMPTS_VERSION = '1.0.0';
const BUNDLED_PROMPTS_URL = `/ai-prompts/${BUNDLED_PROMPTS_VERSION}.json`;

// 🔍 SEARCH: "remote prompts URL config" — set to your CDN/API endpoint
// Leave empty to use bundled file only (default for offline/desktop).
// Example: 'https://updates.db1hub.app/ai-prompts/latest.json'
const REMOTE_PROMPTS_URL = '';

// ── Reactive stores ───────────────────────────────────────────────────────
// 🔍 SEARCH: "activeDriverPrompts store" — read by ai-orchestrator
export const activeDriverPrompts = writable<Record<string, string>>({});
export const promptsVersion      = writable<string>('');

// ── Validation ────────────────────────────────────────────────────────────
function isValidPayload(raw: unknown): raw is AIPromptsPayload {
	if (!raw || typeof raw !== 'object') return false;
	const p = raw as Record<string, unknown>;
	return (
		typeof p.version === 'string' &&
		!!p.version &&
		typeof p.drivers === 'object' &&
		p.drivers !== null &&
		// CRITICAL: reject if any driver value is not a string (OWASP A03)
		Object.values(p.drivers as Record<string, unknown>).every((v) => typeof v === 'string')
	);
}


// ── Promote version ───────────────────────────────────────────────────────
/**
 * Promote a payload to "active". Shifts current active → prev first.
 * Does NOT apply to the store — call applyPayload() after.
 */
function promoteVersion(payload: AIPromptsPayload): void {
	const current = getActiveVersion();
	if (current && current !== payload.version) {
		_cache.prev = current;
	}
	_cache.active = payload.version;
	saveCache();
}

function applyPayload(payload: AIPromptsPayload): void {
	activeDriverPrompts.set({ ...payload.drivers });
	promptsVersion.set(payload.version);
}

// ── Fetch helpers ─────────────────────────────────────────────────────────
async function fetchJSON(url: string): Promise<AIPromptsPayload | null> {
	try {
		const res = await fetch(url, { cache: 'no-store' });
		if (!res.ok) return null;
		const json = await res.json();
		return isValidPayload(json) ? json : null;
	} catch { return null; }
}

// ── Public API ────────────────────────────────────────────────────────────

/**
 * Call once at app startup (e.g. in DbHubShell onMount).
 * Load order:
 *   1. Remote URL (if configured) → saves versioned copy, promotes to active
 *   2. Active cached version from localStorage
 *   3. Bundled static file /ai-prompts/{version}.json
 *   4. Nothing → orchestrator uses hardcoded DB_DRIVER_PROMPTS fallback
 */
export async function initPromptSync(): Promise<void> {
	await ensureCacheLoaded();
	// 1. Try remote if configured
	if (REMOTE_PROMPTS_URL) {
		const remote = await fetchJSON(REMOTE_PROMPTS_URL);
		if (remote) {
			saveVersion(remote);
			promoteVersion(remote);
			applyPayload(remote);
			return;
		}
	}

	// 2. Use active cached version if available
	const activeVer = getActiveVersion();
	if (activeVer) {
		const cached = loadVersion(activeVer);
		if (cached) {
			applyPayload(cached);
			return;
		}
	}

	// 3. Fall back to bundled static file
	const bundled = await fetchJSON(BUNDLED_PROMPTS_URL);
	if (bundled) {
		saveVersion(bundled);
		promoteVersion(bundled);
		applyPayload(bundled);
		return;
	}

	// 4. Nothing loaded — orchestrator will use hardcoded DB_DRIVER_PROMPTS fallback
}

/**
 * Revert to the previous version if the current one misbehaves.
 * Swaps active ↔ prev in localStorage and re-applies the previous payload.
 * Returns true if rollback succeeded, false if there is no previous version.
 *
 * // 🔍 SEARCH: "rollback prompts" — call from settings panel or error handler
 */
export function rollbackPrompts(): boolean {
	const prevVer = getPrevVersion();
	if (!prevVer) return false;

	const prevPayload = loadVersion(prevVer);
	if (!prevPayload) return false;

	const currentVer = getActiveVersion();
	// Swap: prev → active, active → prev
	_cache.active = prevVer;
	if (currentVer) _cache.prev = currentVer;
	else _cache.prev = null;
	saveCache();

	applyPayload(prevPayload);
	return true;
}

/**
 * FUTURE: call this from your WebSocket / SSE push handler when the server
 * sends a new prompt payload. Same validation + versioned-cache logic as remote fetch.
 *
 * Example:
 *   socket.on('prompt-update', (data) => applyRemotePromptPayload(data));
 *
 * The server pushes: { version: "1.2.0", drivers: { sqlite: "...", ... } }
 * App updates instantly — no restart, no re-install.
 * If the new version breaks anything, call rollbackPrompts() to restore previous.
 *
 * // 🔍 SEARCH: "push prompt update handler"
 */
export function applyRemotePromptPayload(raw: unknown): boolean {
	// CRITICAL for next agent: ALWAYS validate before applying (OWASP A03)
	if (!isValidPayload(raw)) return false;
	saveVersion(raw);
	promoteVersion(raw);
	applyPayload(raw);
	return true;
}

/**
 * Return the prompt for a given driver from the active store.
 * Falls back to empty string (orchestrator uses hardcoded fallback in that case).
 */
export function getActiveDriverPrompt(driver: string): string {
	const map = get(activeDriverPrompts);
	return map[driver.toLowerCase()] ?? '';
}
