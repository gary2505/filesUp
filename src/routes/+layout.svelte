<script lang="ts">
	import '$lib/app/main';
	import '$lib/app/app.css';
	import { _, isLoading } from '$lib/features/languages/i18n';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { disableInputAssist } from '$lib/system/ux-controller/disable-input-assist';

	// 🔍 SEARCH: "layout epoch" - track when Svelte layout component loads
	const LAYOUT_EPOCH = Date.now();
	console.log(`[+layout.svelte] EPOCH=${LAYOUT_EPOCH} - Component script executing`);

	// Create logger for this component
	const log = createDebugLogger('Layout');
	const SCOPE = 'app' as const;

	log.debug(SCOPE, 'init', 'Layout component loading');

	// Import llog for debug tracking
	import { llog } from '$lib/system/logging/llog';

	let { children = undefined }: { children?: any } = $props();

	log.debug(SCOPE, 'init', 'Layout component initialized');
	console.log(`[+layout.svelte] Script complete (${Date.now() - LAYOUT_EPOCH}ms)`);

	// ⚡ PERF: Pre-warm PDF.js worker so it's ready before first PDF open
	import { prewarmPdfWorker } from '$lib/features/pdf-workspace/services/pdf-renderer';
	void prewarmPdfWorker();

	// ⚡ PERF: Start i18n load async, don't block render
	Promise.resolve().then(() => {
		if ($isLoading) {
			console.log('[+layout.svelte] i18n still loading in background');
		}
	});
</script>

<!-- ⚡ PERF: Render immediately, don't wait for i18n -->
<!-- 🔍 SEARCH: "disable saved info popup" | "disableInputAssist" — suppresses WebView2/Edge Saved Info suggestions globally -->
<datalist id="db1hub-autocomplete-off"></datalist>
<div use:disableInputAssist style="display:contents">
	{@render children?.()}
</div>
