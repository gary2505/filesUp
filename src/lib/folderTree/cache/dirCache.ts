/**
 * This is dirCache.ts
 * Used by: $lib/services/fsWatcher.ts, $lib/P2/parts/deleteWorkflow.ts, $lib/folderTree/parts/loadFolderContents.ts
 * Purpose: Singleton LRU cache for directory contents with configurable TTL and max size based on performance settings
 * Trigger: Directory read operations cache results; settings changes update cache configuration
 * Event Flow: Read dir → check cache → return if valid → else fetch → cache result → TTL/LRU eviction → settings update → reconfigure cache limits
 * Functions: dirCache.updateConfig(maxFolders, ttlMs) - configures cache size and TTL from settings
 */

// src/lib/cache/dirCache.ts
// Global directory cache instance
import { DirectoryCache } from './DirectoryCache';
import { performanceSettings } from '$lib/features/settings/store-settings-type';

// Export singleton instance (will be configured from settings)
export const dirCache = new DirectoryCache<any[]>(
	50, // maxSize: 50 folders (LRU)
	30000 // ttlMs: 30 seconds
);

// Subscribe to performance settings changes and update cache config
if (typeof window !== 'undefined') {
	performanceSettings.subscribe((settings) => {
		if (settings.cache.enabled) {
			dirCache.updateConfig(settings.cache.maxFolders, settings.cache.ttlSeconds * 1000);
		}
	});
}

// Export class for type usage
export { DirectoryCache };
