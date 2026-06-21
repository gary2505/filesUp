/**
====================================================================
FILE: src/lib/system/operations/session-store.ts
LINES: ~256
USED BY: Internal stores (listed in src/lib/stores/index.ts) | P1/P2/P3 panels for optional session persistence | NOT USED (legacy: prefer session-restore.ts)
PURPOSE: Writable Svelte store for panel session state (selected folders, expanded nodes) with settings.ts persistence, bulletproof validation, safe defaults
TRIGGER: Imported by stores/index.ts on app load; panels optionally subscribe for session restore; manual save() calls on folder change
EVENT FLOW: settings.ts load → parse/validate → store update (defaultSession fallback) → components subscribe → restore UI state
FUNCTIONS: createSessionStore() [export], load(), save(), clear(), validatePanelSession() (helper)
CRITICAL:
- Validation filters invalid data types (non-string paths, non-number timestamps) - corrupted session handled gracefully
====================================================================
*/
/**
 * Session Storage for Panel States
 * Manages saving and restoring the last selected folders in P1/P2/P3 panels
 */
import { writable } from 'svelte/store';
import type { FileItem } from '$lib/shared/core-types';
import { coreModule } from '$lib/settings/registry';

export interface PanelSession {
	selectedPath: string | null;
	expandedPaths: string[];
	lastUpdated: number;
}

export interface SessionData {
	p1: PanelSession; // MyPC Panel
	p2: PanelSession; // FolderTree Panel
	p3: PanelSession; // FileView Panel
	isFirstLoad: boolean;
	version: string;
}

const SESSION_STORAGE_KEY = 'panelSession';
const SESSION_VERSION = '1.0.0';

// ——— Hard-coded defaults (never depend on persisted storage) ———
const defaultSession: SessionData = {
	p1: { selectedPath: null, expandedPaths: [], lastUpdated: 0 },
	p2: { selectedPath: null, expandedPaths: [], lastUpdated: 0 },
	p3: { selectedPath: null, expandedPaths: [], lastUpdated: 0 },
	isFirstLoad: true,
	version: SESSION_VERSION
};

let sessionCache: SessionData = { ...defaultSession };

// 🔍 SEARCH: canonical session persistence hydration via coreModule session
void (async () => {
	try {
		const sf = await coreModule.loadSession();
		const loaded = sf.panelSession as SessionData ?? null;
		sessionCache = {
			p1: validatePanelSession((loaded as any)?.p1),
			p2: validatePanelSession((loaded as any)?.p2),
			p3: validatePanelSession((loaded as any)?.p3),
			isFirstLoad: false,
			version: SESSION_VERSION
		};
	} catch {
		sessionCache = { ...defaultSession };
	}
})();

// ——— Validation helper functions ———
export function validatePanelSession(panel: any): PanelSession {
	try {
		if (!panel || typeof panel !== 'object') {
			return { selectedPath: null, expandedPaths: [], lastUpdated: 0 };
		}

		return {
			selectedPath: typeof panel.selectedPath === 'string' ? panel.selectedPath : null,
			expandedPaths: Array.isArray(panel.expandedPaths)
				? panel.expandedPaths.filter((path: any) => typeof path === 'string')
				: [],
			lastUpdated: typeof panel.lastUpdated === 'number' ? panel.lastUpdated : 0
		};
	} catch (error) {
		console.warn('[SessionStore] Failed to validate panel session:', error);
		return { selectedPath: null, expandedPaths: [], lastUpdated: 0 };
	}
}

// Create the session store
function createSessionStore() {
	const { subscribe, set, update } = writable<SessionData>(defaultSession);

	return {
		subscribe,

		// Load session from settings.ts - BULLETPROOF
		load(): SessionData {
			try {
				set(sessionCache);
				return { ...sessionCache };
			} catch (error) {
				console.error('[SessionStore] Failed to load session, using defaults:', error);
				set(defaultSession);
				return { ...defaultSession };
			}
		},

		// 🔍 SEARCH: session save path to settings.ts
		// CRITICAL for next agent: all writes must remain async fire-and-forget through setSetting
		// Save session to settings.ts - BULLETPROOF
		save(session?: SessionData) {
			try {
				update((current) => {
					const toSave = session || current;

					// Validate session before saving
					if (!toSave || typeof toSave !== 'object') {
						console.warn('[SessionStore] Invalid session data, not saving');
						return current;
					}

					// Ensure proper structure
					const validatedSession: SessionData = {
						p1: validatePanelSession(toSave.p1),
						p2: validatePanelSession(toSave.p2),
						p3: validatePanelSession(toSave.p3),
						isFirstLoad: false,
						version: SESSION_VERSION
					};

					sessionCache = validatedSession;
				coreModule.saveSession({ panelSession: validatedSession });

					return validatedSession;
				});
			} catch (error) {
				console.error('[SessionStore] Failed to save session:', error);
				// Don't throw, just log the error to prevent app crashes
			}
		},

		// Update specific panel session
		updatePanel(panel: 'p1' | 'p2' | 'p3', updates: Partial<PanelSession>) {
			update((current) => {
				const newSession = {
					...current,
					[panel]: {
						...current[panel],
						...updates,
						lastUpdated: Date.now()
					}
				};

				sessionCache = newSession;
				coreModule.saveSession({ panelSession: newSession });

				console.log(`[SessionStore] Updated ${panel}:`, newSession[panel as keyof SessionData]);
				return newSession;
			});
		},

		// Set selected path for a panel
		setSelectedPath(panel: 'p1' | 'p2' | 'p3', path: string | null) {
			this.updatePanel(panel, { selectedPath: path });
		},

		// Add/remove expanded path for a panel
		setExpandedPath(panel: 'p1' | 'p2' | 'p3', path: string, expanded: boolean) {
			update((current) => {
				const currentExpanded = current[panel].expandedPaths;
				const newExpanded = expanded
					? [...currentExpanded.filter((p) => p !== path), path]
					: currentExpanded.filter((p) => p !== path);

				const newSession = {
					...current,
					[panel]: {
						...current[panel],
						expandedPaths: newExpanded,
						lastUpdated: Date.now()
					}
				};

				sessionCache = newSession;
				void setSetting(SESSION_STORAGE_KEY, newSession);

				return newSession;
			});
		},

		// Clear session (reset to defaults)
		clear() {
			try {
				sessionCache = { ...defaultSession };
				void setSetting(SESSION_STORAGE_KEY, { ...defaultSession });
				set(defaultSession);
				console.log('[SessionStore] Session cleared');
			} catch (error) {
				console.error('[SessionStore] Failed to clear session:', error);
			}
		},

		// Check if this is the first app load
		isFirstLoad(): boolean {
			let current: SessionData;
			subscribe((value) => (current = value))();
			return current!.isFirstLoad;
		},

		// Get session for specific panel
		getPanelSession(panel: 'p1' | 'p2' | 'p3'): PanelSession {
			let current: SessionData;
			subscribe((value) => (current = value))();
			return current![panel];
		}
	};
}

export const sessionStore = createSessionStore();

// Utility to convert FileItem to session data
export function fileItemToSession(item: FileItem | null): string | null {
	return item?.path || null;
}

// Utility to check if path should be auto-expanded based on session
export function shouldAutoExpand(path: string, expandedPaths: string[]): boolean {
	return expandedPaths.includes(path);
}
