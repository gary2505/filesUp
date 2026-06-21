/**
====================================================================
FILE: src/lib/system/operations/session-restore.ts
LINES: ~341
USED BY: src/lib/system/startupOrchestrator.ts, src/lib/features/sidepanel/side-panel-store.ts | P2/P3 FolderTreePanel.svelte for navigation restore
PURPOSE: Persists and restores app state (panel folders, expanded nodes, view prefs) across sessions using localStorage + settings file, validates corrupt data gracefully
TRIGGER: App mount → startupOrchestrator calls hasValidSession() → auto-restore panel states; panelStateActions.setCurrentFolder() saves incremental updates
EVENT FLOW: Settings load → validate state → restore to panels (P1/P2/P3 currentFolder) → debounced save on each panel change → loadSessionState() re-reads
FUNCTIONS: createSessionState (store), sessionActions {setCurrentFolder, setExpanded}, hasValidSession(), loadSessionState(), createDefaultSessionState(), validateSessionState()
CRITICAL:
- Corrupt data defaults to "This PC" (P1) or empty string (P2/P3) - prevents crashes
- Debounced save (3s) on each panel update - prevents excessive localStorage writes
- localStorage fallback when settings.json unavailable - ensures state persists without file I/O
====================================================================
*/
import { writable, get } from 'svelte/store';
import { getSettings, setSettings } from '$lib/features/settings/settings-io';
import { globalIsTauri } from '$lib/stores/platform-store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { safeLocalStorageGet, safeLocalStorageSet } from '$lib/shared/safe-storage';
import { startupCoordinator } from '$lib/system/operations/startup-coordinator';
import { isRestoringSession } from './restoration-context';

const log = createDebugLogger('SessionRestore');
const SCOPE = 'session' as const;

// Track if session was restored from valid saved data (vs defaults)
let wasRestoredFromValidData = false;

export interface SessionState {
	version: number;
	lastSaved: string;
	panels: {
		P1: {
			selectedFolder: string;
			currentFolder: string;
			contextType: 'root' | 'drive' | 'folder' | 'file_parent';
			expanded: string[]; // always array
			pinnedExpanded?: boolean; // 🔒 P1 pinned section collapse state
			mode?: string;
			viewMode?: string;
		};
		P2: {
			selectedFolder: string;
			currentFolder: string;
			contextType: 'root' | 'drive' | 'folder' | 'file_parent';
			expanded: string[]; // always array
			mode?: string;
			viewMode?: string;
		};
		P3: {
			selectedFolder: string;
			currentFolder: string;
			contextType: 'root' | 'drive' | 'folder' | 'file_parent';
			expanded: string[]; // 🔒 added: always array
			panelMode: 'browse' | 'preview'; // mode: browse (folder tree) or preview (file preview)
			mode?: string;
			viewMode?: string;
		};
	};
}

// Type guard for context type
type ContextType = SessionState['panels']['P1']['contextType'];
const isContextType = (x: any): x is ContextType =>
	x === 'root' || x === 'drive' || x === 'folder' || x === 'file_parent';

function createDefaultSessionState(): SessionState {
	const defaultState: SessionState = {
		version: 1,
		lastSaved: new Date().toISOString(),
		panels: {
			P1: {
				selectedFolder: 'This PC',
				currentFolder: 'This PC',
				contextType: 'root',
				expanded: [],
				pinnedExpanded: true
			},
			P2: { selectedFolder: '', currentFolder: '', contextType: 'root', expanded: [] },
			P3: { selectedFolder: '', currentFolder: '', contextType: 'root', expanded: [], panelMode: 'browse' } // 🔒 ensure array + panelMode
		}
	};

	log.debug(SCOPE, 'create.default', 'Creating default session state', {
		P1: defaultState.panels.P1.selectedFolder,
		P2: defaultState.panels.P2.selectedFolder,
		P3: defaultState.panels.P3.selectedFolder,
		timestamp: defaultState.lastSaved
	});

	return defaultState;
}

// Validation function for session state
function validateSessionState(session: any): SessionState {
	// Fast path: trust recent sessions (<10s old) to skip validation overhead
	if (session?.lastSaved && typeof session.lastSaved === 'string') {
		const savedTime = new Date(session.lastSaved).getTime();
		const now = Date.now();
		if (now - savedTime < 10000 && session.panels?.P1 && session.panels?.P2 && session.panels?.P3) {
			return session as SessionState;
		}
	}

	// ✅ Enhanced null-guards to prevent any "reading 'panels'" crashes
	if (!session || typeof session !== 'object' || session === null) {
		log.warn(SCOPE, 'validate.invalid', 'Invalid session - not an object', {
			received: typeof session,
			isNull: session === null,
			isUndefined: session === undefined
		});
		return createDefaultSessionState();
	}

	// ✅ Additional guard for corrupted session data
	if (!session.panels || typeof session.panels !== 'object' || session.panels === null) {
		log.warn(SCOPE, 'validate.invalid.panels', 'Invalid session panels structure', {
			hasPanels: !!session.panels,
			panelsType: typeof session.panels,
			isNull: session.panels === null,
			sessionKeys: Object.keys(session)
		});
		return createDefaultSessionState();
	}

	log.debug(SCOPE, 'validate.structure', 'Session structure valid - proceeding with validation');
	log.debug(SCOPE, 'validate.defaults', 'Calling createDefaultSessionState() for defaults...');
	const def = createDefaultSessionState();

	const coercePanel = (p: any, d: typeof def.panels.P1, allowThisPc: boolean) => {
		const selRaw = typeof p?.selectedFolder === 'string' ? p.selectedFolder : d.selectedFolder;
		const curRaw = typeof p?.currentFolder === 'string' ? p.currentFolder : d.currentFolder;
		const sel = !allowThisPc && selRaw === 'This PC' ? '' : selRaw;
		const cur = !allowThisPc && curRaw === 'This PC' ? '' : curRaw;

		const expandedRaw = Array.isArray(p?.expanded) ? p.expanded : d.expanded;
		const result: any = {
			selectedFolder: (sel ?? '').trim(),
			currentFolder: (cur ?? '').trim(),
			contextType: isContextType(p?.contextType) ? p.contextType : d.contextType,
			expanded: Array.isArray(expandedRaw) ? expandedRaw : [] // 🔒 always array
		};

		// Preserve pinnedExpanded for P1
		if ('pinnedExpanded' in d && typeof p?.pinnedExpanded === 'boolean') {
			result.pinnedExpanded = p.pinnedExpanded;
		} else if ('pinnedExpanded' in d) {
			result.pinnedExpanded = d.pinnedExpanded;
		}

		return result;
	};

	const validatedState: SessionState = {
		version: typeof session.version === 'number' ? session.version : def.version,
		lastSaved: typeof session.lastSaved === 'string' ? session.lastSaved : new Date().toISOString(),
		panels: {
			P1: coercePanel(session?.panels?.P1, def.panels.P1, true),
			P2: coercePanel(session?.panels?.P2, def.panels.P2, false),
			P3: {
				...coercePanel(session?.panels?.P3, def.panels.P3, false),
				panelMode: (session?.panels?.P3?.panelMode === 'browse' || session?.panels?.P3?.panelMode === 'preview')
					? session.panels.P3.panelMode
					: 'browse'
			}
		}
	};

	log.debug(SCOPE, 'validate.complete', 'Validation complete', {
		outputP1: validatedState.panels.P1.selectedFolder,
		outputP2: validatedState.panels.P2.selectedFolder,
		outputP3: validatedState.panels.P3.selectedFolder,
		wasSanitized:
			session?.panels?.P2?.selectedFolder === 'This PC' ||
			session?.panels?.P3?.selectedFolder === 'This PC'
	});

	return validatedState;
}

// ——— Hard-coded defaults (NEVER depend on localStorage) ———
const defaultSessionState: SessionState = createDefaultSessionState();

// Session store
export const sessionState = writable<SessionState>(defaultSessionState);
export const isSessionLoaded = writable<boolean>(false);

// Session management actions
// Cache for getSettings to avoid repeated IPC calls (infinite cache with write-through)
let cachedSettings: any = null;
let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastSavedHash: string = '';

// Export function to update settings cache directly (write-through pattern)
export function updateSettingsCache(settings: any): void {
	cachedSettings = settings;
}

// Export function to set wasRestored flag
export function setWasRestored(value: boolean): void {
	wasRestoredFromValidData = value;
}

// Compute hash of session state for change detection
function computeSessionHash(session: SessionState): string {
	// Hash only fields that matter for persistence
	const key = [
		session.panels.P1.currentFolder,
		session.panels.P2.currentFolder,
		session.panels.P3.currentFolder,
		session.panels.P1.mode,
		session.panels.P2.mode,
		session.panels.P3.mode,
		session.panels.P1.viewMode,
		session.panels.P2.viewMode,
		session.panels.P3.viewMode
	].join('|');
	return key;
}

export const sessionActions = {
	// Load session from storage - BULLETPROOF
	async loadSession(): Promise<SessionState> {
		try {
			if (globalIsTauri) {
				try {
					// Load from cache if available, otherwise fetch once
					if (!cachedSettings) {
						cachedSettings = await getSettings();
						// 🕐 CHANGED: 2026-06-16 10:15 — trace raw settings on first load
						// 🔍 SEARCH: "RAW SETTINGS" - show what's in settings file at startup
						const p2cur = cachedSettings?.sessionState?.panels?.P2?.currentFolder || '';
						(window as any).llog?.('SES', 'RAW', p2cur, '1st disk fetch');
					}
					const settings = cachedSettings;
					const savedSession = settings?.sessionState;

					// 🕐 CHANGED: 2026-06-16 10:15 — trace P2 path read from settings on load
					// 🔍 SEARCH: "LOAD P2 PATH" - llog what P2 path is in stored settings
					const p2raw = savedSession?.panels?.P2?.currentFolder || '';
					(window as any).llog?.('SES', 'LOAD', p2raw, 'raw settings');

					if (savedSession && typeof savedSession === 'object') {
					const validated = validateSessionState(savedSession);
					wasRestoredFromValidData = true; // ✅ Valid data loaded
					lastSavedHash = computeSessionHash(validated); // ✅ prevent spurious first save
					sessionState.set(validated);
						isSessionLoaded.set(true);
						startupCoordinator.completeSessionRestoration();
						(window as any).llog?.('SES', 'LDV', validated?.panels?.P2?.currentFolder || '', 'validated');
						return validated;
					}
					(window as any).llog?.('SES', 'LDE', '', 'no session');
				} catch (tauriError) {
					log.error(SCOPE, 'load.tauri.error', 'Tauri settings load failed', { error: tauriError });
				}
			} else {
				const savedSession = safeLocalStorageGet<unknown>('filesup-session', null);

				// 🔍 DEEP AUDIT: Log what's in localStorage
				log.debug(SCOPE, 'load.localStorage', 'Checking localStorage for session', {
					hasSession: !!savedSession,
					sessionType: typeof savedSession,
					isNull: savedSession === null,
					isUndefined: savedSession === undefined,
					rawPreview: savedSession ? JSON.stringify(savedSession).slice(0, 200) : 'null'
				});

				if (savedSession && typeof savedSession === 'object') {
					const validated = validateSessionState(savedSession);
					wasRestoredFromValidData = true; // ✅ Valid data loaded
					lastSavedHash = computeSessionHash(validated); // ✅ prevent spurious first save
					sessionState.set(validated);
					isSessionLoaded.set(true);
					startupCoordinator.completeSessionRestoration();
					return validated;
				}
			}
		} catch (error) {
			log.error(SCOPE, 'load.error', 'Session load error', { error });
		}

		const def = createDefaultSessionState();
		wasRestoredFromValidData = false; // ❌ Using defaults, don't auto-save
		log.debug(SCOPE, 'load.defaults', 'Using default session state (no valid saved data)');
		sessionState.set(def);
		isSessionLoaded.set(true);
		startupCoordinator.completeSessionRestoration();
		return def;
	},

	// Save session to storage
	async saveSession(state?: SessionState): Promise<void> {
		// 🔍 SEARCH: "session save guard" - block save before session is loaded
		if (!get(isSessionLoaded)) { /* //llog('Session', 'SAVE_BLOCK', 'session not loaded yet'); */ return; }
		// Early hash check — skip silently if nothing changed
		const currentState = state || get(sessionState);
		const currentHash = computeSessionHash(currentState);
		if (currentHash === lastSavedHash) return;

		// Skip during refresh/reset
		const isRefreshing = typeof window !== 'undefined' && (window as any).__FILESUP_REFRESHING__;
		if (isRefreshing) {
			log.debug(SCOPE, 'save.skip', 'Skipping session save during refresh/reset');
			return;
		}
		
		// Skip if no valid saved data yet (first load defaults)
		if (!wasRestoredFromValidData) {
			log.debug(SCOPE, 'save.skip-defaults', 'Skipping auto-save of default state (no prior session)');
			return;
		}

		// Skip during session restoration
		const restoring = get(isRestoringSession);
		if (restoring) {
			log.debug(SCOPE, 'save.skip', 'Skipping session save during restoration');
			return;
		}

		const sessionToSave: SessionState = {
			...currentState,
			lastSaved: new Date().toISOString(),
			// 🔒 ensure arrays
			panels: {
				...currentState.panels,
				P1: { ...currentState.panels.P1, expanded: currentState.panels.P1.expanded ?? [] },
				P2: { ...currentState.panels.P2, expanded: currentState.panels.P2.expanded ?? [] },
				P3: { ...currentState.panels.P3, expanded: currentState.panels.P3.expanded ?? [] }
			}
		};

		try {
			const saveStart = performance.now();
			// 🕐 CHANGED: 2026-06-16 10:15 — trace P2 path being queued for save
			// 🔍 SEARCH: "SAVE QUEUE P2" - llog P2 path at the moment saveSession is called
			(window as any).llog?.('SES', 'SAV', sessionToSave.panels.P2.currentFolder || '', 'sav called');
			if (globalIsTauri) {
				// Load from cache if not available (first save)
				if (!cachedSettings) {
					cachedSettings = await getSettings();
				}
				const merged = { ...cachedSettings, sessionState: sessionToSave };
				
				// Debounce: wait 30s after last change before saving
				if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
				saveDebounceTimer = setTimeout(async () => {
					try {
						// 🕐 CHANGED: 2026-06-16 10:15 — trace P2 path actually written to disk
						// 🔍 SEARCH: "SAVE P2 TO DISK" - llog what P2 path is being persisted
						(window as any).llog?.('SES', 'SDK', merged?.sessionState?.panels?.P2?.currentFolder || '', 'disk write');
						await setSettings(merged);
					} catch (e) {
						console.error('[Session] Save failed:', e);
					}
				}, 30000); // 30 seconds
				
				// Write-through: update cache immediately (optimistic)
				updateSettingsCache(merged);			// Update hash after successful save
			lastSavedHash = computeSessionHash(sessionToSave);
				const duration = performance.now() - saveStart;
				log.info(SCOPE, 'save', `✓ ${sessionToSave.panels.P1.currentFolder || 'root'}`, {
					durationMs: Math.round(duration)
				});
			} else {
				safeLocalStorageSet('filesup-session', sessionToSave);
				// Update hash after successful save
				lastSavedHash = computeSessionHash(sessionToSave);
			}
			sessionState.set(sessionToSave);
		} catch (error) {
			log.error(SCOPE, 'save.error', 'Error saving session', { error });
		}
	},

	/**
	 * 🔥 PERFORMANCE FIX: Dedupe guard for updatePanelState
	 * 
	 * PROBLEM: UPDATE_P2_STATE was called twice with identical data 102ms apart:
	 *   1. First call from session restore at 14934737
	 *   2. Second call from subsequent navigation at 14934839
	 * Each call runs sessionState.update() with JSON.stringify comparison (~50ms wasted)
	 * 
	 * SOLUTION: Track last currentFolder per panel; skip sessionState.update() entirely if:
	 *   - Only updating currentFolder (not selectedFolder or expanded)
	 *   - New value matches cached value
	 * 
	 * LOGS:
	 *   - UPDATE_P2_STATE = folder changed, proceeding with update
	 *   - UPDATE_P2_SKIP = folder unchanged, short-circuit (dedupe)
	 * 
	 * MAINTENANCE:
	 *   - Guard only applies when updates = {currentFolder: X} (no other fields)
	 *   - If updating selectedFolder or expanded, dedupe bypassed (always updates)
	 *   - Clear _lastPanelFolder[panelId] if resetting panel state
	 *   - See llog analysis: .ai/bundles/llog.md lines 5→21 (duplicate UPDATE_P2_STATE)
	 */
	_lastPanelFolder: {} as Record<string, string>,
	_updateTickScheduled: false,
	_pendingPanelUpdates: {} as Partial<
		Record<'P1' | 'P2' | 'P3', Partial<SessionState['panels']['P1']>>
	>,
	_pendingPayloadHashes: new Set<string>(),

	_hashPanelUpdate(
		panelId: 'P1' | 'P2' | 'P3',
		updates: Partial<SessionState['panels']['P1']>
	): string {
		const expanded = Array.isArray((updates as any)?.expanded)
			? [...((updates as any).expanded as string[])].sort()
			: null;
		return JSON.stringify({
			panelId,
			currentFolder: updates.currentFolder ?? null,
			selectedFolder: updates.selectedFolder ?? null,
			contextType: (updates as any)?.contextType ?? null,
			expanded,
			pinnedExpanded: (updates as any)?.pinnedExpanded ?? null,
			panelMode: (updates as any)?.panelMode ?? null,
			mode: (updates as any)?.mode ?? null,
			viewMode: (updates as any)?.viewMode ?? null
		});
	},

	_mergePanelUpdates(
		prev: Partial<SessionState['panels']['P1']>,
		next: Partial<SessionState['panels']['P1']>
	): Partial<SessionState['panels']['P1']> {
		const merged: Partial<SessionState['panels']['P1']> = { ...prev, ...next };
		if (Array.isArray((next as any)?.expanded)) {
			(merged as any).expanded = [...((next as any).expanded as string[])];
		}
		return merged;
	},

	_schedulePanelUpdateFlush(): void {
		if (sessionActions._updateTickScheduled) return;
		sessionActions._updateTickScheduled = true;

		queueMicrotask(() => {
			sessionActions._updateTickScheduled = false;

			const pending = sessionActions._pendingPanelUpdates;
			sessionActions._pendingPanelUpdates = {};
			sessionActions._pendingPayloadHashes.clear();

			for (const panelId of ['P1', 'P2', 'P3'] as const) {
				const updates = pending[panelId];
				if (!updates) continue;
				sessionActions._runPanelUpdate(panelId, updates);
			}
		});
	},

	_runPanelUpdate(
		panelId: 'P1' | 'P2' | 'P3',
		updates: Partial<SessionState['panels']['P1']>
	): void {

		// 🔥 DEDUPE: Skip entirely if only currentFolder update and unchanged
		if (updates.currentFolder !== undefined && !updates.selectedFolder && !Array.isArray((updates as any)?.expanded)) {
			const lastFolder = sessionActions._lastPanelFolder[panelId];
			if (lastFolder === updates.currentFolder) {
				return;
			}
			sessionActions._lastPanelFolder[panelId] = updates.currentFolder;
		}

		sessionState.update((state) => {
			const prev = state.panels[panelId];
			const next = {
				...prev,
				...updates,
				expanded: Array.isArray((updates as any)?.expanded)
					? (updates as any).expanded
					: (prev.expanded ?? [])
			};

			// 🔥 FIX: Skip save if nothing actually changed (prevents unnecessary saves on watcher refresh)
			const expandedChanged =
				JSON.stringify([...(prev.expanded ?? [])].sort()) !== JSON.stringify([...(next.expanded ?? [])].sort());
			const folderChanged =
				prev.currentFolder !== next.currentFolder || prev.selectedFolder !== next.selectedFolder;
			const pinnedChanged = (prev as any).pinnedExpanded !== (next as any).pinnedExpanded;

			if (!expandedChanged && !folderChanged && !pinnedChanged) {
				//llog('Session', `SKIP_SAVE_${panelId}`, 'no actual change');
				return state;
			}


			const newState: SessionState = {
				...state,
				panels: { ...state.panels, [panelId]: next }
			};

			log.debug(SCOPE, 'update.panel.complete', `${panelId} panel state updated in store`, {
				selectedFolder: next.selectedFolder,
				currentFolder: next.currentFolder,
				expandedCount: next.expanded.length
			});
			sessionActions.debouncedSave(newState);
			return newState;
		});
	},

	// Update panel state in session (coalesced per tick + payload hash dedupe)
	updatePanelState(
		panelId: 'P1' | 'P2' | 'P3',
		updates: Partial<SessionState['panels']['P1']>
	): void {
		const payloadHash = sessionActions._hashPanelUpdate(panelId, updates);
		if (sessionActions._pendingPayloadHashes.has(payloadHash)) {
			return;
		}
		sessionActions._pendingPayloadHashes.add(payloadHash);

		const prevPending = sessionActions._pendingPanelUpdates[panelId];
		sessionActions._pendingPanelUpdates[panelId] = prevPending
			? sessionActions._mergePanelUpdates(prevPending, updates)
			: sessionActions._mergePanelUpdates({}, updates);

		sessionActions._schedulePanelUpdateFlush();
	},
	setExpandedNodes(panelId: 'P1' | 'P2' | 'P3', expanded: string[]): void {
		// allow P3 safely
		sessionActions.updatePanelState(panelId, { expanded });
	},

	getExpandedNodes(panelId: 'P1' | 'P2' | 'P3'): string[] {
		const st = get(sessionState);
		return st?.panels?.[panelId]?.expanded ?? [];
	},

	resetSession(): void {
		log.debug(SCOPE, 'reset', 'Resetting session to defaults');
		// Clear any pending coalesced updates so they don't overwrite the fresh state
		sessionActions._pendingPanelUpdates = {};
		sessionActions._pendingPayloadHashes.clear();
		sessionActions._lastPanelFolder = {};
		const fresh = createDefaultSessionState();
		sessionState.set(fresh);
		sessionActions.saveSession(fresh);
	},

	// Debounced save to avoid too frequent saves
	debouncedSave: (() => {
		let timeout: ReturnType<typeof setTimeout>;
		let isSaving = false; // ✅ FIX: Prevent concurrent saves

		return (state?: SessionState) => {
			clearTimeout(timeout);
			log.debug(SCOPE, 'save.debounce', 'Debounced save queued (will fire in 3s)', {
				hasState: !!state,
				isSavingNow: isSaving
			});

			timeout = setTimeout(async () => {
				// ✅ FIX: Guard against concurrent saves
				if (isSaving) {
					//llog('Session', 'SAVE_SKIP', 'concurrent save in progress');
					return;
				}

				isSaving = true;
				try {
					await sessionActions.saveSession(state);
				} catch (err) {
					log.error(SCOPE, 'save.error', `ERROR: ${String(err).slice(0, 40)}`);
				} finally {
					isSaving = false;
				}
			}, 3000); // Save 3 seconds after last change
		};
	})(),

	// 🕐 CHANGED: 2026-06-16 10:00 — flush pending saves immediately on app close
	// 🔍 SEARCH: "flushSave" - bypass all debounces and write session to disk NOW
	// Intent: onDestroy/beforeunload need guaranteed persistence; 30s debounce loses data on close
	async flushSave(): Promise<void> {
		// Clear the 30s Tauri debounce timer so it doesn't fire after we already saved
		if (saveDebounceTimer) {
			clearTimeout(saveDebounceTimer);
			saveDebounceTimer = null;
		}

		const currentState = get(sessionState);
		const sessionToSave: SessionState = {
			...currentState,
			lastSaved: new Date().toISOString(),
			panels: {
				...currentState.panels,
				P1: { ...currentState.panels.P1, expanded: currentState.panels.P1.expanded ?? [] },
				P2: { ...currentState.panels.P2, expanded: currentState.panels.P2.expanded ?? [] },
				P3: { ...currentState.panels.P3, expanded: currentState.panels.P3.expanded ?? [] }
			}
		};

		try {
			if (globalIsTauri) {
				if (!cachedSettings) {
					cachedSettings = await getSettings();
				}
				const merged = { ...cachedSettings, sessionState: sessionToSave };
				await setSettings(merged);
				updateSettingsCache(merged);
			} else {
				safeLocalStorageSet('filesup-session', sessionToSave);
			}
			lastSavedHash = computeSessionHash(sessionToSave);
			sessionState.set(sessionToSave);
			log.info(SCOPE, 'flush', '✓ immediate save', {
				P2: sessionToSave.panels.P2.currentFolder || 'empty'
			});
			(window as any).llog?.('SES', 'FLS', sessionToSave.panels.P2.currentFolder || '', 'flush disk');
		} catch (e) {
			log.error(SCOPE, 'flush.error', 'Flush save failed', { error: e });
		}
	}
};

// Helper to check if session has meaningful data (Patch 3 - more forgiving)
export function hasValidSession(state: SessionState | undefined | null): boolean {
	// Simplified logging
	if (!state || !state.panels) return true; // Fresh install

	const p = state.panels;

	// Check if any panel has meaningful data (using correct property names)
	const hasP1Data = p.P1?.selectedFolder || p.P1?.currentFolder;
	const hasP2Data = p.P2?.selectedFolder || p.P2?.currentFolder;
	const hasP3Data = p.P3?.selectedFolder || p.P3?.currentFolder;

	// Accept even "This PC" for P1 as valid (user might want drive list)
	const hasValidP1 =
		(p.P1?.selectedFolder && p.P1.selectedFolder.length > 0) ||
		(p.P1?.currentFolder && p.P1.currentFolder.length > 0);

	const hasValidP2 =
		(p.P2?.selectedFolder && p.P2.selectedFolder.length > 0) ||
		(p.P2?.currentFolder && p.P2.currentFolder.length > 0);

	const hasValidP3 =
		(p.P3?.selectedFolder && p.P3.selectedFolder.length > 0) ||
		(p.P3?.currentFolder && p.P3.currentFolder.length > 0);

	// Any non-empty state is considered valid (Patch 3)
	return !!(hasValidP1 || hasValidP2 || hasValidP3 || hasP1Data || hasP2Data || hasP3Data);
}

// Initialize session on module load (but don't auto-load)
log.debug(SCOPE, 'init', 'Session restore module initialized');

// Export a simple bootstrap function for Tab1Layout to call
export async function initSessionRestore() {
	await sessionActions.loadSession();
}
