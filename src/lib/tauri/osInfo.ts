/**
 * lib/tauri/osInfo.ts - OS Information Utility (Standalone Implementation)
 *
 * Used by: [not used] - functionality replaced by lib/stores/platform.ts
 * Purpose: Standalone OS information fetching and caching utility for Tauri applications
 * Trigger: Manual initialization via initOSInfo() call, platform detection helpers
 * Event Flow:
 *   1. initOSInfo() - Fetches OS information from Rust backend via Tauri IPC
 *   2. Caches result in _osInfoCache for subsequent synchronous access
 *   3. Provides type-safe platform detection helpers (isWindows/Mac/Linux)
 *   4. getOSInfo() returns cached data without additional backend calls
 *   5. Supports cache management (update/clear) for testing scenarios
 *
 * Architecture: Simple caching layer with synchronous getters after async initialization
 * Note: This standalone implementation is currently unused in favor of the integrated
 * platform store system (lib/stores/platform.ts) which provides reactive stores
 * and is used by main.ts during app initialization
 *
 * Status: Legacy/Alternative implementation - consider removing if not needed
 */

import { isTauriContext } from '$lib/shared/platform';
import type { OSInfo } from '$lib/stores/platform-store';

// Cache for OS information
let _osInfoCache: OSInfo | null = null;

/**
 * Initialize OS information from Tauri backend
 * Blocks until OS info is fetched from Rust
 * Should be called once during app startup
 */
export async function initOSInfo(): Promise<OSInfo | null> {
	if (_osInfoCache) {
		console.log('[OSInfo] Using cached OS info:', _osInfoCache);
		return _osInfoCache;
	}

	if (!isTauriContext()) {
		console.log('[OSInfo] Not in Tauri context, OS info unavailable');
		return null;
	}

	try {
		console.log('[OSInfo] Fetching OS info from Tauri backend...');
		const { invoke } = await import('@tauri-apps/api/core');

		const osInfo = await invoke<OSInfo>('get_os_info');
		console.log('[OSInfo] OS info fetched successfully:', osInfo);

		_osInfoCache = osInfo;
		return osInfo;
	} catch (error) {
		console.error('[OSInfo] Failed to fetch OS info:', error);
		return null;
	}
}

/**
 * Get cached OS information (synchronous)
 * Returns null if not initialized or not in Tauri context
 */
export function getOSInfo(): OSInfo | null {
	return _osInfoCache;
}

/**
 * Type-safe helper to check if running on Windows
 */
export function isWindows(): boolean {
	return _osInfoCache?.os === 'windows' || false;
}

/**
 * Type-safe helper to check if running on macOS
 */
export function isMac(): boolean {
	return _osInfoCache?.os === 'macos' || false;
}

/**
 * Type-safe helper to check if running on Linux
 */
export function isLinux(): boolean {
	return _osInfoCache?.os === 'linux' || false;
}

/**
 * Update the OS info cache (for manual updates)
 */
export function updateOSInfoCache(osInfo: OSInfo): void {
	console.log('[OSInfo] Updating OS info cache:', osInfo);
	_osInfoCache = osInfo;
}

/**
 * Clear the OS info cache (for testing)
 */
export function clearOSInfoCache(): void {
	console.log('[OSInfo] Clearing OS info cache');
	_osInfoCache = null;
}
