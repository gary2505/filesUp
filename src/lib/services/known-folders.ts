/**
 * Cross-platform known folder resolution with graceful error handling
 * Handles cold start scenarios and missing special folders
 */

import type { MyPCItem } from '$lib/shared/core-types';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export interface KnownFolder {
	id: string;
	label: string;
	placeholder: string; // %DESKTOP%, %DOCUMENTS%, etc.
	fallbackPath?: string;
	icon?: string;
}

// Known folder definitions by platform
const KNOWN_FOLDERS: Record<string, KnownFolder[]> = {
	windows: [
		{
			id: 'desktop',
			label: 'Desktop',
			placeholder: '%DESKTOP%',
			fallbackPath: 'C:\\Users\\%USERNAME%\\Desktop',
			icon: 'desktop'
		},
		{
			id: 'documents',
			label: 'Documents',
			placeholder: '%DOCUMENTS%',
			fallbackPath: 'C:\\Users\\%USERNAME%\\Documents',
			icon: 'documents'
		},
		{
			id: 'downloads',
			label: 'Downloads',
			placeholder: '%DOWNLOADS%',
			fallbackPath: 'C:\\Users\\%USERNAME%\\Downloads',
			icon: 'downloads'
		},
		{
			id: 'music',
			label: 'Music',
			placeholder: '%MUSIC%',
			fallbackPath: 'C:\\Users\\%USERNAME%\\Music',
			icon: 'music'
		},
		{
			id: 'pictures',
			label: 'Pictures',
			placeholder: '%PICTURES%',
			fallbackPath: 'C:\\Users\\%USERNAME%\\Pictures',
			icon: 'pictures'
		},
		{
			id: 'videos',
			label: 'Videos',
			placeholder: '%VIDEOS%',
			fallbackPath: 'C:\\Users\\%USERNAME%\\Videos',
			icon: 'videos'
		}
	],
	macos: [
		{
			id: 'desktop',
			label: 'Desktop',
			placeholder: '%DESKTOP%',
			fallbackPath: '~/Desktop',
			icon: 'desktop'
		},
		{
			id: 'documents',
			label: 'Documents',
			placeholder: '%DOCUMENTS%',
			fallbackPath: '~/Documents',
			icon: 'documents'
		},
		{
			id: 'downloads',
			label: 'Downloads',
			placeholder: '%DOWNLOADS%',
			fallbackPath: '~/Downloads',
			icon: 'downloads'
		},
		{ id: 'music', label: 'Music', placeholder: '%MUSIC%', fallbackPath: '~/Music', icon: 'music' },
		{
			id: 'pictures',
			label: 'Pictures',
			placeholder: '%PICTURES%',
			fallbackPath: '~/Pictures',
			icon: 'pictures'
		},
		{
			id: 'videos',
			label: 'Movies',
			placeholder: '%VIDEOS%',
			fallbackPath: '~/Movies',
			icon: 'videos'
		}
	],
	linux: [
		{
			id: 'desktop',
			label: 'Desktop',
			placeholder: '%DESKTOP%',
			fallbackPath: '~/Desktop',
			icon: 'desktop'
		},
		{
			id: 'documents',
			label: 'Documents',
			placeholder: '%DOCUMENTS%',
			fallbackPath: '~/Documents',
			icon: 'documents'
		},
		{
			id: 'downloads',
			label: 'Downloads',
			placeholder: '%DOWNLOADS%',
			fallbackPath: '~/Downloads',
			icon: 'downloads'
		},
		{ id: 'music', label: 'Music', placeholder: '%MUSIC%', fallbackPath: '~/Music', icon: 'music' },
		{
			id: 'pictures',
			label: 'Pictures',
			placeholder: '%PICTURES%',
			fallbackPath: '~/Pictures',
			icon: 'pictures'
		},
		{
			id: 'videos',
			label: 'Videos',
			placeholder: '%VIDEOS%',
			fallbackPath: '~/Videos',
			icon: 'videos'
		}
	]
};

export interface ResolutionResult {
	path: string | null;
	accessible: boolean;
	resolutionFailed: boolean;
	originalPlaceholder: string;
	lastValidated: number;
}

// Resolution cache to avoid repeated expensive operations
const resolutionCache = new Map<string, ResolutionResult>();
const CACHE_TTL = 30 * 1000; // 30 seconds

export async function resolveKnownFolder(placeholder: string): Promise<ResolutionResult> {
	// Check cache first
	const cached = resolutionCache.get(placeholder);
	if (cached && Date.now() - cached.lastValidated < CACHE_TTL) {
		return cached;
	}

	const result: ResolutionResult = {
		path: null,
		accessible: false,
		resolutionFailed: false,
		originalPlaceholder: placeholder,
		lastValidated: Date.now()
	};

	try {
		// Try Tauri backend resolution first
		if (typeof window !== 'undefined' && 'invoke' in window) {
			try {
				const resolvedPath = await safeInvoke<string>(
					'expand_known_folder',
					{ placeholder },
					() => placeholder,
					new CancelToken()
				);
				if (resolvedPath && resolvedPath !== placeholder) {
					result.path = resolvedPath;
					result.accessible = await checkPathAccessibility(resolvedPath);

					// Cache successful resolution
					resolutionCache.set(placeholder, result);
					return result;
				}
			} catch (tauriError) {
				console.warn(`[KnownFolder] Tauri resolution failed for ${placeholder}:`, tauriError);
				result.resolutionFailed = true;
			}
		}

		// Fallback resolution for development/browser environment
		const fallbackPath = getFallbackPath(placeholder);
		if (fallbackPath) {
			result.path = fallbackPath;
			result.accessible = await checkPathAccessibility(fallbackPath);
		} else {
			result.resolutionFailed = true;
		}
	} catch (error) {
		console.error(`[KnownFolder] Resolution failed for ${placeholder}:`, error);
		result.resolutionFailed = true;
	}

	// Cache result (including failures)
	resolutionCache.set(placeholder, result);
	return result;
}

function getFallbackPath(placeholder: string): string | null {
	const platform = detectPlatform();
	const folders = KNOWN_FOLDERS[platform] || KNOWN_FOLDERS.windows;

	const folder = folders.find((f) => f.placeholder === placeholder);
	if (!folder) return null;

	// Basic placeholder expansion for fallback
	let path = folder.fallbackPath || '';

	if (platform === 'windows') {
		// Expand %USERNAME%
		path = path.replace('%USERNAME%', 'User'); // Generic fallback
	} else {
		// Expand ~ for Unix-like systems
		path = path.replace('~', '/home/user'); // Generic fallback
	}

	return path;
}

async function checkPathAccessibility(path: string): Promise<boolean> {
	try {
		// In Tauri environment, we could use fs operations to check
		if (typeof window !== 'undefined' && 'invoke' in window) {
			try {
				// Try to read the directory to check accessibility
				await safeInvoke<any>('list_dir', { path }, () => null, new CancelToken());
				return true;
			} catch {
				return false;
			}
		}

		// In browser environment, assume accessible for fallback paths
		return path.length > 0;
	} catch (error) {
		console.warn(`[KnownFolder] Accessibility check failed for ${path}:`, error);
		return false;
	}
}

function detectPlatform(): string {
	if (typeof window === 'undefined') return 'linux';

	const platform = navigator.platform.toLowerCase();

	if (platform.includes('win')) {
		return 'windows';
	} else if (platform.includes('mac')) {
		return 'macos';
	} else {
		return 'linux';
	}
}

export async function resolveAllKnownFolders(
	placeholders: string[]
): Promise<Map<string, ResolutionResult>> {
	const results = new Map<string, ResolutionResult>();

	// Resolve all placeholders in parallel
	const resolutionPromises = placeholders.map(async (placeholder) => {
		const result = await resolveKnownFolder(placeholder);
		results.set(placeholder, result);
	});

	await Promise.allSettled(resolutionPromises);
	return results;
}

export async function validatePinnedItems(items: MyPCItem[]): Promise<MyPCItem[]> {
	const validatedItems: MyPCItem[] = [];

	for (const item of items) {
		if (!item.path || !item.path.startsWith('%')) {
			// Regular path, assume valid
			validatedItems.push(item);
			continue;
		}

		// Resolve known folder
		const resolution = await resolveKnownFolder(item.path);

		const updatedItem: MyPCItem = {
			...item,
			path: resolution.path,
			_resolutionFailed: resolution.resolutionFailed,
			_originalPath: item.path,
			_lastValidated: resolution.lastValidated,
			_accessible: resolution.accessible
		};

		// Include item even if resolution failed (with visual indication)
		validatedItems.push(updatedItem);
	}

	return validatedItems;
}

// Utility function to get platform-specific known folders
export function getKnownFoldersForPlatform(): KnownFolder[] {
	const platform = detectPlatform();
	return KNOWN_FOLDERS[platform] || KNOWN_FOLDERS.windows;
}

// Clear resolution cache (useful for testing or manual refresh)
export function clearResolutionCache(): void {
	resolutionCache.clear();
}

// Batch resolution for initial cold start
export async function coldStartResolution(): Promise<{
	pinned: MyPCItem[];
	failed: string[];
	warnings: string[];
}> {
	console.log('[KnownFolder] Starting cold start resolution...');

	const startTime = Date.now();
	const knownFolders = getKnownFoldersForPlatform();
	const placeholders = knownFolders.map((f) => f.placeholder);

	// Resolve all known folders
	const resolutions = await resolveAllKnownFolders(placeholders);

	const pinned: MyPCItem[] = [];
	const failed: string[] = [];
	const warnings: string[] = [];

	// Process results
	for (const folder of knownFolders) {
		const resolution = resolutions.get(folder.placeholder);

		if (!resolution) {
			failed.push(folder.placeholder);
			continue;
		}

		const item: MyPCItem = {
			id: `pin-${folder.id}`,
			label: folder.label,
			path: resolution.path,
			kind: 'pinned',
			removable: false,
			icon: folder.icon,
			_resolutionFailed: resolution.resolutionFailed,
			_originalPath: folder.placeholder,
			_lastValidated: resolution.lastValidated,
			_accessible: resolution.accessible
		};

		pinned.push(item);

		if (resolution.resolutionFailed) {
			failed.push(folder.placeholder);
		} else if (!resolution.accessible) {
			warnings.push(`${folder.label} exists but may not be accessible`);
		}
	}

	const duration = Date.now() - startTime;
	console.log(
		`[KnownFolder] Cold start completed in ${duration}ms. Success: ${pinned.length - failed.length}, Failed: ${failed.length}, Warnings: ${warnings.length}`
	);

	return { pinned, failed, warnings };
}
