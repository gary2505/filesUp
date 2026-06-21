<!--
====================================================================
FILE: src/lib/app/App.svelte
LINES: ~500
USED BY: src/routes/+page.svelte
PURPOSE: Top-level Svelte application component that coordinates i18n, settings bootstrap, orchestrated startup, and global error boundary.
TRIGGER: Imported in src/routes/+page.svelte and rendered as the main app component after main.ts side-effects.
EVENT FLOW: onMount → await i18n ready → initialize settings → run orchestrated startup → render AppLayout with error handlers
FUNCTIONS: debugCSSTokens, error handlers, lifecycle hooks
CRITICAL:
- Await i18n readiness before rendering to prevent untranslated UI
- Guard against component destroy during async startup operations
- Maintain global error boundary and bug reporting integration
====================================================================
-->

<script lang="ts">
	import AppLayout from '$lib/layout/AppLayout.svelte';
	import Toaster from '$lib/features/toast/toaster.svelte';
	import Toast from '$lib/features/toast/toast.svelte';
	import ToastCenter from '$lib/features/toast/toast-center.svelte';
	import SnackbarHost from '$lib/features/ui/SnackbarHost.svelte';
	import SingleConflictDialog from '$lib/folderTree/contextMenu/singleConflictDialog.svelte';
	import DeleteSnackbar from '$lib/features/ui/DeleteSnackbar.svelte';
	import PasteSnackbar from '$lib/P2/parts/PasteSnackbar.svelte';
	import PasteSnackbarP3 from '$lib/P3/parts/PasteSnackbar.svelte';
	import ErrorModal, { showErrorModal } from '$lib/features/ui/ErrorModal.svelte';
	import ClipboardUpdateModal from '$lib/features/clipboard/ClipboardUpdateModal.svelte';
	import { bugReporter } from '$lib/system/bug/bug-reporter';
	import ErrorReportDialog from '$lib/notUsedFiles/ErrorReportDialog.svelte';
	import { onMount, onDestroy } from 'svelte';
	import { isTauriContext } from '$lib/shared/platform';
	import { initializeSettings, fontFamily } from '$lib/features/settings/settings-store';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { orchestratedStartup } from '$lib/app/startupOrchestrator';
	import { coreModule, folderTree, drawing, db1hub, pdf, preview } from '$lib/settings/registry';
	import {
		loadCacheFromStorage,
		saveCacheToStorage
	} from '$lib/folderTree/properties/folder-stats-cache';
	// CRITICAL: Import windowManager early to install global destroy() guard
	import '$lib/shared/windowManager';
	// Initialize i18n system
	import '$lib/features/languages/i18n';
	import { i18nReady, isLoading as i18nLoading } from '$lib/features/languages/i18n';

	import { onWindow, DisposableBin } from '$lib/shared/eventRegistry';
	import { formatBundleMarkdown } from '$taskflow/runtime/format-bundle';
	import { writeBundle } from '$taskflow/runtime/write-bundle';

	// 🔥 PRODUCTION UPGRADE: GPS initialization
	import { gps } from '$lib/system/GPS';
	import { initExtendedSettings } from '$lib/features/settings/store-settings-type';
	import { initAutoWatch } from '$lib/services/autoWatchManager';

	// 📊 Performance monitoring
	import { perfMonitor } from '$lib/shared/performanceMonitor';

	// Create logger for this component (must be before onMount that uses it)
	const logger = createDebugLogger('App');

	console.log('🎯 [GPS] Global Processing Service initialized:', gps);

	// Initialize extended settings and auto-watch on app startup
	onMount(() => {
		let unlistenWindowClose: (() => void) | null = null;

		// Run async initialization
		(async () => {
			await initExtendedSettings();
			console.log('⚙️ [Settings] Extended settings initialized');

			// Initialize auto-watch manager
			await initAutoWatch();
		})();

		// Save cache on window close (force flush, even if not dirty)
		const saveCacheSync = async () => {
			try {
				await saveCacheToStorage(true); // Force save
				logger.info('app', 'cache', 'Cache flushed on close');
			} catch (err: any) {
				logger.error('app', 'cache', 'Cache flush failed', { error: err });
			}
		};

		// Hook 1: beforeunload (browser/Tauri)
		window.addEventListener('beforeunload', saveCacheSync);

		// Hook 2: pagehide (more reliable on some browsers)
		window.addEventListener('pagehide', saveCacheSync);

		// Hook 3: Tauri window close event (if in Tauri context)
		if (isTauriContext()) {
			import('@tauri-apps/api/event').then(({ listen }) => {
				listen('tauri://close-requested', saveCacheSync).then((unlisten) => {
					unlistenWindowClose = unlisten;
				});
			});
		}

		// Cleanup function
		return () => {
			window.removeEventListener('beforeunload', saveCacheSync);
			window.removeEventListener('pagehide', saveCacheSync);
			if (unlistenWindowClose) {
				unlistenWindowClose();
			}
		};
	});

	let error: Error | null = null;
	let appReady = $state(false);
	let showErrorReportDialog = $state(false);
	let errorReportSummary = $state('');
	let errorReportDetails = $state('');

	// 🔍 SEARCH: "runtime report dialog trigger" - central runtime path to open crash report UI with current error context
	// Intent: Reuse one controlled entry point so all runtime catches can offer user-sendable reports consistently.
	function openRuntimeReport(summary: string, details: string): void {
		errorReportSummary = summary;
		errorReportDetails = details;
		showErrorReportDialog = true;
	}

	// 🔍 SEARCH: "fatal bundle persist" - persist fatal crash evidence into latest bundle before fallback UI remains on-screen
	// Intent: Ensure fatal crashes leave canonical disk evidence for developers even if user does not send an email report.
	async function persistFatalCrashBundle(err: Error): Promise<void> {
		try {
			const md = formatBundleMarkdown({
				summary: `FATAL APP CRASH: ${err.message || 'Unknown fatal error'}`,
				events: [
					{
						t: new Date().toISOString(),
						k: 'APP_FATAL',
						msg: err.message || 'Fatal app error',
						data: { stack: err.stack || '' }
					}
				],
				contracts: [],
				logTail: bugReporter.toJson('Fatal App Crash', err.message || 'Unknown fatal error')
			});
			await writeBundle(md);
		} catch (bundleError) {
			console.warn('[App] Failed to persist fatal crash bundle:', bundleError);
		}
	}

	/**
	 * Show fatal error on Layer 1 error page (app.html fallback)
	 * Used for unrecoverable errors - shows reload button and technical details
	 */
	function showFatalErrorPage(err: Error): void {
		// 🔍 SEARCH: "fatal crash report payload" - build crash report payload for full-screen fallback send action
		// Intent: When app enters fatal fallback state, preserve structured logs/telemetry so user can send to developer.
		try {
			const payload = bugReporter.toJson('Fatal App Crash', err.message || 'Unknown fatal error');
			(window as any).__filesupCrashReportPayload = payload;
		} catch (reportError) {
			console.warn('[App] Failed to build crash report payload:', reportError);
		}

		void persistFatalCrashBundle(err);

		const loadingDiv = document.getElementById('loading-fallback');
		const errorDiv = document.getElementById('error-fallback');
		const msgEl = document.getElementById('error-message');
		const detailsEl = document.getElementById('error-details');

		if (loadingDiv) loadingDiv.style.display = 'none';

		if (errorDiv) {
			errorDiv.classList.add('show');
			if (msgEl) {
				msgEl.textContent = 'An unexpected error occurred. Please reload the app.';
			}
			if (detailsEl) {
				detailsEl.textContent = `${err.message}\n\n${err.stack || 'No stack trace available'}`;
			}
		}

		// Hide the Svelte app content
		const appBody = document.querySelector('.app-body');
		if (appBody) {
			(appBody as HTMLElement).style.display = 'none';
		}
	}

	// Apply font family globally from settings
	$effect(() => {
		if (typeof document !== 'undefined') {
			document.documentElement.style.setProperty('--app-font-family', $fontFamily);
		}
	});

	logger.debug('app', 'init', 'APP.SVELTE INITIALIZING - Starting FilesUP app');
	logger.debug('app', 'init', 'APP COMPONENT CREATED - Now loading dependencies...');

	// Debug CSS tokens
	function debugCSSTokens() {
		const root = document.documentElement;
		const computedStyle = getComputedStyle(root);

		// Check if DaisyUI variables are working
		const daisyB1 = computedStyle.getPropertyValue('--b1').trim();
		const daisyB2 = computedStyle.getPropertyValue('--b2').trim();
		const daisyP = computedStyle.getPropertyValue('--p').trim();
		const daisyBc = computedStyle.getPropertyValue('--bc').trim();
		const daisyWa = computedStyle.getPropertyValue('--wa').trim();

		const isDaisyUIWorking =
			daisyB1 &&
			daisyB2 &&
			daisyP &&
			daisyBc &&
			!daisyB1.includes('NONE') &&
			!daisyB2.includes('NONE');

		logger.debug('app', 'css', 'DaisyUI Detection', {
			working: isDaisyUIWorking,
			'--b1': daisyB1 || 'NOT SET',
			'--b2': daisyB2 || 'NOT SET',
			'--p': daisyP || 'NOT SET',
			'--bc': daisyBc || 'NOT SET',
			'--wa': daisyWa || 'NOT SET'
		});

		// If DaisyUI is not working, use fallback values
		if (!isDaisyUIWorking) {
			console.warn('[App] DaisyUI variables not working, applying fallback CSS tokens');

			// Apply fallback CSS tokens directly to root
			const fallbackTokens = {
				'--row-bg': 'var(--fallback-row-bg)',
				'--row-hover-bg': 'var(--fallback-row-hover-bg)',
				'--row-selected-bg': 'var(--fallback-row-selected-bg)',
				'--row-selected-hover-bg': 'var(--fallback-row-selected-hover-bg)',
				'--row-focus-outline': 'var(--fallback-row-focus-outline)',
				'--row-focus-bg': 'var(--fallback-row-focus-bg)',
				'--row-focus-selected-bg': 'var(--fallback-row-focus-selected-bg)',
				'--icon-folder': 'var(--fallback-icon-folder)',
				'--icon-drive': 'var(--fallback-icon-drive)',
				'--icon-file': 'var(--fallback-icon-file)'
			};

			Object.entries(fallbackTokens).forEach(([key, value]) => {
				root.style.setProperty(key, value);
			});
		}

		// Debug current token values
		const tokenValues = {
			'--row-bg': computedStyle.getPropertyValue('--row-bg') || 'NOT SET',
			'--row-hover-bg': computedStyle.getPropertyValue('--row-hover-bg') || 'NOT SET',
			'--row-selected-bg': computedStyle.getPropertyValue('--row-selected-bg') || 'NOT SET',
			'--row-selected-hover-bg':
				computedStyle.getPropertyValue('--row-selected-hover-bg') || 'NOT SET',
			'--row-focus-outline': computedStyle.getPropertyValue('--row-focus-outline') || 'NOT SET',
			'--row-focus-selected-bg':
				computedStyle.getPropertyValue('--row-focus-selected-bg') || 'NOT SET',
			'--icon-folder': computedStyle.getPropertyValue('--icon-folder') || 'NOT SET',
			'--icon-drive': computedStyle.getPropertyValue('--icon-drive') || 'NOT SET',
			'--icon-file': computedStyle.getPropertyValue('--icon-file') || 'NOT SET',
			'Current theme': root.getAttribute('data-theme') || 'default',
			'Light theme check': root.getAttribute('data-theme') === 'light' ? 'YES ✅' : 'NO ❌',
			'Using fallback': !isDaisyUIWorking
		};

		logger.debug('app', 'css', 'CSS Token Values', tokenValues);

		// Also check if tree-item elements exist and have backgrounds
		const treeItems = document.querySelectorAll('.tree-item');
		logger.debug('app', 'css', `Found ${treeItems.length} .tree-item elements`);

		treeItems.forEach((item, index) => {
			if (index < 3) {
				// Only log first 3 to avoid spam
				const itemStyle = getComputedStyle(item);
				logger.debug('app', 'css', `Tree item ${index} style`, {
					element: item,
					backgroundColor: itemStyle.backgroundColor,
					classes: item.className,
					computedRowBg: itemStyle.getPropertyValue('--row-bg') || 'NOT SET',
					hasRedBorder: itemStyle.border.includes('red')
				});
			}
		});

		// Check focus indicators too
		const focusIndicators = document.querySelectorAll('.focus-indicator');
		logger.debug('app', 'css', `Found ${focusIndicators.length} .focus-indicator elements`);

		focusIndicators.forEach((item, index) => {
			if (index < 2) {
				// Only log first 2
				const itemStyle = getComputedStyle(item);
				logger.debug('app', 'css', `Focus indicator ${index} style`, {
					element: item,
					backgroundColor: itemStyle.backgroundColor,
					classes: item.className,
					computedRowBg: itemStyle.getPropertyValue('--row-bg') || 'NOT SET',
					hasOrangeBorder: itemStyle.border.includes('orange')
				});
			}
		});
	}

	import { guardAgainstDestroy } from '$lib/shared/tauriDestroyGuard';

	// Global error handlers using singleton pattern
	let errorHandlerBin: DisposableBin | null = null;

	// Error boundary: catch global errors
	onMount(async () => {
		perfMonitor.mark('onMount-start');
		guardAgainstDestroy(); // ⬅️ before i18n/settings/orchestratedStartup

		// Only log if startup is slow (>2s)
		const elapsed = performance.now();
		if (elapsed > 2000) {
			logger.info('app', 'onMount', '✓');
		}
		
		perfMonitor.start('total-init');
		perfMonitor.start('pre-i18n-overhead'); // Track time before i18n
		
		try {
			// ✅ Phase 1: Wait for i18n readiness (blocking)
			logger.debug('app', 'i18n', 'Waiting for i18n system initialization...');
			perfMonitor.end('pre-i18n-overhead');
			perfMonitor.start('i18n-init');
			await i18nReady;
			perfMonitor.end('i18n-init');
			logger.debug('app', 'i18n', 'I18N READY');
			
			perfMonitor.start('overhead-i18n-to-settings'); // Track gap

			// ✅ Phase 2: Initialize settings early (soft error)
			logger.debug('app', 'settings', 'Initializing settings...');
			perfMonitor.end('overhead-i18n-to-settings');
			perfMonitor.start('settings-init');
			try {
				await initializeSettings();
				perfMonitor.end('settings-init', { success: true });
				logger.debug('app', 'settings', 'SETTINGS READY');
			} catch (settingsError) {
				perfMonitor.end('settings-init', { success: false, error: String(settingsError) });
				logger.error('app', 'settings', 'Settings failed, using defaults', {
					error: settingsError
				});
				// Continue - don't block app startup for settings
			}

			// ✅ Phase 2b: Parallel module settings pre-load (non-blocking — best effort)
			// 🔍 SEARCH: module settings parallel boot load
			void Promise.all([
				coreModule.loadSettings(),
				coreModule.loadSession(),
				folderTree.loadSettings(),
				folderTree.loadSession(),
				drawing.loadSettings(),
				db1hub.loadSettings(),
				pdf.loadSettings(),
				preview.loadSettings(),
			]).catch(() => { /* module settings failures are non-fatal */ });

			perfMonitor.start('overhead-settings-to-boot'); // Track gap

			// ✅ Phase 3: Orchestrated startup sequence (prevents race conditions)
			if (isTauriContext()) {
				logger.debug('app', 'boot', 'Starting orchestrated boot...');
				perfMonitor.end('overhead-settings-to-boot');
				perfMonitor.start('orchestrated-boot');
				await orchestratedStartup({
					timeoutMs: 30000 // 30s timeout for full boot sequence
				});
				perfMonitor.end('orchestrated-boot');
				logger.debug('app', 'boot', 'Orchestrated boot complete');
			} else {
				logger.debug('app', 'boot', 'Web mode - skipping Tauri orchestration');
				perfMonitor.end('overhead-settings-to-boot');
				perfMonitor.mark('web-mode-skip-boot');
			}
			
			perfMonitor.start('overhead-boot-to-render'); // Track final overhead before app is ready

			appReady = true;
			perfMonitor.end('overhead-boot-to-render');
			perfMonitor.end('total-init');
			(window as any).llog?.('App', 'READY', '', 'app ready');
			perfMonitor.mark('app-ready');
			logger.info('app', 'ready', '✓');

			// ✅ Phase 4: Background loading (delayed, non-blocking)
			setTimeout(() => {
				logger.debug('app', 'background', 'Starting deferred cache load...');
				perfMonitor.start('background-cache-load');
				loadCacheFromStorage()
					.then(() => {
						perfMonitor.end('background-cache-load', { success: true });
						logger.info('app', 'cache', '✓');
					})
					.catch((cacheError) => {
						perfMonitor.end('background-cache-load', { success: false });
						logger.error('app', 'cache', 'Cache load failed', { error: cacheError });
					});
			}, 2000);

			// Print performance summary after initialization
			setTimeout(() => perfMonitor.printSummary(), 500);
		} catch (error) {
			logger.error('app', 'startup', 'APP STARTUP FAILED', { error });
			// Still mark as ready to prevent infinite loading
			appReady = true;
		}

		// Debug CSS tokens after initialization
		setTimeout(debugCSSTokens, 1000);
		setTimeout(() => {
			logger.debug('app', 'css', 'Second debug attempt (after DaisyUI should be loaded)');
			debugCSSTokens();
		}, 3000);

		// Set up global error handlers
		errorHandlerBin = new DisposableBin();
		errorHandlerBin.add(
			onWindow(
				'error',
				(event) => {
					const errorEvent = event as ErrorEvent;
					const msg = errorEvent.message || '';

					// ✅ Suppress benign ResizeObserver loop error (harmless, expected during responsive layouts)
					if (msg.includes('ResizeObserver loop')) {
						event.preventDefault();
						return; // Silently ignore
					}

					// 🔥 RECOVERABLE ERRORS: Don't crash UI, just log + toast
					const recoverablePatterns = [
						'not enough space', // Disk space errors
						'os error 112', // Windows disk space error code
						'os error 5', // Access denied
						'os error 32', // File in use
						'os error 2', // File not found
						'os error 3', // Path not found
						'Permission denied', // Permission errors
						'ENOSPC', // Unix disk space
						'EACCES', // Unix permission
						'ENOENT', // Unix file not found
						'Paste invoke failed', // Paste operation failures
						'Copy invoke failed', // Copy operation failures
						'Delete invoke failed', // Delete operation failures
						'timeout', // Timeout errors
						'Operation cancelled' // User cancellation
					];

					const isRecoverable = recoverablePatterns.some((p) =>
						msg.toLowerCase().includes(p.toLowerCase())
					);

					if (isRecoverable) {
						// Log but don't crash - show toast instead
						logger.warn('app', 'error', 'Recoverable error caught', { message: msg });
						console.warn('[App] ⚠️ Recoverable error (app continues):', msg);
						openRuntimeReport('Recoverable Runtime Error', msg);
						event.preventDefault();
						return; // Don't set error - app keeps running
					}

					// FATAL errors - show Layer 1 error fallback page (not red screen)
					const fatalError = errorEvent.error || new Error(errorEvent.message);
					logger.error('app', 'error', 'Fatal error - redirecting to error page', {
						error: fatalError
					});
					showFatalErrorPage(fatalError);
				},
				{ ns: 'AppErrors' }
			)
		);
		errorHandlerBin.add(
			onWindow(
				'unhandledrejection',
				(event) => {
					const rejectionEvent = event as PromiseRejectionEvent;
					const reason = rejectionEvent.reason;
					const msg = reason?.message || String(reason) || '';

					// 🔥 RECOVERABLE ERRORS: Don't crash UI for known recoverable errors
					const recoverablePatterns = [
						'not enough space', // Disk space errors
						'os error 112', // Windows disk space error code
						'os error 5', // Access denied
						'os error 32', // File in use
						'os error 2', // File not found
						'os error 3', // Path not found
						'Permission denied', // Permission errors
						'ENOSPC', // Unix disk space
						'EACCES', // Unix permission
						'ENOENT', // Unix file not found
						'Paste invoke failed', // Paste operation failures
						'Copy invoke failed', // Copy operation failures
						'Delete invoke failed', // Delete operation failures
						'timeout', // Timeout errors
						'Operation cancelled' // User cancellation
					];

					const isRecoverable = recoverablePatterns.some((p) =>
						msg.toLowerCase().includes(p.toLowerCase())
					);

					if (isRecoverable) {
						// Log but don't crash - show error modal and app keeps running
						logger.warn('app', 'error', 'Recoverable rejection caught', { message: msg });
						console.warn('[App] ⚠️ Recoverable rejection (app continues):', msg);
						showErrorModal({
							title: 'Operation Failed',
							message: msg,
							details: reason?.stack || ''
						});
						openRuntimeReport('Recoverable Runtime Rejection', msg);
						event.preventDefault();
						return; // Don't set error - app keeps running
					}

					// FATAL errors - show Layer 1 error fallback page (not red screen)
					const fatalError = reason instanceof Error ? reason : new Error(String(reason));
					console.error('[App] Fatal rejection - redirecting to error page:', fatalError);
					showFatalErrorPage(fatalError);
				},
				{ ns: 'AppErrors' }
			)
		);
	});

	// onDestroy must be called during component initialization, not inside onMount
	onDestroy(() => {
		// Force save cache (final flush as backup) - note: async in destroy may not complete
		saveCacheToStorage(true).catch((err: any) => {
			logger.error('app', 'cache', 'Destroy cache flush failed', { error: err });
		});
		logger.info('app', 'cache', 'Cache save initiated on destroy');

		if (errorHandlerBin) {
			errorHandlerBin.dispose();
		}
	});
</script>

{#if error}
	<div class="error-boundary bg-error text-error-content p-4">
		<h2>Internal Error</h2>
		<pre>{(error as Error).message}</pre>
		<pre>{(error as Error).stack}</pre>
	</div>
{:else if !appReady || $i18nLoading}
	<div class="loading-screen flex items-center justify-center h-screen bg-base-100">
		<div class="text-center">
			<div class="loading loading-spinner loading-lg text-primary mb-4"></div>
			<p class="text-base-content">Initializing FilesUP...</p>
			{#if $i18nLoading}
				<p class="text-base-content/70 text-sm mt-2">Loading language support...</p>
			{/if}
		</div>
	</div>
{:else}
	<AppLayout />
	<Toast />
	<ToastCenter />
	<SnackbarHost />
	<DeleteSnackbar />
	<PasteSnackbar />
	<PasteSnackbarP3 />
	<SingleConflictDialog />
	<ErrorModal />
	<ClipboardUpdateModal />
	<ErrorReportDialog
		bind:open={showErrorReportDialog}
		errorSummary={errorReportSummary}
		errorDetails={errorReportDetails}
	/>
{/if}

<Toaster />
