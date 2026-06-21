// Main IconService that orchestrates icon resolution
// Integrates with existing thumbnail system and provides unified API

import { getFileIcon, getFileIconFromPath } from './consolidatedIcons';
import { iconCache } from './iconCache';
import { userIconManager } from './userIcons';
import { thumbnails } from '$lib/stores/thumbnails.store';
import type { FileItem as MainFileItem } from '$lib/shared/core-types';
import type { FileItem as ViewFileItem } from '$lib/folderViews/view.types';

export interface IconOptions {
	size?: number;
	preferThumbnail?: boolean;
	useCustomIcons?: boolean;
	useOSIcons?: boolean;
}

export interface IconResult {
	url: string;
	type: 'thumbnail' | 'custom' | 'os' | 'builtin' | 'default';
	cached: boolean;
}

export class IconService {
	private initialized = false;

	/**
	 * Initialize the icon service
	 */
	async initialize(): Promise<void> {
		if (this.initialized) return;

		try {
			await userIconManager.initialize();
			this.initialized = true;
		} catch (error) {
			console.warn('Failed to initialize IconService:', error);
			this.initialized = true; // Continue with builtin icons only
		}
	}

	/**
	 * Get icon for a file item
	 */
	async getIcon(item: MainFileItem | ViewFileItem, options: IconOptions = {}): Promise<IconResult> {
		const {
			size = 32,
			preferThumbnail = true,
			useCustomIcons = true,
			useOSIcons = false // Disabled for now, will implement in Phase 2
		} = options;

		await this.initialize();

		const cacheKey = `${item.path}|${size}`;

		// 1. Check cache first
		const cached = await iconCache.get(cacheKey);
		if (cached) {
			return {
				url: cached.url,
				type: cached.type,
				cached: true
			};
		}

		// 2. Thumbnail (if available and preferred) - USE EXISTING SYSTEM
		if (preferThumbnail && item.kind === 'file') {
			try {
				const thumbnailSize = size <= 32 ? 'S' : size <= 64 ? 'M' : 'L';
				const thumbnailUrl = await iconCache.getThumbnailUrl(item.path, thumbnailSize);

				if (thumbnailUrl) {
					await iconCache.set(cacheKey, thumbnailUrl, 'thumbnail', size);
					return {
						url: thumbnailUrl,
						type: 'thumbnail',
						cached: false
					};
				}
			} catch (error) {
				// Fall through to next option
			}
		}

		// 3. User custom icons
		if (useCustomIcons) {
			try {
				let customIcon: string | null = null;

				if (item.kind === 'folder') {
					const folderName = item.path.split('/').pop() || item.path.split('\\').pop() || '';
					customIcon = await userIconManager.getCustomFolderIcon(folderName);
				} else {
					const ext = item.ext || '';
					customIcon = await userIconManager.getCustomIcon(ext);
				}

				if (customIcon) {
					await iconCache.set(cacheKey, customIcon, 'custom', size);
					return {
						url: customIcon,
						type: 'custom',
						cached: false
					};
				}
			} catch (error) {
				// Fall through to next option
			}
		}

		// 4. OS-associated icon (async, with fallback) - TO BE IMPLEMENTED IN PHASE 2
		if (useOSIcons) {
			try {
				const osIcon = await this.getOSIcon(item.path, size);
				if (osIcon) {
					await iconCache.set(cacheKey, osIcon, 'os', size);
					return {
						url: osIcon,
						type: 'os',
						cached: false
					};
				}
			} catch (error) {
				console.warn('Failed to get OS icon, falling back:', error);
			}
		}

		// 5. Built-in fallback (immediate) - USE CONSOLIDATED MAP
		const builtinIcon = getFileIcon(item);

		// Cache the builtin icon
		await iconCache.set(cacheKey, builtinIcon, 'builtin', size);

		return {
			url: builtinIcon,
			type: 'builtin',
			cached: false
		};
	}

	/**
	 * Get OS-native icon for a file
	 * Uses Windows Shell32, macOS UTType, or Linux MIME types
	 */
	private async getOSIcon(path: string, size: number): Promise<string | null> {
		try {
			const { invoke } = await import('$lib/tauri/ipc');
			const iconDataUri = await invoke<string>('get_os_icon', { pathOrExt: path, size });
			return iconDataUri;
		} catch (error) {
			// Silent fallback - only log in dev mode if needed
			if (import.meta.env.DEV && Math.random() < 0.01) {
				console.warn('[IconService] OS icon failed for:', path);
			}
			return null;
		}
	}

	/**
	 * Get icon for file path (when FileItem is not available)
	 */
	async getIconFromPath(
		path: string,
		isFolder: boolean = false,
		options: IconOptions = {}
	): Promise<IconResult> {
		const {
			size = 32,
			preferThumbnail = true,
			useCustomIcons = true,
			useOSIcons = false
		} = options;

		await this.initialize();

		const cacheKey = `${path}|${size}`;

		// 1. Check cache first
		const cached = await iconCache.get(cacheKey);
		if (cached) {
			return {
				url: cached.url,
				type: cached.type,
				cached: true
			};
		}

		// 2. Thumbnail (if available and preferred)
		if (preferThumbnail && !isFolder) {
			try {
				const thumbnailSize = size <= 32 ? 'S' : size <= 64 ? 'M' : 'L';
				const thumbnailUrl = await iconCache.getThumbnailUrl(path, thumbnailSize);

				if (thumbnailUrl) {
					await iconCache.set(cacheKey, thumbnailUrl, 'thumbnail', size);
					return {
						url: thumbnailUrl,
						type: 'thumbnail',
						cached: false
					};
				}
			} catch (error) {
				// Fall through to next option
			}
		}

		// 3. User custom icons
		if (useCustomIcons) {
			try {
				let customIcon: string | null = null;

				if (isFolder) {
					const folderName = path.split('/').pop() || path.split('\\').pop() || '';
					customIcon = await userIconManager.getCustomFolderIcon(folderName);
				} else {
					const ext = path.split('.').pop() || '';
					customIcon = await userIconManager.getCustomIcon(ext);
				}

				if (customIcon) {
					await iconCache.set(cacheKey, customIcon, 'custom', size);
					return {
						url: customIcon,
						type: 'custom',
						cached: false
					};
				}
			} catch (error) {
				// Fall through to next option
			}
		}

		// 4. OS-native icons (if enabled)
		if (useOSIcons) {
			try {
				// OS icons are size-independent, so check cache with normalized key
				const osIconSize = size <= 24 ? 16 : 32; // Windows returns 16x16 or 32x32
				const osCacheKey = `${path}|os|${osIconSize}`;

				const osCached = await iconCache.get(osCacheKey);
				if (osCached && osCached.type === 'os') {
					return {
						url: osCached.url,
						type: 'os',
						cached: true
					};
				}

				const osIcon = await this.getOSIcon(path, osIconSize);
				if (osIcon) {
					await iconCache.set(osCacheKey, osIcon, 'os', osIconSize);
					return {
						url: osIcon,
						type: 'os',
						cached: false
					};
				}
			} catch (error) {
				console.warn('Failed to get OS icon from path, falling back:', error);
			}
		}

		// 5. Built-in fallback
		const builtinIcon = getFileIconFromPath(path, isFolder);

		await iconCache.set(cacheKey, builtinIcon, 'builtin', size);

		return {
			url: builtinIcon,
			type: 'builtin',
			cached: false
		};
	}

	/**
	 * Preload icons for multiple items (for performance)
	 */
	async preloadIcons(
		items: (MainFileItem | ViewFileItem)[],
		options: IconOptions = {}
	): Promise<void> {
		const promises = items.map((item) => this.getIcon(item, options));
		await Promise.allSettled(promises);
	}

	/**
	 * Clear icon cache
	 */
	async clearCache(): Promise<void> {
		iconCache.clear();
	}

	/**
	 * Get cache statistics
	 */
	async getCacheStats(): Promise<{
		size: number;
		maxSize: number;
		entries: Array<{ key: string; type: string; age: number }>;
	}> {
		return iconCache.getStats();
	}

	/**
	 * Check if thumbnail is available for path
	 */
	async hasThumbnail(path: string, size: 'S' | 'M' | 'L' = 'M'): Promise<boolean> {
		return iconCache.hasThumbnail(path, size);
	}
}

// Global icon service instance
export const iconService = new IconService();
