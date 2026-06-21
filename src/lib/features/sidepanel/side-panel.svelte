<!--
====================================================================
FILE: src/lib/features/sidepanel/side-panel.svelte
LINES: ~560
USED BY: src/lib/layout/tabs/Tab1Layout.svelte
PURPOSE: Vertical navigation sidebar providing menu items for section switching, settings access, and app refresh controls
TRIGGER: Imported and rendered by Tab1Layout when active tab requires sidebar navigation
EVENT FLOW: User clicks menu → selectSection → P2 mode switch/modal open → UI updates
FUNCTIONS: selectSection, handleSettingsClose, handleQuickReload, handleAppRefresh, handleRefreshConfirm, handleRefreshCancel, performFullReset
CRITICAL: Manages P2 mode switching between Files/SysWatch, handles refresh modal state, performs comprehensive app data reset operations
====================================================================
-->
<script lang="ts">
	import SettingsModal from '$lib/features/settings/settings-modal.svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { clearLocalStorageWithPrefix, isLocalStorageAvailable } from '$lib/shared/safe-storage';
	import { panelStateActions } from '$lib/features/sidepanel/side-panel-store';
	import { startupCoordinator } from '$lib/system/operations/startup-coordinator';
	import { resetSettings, invalidateSettingsCache } from '$lib/features/settings/settings-io';
	import { logViewerOpen } from '$lib/system/logging/log-viewer-store';
	import {
		clearAll as clearFolderStatsCache,
		saveCacheToStorage
	} from '$lib/folderTree/properties/folder-stats-cache';
	import { p2Mode, p2ModeActions } from '$lib/stores/p2Mode.store';
	import { get } from 'svelte/store';
	import { invoke } from '@tauri-apps/api/core';
	import { dev } from '$app/environment';
	import { llog } from '$lib/system/logging/llog';

	// Create logger for this component
	const log = createDebugLogger('SideBar');
	const SCOPE = 'ui' as const;

	// SideBar vertical menu
	log.debug(SCOPE, 'load', 'Loading vertical menu sidebar');

	/** Clear debug log file (dev mode only) */
	async function clearDebugLog(): Promise<void> {
		if (!dev) return;
		try {
			await invoke('clear_debug_log');
			log.debug(SCOPE, 'debug.clear', 'Cleared .ai/bundles/llog.md');
		} catch (e) {
			log.warn(SCOPE, 'debug.clear.failed', 'Failed to clear debug log', { error: e });
		}
	}

	let selectedSection = $state('explorer');
	let showSettingsModal = $state(false);
	let isRefreshing = $state(false);
	let showRefreshModal = $state(false);
	let fullResetChecked = $state(false);

	const menuItems = [
		{ id: 'explorer', icon: '📁', label: 'Explorer', tooltip: 'File Explorer' },
		{ id: 'search', icon: '🔍', label: 'Search', tooltip: 'Search Files' },
		{ id: 'bookmarks', icon: '⭐', label: 'Bookmarks', tooltip: 'Bookmarks' },
		{ id: 'history', icon: '🕒', label: 'History', tooltip: 'Recent Files' },
		{ id: 'tools', icon: '🔧', label: 'Tools', tooltip: 'File Tools' },
		{ id: 'logs', icon: '🧾', label: 'Logs', tooltip: 'Open Log Viewer' },
		{ id: 'settings', icon: '⚙️', label: 'Settings', tooltip: 'Settings' },
		{
			id: 'syswatch',
			icon: '🛡️',
			label: 'SysWatch',
			tooltip: 'System Monitor - Track installs/uninstalls'
		}
	];

	function selectSection(section: string) {
		if (section === 'settings') {
			// Open settings modal instead of selecting the section
			// console.log('[SideBar] Opening settings modal...');
			showSettingsModal = true;
		} else if (section === 'logs') {
			logViewerOpen.set(true);
		} else if (section === 'syswatch') {
			// Switch P2 to SysWatch mode
			selectedSection = section;
			p2ModeActions.setSysWatchMode();
			console.log('[SideBar] Switched to SysWatch mode');
		} else if (section === 'explorer') {
			// Switch P2 back to Files mode
			selectedSection = section;
			p2ModeActions.setFilesMode();
			console.log('[SideBar] Switched to Files mode');
		} else {
			selectedSection = section;
			console.log('[SideBar] Selected section:', section);
		}
	}

	function handleSettingsClose() {
		showSettingsModal = false;
		// console.log('[SideBar] Settings modal closed');
	}

	// 🚀 NEW: Quick reload handler - just reloads with cache bust (for dev/HMR issues)
	function handleQuickReload() {
		if (isRefreshing) return;

		log.info(SCOPE, 'reload.quick', 'Quick reload initiated - saving session and refreshing app');
		isRefreshing = true;

		// Clear debug log in dev mode
		clearDebugLog();

		try {
			// Import and save current session BEFORE reload
			import('$lib/system/operations/session-restore')
				.then(({ sessionActions, sessionState: sessionStore }) => {
					const currentSession = get(sessionStore);
					// 🔍 SEARCH: "refresh pre-save llog" - log P2/P3 paths before refresh
					log.debug(SCOPE, 'reload.quick.pre-save', 'Current session state before save', {
						P1_selected: currentSession?.panels?.P1?.selectedFolder,
						P1_current: currentSession?.panels?.P1?.currentFolder,
						P1_expanded: currentSession?.panels?.P1?.expanded?.length || 0,
						P2_selected: currentSession?.panels?.P2?.selectedFolder,
						P2_current: currentSession?.panels?.P2?.currentFolder,
						P2_expanded: currentSession?.panels?.P2?.expanded?.length || 0,
						P3_selected: currentSession?.panels?.P3?.selectedFolder,
						P3_current: currentSession?.panels?.P3?.currentFolder,
						P3_expanded: currentSession?.panels?.P3?.expanded?.length || 0
					});

					sessionActions
						.saveSession()
						.then(() => {
							log.info(SCOPE, 'reload.quick.saved', 'Session saved successfully before reload');
							const savedSession = get(sessionStore);
							// 🔍 SEARCH: "refresh post-save llog" - log P2/P3 paths after save
							log.debug(SCOPE, 'reload.quick.post-save', 'Session state after save', {
								P1_selected: savedSession?.panels?.P1?.selectedFolder,
								P1_current: savedSession?.panels?.P1?.currentFolder,
								P1_expanded: savedSession?.panels?.P1?.expanded?.length || 0,
								P2_selected: savedSession?.panels?.P2?.selectedFolder,
								P2_current: savedSession?.panels?.P2?.currentFolder,
								P2_expanded: savedSession?.panels?.P2?.expanded?.length || 0,
								P3_selected: savedSession?.panels?.P3?.selectedFolder,
								P3_current: savedSession?.panels?.P3?.currentFolder,
								P3_expanded: savedSession?.panels?.P3?.expanded?.length || 0
							});

							// Hard reload with cache busting (bypasses HMR cache)
							const url = new URL(window.location.href);
							url.searchParams.set('reload', Date.now().toString());
							log.info(SCOPE, 'reload.quick.navigate', 'Navigating to reloaded URL', {
								url: url.toString()
							});
							window.location.replace(url.toString());
						})
						.catch((err) => {
							log.error(
								SCOPE,
								'reload.quick.save.failed',
								'Session save failed, proceeding with reload anyway',
								{ error: err }
							);
							const url = new URL(window.location.href);
							url.searchParams.set('reload', Date.now().toString());
							window.location.replace(url.toString());
						});
				})
				.catch((err) => {
					log.error(
						SCOPE,
						'reload.quick.import.failed',
						'Failed to import session actions, reloading anyway',
						{ error: err }
					);
					window.location.reload();
				});
		} catch (error) {
			log.error(SCOPE, 'reload.quick.failed', 'Quick reload failed', { error });
			window.location.reload();
		}
	}

	// App refresh handler - opens modal for user choice
	function handleAppRefresh() {
		console.log('🚨 REFRESH BUTTON CLICKED!');
		console.log('🔍 isRefreshing state:', isRefreshing);

		if (isRefreshing) {
			console.log('🚫 Refresh already in progress, aborting');
			return;
		}

		// Reset checkbox state and show modal
		fullResetChecked = false;
		showRefreshModal = true;
	}

	// Handle refresh modal confirm
	async function handleRefreshConfirm() {
		showRefreshModal = false;

		if (fullResetChecked) {
			// Full reset path
			await performFullReset();
		} else {
			// Quick reload path
			handleQuickReload();
		}
	}

	// Handle refresh modal cancel
	function handleRefreshCancel() {
		showRefreshModal = false;
		fullResetChecked = false;
	}

	// 🔍 SEARCH: "manual crash trigger" - intentional unhandled fatal error to test full-screen fallback and crash report flow
	// Intent: Provide deterministic QA trigger for crash-report UX without needing random production failures.
	function handleCrashApp(): void {
		showRefreshModal = false;
		log.warn(SCOPE, 'crash.test.trigger', 'Manual crash test requested from refresh modal');

		setTimeout(() => {
			const x = 1;
			const y = 0;
			const c = x / y;
			throw new Error(`FILESUP_MANUAL_CRASH_TEST: x=${x}, y=${y}, c=${c}`);
		}, 0);
	}

	// Perform full reset operation
	async function performFullReset() {
		// Only set isRefreshing if user confirms
		isRefreshing = true;

		// 🔧 FIX: Set flag early to prevent SessionManager from saving stale session on destroy
		if (typeof window !== 'undefined') {
			(window as any).__FILESUP_REFRESHING__ = true;
		}
		console.log('✅ User confirmed full reset, clearing ALL localStorage...');
		
		// 🔍 SEARCH: "reset pre-clear llog" - log current P2/P3 paths before reset
		try {
			const { sessionState: sessionStore } = await import('$lib/system/operations/session-restore');
			const beforeReset = get(sessionStore);
		} catch (e) {
			console.warn('[Reset] Could not log pre-reset state:', e);
		}

		
		log.info(
			SCOPE,
			'reset.full',
			'Full reset requested - clearing all data including settings and reloading'
		);

		// --- CRITICAL: Clear legacy settings (contains sessionState) ---
		try {
			// ✅ CRITICAL FIX: Invalidate settings cache BEFORE reset so next load reads fresh from disk
			invalidateSettingsCache();
			await invoke('legacy_reset_settings');
		} catch (e) {
			console.warn('[Reset] legacy_reset_settings failed:', e);
		}

		// --- Clear all module settings/session files (drawing, pdf, preview, core, db1hub, etc.) ---
		// 🔍 SEARCH: "reset all module data" - deletes drawing-settings, pdf-session, core-*, db1hub-*, etc.
		try {
			await invoke('reset_all_module_data');
		} catch (e) {
			console.warn('[Reset] reset_all_module_data failed:', e);
		}

		// --- Optional: Reset new Tauri settings system too ---
		try {
			await resetSettings();
		} catch (e) {
			console.warn('[Reset] resetSettings() failed:', e);
		}

		// 🗑️ Clear debug log in dev mode
		await clearDebugLog();

		// 🗑️ Clear folder stats cache (memory + immediately save empty cache to disk)
		clearFolderStatsCache();
		try {
			await saveCacheToStorage(true); // Force immediate save to persist empty cache
			console.log('✅ Folder stats cache cleared and saved to disk');
		} catch (e) {
			console.warn('⚠️ Failed to save empty folder stats cache:', e);
		}

		try {

			// --- Targeted clear: localStorage (FilesUP-only) ---
			const prefixRE = /^filesup/i; // matches anything starting with "filesup"
			// 🔍 SEARCH: "preserveKeys local storage reset" — keys exempt from reset (currently none)
			const preserveKeys: string[] = [];
			let clearedLocal = 0;

			if (isLocalStorageAvailable()) {
				// Copy keys first to avoid mutating while iterating
				const keys = [];
				for (let i = 0; i < localStorage.length; i++) {
					const key = localStorage.key(i);
					if (key) keys.push(key);
				}

				// First, explicitly clear known session keys
				const knownSessionKeys = [
					'filesup-session',
					'filesup-panel-states',
					'filesup_session_data'
				];

				for (const key of knownSessionKeys) {
					try {
						if (preserveKeys.includes(key as any)) continue;
						if (localStorage.getItem(key) !== null) {
							localStorage.removeItem(key);
							clearedLocal++;
							log.debug(SCOPE, 'reset.session', 'Cleared known session key', { key });
						}
					} catch (e) {
						log.warn(SCOPE, 'reset.session.failed', 'Failed to remove known session key', {
							key,
							error: e
						});
					}
				}

				// Then clear any other keys starting with "filesup"
				for (const key of keys) {
					try {
						// Skip preserved keys explicitly
						if (preserveKeys.includes(key as any)) continue;

						// Skip keys we already cleared
						if (knownSessionKeys.includes(key)) continue;

						// If key looks like ours, remove it
						if (prefixRE.test(key)) {
							localStorage.removeItem(key);
							clearedLocal++;
						}
					} catch (e) {
						log.warn(SCOPE, 'reset.local.failed', 'Failed to remove localStorage key', {
							key,
							error: e
						});
					}
				}
			}

			// --- Clear sessionStorage (safe to nuke fully) ---
			try {
				sessionStorage?.clear();
				log.debug(SCOPE, 'reset.session', 'sessionStorage cleared');
			} catch (e) {
				log.warn(SCOPE, 'reset.session.failed', 'Failed to clear sessionStorage', { error: e });
			}

			// --- Clear Cache Storage entries that look like ours ---
			try {
				if ('caches' in window) {
					const names = await caches.keys();
					for (const name of names) {
						if (prefixRE.test(name)) {
							await caches.delete(name);
							log.debug(SCOPE, 'reset.cache', 'Cache deleted', { name });
						}
					}
				}
			} catch (e) {
				log.warn(SCOPE, 'reset.cache.failed', 'Failed to clear Cache Storage', { error: e });
			}

			// --- Clear IndexedDB databases that look like ours (where supported) ---
			try {
				// Chromium (incl. Tauri WebView2) usually supports indexedDB.databases()
				const anyIDB: any = indexedDB as any;
				if (anyIDB?.databases) {
					const dbs = await anyIDB.databases();
					for (const db of dbs as Array<{ name?: string }>) {
						const name = db?.name;
						if (name && prefixRE.test(name)) {
							await new Promise<void>((resolve, reject) => {
								const req = indexedDB.deleteDatabase(name);
								req.onsuccess = () => resolve();
								req.onerror = () => reject(req.error);
								req.onblocked = () => {
									log.warn(SCOPE, 'reset.indexeddb.blocked', 'Delete blocked for IndexedDB', {
										name
									});
									resolve(); // don't stall reload
								};
							});
							log.debug(SCOPE, 'reset.indexeddb', 'IndexedDB deleted', { name });
						}
					}
				}
			} catch (e) {
				log.warn(SCOPE, 'reset.indexeddb.failed', 'IndexedDB cleanup skipped/failed', { error: e });
			}

			// --- Reset all panel states to initial values ---
			try {
				panelStateActions.resetPanel('P1');
				panelStateActions.resetPanel('P2');
				panelStateActions.resetPanel('P3');
				log.info(SCOPE, 'reset.panels', 'All panel states reset to initial values');
			} catch (e) {
				log.warn(SCOPE, 'reset.panels.failed', 'Failed to reset panel states', { error: e });
			}

			// --- Reset startup coordination and enable skip P2 auto-population ---
			try {
				startupCoordinator.reset();
				startupCoordinator.enableSkipP2AutoPopulation(); // ← KEY: Prevent P2 auto-fill
				log.info(SCOPE, 'reset.startup', 'Startup coordination reset with P2 skip mode enabled');
			} catch (e) {
				log.warn(SCOPE, 'reset.startup.failed', 'Failed to reset startup coordination', {
					error: e
				});
			}

		log.info(SCOPE, 'reset.complete', 'COMPLETE CLEANUP SUMMARY', {
			localStorageCleared: `${clearedLocal} keys`,
			panelStatesReset: 'P1, P2, P3',
			startupCoordinationReset: true,
			browserStorageCleared: true,
			folderStatsCacheCleared: true,
			message: 'All FilesUP data cleared - app will restart with clean state'
		});

		// Small delay to let logs flush
		await new Promise((r) => setTimeout(r, 50));

		// 🔧 FIX: Set flag to prevent SessionManager from saving on destroy
		if (typeof window !== 'undefined') {
			(window as any).__FILESUP_REFRESHING__ = true;
		}

		// Bust cache & reload
		const url = new URL(window.location.href);
		url.searchParams.set('refresh', Date.now().toString());
		window.location.replace(url.toString());
	} catch (error) {
			log.error(SCOPE, 'reset.failed', 'Failed during refresh flow', { error });
			try {
				window.location.reload();
			} catch (reloadError) {
				log.error(SCOPE, 'reset.reload.failed', 'Fallback reload failed', { reloadError });
				alert('Failed to refresh the application. Please manually refresh the page.');
			}
		} finally {
			// In practice we're navigating away, but keep this clean anyway
			isRefreshing = false;
		}
	}
</script>

<div id="SideBar" class="flex flex-col h-full p-2 bg-base-200">
	<div class="text-xs font-semibold mb-3 text-base-content/70 text-center">Menu</div>

	<!-- Vertical menu items -->
	<div class="flex flex-col gap-1">
		{#each menuItems as item (item.id)}
			<button
				id={item.id === 'settings' ? 'settings-button' : undefined}
				class="btn btn-ghost btn-sm justify-center text-center p-2 h-auto min-h-[2.5rem] {selectedSection ===
					item.id && item.id !== 'settings'
					? 'bg-primary/20 text-primary'
					: ''}"
				title={item.tooltip}
				aria-label={item.tooltip}
				aria-current={selectedSection === item.id && item.id !== 'settings' ? 'page' : undefined}
				onclick={() => selectSection(item.id)}
			>
				<span class="text-2xl">{item.icon}</span>
			</button>
		{/each}
	</div>

	<!-- Spacer -->
	<div class="flex-1"></div>

	<!-- Refresh Button -->
	<button
		class="btn btn-outline btn-primary btn-sm justify-center text-center p-2 h-auto min-h-[2.5rem] mb-2"
		class:loading={isRefreshing}
		disabled={isRefreshing}
		onclick={handleAppRefresh}
		title={isRefreshing ? 'Refreshing...' : 'Clear app data and refresh'}
		aria-label={isRefreshing ? 'Refreshing...' : 'Clear app data and refresh'}
	>
		{#if isRefreshing}
			<span class="loading loading-spinner loading-md"></span>
		{:else}
			<svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
				/>
			</svg>
		{/if}
	</button>

	<!-- Bottom section -->
	<div class="border-t border-base-content/10 pt-2 mt-2">
		<div class="text-xs text-center text-base-content/50">FilesUP</div>
	</div>
</div>

<!-- Refresh Modal -->
{#if showRefreshModal}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="font-bold text-lg">Refresh app</h3>
			<p class="py-4">For UI issue use quick reload. Just press OK</p>

			<div class="form-control">
				<label class="label cursor-pointer flex items-center gap-0 justify-start">
					<input
						type="checkbox"
						class="checkbox checkbox-primary mr-0"
						bind:checked={fullResetChecked}
					/>
					<span class="label-text px-2 py-1 rounded select-text"
						>Full Reset (clean all data and refresh)</span
					>
				</label>
			</div>

			{#if fullResetChecked}
				<div class="alert alert-warning mt-4">
					<svg
						xmlns="http://www.w3.org/2000/svg"
						class="stroke-current shrink-0 h-6 w-6"
						fill="none"
						viewBox="0 0 24 24"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.732 16.5c-.77.833.192 2.5 1.732 2.5z"
						/>
					</svg>
					<div>
						<h4 class="font-bold">FULL RESET</h4>
						<div class="text-sm">
							This will:<br />
							• Clear all FilesUP data (sessions, cache, settings)<br />
							• Preserve only theme and language<br />
							• Refresh the app
						</div>
					</div>
				</div>
			{/if}

			<div class="modal-action !grid grid-cols-2 items-center w-full">
				<div class="justify-self-start">
					<button
						class="btn hover:bg-warning hover:text-warning-content hover:border-warning"
						onclick={handleCrashApp}
						title="Use this to test app crash handling and view a crash report example."
						aria-label="Use this to test app crash handling and view a crash report example."
					>
						Crash App
					</button>
				</div>
				<div class="justify-self-end flex gap-2">
					<button class="btn" onclick={handleRefreshCancel}>Cancel</button>
					<button class="btn btn-primary" onclick={handleRefreshConfirm}> OK </button>
				</div>
			</div>
		</div>
	</div>
{/if}

<!-- Settings Modal -->
<SettingsModal bind:open={showSettingsModal} onclose={handleSettingsClose} />
