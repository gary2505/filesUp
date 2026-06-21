<!--
FILE: src/lib/db1hub/shell/StatusBar.svelte
PURPOSE: Bottom status bar — connection, latency, health, execution status, AI hint.
-->
<script lang="ts">
	import type { ConnectionProfile } from '../types/db1hub.types';

	interface Props {
		connection?: ConnectionProfile | null;
		latencyMs?: number | null;
		queryRunning?: boolean;
	}

	let { connection = null, latencyMs = null, queryRunning = false }: Props = $props();

	const statusDot = $derived(
		connection?.status === 'connected' ? '🟢'
		: connection?.status === 'error'   ? '🔴'
		: '⚫'
	);
</script>

<footer class="dbhub-statusbar flex items-center gap-4 px-3 h-6 bg-base-300 border-t border-base-300 text-xs text-base-content/60 shrink-0">
	<span>{statusDot} {connection?.label ?? 'Disconnected'}</span>
	{#if latencyMs !== null}
		<span>⚡ {latencyMs}ms</span>
	{/if}
	{#if queryRunning}
		<span class="flex items-center gap-1 text-primary">
			<span class="loading loading-spinner loading-xs"></span> Running…
		</span>
	{/if}
	<span class="flex-1"></span>
	<span class="opacity-40 italic">✦ AI ready</span>
</footer>
