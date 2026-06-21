// 🔍 SEARCH: "db1hub settings store" | "compactMode" | "autoOpenP3OnRun" | "aiProvider"
// CRITICAL for next agent:
// 1) Settings key = 'db1hubSettings' in settings.ts
// 2) compactMode is read by DbHubShell to add 'compact' class on shell root
// 3) autoOpenP3OnRun is read by QueryLab to decide whether to toggleP3 after run
// 4) aiApiKey is NEVER logged — see §16 Security

import { writable } from 'svelte/store';
import { db1hub } from '$lib/settings/registry';

export type AIProvider = 'openai' | 'anthropic' | 'ollama' | 'none';

export interface DB1HubSettings {
	queryHistoryEnabled: boolean;
	autoOpenP3OnRun: boolean;
	defaultRole: string;
	compactMode: boolean;
	// AI Provider config
	aiProvider: AIProvider;
	aiBaseUrl: string;
	aiModel: string;
	// NOTE: aiApiKey is NOT stored here — use OS keyring when backend ready
}

const defaults: DB1HubSettings = {
	queryHistoryEnabled: true,
	autoOpenP3OnRun: true,
	defaultRole: 'developer',
	compactMode: false,
	aiProvider: 'none',
	aiBaseUrl: '',
	aiModel: '',
};


export const db1hubSettings = writable<DB1HubSettings>({ ...defaults });

// 🔍 SEARCH: db1hub settings hydration via settings.ts
void (async () => {
	try {
		const file = await db1hub.loadSettings();
		const stored = file.settings as Partial<DB1HubSettings> ?? null;
		if (stored && typeof stored === 'object') {
			db1hubSettings.set({ ...defaults, ...stored });
		}
	} catch { /* keep defaults */ }
})();

// Persist every change
db1hubSettings.subscribe((s) => {
	void db1hub.saveSettings({ settings: s });
});

export function updateSetting<K extends keyof DB1HubSettings>(key: K, value: DB1HubSettings[K]): void {
	db1hubSettings.update((s) => ({ ...s, [key]: value }));
}

export function toggleSetting(key: keyof DB1HubSettings): void {
	db1hubSettings.update((s) => ({ ...s, [key]: !s[key] }));
}
