<!--
====================================================================
FILE: src/lib/testing/autotest-runner.svelte
LINES: ~50
USED BY: Tab1Layout.svelte
PURPOSE: Invoke run_next_test Tauri command on startup when VITE_FILES_UP_AUTOTEST=1
TRIGGER: onMount with delay to ensure frontend is fully stable
EVENT FLOW: App mount → wait 3s for stability → invoke("run_next_test") → backend runs test → logs to llog.md
CRITICAL: Must wait for frontend to fully initialize before running tests
====================================================================
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';

	// In dev mode, always run tests. In prod, require explicit flag.
	const IS_DEV = import.meta.env.DEV;
	const AUTOTEST_FLAG = import.meta.env.VITE_FILES_UP_AUTOTEST;

	// Wait time before running test - allows frontend to fully stabilize
	// This prevents "Failed to fetch dynamically imported module" errors
	const STABILITY_DELAY_MS = 5000;

	onMount(() => {
		// Run autotest if: explicit flag set OR dev mode
		if (AUTOTEST_FLAG === '1' || IS_DEV) {
			console.info('[Autotest] 🧪 Waiting for app stability before test...');

			// CRITICAL: Wait for frontend to fully load all modules
			// Without this delay, tests can cause Vite connection loss
			setTimeout(() => {
				console.info('[Autotest] 🚀 Starting test run...');
				invoke('run_next_test')
					.then(() => {
						console.info('[Autotest] ✅ Test dispatched to background thread.');
					})
					.catch((err) => {
						console.error('[Autotest] ❌ Test failed:', err);
					});
			}, STABILITY_DELAY_MS);
		}
	});
</script>

<!-- no visible UI - this is a headless autotest trigger -->
