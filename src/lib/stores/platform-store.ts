import { writable } from 'svelte/store';
import { isTauriContext } from '$lib/shared/platform';

// Types for OS information (matching Rust backend)
export interface OSInfo {
	os: string; // "windows", "macos", "linux"
	arch: string; // "x86", "x86_64", "arm", "aarch64"
	family: string; // "unix", "windows"
}

// Global Tauri detection - will be updated during initialization
let _globalIsTauri = false;

/**
 * Global constant for Tauri context detection
 * This is a boolean that gets set during app initialization
 * Safe to use anywhere after platform initialization
 */
export let globalIsTauri = false;

// Cached OS information
let _osInfoCache: OSInfo | null = null;
let _osInfoInitialized = false;

// Reactive stores for UI components
export const osInfoStore = writable<OSInfo | null>(null);
export const isWindowsStore = writable<boolean>(false);
export const isMacStore = writable<boolean>(false);
export const isLinuxStore = writable<boolean>(false);

//Tauri store
export const isTauriStore = writable<boolean>(false);

/**
 * Initialize platform detection (Tauri context)
 * Should be called first during app startup
 */
export async function initializePlatform(): Promise<void> {
	try {
		// Use the existing detection logic
		const isTauri = isTauriContext();

		// Update global constant
		globalIsTauri = isTauri;

		// Update reactive store
		isTauriStore.set(isTauri);

		// Silent - platform detection (startup noise)
	} catch (error) {
		console.error('[Platform] Platform detection failed:', error);
		globalIsTauri = false;
		isTauriStore.set(false);
	}
}

/**
 * Initialize OS information from Tauri backend
 * Should be called after platform initialization
 */
export async function initializeOSInfo(): Promise<void> {
	if (_osInfoInitialized) {
		return;
	}

	if (!globalIsTauri) {
		_osInfoInitialized = true;
		return;
	}

	try {
		const { invoke } = await import('@tauri-apps/api/core');

		const osInfo = await invoke<OSInfo>('get_os_info');

		// Cache the result
		_osInfoCache = osInfo;
		_osInfoInitialized = true;

		// Update reactive stores
		osInfoStore.set(osInfo);
		isWindowsStore.set(osInfo.os === 'windows');
		isMacStore.set(osInfo.os === 'macos');
		isLinuxStore.set(osInfo.os === 'linux');

		// Silent - OS detection (startup noise)
	} catch (error) {
		console.error('[Platform] Failed to get OS info:', error);
		_osInfoInitialized = true; // Mark as initialized even on failure
	}
}

/**
 * Get cached OS information (synchronous)
 * Returns null if not initialized or not in Tauri context
 */
export function globalOSInfo(): OSInfo | null {
	return _osInfoCache;
}

/**
 * Check if running on Windows (synchronous)
 * Safe to use anywhere after initialization
 */
export function globalIsWindows(): boolean {
	return _osInfoCache?.os === 'windows' || false;
}

/**
 * Check if running on macOS (synchronous)
 * Safe to use anywhere after initialization
 */
export function globalIsMac(): boolean {
	return _osInfoCache?.os === 'macos' || false;
}

/**
 * Check if running on Linux (synchronous)
 * Safe to use anywhere after initialization
 */
export function globalIsLinux(): boolean {
	return _osInfoCache?.os === 'linux' || false;
}

/**
 * Update OS info cache (for manual updates)
 * Used internally by initialization process
 */
export function updateOSInfo(osInfo: OSInfo): void {
	console.log('[Platform] Updating OS info cache:', osInfo);
	_osInfoCache = osInfo;
	_osInfoInitialized = true;

	// Update reactive stores
	osInfoStore.set(osInfo);
	isWindowsStore.set(osInfo.os === 'windows');
	isMacStore.set(osInfo.os === 'macos');
	isLinuxStore.set(osInfo.os === 'linux');
}

/**
 * Reset OS detection cache (for testing)
 */
export function resetOSDetection(): void {
	console.log('[Platform] Resetting OS detection cache');
	_osInfoCache = null;
	_osInfoInitialized = false;

	// Reset reactive stores
	osInfoStore.set(null);
	isWindowsStore.set(false);
	isMacStore.set(false);
	isLinuxStore.set(false);
}

/**
 * Check if OS info has been initialized
 */
export function isOSInfoInitialized(): boolean {
	return _osInfoInitialized;
}
