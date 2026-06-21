<script lang="ts">
	import App from '$lib/app/App.svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	// Create logger for this component
	const log = createDebugLogger('Page');
	const SCOPE = 'app' as const;

	log.debug(SCOPE, 'init', 'Main page loading with new clean architecture');
</script>

<App />
