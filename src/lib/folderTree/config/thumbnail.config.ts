// Thumbnail Configuration - Phase 2 Implementation

import type { GridSize, GridSizeConfig, ThumbnailOptions } from '../thumbnail/thumbnail.types';

export const GRID_SIZE_CONFIG: Record<GridSize, GridSizeConfig> = {
	S: {
		thumbnailSize: 96,
		tileSize: '7rem',
		containerClass: 'gap-2'
	},
	M: {
		thumbnailSize: 160,
		tileSize: '10rem',
		containerClass: 'gap-3'
	},
	L: {
		thumbnailSize: 256,
		tileSize: '16rem',
		containerClass: 'gap-4'
	},
	XL: {
		thumbnailSize: 384,
		tileSize: '22rem',
		containerClass: 'gap-5'
	}
};

export const THUMBNAIL_DEFAULTS: Required<ThumbnailOptions> = {
	maxSide: 256,
	timeoutMs: 5000,
	signal: new AbortController().signal,
	maxBytes: 50 * 1024 * 1024 // 50MB default limit
};

export const CACHE_CONFIG = {
	maxEntries: 300, // Maximum cached thumbnails
	cleanupThreshold: 350, // Start cleanup at this many entries
	maxAge: 1000 * 60 * 30, // 30 minutes cache lifetime
	gcInterval: 1000 * 60 * 5 // Garbage collect every 5 minutes
} as const;

export const SUPPORTED_IMAGE_FORMATS = new Set([
	'png',
	'jpg',
	'jpeg',
	'gif',
	'webp',
	'bmp',
	'ico',
	'tiff',
	'tif',
	'pnm',
	'pbm',
	'pgm',
	'ppm',
	'tga',
	'dds',
	'hdr'
]);

export const SUPPORTED_VIDEO_FORMATS = new Set([
	'mp4',
	'm4v',
	'mov',
	'webm',
	'mkv',
	'avi',
	'wmv',
	'flv',
	'mpeg',
	'mpg'
]);

/**
 * Check if file extension is supported for thumbnail generation
 */
export function isSupportedFormat(filePath: string): boolean {
	const ext = filePath.split('.').pop()?.toLowerCase();
	if (!ext) return false;

	return SUPPORTED_IMAGE_FORMATS.has(ext) || SUPPORTED_VIDEO_FORMATS.has(ext);
}

/**
 * Check if file is an image format
 */
export function isImageFormat(filePath: string): boolean {
	const ext = filePath.split('.').pop()?.toLowerCase();
	if (!ext) return false;
	return SUPPORTED_IMAGE_FORMATS.has(ext);
}

/**
 * Check if file is a video format
 */
export function isVideoFormat(filePath: string): boolean {
	const ext = filePath.split('.').pop()?.toLowerCase();
	if (!ext) return false;
	return SUPPORTED_VIDEO_FORMATS.has(ext);
}

/**
 * Get thumbnail size configuration for grid size
 */
export function getThumbnailConfig(size: GridSize): GridSizeConfig {
	return GRID_SIZE_CONFIG[size];
}

/**
 * Generate cache key for thumbnail
 */
export function generateCacheKey(filePath: string, size: GridSize): string {
	return `${filePath}:${size}`;
}
