<!--
FILE: src/lib/db1hub/cluster/ClusterManager.svelte
PURPOSE: Cluster Manager — view node topology, health, replication lag, and run admin actions.
         Phase 3 skeleton: mock data, interactive node selection.
-->
<script lang="ts">
	import { createDebugLogger } from '../system/logger';

	const log = createDebugLogger('ClusterManager');

	// 🔍 SEARCH: ClusterManager node topology types
	type NodeRole = 'primary' | 'replica' | 'standby' | 'arbiter';
	type NodeHealth = 'healthy' | 'degraded' | 'down' | 'unknown';

	interface ClusterNode {
		id: string;
		host: string;
		port: number;
		role: NodeRole;
		health: NodeHealth;
		version: string;
		cpuPct: number;
		memPct: number;
		connections: number;
		maxConnections: number;
		lagMs: number | null; // null for primary
	}

	let selectedId: string | null = $state(null);
	let actionLog: string[] = $state([]);
	let busy: boolean = $state(false);

	// 🔍 SEARCH: ClusterManager mock data
	const nodes: ClusterNode[] = [
		{
			id: 'n1',
			host: 'pg-primary-01',
			port: 5432,
			role: 'primary',
			health: 'healthy',
			version: 'PostgreSQL 16.2',
			cpuPct: 24,
			memPct: 61,
			connections: 87,
			maxConnections: 200,
			lagMs: null,
		},
		{
			id: 'n2',
			host: 'pg-replica-01',
			port: 5432,
			role: 'replica',
			health: 'healthy',
			version: 'PostgreSQL 16.2',
			cpuPct: 8,
			memPct: 54,
			connections: 23,
			maxConnections: 100,
			lagMs: 12,
		},
		{
			id: 'n3',
			host: 'pg-replica-02',
			port: 5432,
			role: 'replica',
			health: 'degraded',
			version: 'PostgreSQL 16.2',
			cpuPct: 67,
			memPct: 81,
			connections: 18,
			maxConnections: 100,
			lagMs: 1840,
		},
		{
			id: 'n4',
			host: 'pg-standby-dr',
			port: 5432,
			role: 'standby',
			health: 'healthy',
			version: 'PostgreSQL 16.1',
			cpuPct: 4,
			memPct: 43,
			connections: 0,
			maxConnections: 50,
			lagMs: 220,
		},
	];

	let selected = $derived(nodes.find((n) => n.id === selectedId) ?? null);

	const healthColors: Record<NodeHealth, string> = {
		healthy:  'text-success',
		degraded: 'text-warning',
		down:     'text-error',
		unknown:  'text-base-content/40',
	};

	const roleBadges: Record<NodeRole, string> = {
		primary: 'badge-primary',
		replica: 'badge-info',
		standby: 'badge-neutral',
		arbiter: 'badge-secondary',
	};

	function healthDot(h: NodeHealth) {
		return h === 'healthy' ? 'bg-success' : h === 'degraded' ? 'bg-warning' : h === 'down' ? 'bg-error' : 'bg-base-300';
	}

	function lagLabel(ms: number | null): string {
		if (ms === null) return '—';
		if (ms < 100) return `${ms} ms`;
		if (ms < 1000) return `${ms} ms ⚠`;
		return `${(ms / 1000).toFixed(1)} s ⚠`;
	}

	// CRITICAL for next agent: replace syncReplicas with safeInvoke('db1_cluster_sync', {}) when Tauri backend ready
	async function syncReplicas() {
		if (busy) return;
		busy = true;
		actionLog = [`[${new Date().toISOString()}] Triggering replica sync…`];
		log.info('ops', 'sync-start', 'syncing');
		await new Promise<void>((r) => setTimeout(r, 800));
		actionLog = [...actionLog, '  → All replicas acknowledged.', '  → Max lag: 12 ms', '  → Sync complete ✓'];
		busy = false;
	}

	async function healthCheck() {
		if (busy) return;
		busy = true;
		actionLog = [`[${new Date().toISOString()}] Running health check…`];
		log.info('ops', 'healthcheck-start', 'checking');
		await new Promise<void>((r) => setTimeout(r, 500));
		actionLog = [...actionLog, '  → Primary: ✓', '  → Replica-01: ✓', '  → Replica-02: ⚠ high CPU', '  → Standby DR: ✓', '  → Health check done.'];
		busy = false;
	}
</script>

<div class="cluster-manager flex flex-col h-full overflow-hidden">

	<!-- Header -->
	<div class="flex items-center gap-2 px-4 py-2 border-b border-base-300 bg-base-200 flex-shrink-0">
		<span class="text-sm font-semibold opacity-70">Cluster Manager</span>
		<span class="badge badge-outline badge-xs ml-1">Phase 3</span>
		<div class="flex-1"></div>
		<button
			class="btn btn-ghost btn-xs"
			onclick={healthCheck}
			disabled={busy}
			title="Run health check on all nodes"
		>Health Check</button>
		<button
			class="btn btn-primary btn-xs"
			onclick={syncReplicas}
			disabled={busy}
		>
			{#if busy}
				<span class="loading loading-spinner loading-xs"></span>
			{:else}
				Sync Replicas
			{/if}
		</button>
	</div>

	<div class="flex flex-1 overflow-hidden">

		<!-- Node grid -->
		<div class="flex flex-col w-64 border-r border-base-300 overflow-y-auto flex-shrink-0 p-2 gap-2">
			{#each nodes as node}
				<button
					class="flex flex-col gap-1.5 p-3 rounded-lg border text-left transition-colors
						{selectedId === node.id
							? 'border-primary bg-primary/5'
							: 'border-base-300 bg-base-100 hover:border-base-content/20'}"
					onclick={() => (selectedId = node.id)}
				>
					<!-- Node header row -->
					<div class="flex items-center gap-1.5">
						<span class="w-2 h-2 rounded-full flex-shrink-0 {healthDot(node.health)}"></span>
						<span class="font-mono text-xs font-semibold truncate flex-1">{node.host}</span>
						<span class="badge badge-xs {roleBadges[node.role]}">{node.role}</span>
					</div>

					<!-- Metrics -->
					<div class="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs opacity-60">
						<span>CPU: {node.cpuPct}%</span>
						<span>Mem: {node.memPct}%</span>
						<span>Conn: {node.connections}/{node.maxConnections}</span>
						<span>Lag: {lagLabel(node.lagMs)}</span>
					</div>

					<!-- CPU bar -->
					<div class="w-full h-1 bg-base-300 rounded-full overflow-hidden mt-0.5">
						<div
							class="h-full rounded-full transition-all {node.cpuPct > 70 ? 'bg-error' : node.cpuPct > 40 ? 'bg-warning' : 'bg-success'}"
							style="width: {node.cpuPct}%"
						></div>
					</div>
				</button>
			{/each}
		</div>

		<!-- Detail panel -->
		<div class="flex-1 flex flex-col overflow-hidden">
			{#if selected}
				<div class="flex-1 overflow-y-auto p-5">
					<div class="flex items-center gap-2 mb-4">
						<span class="w-3 h-3 rounded-full {healthDot(selected.health)}"></span>
						<span class="text-base font-semibold font-mono">{selected.host}:{selected.port}</span>
						<span class="badge badge-sm {roleBadges[selected.role]}">{selected.role}</span>
						<span class="badge badge-sm {selected.health === 'healthy' ? 'badge-success' : selected.health === 'degraded' ? 'badge-warning' : 'badge-error'}">{selected.health}</span>
					</div>

					<div class="grid grid-cols-2 gap-4 mb-5">
						<!-- CPU -->
						<div class="stat bg-base-200 rounded-lg p-3">
							<div class="stat-title text-xs">CPU Usage</div>
							<div class="stat-value text-2xl {selected.cpuPct > 70 ? 'text-error' : selected.cpuPct > 40 ? 'text-warning' : 'text-success'}">{selected.cpuPct}%</div>
							<progress class="progress w-full mt-1 {selected.cpuPct > 70 ? 'progress-error' : selected.cpuPct > 40 ? 'progress-warning' : 'progress-success'}" value={selected.cpuPct} max="100"></progress>
						</div>
						<!-- Memory -->
						<div class="stat bg-base-200 rounded-lg p-3">
							<div class="stat-title text-xs">Memory</div>
							<div class="stat-value text-2xl {selected.memPct > 85 ? 'text-error' : selected.memPct > 65 ? 'text-warning' : 'text-success'}">{selected.memPct}%</div>
							<progress class="progress w-full mt-1 {selected.memPct > 85 ? 'progress-error' : selected.memPct > 65 ? 'progress-warning' : 'progress-success'}" value={selected.memPct} max="100"></progress>
						</div>
						<!-- Connections -->
						<div class="stat bg-base-200 rounded-lg p-3">
							<div class="stat-title text-xs">Connections</div>
							<div class="stat-value text-2xl">{selected.connections}</div>
							<div class="stat-desc">of {selected.maxConnections} max</div>
						</div>
						<!-- Replication lag -->
						<div class="stat bg-base-200 rounded-lg p-3">
							<div class="stat-title text-xs">Replication Lag</div>
							<div class="stat-value text-2xl {selected.lagMs !== null && selected.lagMs > 500 ? 'text-warning' : 'text-success'}">
								{lagLabel(selected.lagMs)}
							</div>
							{#if selected.role === 'primary'}
								<div class="stat-desc">N/A — primary</div>
							{/if}
						</div>
					</div>

					<!-- Meta -->
					<div class="text-xs opacity-50 mb-5 font-mono">{selected.version} — {selected.host}:{selected.port}</div>

					<!-- Actions (replica only) -->
					{#if selected.role === 'replica' || selected.role === 'standby'}
						<div class="flex gap-2">
							<button class="btn btn-outline btn-xs" disabled title="Promote to primary (requires confirmation)">Promote to Primary</button>
							<button class="btn btn-ghost btn-xs" disabled title="Pause replication">Pause Replication</button>
						</div>
					{/if}
				</div>

			{:else}
				<div class="flex-1 flex items-center justify-center text-base-content/30 text-sm">
					Select a node to view details
				</div>
			{/if}

			<!-- Action log strip -->
			{#if actionLog.length > 0}
				<div class="border-t border-base-300 bg-base-200 p-3 flex-shrink-0 max-h-32 overflow-y-auto">
					<pre class="text-xs font-mono text-success whitespace-pre-wrap">{actionLog.join('\n')}</pre>
				</div>
			{/if}
		</div>

	</div>
</div>
