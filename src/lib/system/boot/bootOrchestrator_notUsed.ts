// src/lib/boot/bootOrchestrator.ts
import { createDebugLogger } from '$lib/system/logging/unified-logger';
import { i18nReady } from '$lib/features/languages/i18n';
import { initializeSettings } from '$lib/features/settings/settings-store';
import { loadCacheFromStorage } from '$lib/folderTree/properties/folder-stats-cache';
import { getDrives } from '$lib/shared/fs.wrapped';
import { perfMonitor } from '$lib/shared/performanceMonitor';

const log = createDebugLogger('Boot');
const SCOPE = 'app' as const;

export async function runCriticalBoot() {
	const t0 = performance.now();
	perfMonitor.mark('app-init');

	log.info(SCOPE, 'init', '[Critical] Starting critical boot sequence');

	// 1) i18n – critical
	perfMonitor.start('i18n-init');
	await i18nReady;
	perfMonitor.end('i18n-init');
	log.info(SCOPE, 'i18n', 'I18N READY');

	// 2) settings – critical
	perfMonitor.start('settings-init');
	await initializeSettings();
	perfMonitor.end('settings-init');
	log.info(SCOPE, 'settings', 'SETTINGS READY');

	const t1 = performance.now();
	perfMonitor.mark('app-ready');

	log.info(SCOPE, 'init', `[Critical] Boot complete in ${Math.round(t1 - t0)}ms`);
}

/**
 * Background tasks that should NOT block initial UI:
 *  - folder stats cache
 *  - drive discovery
 */
export async function runPostReadyBackgroundTasks() {
	log.debug(SCOPE, 'boot.background', '[Background] Starting background boot tasks');

	const tStart = performance.now();
	perfMonitor.start('background-init');

	const tasks: Promise<void>[] = [];

	tasks.push(
		(async () => {
			perfMonitor.start('background-cache-load');
			log.debug(SCOPE, 'cache', '[Background] Loading folder stats cache...');
			try {
				await loadCacheFromStorage();
				log.info(SCOPE, 'cache', 'FOLDER STATS CACHE LOADED');
			} catch (error) {
				log.warn(SCOPE, 'cache', 'Cache load failed', { error });
			} finally {
				perfMonitor.end('background-cache-load');
			}
		})()
	);

	tasks.push(
		(async () => {
			perfMonitor.start('background-drive-discovery');
			log.debug(SCOPE, 'boot', '[Background] Running drive discovery...');
			try {
				const drives = await getDrives();
				log.info(SCOPE, 'boot', `DRIVE DISCOVERY COMPLETE (${drives.length} drives)`);
			} catch (error) {
				log.warn(SCOPE, 'boot', 'Drive discovery failed', { error });
			} finally {
				perfMonitor.end('background-drive-discovery');
			}
		})()
	);

	await Promise.allSettled(tasks);

	const tEnd = performance.now();
	perfMonitor.end('background-init');
	log.info(
		SCOPE,
		'boot.background',
		`[Background] Boot tasks completed in ${Math.round(tEnd - tStart)}ms`
	);
}
