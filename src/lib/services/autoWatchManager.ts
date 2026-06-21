/**
 * Auto-Watch Manager
 * Automatically starts/stops file system watchers based on panel activity and settings
 *
 * Purpose: Enable panel-aware automatic file watching without manual intervention
 * Used by: Tab layouts, panel components
 */

import { get } from 'svelte/store';
import { panelStates } from '$lib/features/sidepanel/side-panel-store';
import { panelSettings } from '$lib/features/settings/store-settings-type';
import { startWatching, stopWatching, getActiveWatches, initWatcher } from './fsWatcher';

interface PanelWatchState {
	panelId: 'P1' | 'P2' | 'P3';
	currentPath: string | null;
	watching: boolean;
}

class AutoWatchManager {
	private panelStates: Map<'P1' | 'P2' | 'P3', PanelWatchState> = new Map();
	private initialized = false;
	private unsubscribers: (() => void)[] = [];

	constructor() {
		// Initialize panel states
		this.panelStates.set('P1', { panelId: 'P1', currentPath: null, watching: false });
		this.panelStates.set('P2', { panelId: 'P2', currentPath: null, watching: false });
		this.panelStates.set('P3', { panelId: 'P3', currentPath: null, watching: false });
	}

	/**
	 * Initialize auto-watch manager with subscriptions
	 */
	async init(): Promise<void> {
		if (this.initialized) {
			console.log('🔍 [AutoWatch] Already initialized');
			return;
		}

		// Silent - initializing auto-watch manager (startup noise)

		// Initialize the base watcher first
		await initWatcher();

		// Subscribe to panel states
		const panelUnsubscribe = panelStates.subscribe((states) => {
			this.handlePanelStatesChange(states);
		});
		this.unsubscribers.push(panelUnsubscribe);

		// Subscribe to panel settings (auto-watch config)
		const settingsUnsubscribe = panelSettings.subscribe((settings) => {
			this.handleSettingsChange(settings);
		});
		this.unsubscribers.push(settingsUnsubscribe);

		this.initialized = true;
		// Silent - auto-watch manager initialized (startup noise)
	}

	/**
	 * Handle panel state changes (folder navigation)
	 */
	private handlePanelStatesChange(states: any): void {
		const settings = get(panelSettings);

		// Check each panel
		(['P1', 'P2', 'P3'] as const).forEach((panelId) => {
			const panelState = states[panelId];
			const currentPath = panelState?.currentFolder || null;
			const autoWatchEnabled = settings.autoWatch[panelId];

			// Skip if auto-watch is disabled for this panel
			if (!autoWatchEnabled) {
				this.stopWatchingPanel(panelId);
				return;
			}

			// Skip invalid paths
			if (!currentPath || currentPath === '' || currentPath === 'This PC') {
				this.stopWatchingPanel(panelId);
				return;
			}

			// Check if path changed
			const panelWatchState = this.panelStates.get(panelId)!;
			if (panelWatchState.currentPath !== currentPath) {
				console.log(`🔍 [AutoWatch] ${panelId} path changed:`, {
					old: panelWatchState.currentPath,
					new: currentPath
				});

				// Stop watching old path
				if (panelWatchState.currentPath && panelWatchState.watching) {
					this.stopWatchingPanel(panelId);
				}

				// Start watching new path
				this.startWatchingPanel(panelId, currentPath);
			}
		});
	}

	/**
	 * Handle settings changes (auto-watch config)
	 */
	private handleSettingsChange(settings: any): void {
		// Silent - auto-watch settings changed (startup noise)

		const states = get(panelStates);

		// Re-evaluate each panel based on new settings
		(['P1', 'P2', 'P3'] as const).forEach((panelId) => {
			const autoWatchEnabled = settings.autoWatch[panelId];
			const panelState = states[panelId];
			const currentPath = panelState?.currentFolder || null;
			const panelWatchState = this.panelStates.get(panelId)!;

			if (!autoWatchEnabled) {
				// Auto-watch disabled - stop watching
				if (panelWatchState.watching) {
					console.log(`🔍 [AutoWatch] Auto-watch disabled for ${panelId}, stopping watcher`);
					this.stopWatchingPanel(panelId);
				}
			} else {
				// Auto-watch enabled - start watching if valid path
				if (
					currentPath &&
					currentPath !== '' &&
					currentPath !== 'This PC' &&
					!panelWatchState.watching
				) {
					console.log(`🔍 [AutoWatch] Auto-watch enabled for ${panelId}, starting watcher`);
					this.startWatchingPanel(panelId, currentPath);
				}
			}
		});
	}

	/**
	 * Start watching a panel's current path
	 */
	private async startWatchingPanel(panelId: 'P1' | 'P2' | 'P3', path: string): Promise<void> {
		const panelWatchState = this.panelStates.get(panelId)!;

		// 🔍 SEARCH: "validate watch path" - Skip watching if path doesn't exist (e.g., after rename)
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			const exists = await invoke<boolean>('path_exists', { path });
			if (!exists) {
				console.log(`🔍 [AutoWatch] ${panelId} path doesn't exist, skipping watch:`, path);
				panelWatchState.currentPath = path;
				panelWatchState.watching = false;
				return;
			}
		} catch (e) {
			// If check fails, proceed anyway - watcher will fail gracefully
		}

		try {
			await startWatching(path);

			panelWatchState.currentPath = path;
			panelWatchState.watching = true;

			console.log(`✅ [AutoWatch] ${panelId} now watching:`, path);
		} catch (error) {
			console.error(`❌ [AutoWatch] Failed to watch ${panelId} path:`, path, error);

			panelWatchState.currentPath = path;
			panelWatchState.watching = false;
		}
	}

	/**
	 * Stop watching a panel's current path
	 */
	private async stopWatchingPanel(panelId: 'P1' | 'P2' | 'P3'): Promise<void> {
		const panelWatchState = this.panelStates.get(panelId)!;

		if (!panelWatchState.watching || !panelWatchState.currentPath) {
			return;
		}

		const path = panelWatchState.currentPath;

		try {
			// Check if other panels are watching the same path
			const otherPanelsWatching = Array.from(this.panelStates.values()).some(
				(state) => state.panelId !== panelId && state.watching && state.currentPath === path
			);

			if (!otherPanelsWatching) {
				// No other panel watching this path - safe to stop
				await stopWatching(path);
				console.log(`✅ [AutoWatch] ${panelId} stopped watching:`, path);
			} else {
				console.log(
					`🔍 [AutoWatch] ${panelId} stopped tracking, but path still watched by other panel:`,
					path
				);
			}

			panelWatchState.currentPath = null;
			panelWatchState.watching = false;
		} catch (error) {
			console.error(`❌ [AutoWatch] Failed to stop watching ${panelId} path:`, path, error);
		}
	}

	/**
	 * Get current watch status for debugging
	 */
	getStatus() {
		return {
			initialized: this.initialized,
			panels: Array.from(this.panelStates.entries()).map(([id, state]) => ({
				panelId: id,
				currentPath: state.currentPath,
				watching: state.watching
			})),
			activeWatches: getActiveWatches()
		};
	}

	/**
	 * Manually refresh a panel's watcher (re-subscribe)
	 */
	async refreshPanel(panelId: 'P1' | 'P2' | 'P3'): Promise<void> {
		const panelWatchState = this.panelStates.get(panelId)!;
		const settings = get(panelSettings);
		const states = get(panelStates);

		if (!settings.autoWatch[panelId]) {
			console.log(`🔍 [AutoWatch] Cannot refresh ${panelId} - auto-watch disabled`);
			return;
		}

		const currentPath = states[panelId]?.currentFolder;

		if (!currentPath || currentPath === '' || currentPath === 'This PC') {
			console.log(`🔍 [AutoWatch] Cannot refresh ${panelId} - invalid path`);
			return;
		}

		// Stop and restart
		await this.stopWatchingPanel(panelId);
		await this.startWatchingPanel(panelId, currentPath);

		console.log(`✅ [AutoWatch] Refreshed ${panelId} watcher`);
	}

	/**
	 * Cleanup all watchers and subscriptions
	 */
	async destroy(): Promise<void> {
		console.log('🔍 [AutoWatch] Destroying manager...');

		// Unsubscribe from stores
		this.unsubscribers.forEach((unsub) => unsub());
		this.unsubscribers = [];

		// Stop all panel watchers
		for (const panelId of ['P1', 'P2', 'P3'] as const) {
			await this.stopWatchingPanel(panelId);
		}

		this.initialized = false;
		console.log('✅ [AutoWatch] Manager destroyed');
	}
}

// Singleton instance
export const autoWatchManager = new AutoWatchManager();

// Convenience function to initialize (call from App.svelte or main layout)
export async function initAutoWatch(): Promise<void> {
	await autoWatchManager.init();
}

// Export for debugging
export function getAutoWatchStatus() {
	return autoWatchManager.getStatus();
}
