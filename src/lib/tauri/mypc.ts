// src/lib/tauri/mypc.ts
/**
 * MyPC Panel Tauri Integration
 * Handles drive enumeration and known folder resolution
 */

import type { MyPCItem } from '$lib/shared/core-types';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export interface DriveInfo {
	label: string;
	path: string;
}

/**
 * Get list of system drives from Tauri backend
 * Includes 10-second watchdog to notify user if Windows is slow
 */
export async function getDrives(): Promise<MyPCItem[]> {
	try {
		// Dynamic import to avoid SSR issues
		const { invoke } = await import('@tauri-apps/api/core');

		let watchdogFired = false;

		// Start 10-second watchdog timer
		const watchdog = setTimeout(async () => {
			watchdogFired = true;
			console.log('[MyPC] 🐕 Watchdog: get_drives taking longer than 10 seconds');

			// Show non-blocking info toast
			try {
				const { toast } = await import('$lib/shared/toast');
				toast.info(
					'Windows is still preparing drives… this delay is from Windows, not FilesUP',
					8000
				);
			} catch (err) {
				console.warn('[MyPC] Could not show watchdog toast:', err);
			}
		}, 10000);

		// Call get_drives (can take 14+ seconds on Windows)
		const drives = await invoke<DriveInfo[]>('list_roots');

		// Clear watchdog if call completed
		clearTimeout(watchdog);

		if (watchdogFired) {
			console.log('[MyPC] 🐕 Watchdog: get_drives completed after delay');
		}

		return drives.map((drive, index) => ({
			id: `drive-${index}`,
			label: drive.label,
			path: drive.path,
			kind: 'drive' as const,
			icon: 'drive'
		}));
	} catch (error) {
		console.error('[MyPC] Failed to get drives:', error);

		// Return mock drives for development/web mode
		return getMockDrives();
	}
}

/**
 * Resolve known folder tokens like %DESKTOP%, %DOCUMENTS%, etc.
 */
export async function resolveKnownFolder(token: string): Promise<string | null> {
	try {
		// Dynamic import to avoid SSR issues
		const { invoke } = await import('@tauri-apps/api/core');

		return await invoke<string | null>('expand_known_folder', { token });
	} catch (error) {
		console.error(`[MyPC] Failed to resolve ${token}:`, error);

		// Return mock paths for development/web mode
		return getMockKnownFolder(token);
	}
}

/**
 * Hydrate pinned items by resolving their known folder tokens
 * Handles missing folders gracefully without crashing
 */
export async function hydratePinnedPaths(items: MyPCItem[]): Promise<void> {
	console.log('[MyPC] Hydrating pinned folder paths...');

	const results = await Promise.allSettled(
		items.map(async (item) => {
			if (item.path?.startsWith('%')) {
				try {
					const resolved = await resolveKnownFolder(item.path);
					if (resolved) {
						console.log(`[MyPC] Resolved ${item.path} -> ${resolved}`);
						item.path = resolved;
						return { success: true, item, resolved };
					} else {
						console.warn(`[MyPC] Failed to resolve ${item.path} (folder may not exist)`);
						// Keep original token path for reference
						return { success: false, item, error: 'Resolution failed' };
					}
				} catch (error) {
					console.warn(`[MyPC] Error resolving ${item.path}:`, error);
					return { success: false, item, error: String(error) };
				}
			}
			return { success: true, item, resolved: item.path };
		})
	);

	// Log summary of hydration results
	const successful = results.filter((r) => r.status === 'fulfilled' && r.value.success).length;
	const failed = results.filter((r) => r.status === 'rejected' || !r.value.success).length;

	console.log(`[MyPC] Hydration complete: ${successful} successful, ${failed} failed`);

	// Mark items with resolution failures for potential UI indication
	results.forEach((result, index) => {
		if (result.status === 'fulfilled' && !result.value.success) {
			// Add metadata to indicate resolution failure
			items[index]._resolutionFailed = true;
			items[index]._originalPath = items[index].path ?? undefined;
		}
	});
}

/**
 * Check if we're running in Tauri context
 */
export async function isTauriAvailable(): Promise<boolean> {
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		return typeof invoke === 'function';
	} catch {
		return false;
	}
}

/**
 * Mock drives for development/web mode
 */
function getMockDrives(): MyPCItem[] {
	// Detect likely OS for better mocks
	const platform = navigator.platform.toLowerCase();

	if (platform.includes('win')) {
		return [
			{ id: 'drive-c', label: 'C:\\', path: 'C:\\', kind: 'drive', icon: 'drive' },
			{ id: 'drive-d', label: 'D:\\', path: 'D:\\', kind: 'drive', icon: 'drive' }
		];
	} else if (platform.includes('mac')) {
		return [
			{ id: 'drive-root', label: 'Macintosh HD', path: '/', kind: 'drive', icon: 'drive' },
			{ id: 'drive-home', label: 'Home', path: '/Users', kind: 'drive', icon: 'drive' }
		];
	} else {
		return [
			{ id: 'drive-root', label: 'Root', path: '/', kind: 'drive', icon: 'drive' },
			{ id: 'drive-home', label: 'Home', path: '/home', kind: 'drive', icon: 'drive' }
		];
	}
}

/**
 * Mock known folder resolution for development/web mode
 */
function getMockKnownFolder(token: string): string | null {
	const platform = navigator.platform.toLowerCase();
	const isWindows = platform.includes('win');
	const isMac = platform.includes('mac');

	if (isWindows) {
		switch (token) {
			case '%DESKTOP%':
				return 'C:\\Users\\User\\Desktop';
			case '%DOCUMENTS%':
				return 'C:\\Users\\User\\Documents';
			case '%DOWNLOADS%':
				return 'C:\\Users\\User\\Downloads';
			case '%MUSIC%':
				return 'C:\\Users\\User\\Music';
			case '%PICTURES%':
				return 'C:\\Users\\User\\Pictures';
			case '%VIDEOS%':
				return 'C:\\Users\\User\\Videos';
			default:
				return null;
		}
	} else if (isMac) {
		switch (token) {
			case '%DESKTOP%':
				return '/Users/User/Desktop';
			case '%DOCUMENTS%':
				return '/Users/User/Documents';
			case '%DOWNLOADS%':
				return '/Users/User/Downloads';
			case '%MUSIC%':
				return '/Users/User/Music';
			case '%PICTURES%':
				return '/Users/User/Pictures';
			case '%VIDEOS%':
				return '/Users/User/Movies';
			default:
				return null;
		}
	} else {
		switch (token) {
			case '%DESKTOP%':
				return '/home/user/Desktop';
			case '%DOCUMENTS%':
				return '/home/user/Documents';
			case '%DOWNLOADS%':
				return '/home/user/Downloads';
			case '%MUSIC%':
				return '/home/user/Music';
			case '%PICTURES%':
				return '/home/user/Pictures';
			case '%VIDEOS%':
				return '/home/user/Videos';
			default:
				return null;
		}
	}
}

/**
 * Get special folders based on platform
 */
export async function getSpecialFolders(): Promise<MyPCItem[]> {
	const isAvailable = await isTauriAvailable();

	if (!isAvailable) {
		// Return mock special folders for web mode
		return [
			{ id: 'special-temp', label: 'Temp', path: '/tmp', kind: 'special', icon: 'temp' },
			{ id: 'special-trash', label: 'Trash', path: '/.Trash', kind: 'special', icon: 'trash' }
		];
	}

	try {
		// TODO: Implement special folders in Tauri backend
		// For now, return empty array
		return [];
	} catch (error) {
		console.error('[MyPC] Failed to get special folders:', error);
		return [];
	}
}

/**
 * Validate that a path exists and is accessible
 */
export async function validatePath(path: string): Promise<boolean> {
	try {
		// Use existing file system command to check if path exists
		await safeInvoke<any>('list_dir', { path }, () => null, new CancelToken());
		return true;
	} catch (error) {
		console.warn(`[MyPC] Path validation failed for ${path}:`, error);
		return false;
	}
}
