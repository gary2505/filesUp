/*
 * ====================================================================
 * src/main.ts - Application bootstrap
 * ====================================================================
 * USED BY: Browser / Tauri runtime (entry script)
 * PURPOSE: Install runtime hooks, debug systems, platform detection, and global error handling.
 * TRIGGER: Executed as module side-effect when the app is loaded (Vite entry).
 * EVENT FLOW:
 *  1. Install event registry and console hooks
 *  2. Initialize debug systems and lifecycle guards
 *  3. Detect Tauri context (async) and initialize platform/OS info if present
 *  4. Install global error handlers and HMR dev helpers
 * FUNCTIONS: (side-effectful module; runs on import, no exports)
 * ====================================================================
 */

// 🔍 SEARCH: "main.ts epoch" - capture frontend script execution start
const MAIN_TS_EPOCH = Date.now();
console.log(`[main.ts] EPOCH=${MAIN_TS_EPOCH} - Frontend script starting`);

// 🔍 SEARCH: "main.ts guard" - prevent double init on HMR full-reload
if ((globalThis as any).__filesup_main_initialized) {
	console.log('[main.ts] Already initialized, skipping re-execution');
} else {
	(globalThis as any).__filesup_main_initialized = true;

	// Clear llog.md on each fresh frontend load so logs don't interleave sessions
	import('@tauri-apps/api/core').then(({ invoke }) => {
		invoke('clear_debug_log').catch(() => {});
	});
}

import './app.css';

// ⚡ PERF: Defer heavy imports - run async after critical path
Promise.resolve().then(async () => {
	const t0 = Date.now();
	const { installGlobalSafetyNet } = await import('$lib/system/boot/safety-net');
	installGlobalSafetyNet();
	console.log(`[main.ts] Safety net installed async (${Date.now() - t0}ms)`);

	const t1 = Date.now();
	const { performanceGuard } = await import('$lib/system/boot/performance-guard');
	performanceGuard.start();
	console.log(`[main.ts] Performance guard started async (${Date.now() - t1}ms)`);

	const t2 = Date.now();
	const { installMemoryGuard } = await import('$lib/system/ux-controller/memory-guard');
	installMemoryGuard();
	console.log(`[main.ts] Memory guard installed async (${Date.now() - t2}ms)`);
});

// 🔇 Wire performance guard to quiet UI events (deferred)
Promise.resolve().then(async () => {
	const { performanceGuard } = await import('$lib/system/boot/performance-guard');
	window.addEventListener('fu:quiet:start', () => {
		performanceGuard.suspend();
	});
	window.addEventListener('fu:quiet:end', () => {
		const tResume = performance.now();
		performanceGuard.resume();

		if (import.meta.env.DEV) {
			console.debug(`🔇 [main.ts] PerformanceGuard resumed, checking for post-sort work...`);
		}

		// Check if event loop is flooded AFTER resume
		Promise.resolve().then(() => {
			const gap = performance.now() - tResume;
			if (gap > 10) {
				console.debug(
					`🔇 [main.ts] POST-RESUME microtask-gap: ${gap.toFixed(2)}ms - event loop flooded!`
				);
			}
		});
	});
});

// Install event registry early to catch legacy addEventListener calls automatically
import { installEventRegistryDevDefaults } from '$lib/shared/eventRegistry';

// appSettings store now directly wires to logService (no bridge needed)
import { appSettings } from '$lib/features/settings/settings-store';
installEventRegistryDevDefaults();

// Load console hook early to capture logs - explicit installer to prevent duplicates
import { installConsoleHook } from '$lib/shared/console-hook';
installConsoleHook();

// Load console commands for noise control - explicit installer
import { installConsoleCommands } from '$lib/shared/console-commands';
installConsoleCommands();

// 🔍 Initialize comprehensive debug system
import '$lib/system';

// Initialize global lifecycle safety system
import { setupLifecycleTokenHooks } from '$lib/shared/lifecycleToken';
setupLifecycleTokenHooks();

// Detect if running in Tauri desktop app or web
import { isTauriContextAsync, setTauriDetectionResult } from '$lib/shared/platform';
import { initializePlatform, initializeOSInfo, globalIsTauri } from '$lib/stores/platform-store';
import { createDebugLogger } from '$lib/system/logging/unified-logger';

const log = createDebugLogger('Main');
const SCOPE = 'app' as const;

// For Tauri v2, also try async detection to get the definitive answer
(async () => {
	try {
		const definitiveResult = await isTauriContextAsync();

		// Update the cache with the definitive result
		setTauriDetectionResult(definitiveResult);

		if (definitiveResult) {
			// Initialize platform detection and OS info
			try {
				await initializePlatform();
				await initializeOSInfo();

				const { invoke } = await import('@tauri-apps/api/core');
				// Only log if startup is slow (>2s)
				const elapsed = performance.now();
				if (elapsed > 2000) {
					log.info(SCOPE, 'init', '✓ tauri');
				}
			} catch (error) {
				log.warn(SCOPE, 'init', 'Tauri initialization error', { error });
			}
		}
	} catch (e) {
		log.debug(SCOPE, 'init', 'Async detection failed - this is NOT a Tauri app');
		log.debug(SCOPE, 'init', 'Final determination: Web (browser) mode.');
		setTauriDetectionResult(false);
	}
})();

log.debug(SCOPE, 'init', 'Console hook loaded');

// Debug DaisyUI theme availability (only in debug mode)
setTimeout(() => {
	log.debug(SCOPE, 'theme', 'Checking DaisyUI theme availability');
	// 🔍 SEARCH: "main theme probe restore"
	// CRITICAL for next agent:
	// 1) This block must NEVER force a fixed theme after probing
	// 2) Always restore the original data-theme so persisted user choice survives reload
	// 3) Keep this debug probe side-effect-free for runtime UX

	// Test different themes to see if CSS variables change
	const testThemes = ['light', 'dark', 'valentine'];
	const htmlEl = document.documentElement;
	const originalTheme = htmlEl.getAttribute('data-theme') || 'light';

	testThemes.forEach((theme) => {
		htmlEl.setAttribute('data-theme', theme);
		// Force style recalculation
		htmlEl.offsetHeight;
		const style = getComputedStyle(htmlEl);
		const primary = style.getPropertyValue('--primary').trim();
		const base100 = style.getPropertyValue('--base-100').trim();
		log.debug(
			SCOPE,
			'init',
			`Theme '${theme}' - primary: ${primary || 'NONE'}, base-100: ${base100 || 'NONE'}`
		);
	});

	// Restore the original theme (do not override persisted user choice)
	htmlEl.setAttribute('data-theme', originalTheme);
	log.debug(SCOPE, 'init', `DaisyUI theme check complete, restored theme: ${originalTheme}`);
}, 1000);

log.debug(SCOPE, 'init', 'Main.ts initialization complete.');

// 🛡️ Enhanced error handling for critical failures
if (typeof window !== 'undefined') {
	// Handle module loading errors gracefully
	window.addEventListener('unhandledrejection', (event) => {
		const message = event.reason?.message || String(event.reason);

		// Network/module loading errors during HMR
		if (
			message.includes('Failed to fetch') ||
			message.includes('ERR_NETWORK_CHANGED') ||
			message.includes('dynamically imported module')
		) {
			log.error(SCOPE, 'init', 'Critical module loading error', { message });

			// Show user-friendly error instead of white screen
			const errorDiv = document.getElementById('error-fallback');
			if (errorDiv && !errorDiv.classList.contains('show')) {
				const loadingDiv = document.getElementById('loading-fallback');
				if (loadingDiv) loadingDiv.style.display = 'none';

				errorDiv.classList.add('show');
				const msgEl = document.getElementById('error-message');
				const detailsEl = document.getElementById('error-details');

				if (msgEl) {
					msgEl.textContent = 'Connection lost during update. Please reload the app.';
				}
				if (detailsEl) {
					detailsEl.textContent = message;
				}
			}

			// Prevent error from appearing in console repeatedly
			event.preventDefault();
		}
	});

	// Handle synchronous script loading errors
	window.addEventListener(
		'error',
		(event) => {
			if (event.message?.includes('Failed to fetch')) {
				log.error(SCOPE, 'init', 'Script loading error', { message: event.message });
			}
		},
		true
	);
}

// In SvelteKit, the app is mounted automatically - no manual mounting needed

// Optional: HMR nicety for dev to clear gates/timers between swaps
if (import.meta.hot) {
	import('$lib/system/ux-controller/action-gate').then((m) => m.resetActionGate?.());

	// 🔥 HMR: Better error recovery
	import.meta.hot.on('vite:error', (data) => {
		log.error(SCOPE, 'hmr', 'HMR Error', { data });
	});
}

// 🔍 SEARCH: "main.ts complete" - log when all imports/setup done
import { llog } from '$lib/system/logging/llog';
const mainTsElapsed = Date.now() - MAIN_TS_EPOCH;
console.log(`[main.ts] COMPLETE - Total bootstrap: ${mainTsElapsed}ms`);
