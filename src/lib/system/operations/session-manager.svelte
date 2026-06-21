<!--
====================================================================
FILE: src/lib/system/operations/session-manager.svelte
LINES: ~549
USED BY: src/lib/layout/tabs/Tab1Layout.svelte | NOT USED (fallback/initialization component)
PURPOSE: Orchestrates app session restoration on startup - loads stored P1/P2/P3 folder states, restores panel hierarchy, emits callbacks for first-load fallback or session restore
TRIGGER: Tab1Layout mounts SessionManager on app startup; onMount fires â†’ loads session â†’ validates â†’ restores panel states or triggers first-time-load flow
EVENT FLOW: onMount â†’ sessionActions.loadSession() â†’ validate â†’ restorePanelStates() â†’ emit onSessionRestored/onFirstTimeLoad callback â†’ isRestoringSession flag clears
FUNCTIONS: onMount (restore workflow), safeHasValidSession() (bulletproof validation), restorePanelStates() (dispatches panel state updates), onDestroy (cleanup)
CRITICAL:
- Error handling: Restoration errors default to safe state (first-time-load) rather than crashing
- isRestoringSession flag gates P3 reactive blocks during load (prevents race conditions)
- startupCoordinator signals session-loading phase to coordinate multiple async initializations
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import {
		sessionActions,
		hasValidSession,
		sessionState,
		setWasRestored,
		type SessionState
	} from './session-restore';
	import { panelStateActions, panelStates } from '$lib/features/sidepanel/side-panel-store';
	import { isRestoringSession } from './restoration-context';
	import { get } from 'svelte/store';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { startupCoordinator } from '$lib/system/operations/startup-coordinator';
	import { p3Actions, p3State } from '$lib/P3/Preview/stores/p3.store';
	import { perfMonitor } from '$lib/shared/performanceMonitor';

	const log = createDebugLogger('SessionManager');
	const SCOPE = 'session' as const;

	let { onSessionRestored = () => {}, onFirstTimeLoad = () => {} }: { onSessionRestored?: (session: any) => void; onFirstTimeLoad?: () => void } = $props();

	let isRestoring = $state(false);
	let restorationError = $state<string | null>(null);
	let hasRestoredSession = $state(false);

	// Safe validity check that won't throw on deep reads
	function safeHasValidSession(s: any): boolean {
		try {
			return hasValidSession(s as any);
		} catch (e) {
			log.warn(SCOPE, 'validate', 'Session validation failed', { error: e });
			return false;
		}
	}

	function sanitizePanel(p: any, allowThisPc: boolean) {
		const sel = typeof p?.selectedFolder === 'string' ? p.selectedFolder.trim() : '';
		const cur = typeof p?.currentFolder === 'string' ? p.currentFolder.trim() : '';
		const ctx = p?.contextType ?? 'root';
		const exp = Array.isArray(p?.expanded) ? p.expanded : undefined;
		const pinned = typeof p?.pinnedExpanded === 'boolean' ? p.pinnedExpanded : undefined;

		const result: any = {
			selectedFolder: !allowThisPc && sel === 'This PC' ? '' : sel,
			currentFolder: !allowThisPc && cur === 'This PC' ? '' : cur,
			contextType: ctx,
			...(exp ? { expanded: exp } : {}),
			...(pinned !== undefined ? { pinnedExpanded: pinned } : {})
		};
		return result;
	}

	function updateSessionFromPanelStates() {
		const ps = get(panelStates);
		log.debug(SCOPE, 'update', 'Updating session from panel states');

		if (!ps || typeof ps !== 'object') {
			log.warn(SCOPE, 'update', 'No panel states found - skipping update');
			return;
		}

		log.debug(SCOPE, 'update', 'Current panel states', {
			P1_selected: ps?.P1?.selectedFolder,
			P1_current: ps?.P1?.currentFolder,
			P2_selected: ps?.P2?.selectedFolder,
			P2_current: ps?.P2?.currentFolder,
			P3_selected: ps?.P3?.selectedFolder,
			P3_current: ps?.P3?.currentFolder
		});

		const sanitizedP1 = sanitizePanel(ps.P1 ?? {}, true);
		const sanitizedP2 = sanitizePanel(ps.P2 ?? {}, false);
		const sanitizedP3 = sanitizePanel(ps.P3 ?? {}, false);

		log.debug(SCOPE, 'update', 'Sanitized panel data', {
			P1: { selected: sanitizedP1.selectedFolder, current: sanitizedP1.currentFolder },
			P2: { selected: sanitizedP2.selectedFolder, current: sanitizedP2.currentFolder },
			P3: { selected: sanitizedP3.selectedFolder, current: sanitizedP3.currentFolder }
		});

		// âœ… FIX: Build session object directly WITHOUT calling updatePanelState
		// This prevents infinite loop: updatePanelState -> debouncedSave -> getSettings (empty) -> state change -> repeat
		const currentSession = get(sessionState);
		const updatedSession: SessionState = {
			...currentSession,
			panels: {
				P1: { ...currentSession.panels.P1, ...sanitizedP1 },
				P2: { ...currentSession.panels.P2, ...sanitizedP2 },
				P3: { ...currentSession.panels.P3, ...sanitizedP3 }
			}
		};

		// Update session store silently (no debounce trigger)
		sessionState.set(updatedSession);

		log.debug(SCOPE, 'update', 'Session update complete (direct build, no loop)');
	}

	onMount(async () => {
		// Signal that session loading can begin
		startupCoordinator.beginSessionLoading();
		console.log(`[${performance.now().toFixed(0)}ms] SessionMgr: MOUNT_START`);
		(window as any).llog?.('SessionMgr', 'MOUNT_START', '', 'onMount begin');
		perfMonitor.start('session-manager-mount');

		try {
			isRestoring = true;
			isRestoringSession.set(true); // ðŸ”„ Set restoration flag for P3 reactive block
			restorationError = null;

			perfMonitor.start('session-load');
		console.log(`[${performance.now().toFixed(0)}ms] SessionMgr: CALLING loadSession()`);
		(window as any).llog?.('SessionMgr', 'LOAD_CALL', '', 'calling sessionActions.loadSession()');
		const session = await sessionActions.loadSession();
		console.log(`[${performance.now().toFixed(0)}ms] SessionMgr: loadSession() RETURNED`);
			perfMonitor.end('session-load');
			console.log(`[${performance.now().toFixed(0)}ms] SessionMgr: LOAD_DONE`);
			(window as any).llog?.('SessionMgr', 'LOAD_DONE', '', 'session loaded');

			if (safeHasValidSession(session)) {
				try {
					(window as any).llog?.('SessionMgr', 'RESTORE_START', '', 'restoring panels');
					(window as any).llog?.('SessionMgr', 'RESTORE_START', '', 'restoring panels');
					perfMonitor.start('session-restore-panels');
					await restorePanelStates(session);
					perfMonitor.end('session-restore-panels');
					(window as any).llog?.('SessionMgr', 'RESTORE_DONE', '', 'panels restored');
					(window as any).llog?.('SessionMgr', 'RESTORE_DONE', '', 'panels restored');					
					// ✅ Enable saves after successful restore
					setWasRestored(true);
										hasRestoredSession = true;
					restorationError = null;
					log.info(SCOPE, 'restore.complete', 'âœ“');

					// Session completion is now handled by sessionRestore.ts

					onSessionRestored(session);
				} catch (e) {
					perfMonitor.end('session-restore-panels');
					log.warn(SCOPE, 'restore.error', 'Panel restoration failed - using defaults', {
						error: e
					});					(window as any).llog?.('SessionMgr', 'RESTORE_ERROR', '', 'fallback to defaults');					restorationError = 'Some panel data was invalid; used safe defaults';

					// ✅ Enable saves even if restore partially failed
					setWasRestored(true);

					// Session completion is now handled by sessionRestore.ts

					onFirstTimeLoad();
				}
			} else {
				log.info(SCOPE, 'firstTime', 'FIRST TIME LOAD');
				restorationError = null;

				// ✅ Enable saves for first-time load so initial navigation gets saved
				setWasRestored(true);

				// Session completion is now handled by sessionRestore.ts

				onFirstTimeLoad();

				// Ensure first-time load opens a fallback path
				try {
					const fallback = 'C:\\';
					window.dispatchEvent(
						new CustomEvent('folderSelected', {
							detail: { path: fallback, name: 'Local Disk (C:)', isDirectory: true, isDrive: true }
						})
					);
				} catch (e) {
					// Silent fallback failure
				}
			}

			// ðŸ”’ Guaranteed fallback: ensure at least one panel has a folder selected
			console.log(`[${performance.now().toFixed(0)}ms] SessionMgr: FALLBACK_CHECK`);
			(window as any).llog?.('SessionMgr', 'FALLBACK_CHECK', '', 'checking panel paths');
			const currentPanelStates = get(panelStates);
			const hasAnyFolder = Boolean(
				currentPanelStates?.P1?.currentFolder ||
				currentPanelStates?.P2?.currentFolder ||
				currentPanelStates?.P3?.currentFolder ||
				currentPanelStates?.P1?.selectedFolder ||
				currentPanelStates?.P2?.selectedFolder ||
				currentPanelStates?.P3?.selectedFolder
			);

			if (!hasAnyFolder) {
				try {
					const fallback = 'C:\\';
					(window as any).llog?.('SessionMgr', 'FALLBACK_SET', `path=${fallback}`, 'setting default');
					panelStateActions.setSelectedFolder('P1', fallback, 'drive');
					panelStateActions.setCurrentFolder('P1', fallback, 'drive');
				} catch (e) {
					log.warn(SCOPE, 'fallback.error', 'Failed to set fallback path', { error: e });
				}
			}
	} catch (error: unknown) {
		// benign aborts shouldn't surface
		log.error(SCOPE, 'mount.error', 'Caught error in main try block', { error });
		log.info(SCOPE, 'mount.error', 'Error details', {
				errorName: (error as any)?.name,
				errorMessage: (error as any)?.message,
				errorType: typeof error,
				errorString: String(error)
			});

			if (
				(error as any)?.name === 'AbortError' ||
				String((error as any)?.message || '').includes('aborted')
			) {
				log.debug(
					SCOPE,
					'mount.abort',
					'Session restoration aborted (expected during HMR/unmount)'
				);
				// Session completion is now handled by sessionRestore.ts
				onFirstTimeLoad(); // still proceed
			} else {
				log.error(
					SCOPE,
					'restore.failed',
					'Session restoration failed - processing error for user message'
				);
				let userMessage = 'Unknown error';
				if (
					error &&
					typeof error === 'object' &&
					'message' in error &&
					typeof (error as any).message === 'string'
				) {
					const m = (error as any).message.toLowerCase();
					log.info(SCOPE, 'restore.failed', 'Error message processing', {
						originalMessage: (error as any).message,
						lowerCaseMessage: m
					});
					if (m.includes('cannot read property') || m.includes('reading')) {
						userMessage = 'Session data was corrupted, using default settings';
						log.info(SCOPE, 'restore.failed', 'Mapped to: Session data corruption');
					} else if (m.includes('storage') || m.includes('localstorage')) {
						userMessage = 'Unable to access stored settings, using defaults';
						log.info(SCOPE, 'restore.failed', 'Mapped to: Storage access error');
					} else if (m.includes('network') || m.includes('fetch')) {
						userMessage = 'Unable to load settings, using defaults';
						log.info(SCOPE, 'restore.failed', 'Mapped to: Network error');
					} else {
						userMessage = (error as any).message;
						log.info(SCOPE, 'restore.failed', 'Mapped to: Original error message');
					}
				}
				restorationError = userMessage;
				log.error(SCOPE, 'restore.failed', 'Restoration error set', { restorationError });
				
				// ✅ Enable saves even on catastrophic failure so recovery is possible
				setWasRestored(true);
				
				// Session completion is now handled by sessionRestore.ts
				onFirstTimeLoad(); // Fallback path
			}
		} finally {
			isRestoring = false;
			isRestoringSession.set(false); // ðŸ”„ Clear restoration flag when complete
			perfMonitor.end('session-manager-mount');
			perfMonitor.mark('session-manager-complete');
		}
		// 🕐 CHANGED: 2026-06-16 10:00 — beforeunload safety net for session persistence
		// 🔍 SEARCH: "beforeunload flushSave" - guaranteed save on window/tab close
		// Intent: onDestroy may not fire in Tauri webview close; beforeunload is more reliable
		window.addEventListener('beforeunload', () => {
			updateSessionFromPanelStates();
			sessionActions.flushSave();
		});
	});

	onDestroy(async () => {
		// ðŸ”§ FIX: Don't save session if we're in the middle of a refresh
		const isRefreshing = typeof window !== 'undefined' && (window as any).__FILESUP_REFRESHING__;

		if (!isRefreshing) {
			try {
				log.debug(SCOPE, 'destroy', 'Flushing session before component destruction');
				updateSessionFromPanelStates();
				// 🕐 CHANGED: 2026-06-16 10:00 — use flushSave to bypass 30s debounce on close
				// 🔍 SEARCH: "flushSave onDestroy" - immediate persist to avoid data loss on app close
				await sessionActions.flushSave();
			} catch (e) {
				log.warn(SCOPE, 'destroy.error', 'Non-fatal error while saving on destroy', { error: e });
			}
		} else {
			log.info(SCOPE, 'destroy', 'Skipping session save during refresh');
		}
	});

	async function restorePanelStates(session: any) {
		log.debug(SCOPE, 'restore.panels', 'Restoring panel states from session');
		log.debug(SCOPE, 'restore.panels', 'Input session', {
			hasSession: !!session,
			sessionType: typeof session,
			hasPanels: !!session?.panels
		});

		if (
			!session ||
			typeof session !== 'object' ||
			!session.panels ||
			typeof session.panels !== 'object'
		) {
			log.warn(
				SCOPE,
				'restore.panels',
				'No valid panels data in session â€” skipping panel restoration'
			);
			log.debug(SCOPE, 'restore.panels', 'Invalid session details', {
				session: session,
				sessionType: typeof session,
				sessionPanels: session?.panels,
				panelsType: typeof session?.panels
			});
			return;
		}

		// P1
		if (session.panels.P1) {
			const p1 = session.panels.P1;
			log.debug(SCOPE, 'restore.p1', 'Restoring P1 state', {
				selectedFolder: p1?.selectedFolder,
				currentFolder: p1?.currentFolder,
				contextType: p1?.contextType,
				expanded: Array.isArray(p1?.expanded) ? p1.expanded.length : 0
			});
			try {
				if (p1?.selectedFolder && p1.selectedFolder !== 'This PC') {
					log.debug(SCOPE, 'restore.p1', 'Calling panelStateActions.setSelectedFolder for P1');
					panelStateActions.setSelectedFolder('P1', p1.selectedFolder, p1.contextType || 'folder');
				}
				if (p1?.currentFolder && p1.currentFolder !== 'This PC') {
					log.debug(SCOPE, 'restore.p1', 'Calling panelStateActions.setCurrentFolder for P1');
					panelStateActions.setCurrentFolder('P1', p1.currentFolder, p1.contextType || 'folder');
				}
				if (Array.isArray(p1?.expanded) && p1.expanded.length > 0) {
					log.debug(SCOPE, 'restore.p1', 'Setting P1 expanded nodes', {
						count: p1.expanded.length
					});
					sessionActions.setExpandedNodes('P1', p1.expanded);
				}
				// Restore P1 pinned section collapse state
				if (typeof p1?.pinnedExpanded === 'boolean') {
					log.debug(SCOPE, 'restore.p1', 'Restoring P1 pinnedExpanded', {
						pinnedExpanded: p1.pinnedExpanded
					});
					// TODO: dispatch event or update P1 component with pinnedExpanded state
					window.dispatchEvent(
						new CustomEvent('p1:pinnedExpandedRestored', {
							detail: { pinnedExpanded: p1.pinnedExpanded }
						})
					);
				}
				log.debug(SCOPE, 'restore.p1', 'P1 state restoration complete');
			} catch (e) {
				log.warn(SCOPE, 'restore.p1', 'P1 restoration failed (non-fatal)', { error: e });
			}
		} else {
			log.debug(SCOPE, 'restore.p1', 'No P1 data in session');
		}

		// P2
		const restoreP2 = async () => {
		if (session.panels.P2) {
			const p2 = session.panels.P2;
			log.debug(SCOPE, 'restore.p2', 'Restoring P2 state', {
				selectedFolder: p2?.selectedFolder,
				currentFolder: p2?.currentFolder,
				contextType: p2?.contextType,
				expanded: Array.isArray(p2?.expanded) ? p2.expanded.length : 0
			});
			try {
				// 🔍 SEARCH: "p2 restore DATA" - llog to trace what session has for P2
				(window as any).llog?.('P2-Restore', 'DATA', `sel=${p2?.selectedFolder ?? 'EMPTY'}|cur=${p2?.currentFolder ?? 'EMPTY'}`, 'session data');
				if (p2?.selectedFolder && p2.selectedFolder.trim()) {
					log.debug(SCOPE, 'restore.p2', 'Setting P2 selectedFolder', {
						folder: p2.selectedFolder
					});
					(window as any).llog?.('P2-Restore', 'SET_SELECTED', `path=${p2.selectedFolder}`, 'from session');
					panelStateActions.setSelectedFolder('P2', p2.selectedFolder, p2.contextType || 'folder');
				} else {
					(window as any).llog?.('P2-Restore', 'SKIP_SELECTED', `val=${JSON.stringify(p2?.selectedFolder)}`, 'empty/missing');
				}
				if (p2?.currentFolder && p2.currentFolder.trim()) {
					log.debug(SCOPE, 'restore.p2', 'Setting P2 currentFolder', { folder: p2.currentFolder });
					(window as any).llog?.('P2-Restore', 'SET_CURRENT', `path=${p2.currentFolder}`, 'from session');
					panelStateActions.setCurrentFolder('P2', p2.currentFolder, p2.contextType || 'folder');
				} else {
					(window as any).llog?.('P2-Restore', 'SKIP_CURRENT', `val=${JSON.stringify(p2?.currentFolder)}`, 'empty/missing');
				}
				if (Array.isArray(p2?.expanded) && p2.expanded.length > 0) {
					log.debug(SCOPE, 'restore.p2', 'Setting P2 expanded nodes', {
						count: p2.expanded.length
					});
					sessionActions.setExpandedNodes('P2', p2.expanded);
				}
				log.debug(SCOPE, 'restore.p2', 'P2 state restoration complete');
			} catch (e) {
				log.warn(SCOPE, 'restore.p2', 'P2 restoration failed (non-fatal)', { error: e });
			}
		} else {
			log.debug(SCOPE, 'restore.p2', 'No P2 data in session');
		}
		};

		// P3
		const restoreP3 = async () => {
		if (session.panels.P3) {
			const p3 = session.panels.P3;
			log.debug(SCOPE, 'restore.p3', 'Restoring P3 state', {
				selectedFolder: p3?.selectedFolder,
				currentFolder: p3?.currentFolder,
				contextType: p3?.contextType,
				expanded: Array.isArray(p3?.expanded) ? p3.expanded.length : 0,
				panelMode: p3?.panelMode
			});
			try {
				// Keep P3 store in sync with restored session, so Tab1Layout mounts P3 browse/preview
				// even if DOM events fire before P3 FolderTreePanel is mounted.
				const existingP3 = get(p3State);
				const existingPreviewPath = existingP3?.previewPath;
				const requestedMode = p3?.panelMode === 'preview' || p3?.panelMode === 'browse' ? p3.panelMode : null;
				const effectiveMode = requestedMode === 'preview' && !existingPreviewPath ? 'browse' : requestedMode;

				if (p3?.selectedFolder && p3.selectedFolder !== 'This PC') {
					log.debug(SCOPE, 'restore.p3', 'Setting P3 selectedFolder', {
						folder: p3.selectedFolder
					});
					(window as any).llog?.('P3-Restore', 'SET_SELECTED', `path=${p3.selectedFolder}`, 'from session');
					panelStateActions.setSelectedFolder('P3', p3.selectedFolder, p3.contextType || 'folder');
				}
				if (p3?.currentFolder && p3.currentFolder !== 'This PC') {
					log.debug(SCOPE, 'restore.p3', 'Setting P3 currentFolder', { folder: p3.currentFolder });
					(window as any).llog?.('P3-Restore', 'SET_CURRENT', `path=${p3.currentFolder}`, 'from session');
					panelStateActions.setCurrentFolder('P3', p3.currentFolder, p3.contextType || 'folder');

					// Ensure P3 store path is restored (drives Tab1Layout conditional rendering).
					if (effectiveMode === 'browse') {
						// 🔍 SEARCH: "P3 restore without focus steal" | "session restore P3 focus"
						// CRITICAL for next agent: rehydrating P3 browse state during startup must not override the active panel restored for keyboard shortcuts (Ctrl+A/Delete/etc.).
						p3Actions.openFolder(p3.currentFolder, { stealFocus: false });
					} else {
						// Keep preview mode if there is an existing previewPath, but still restore currentPath.
						p3Actions.setMode('preview');
						p3Actions.navigateTo(p3.currentFolder);
					}

					// ðŸ” SEARCH: "P3 navigation restore" - Dispatch navigation event (best-effort) to trigger folder load
					// NOTE: This event can be missed if P3 isn't mounted yet; store restore above is the source of truth.
					window.dispatchEvent(
						new CustomEvent('p3:navigateTo', {
							detail: { path: p3.currentFolder, source: 'session-restore' }
						})
					);
				}
				if (Array.isArray(p3?.expanded) && p3.expanded.length > 0) {
					log.debug(SCOPE, 'restore.p3', 'Setting P3 expanded nodes', {
						count: p3.expanded.length
					});
					sessionActions.setExpandedNodes('P3', p3.expanded);
				}
				// Restore P3 panelMode
				if (effectiveMode === 'browse' || effectiveMode === 'preview') {
					log.debug(SCOPE, 'restore.p3', 'Restoring P3 panelMode (effective)', { panelMode: effectiveMode });
					p3Actions.setMode(effectiveMode);
					window.dispatchEvent(
						new CustomEvent('p3:panelModeRestored', {
							detail: { panelMode: effectiveMode }
						})
					);
				}
				log.debug(SCOPE, 'restore.p3', 'P3 state restoration complete');
			} catch (e) {
				log.warn(SCOPE, 'restore.p3', 'P3 restoration failed (non-fatal)', { error: e });
			}
		} else {
			log.debug(SCOPE, 'restore.p3', 'No P3 data in session');
		}
		};

		// Execute P2 and P3 restoration in parallel (saves ~500ms)
		await Promise.all([restoreP2(), restoreP3()]);
		const finalStates = get(panelStates);
		log.debug(SCOPE, 'restore.panels', 'Final panel states after restoration', {
			P1_selected: finalStates?.P1?.selectedFolder,
			P1_current: finalStates?.P1?.currentFolder,
			P2_selected: finalStates?.P2?.selectedFolder,
			P2_current: finalStates?.P2?.currentFolder,
			P3_selected: finalStates?.P3?.selectedFolder,
			P3_current: finalStates?.P3?.currentFolder
		});
	}

	export function saveCurrentSession() {
		try {
			updateSessionFromPanelStates();
			sessionActions.saveSession();
		} catch (e) {
			log.warn(SCOPE, 'save', 'Manual save failed (non-fatal)', { error: e });
		}
	}

	export function resetToDefaults() {
		sessionActions.resetSession();
		hasRestoredSession = false;
		onFirstTimeLoad();
	}
</script>

<!-- Bottom status bar messages only (no top-right toast notifications) -->
{#if isRestoring}
	<div class="session-status-bar restoring">
		<div class="loading loading-spinner loading-xs"></div>
		<span>Restoring session...</span>
	</div>
{:else if restorationError}
	<div class="session-status-bar error">
		<svg class="w-3 h-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			<path d="M12 2L1 21h22L12 2zm0 3.99L19.53 19H4.47L12 5.99zM11 16h2v2h-2v-2zm0-6h2v4h-2v-4z" />
		</svg>
		<span>Failed to restore session: {restorationError}</span>
	</div>
{:else if hasRestoredSession}
	<div class="session-status-bar restored">
		<svg class="w-3 h-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
			<path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
		</svg>
		<span>Session restored</span>
	</div>
{/if}

<style>
	/* Status bar styles - positioned at bottom of window */
	.session-status-bar {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 2px 8px;
		font-size: 11px;
		font-weight: 400;
		position: fixed;
		bottom: 0;
		left: 0;
		right: 0;
		z-index: 42;
		height: 20px;
		border-top: 1px solid hsl(var(--b3));
		transition: opacity 0.3s ease;
		pointer-events: none;
	}
	.session-status-bar.restoring {
		background-color: hsl(var(--b1));
		color: hsl(var(--bc) / 0.8);
	}
	.session-status-bar.error {
		background-color: hsl(var(--er) / 0.05);
		color: hsl(var(--er));
		border-top-color: hsl(var(--er) / 0.2);
	}
	.session-status-bar.restored {
		background-color: hsl(var(--su) / 0.05);
		color: hsl(var(--su));
		border-top-color: hsl(var(--su) / 0.2);
		animation: statusBarFadeOut 4s ease-in-out forwards;
	}
	@keyframes statusBarFadeOut {
		0%,
		75% {
			opacity: 1;
		}
		100% {
			opacity: 0;
		}
	}
</style>
