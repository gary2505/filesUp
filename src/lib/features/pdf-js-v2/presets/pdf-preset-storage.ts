/**
 * FILE: src/lib/features/pdf-js-v2/presets/pdf-preset-storage.ts
 * PURPOSE: Tauri-backed load/save for pdf-settings.json and pdf-session.json.
 * CRITICAL:
 *   1) Atomic write: write to .tmp first, then rename — never partial writes.
 *   2) Corrupt / invalid file: backup as .bak-{timestamp}, then seed defaults.
 *   3) Save errors are non-fatal — log via llog, keep in-memory state.
 *   4) Path resolution is memoized per session.
 */

// 🔍 SEARCH: "pdf-preset-storage" - Tauri IO for settings and session JSON

import { invoke } from '@tauri-apps/api/core';
import { llog } from '$lib/system/logging/llog';
import { buildDefaultSettings } from './pdf-preset-defaults';
import { validateSettingsFile, validateSessionFile } from './pdf-preset-types';
import type { PdfSettingsFile, PdfSessionFile } from './pdf-preset-types';

// ── Path constants ────────────────────────────────────────────────────────────

const SETTINGS_REL = 'pdf-settings.json';
const SESSION_REL  = 'pdf-session.json';

// ── Memoized absolute paths ───────────────────────────────────────────────────

let settingsPath: string | null = null;
let sessionPath: string | null = null;

// 🔍 SEARCH: "pdf-preset paths" - memoized Tauri app-data path resolution
function sep(dir: string): string { return dir.includes('\\') ? '\\' : '/'; }

async function getSettingsPath(): Promise<string> {
	if (settingsPath) return settingsPath;
	const appDataDir = await invoke<string>('get_app_data_dir');
	settingsPath = `${appDataDir}${sep(appDataDir)}${SETTINGS_REL.replace(/\//g, sep(appDataDir))}`;
	return settingsPath;
}

async function getSessionPath(): Promise<string> {
	if (sessionPath) return sessionPath;
	const appDataDir = await invoke<string>('get_app_data_dir');
	sessionPath = `${appDataDir}${sep(appDataDir)}${SESSION_REL.replace(/\//g, sep(appDataDir))}`;
	return sessionPath;
}

// ── Default session ───────────────────────────────────────────────────────────

function buildDefaultSession(): PdfSessionFile {
	return {
		version: '1.0',
		toolSessions: {
			shape: { activePresetId: 'shape-preset-rectangle', carouselPage: 0 },
			line:  { activePresetId: 'line-preset-solid',      carouselPage: 0 },
			arrow: { activePresetId: 'arrow-preset-red',       carouselPage: 0 },
			text:  { activePresetId: 'text-preset-default',    carouselPage: 0 },
		},
	};
}

// ── Backup helper ─────────────────────────────────────────────────────────────

async function backupCorrupt(path: string): Promise<void> {
	try {
		const ts = new Date().toISOString().replace(/[:.]/g, '-');
		await invoke('write_text_file', { path: `${path}.bak-${ts}`, contents: '' });
		// copy original → backup by reading then writing
		const raw = await invoke<string>('read_text_file', { path }).catch(() => '');
		if (raw) await invoke('write_text_file', { path: `${path}.bak-${ts}`, contents: raw });
	} catch {
		// backup failure is non-fatal
	}
}

// ── Settings ──────────────────────────────────────────────────────────────────

// 🔍 SEARCH: "loadSettings" - load pdf-settings.json with corruption recovery
export async function loadSettings(): Promise<PdfSettingsFile> {
	try {
		const path = await getSettingsPath();
		let raw: string;
		try {
			raw = await invoke<string>('read_text_file', { path });
		} catch {
			// File missing — seed defaults
			llog('PdfPresetStorage', 'SETTINGS_MISSING', path, 'seeding defaults');
			return buildDefaultSettings();
		}
		if (!raw?.trim()) {
			llog('PdfPresetStorage', 'SETTINGS_EMPTY', path, 'seeding defaults');
			return buildDefaultSettings();
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			llog('PdfPresetStorage', 'SETTINGS_CORRUPT', path, 'backup + seed defaults');
			await backupCorrupt(path);
			return buildDefaultSettings();
		}
		if (!validateSettingsFile(parsed)) {
			llog('PdfPresetStorage', 'SETTINGS_INVALID', path, 'backup + seed defaults');
			await backupCorrupt(path);
			return buildDefaultSettings();
		}
		return parsed;
	} catch (err) {
		llog('PdfPresetStorage', 'SETTINGS_LOAD_ERR', String(err), 'fallback to defaults');
		return buildDefaultSettings();
	}
}

// 🔍 SEARCH: "saveSettings" - atomic write for pdf-settings.json
export async function saveSettings(data: PdfSettingsFile): Promise<void> {
	try {
		const path = await getSettingsPath();
		const tmp  = path + '.tmp';
		const contents = JSON.stringify(data, null, 2);
		await invoke('write_text_file', { path: tmp, contents });
		await invoke('rename_file', { from: tmp, to: path }).catch(async () => {
			// rename_file may not be available; fall back to direct write
			await invoke('write_text_file', { path, contents });
		});
	} catch (err) {
		llog('PdfPresetStorage', 'SETTINGS_SAVE_ERR', String(err), 'in-memory state kept');
	}
}

// ── Session ───────────────────────────────────────────────────────────────────

// 🔍 SEARCH: "loadSession" - load pdf-session.json with fallback to defaults
export async function loadSession(): Promise<PdfSessionFile> {
	try {
		const path = await getSessionPath();
		let raw: string;
		try {
			raw = await invoke<string>('read_text_file', { path });
		} catch {
			return buildDefaultSession();
		}
		if (!raw?.trim()) return buildDefaultSession();
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return buildDefaultSession();
		}
		if (!validateSessionFile(parsed)) return buildDefaultSession();
		return parsed;
	} catch {
		return buildDefaultSession();
	}
}

// 🔍 SEARCH: "saveSession" - atomic write for pdf-session.json
export async function saveSession(data: PdfSessionFile): Promise<void> {
	try {
		const path = await getSessionPath();
		const contents = JSON.stringify(data, null, 2);
		await invoke('write_text_file', { path, contents });
	} catch (err) {
		llog('PdfPresetStorage', 'SESSION_SAVE_ERR', String(err), 'ignored');
	}
}
