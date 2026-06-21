<script lang="ts">
	import LogViewer from '$lib/system/logging/log-viewer.svelte';
	import { logViewerOpen } from '$lib/system/logging/log-viewer-store';
</script>

<LogViewer bind:open={$logViewerOpen} />
