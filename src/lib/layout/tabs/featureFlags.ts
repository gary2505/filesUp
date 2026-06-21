/**
 * This is src/lib/layout/tabs/featureFlags.ts
 * Used by: src/lib/layout/tabs/Tab1Layout.svelte
 * Purpose: Manages feature flags like session mode for different coordination strategies
 * Trigger: Called during app initialization and when setting modes
 * Event Flow: Checks URL params, settings.ts key, defaults to hybrid
 * List of functions: getSessionMode, setSessionMode, logSessionMode
 */

// src/lib/utils/featureFlags.ts
import { getSetting, setSetting } from '$lib/features/settings/settings';

export type SessionMode = 'legacy' | 'store' | 'hybrid';

let sessionModeCache: SessionMode = 'hybrid';

void (async () => {
	try {
		const persisted = await getSetting<SessionMode>('sessionMode', 'hybrid');
		if (persisted && ['legacy', 'store', 'hybrid'].includes(persisted)) {
			sessionModeCache = persisted;
		}
	} catch {
		sessionModeCache = 'hybrid';
	}
})();

export function getSessionMode(): SessionMode {
	try {
		// Check URL parameter first (highest priority)
		const q = new URLSearchParams(location.search).get('sessionMode') as SessionMode | null;
		if (q && ['legacy', 'store', 'hybrid'].includes(q)) {
			return q;
		}

		return sessionModeCache;
	} catch (error) {
		console.warn('Failed to get session mode, using hybrid:', error);
		return 'hybrid';
	}
}

export function setSessionMode(mode: SessionMode): void {
	try {
		sessionModeCache = mode;
		void setSetting('sessionMode', mode);
		console.info(`[SessionMode] Set to: ${mode}`);
	} catch (error) {
		console.warn('Failed to set session mode:', error);
	}
}

// Helper to log current session mode on startup
export function logSessionMode(): void {
	const mode = getSessionMode();
	console.info(`[SESSION] mode=${mode}`);
}
