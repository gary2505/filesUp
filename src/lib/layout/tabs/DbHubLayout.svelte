<!--
FILE: src/lib/layout/tabs/DbHubLayout.svelte
PURPOSE: DB Hub tab layout entry point. Mounts the full DbHubShell.
         Registered in AppLayout.svelte as layoutType = 'dbhub'.
-->
<script lang="ts">
	import DbHubShell from '$lib/db1hub/shell/DbHubShell.svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	const log = createDebugLogger('DbHubLayout');
	const SCOPE = 'ui' as const;

	log.debug(SCOPE, 'init', 'DB Hub layout loading');
</script>

<div class="dbhub-layout h-full flex flex-col overflow-hidden">
	<DbHubShell />
</div>
