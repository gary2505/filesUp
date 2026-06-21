<!--
FILE: src/lib/db1hub/infra/InfraMonitor.svelte
PURPOSE: Infrastructure Monitor — live-updating CPU/mem/disk metrics per host,
         alert feed, and slow query log. Phase 4 skeleton with simulated live data.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { createDebugLogger } from '../system/logger';

	const log = createDebugLogger('InfraMonitor');

	// 🔍 SEARCH: InfraMonitor live metric types
	type AlertSeverity = 'critical' | 'warning' | 'info';
	type Tab = 'overview' | 'alerts' | 'slow-queries';

	interface HostMetric {
		id: string;
		host: string;
		cpuPct: number;
		memPct: number;
		diskPct: number;
		netKBs: number;
		qps: number;
		activeConns: number;
	}

	interface Alert {
		id: string;
		severity: AlertSeverity;
		host: string;
		message: string;
		ts: string;
		ack: boolean;
	}

	interface SlowQuery {
		id: string;
		host: string;
		durationMs: number;
		query: string;
		user: string;
		ts: string;
	}

	// 🔍 SEARCH: InfraMonitor reactive metric state
	let hosts: HostMetric[] = $state([
		{ id: 'h1', host: 'pg-primary-01',  cpuPct: 24, memPct: 61, diskPct: 42, netKBs: 180, qps: 340, activeConns: 87 },
		{ id: 'h2', host: 'pg-replica-01',  cpuPct:  8, memPct: 54, diskPct: 40, netKBs:  60, qps:  90, activeConns: 23 },
		{ id: 'h3', host: 'pg-replica-02',  cpuPct: 67, memPct: 81, diskPct: 74, netKBs: 220, qps: 210, activeConns: 18 },
		{ id: 'h4', host: 'pg-standby-dr',  cpuPct:  4, memPct: 43, diskPct: 38, netKBs:  12, qps:   4, activeConns:  0 },
	]);

	let alerts: Alert[] = $state([
		{ id: 'a1', severity: 'critical', host: 'pg-replica-02', message: 'CPU > 65% for 5+ minutes',               ts: '09:41:22', ack: false },
		{ id: 'a2', severity: 'warning',  host: 'pg-replica-02', message: 'Disk usage > 70% on /var/lib/postgresql', ts: '09:38:05', ack: false },
		{ id: 'a3', severity: 'warning',  host: 'pg-primary-01', message: 'Replication slot lag > 100 MB',           ts: '09:22:44', ack: false },
		{ id: 'a4', severity: 'info',     host: 'pg-primary-01', message: 'Autovacuum ran on users table',           ts: '09:15:00', ack: true  },
	]);

	const slowQueries: SlowQuery[] = [
		{ id: 'sq1', host: 'pg-primary-01', durationMs: 4821, query: 'SELECT u.*, o.* FROM users u JOIN orders o ON o.user_id = u.id WHERE u.created_at > $1', user: 'app_ro', ts: '09:40:11' },
		{ id: 'sq2', host: 'pg-primary-01', durationMs: 2103, query: 'UPDATE sessions SET last_seen = NOW() WHERE id = ANY($1::int[])',                       user: 'app_rw', ts: '09:39:58' },
		{ id: 'sq3', host: 'pg-replica-02', durationMs: 1874, query: 'SELECT COUNT(*) FROM audit_log WHERE ts > NOW() - INTERVAL \'1 day\'',                   user: 'app_ro', ts: '09:37:22' },
		{ id: 'sq4', host: 'pg-primary-01', durationMs:  980, query: 'EXPLAIN ANALYZE SELECT * FROM users WHERE email LIKE $1',                                user: 'admin',  ts: '09:22:01' },
	];

	let activeTab: Tab = $state('overview');
	let liveEnabled: boolean = $state(true);
	let lastUpdated: string = $state(new Date().toLocaleTimeString());

	// 🔍 SEARCH: InfraMonitor simulated live tick
	function tick() {
		hosts = hosts.map((h) => ({
			...h,
			cpuPct:      Math.min(99, Math.max(1,  h.cpuPct  + (Math.random() * 6 - 3)  | 0)),
			memPct:      Math.min(99, Math.max(20, h.memPct  + (Math.random() * 4 - 2)  | 0)),
			netKBs:      Math.max(0,               h.netKBs  + (Math.random() * 40 - 20) | 0),
			qps:         Math.max(0,               h.qps     + (Math.random() * 20 - 10) | 0),
			activeConns: Math.max(0,               h.activeConns + (Math.random() * 4 - 2) | 0),
		}));
		lastUpdated = new Date().toLocaleTimeString();
	}

	let tickInterval: ReturnType<typeof setInterval> | null = null;

	$effect(() => {
		if (liveEnabled) {
			tickInterval = setInterval(tick, 2000);
		} else {
			if (tickInterval) { clearInterval(tickInterval); tickInterval = null; }
		}
		return () => { if (tickInterval) clearInterval(tickInterval); };
	});

	function ackAlert(id: string) {
		alerts = alerts.map((a) => a.id === id ? { ...a, ack: true } : a);
		log.info('ops', 'alert-ack', 'acknowledged', { extra: id });
	}

	const sevColors: Record<AlertSeverity, string> = {
		critical: 'badge-error text-error',
		warning:  'badge-warning text-warning',
		info:     'badge-info text-info',
	};

	const sevDot: Record<AlertSeverity, string> = {
		critical: 'bg-error',
		warning:  'bg-warning',
		info:     'bg-info',
	};

	function barColor(pct: number): string {
		return pct > 80 ? 'progress-error' : pct > 55 ? 'progress-warning' : 'progress-success';
	}

	let unackedCount = $derived(alerts.filter((a) => !a.ack).length);
</script>

<div class="infra-monitor flex flex-col h-full overflow-hidden">

	<!-- Header -->
	<div class="flex items-center gap-2 px-4 py-2 border-b border-base-300 bg-base-200 flex-shrink-0">
		<span class="text-sm font-semibold opacity-70">Infra Monitor</span>
		<span class="badge badge-outline badge-xs ml-1">Phase 4</span>
		{#if unackedCount > 0}
			<span class="badge badge-error badge-sm">{unackedCount} alert{unackedCount !== 1 ? 's' : ''}</span>
		{/if}
		<div class="flex-1"></div>
		<span class="text-xs opacity-40">Updated {lastUpdated}</span>
		<label class="flex items-center gap-1.5 cursor-pointer select-none">
			<span class="text-xs opacity-50">Live</span>
			<input type="checkbox" class="toggle toggle-xs toggle-success" bind:checked={liveEnabled} />
		</label>
		<!-- Tabs -->
		<div class="tabs tabs-boxed tabs-xs bg-transparent gap-1">
			{#each (['overview', 'alerts', 'slow-queries'] as Tab[]) as t}
				<button
					class="tab tab-sm {activeTab === t ? 'tab-active' : ''}"
					onclick={() => (activeTab = t)}
				>
					{t === 'overview' ? 'Overview' : t === 'alerts' ? `Alerts${unackedCount > 0 ? ` (${unackedCount})` : ''}` : 'Slow Queries'}
				</button>
			{/each}
		</div>
	</div>

	<!-- OVERVIEW -->
	{#if activeTab === 'overview'}
		<div class="flex-1 overflow-y-auto p-4 grid grid-cols-1 xl:grid-cols-2 gap-4 content-start">
			{#each hosts as h (h.id)}
				<div class="bg-base-200 rounded-xl border border-base-300 p-4 flex flex-col gap-3">
					<!-- Host name + status -->
					<div class="flex items-center gap-2">
						<span class="w-2.5 h-2.5 rounded-full flex-shrink-0 {h.cpuPct > 80 ? 'bg-error' : h.cpuPct > 55 ? 'bg-warning' : 'bg-success'}"></span>
						<span class="font-mono text-sm font-semibold flex-1">{h.host}</span>
						<span class="text-xs opacity-40">{h.qps} qps</span>
						<span class="badge badge-outline badge-xs">{h.activeConns} conn</span>
					</div>

					<!-- Metrics grid -->
					<div class="grid grid-cols-3 gap-3">
						<!-- CPU -->
						<div class="flex flex-col gap-1">
							<div class="flex justify-between text-xs opacity-60">
								<span>CPU</span><span class="{h.cpuPct > 80 ? 'text-error' : h.cpuPct > 55 ? 'text-warning' : ''}">{h.cpuPct}%</span>
							</div>
							<progress class="progress w-full {barColor(h.cpuPct)}" value={h.cpuPct} max="100"></progress>
						</div>
						<!-- Memory -->
						<div class="flex flex-col gap-1">
							<div class="flex justify-between text-xs opacity-60">
								<span>Mem</span><span class="{h.memPct > 80 ? 'text-error' : h.memPct > 55 ? 'text-warning' : ''}">{h.memPct}%</span>
							</div>
							<progress class="progress w-full {barColor(h.memPct)}" value={h.memPct} max="100"></progress>
						</div>
						<!-- Disk -->
						<div class="flex flex-col gap-1">
							<div class="flex justify-between text-xs opacity-60">
								<span>Disk</span><span class="{h.diskPct > 80 ? 'text-error' : h.diskPct > 55 ? 'text-warning' : ''}">{h.diskPct}%</span>
							</div>
							<progress class="progress w-full {barColor(h.diskPct)}" value={h.diskPct} max="100"></progress>
						</div>
					</div>

					<!-- Network -->
					<div class="text-xs opacity-40">
						↕ Network: {h.netKBs} KB/s
					</div>
				</div>
			{/each}
		</div>

	<!-- ALERTS -->
	{:else if activeTab === 'alerts'}
		<div class="flex-1 overflow-y-auto">
			{#if alerts.length === 0}
				<div class="flex h-full items-center justify-center text-xs opacity-30">No alerts</div>
			{:else}
				{#each alerts as a (a.id)}
					<div class="flex items-start gap-3 px-4 py-3 border-b border-base-300/60 {a.ack ? 'opacity-40' : 'hover:bg-base-200'} transition-colors">
						<span class="w-2.5 h-2.5 rounded-full mt-0.5 flex-shrink-0 {sevDot[a.severity]}"></span>
						<div class="flex-1 flex flex-col gap-0.5 min-w-0">
							<div class="flex items-center gap-2">
								<span class="badge badge-xs {sevColors[a.severity].split(' ')[0]}">{a.severity}</span>
								<span class="font-mono text-xs opacity-60">{a.host}</span>
								<span class="text-xs opacity-30 ml-auto">{a.ts}</span>
							</div>
							<span class="text-sm">{a.message}</span>
						</div>
						{#if !a.ack}
							<button
								class="btn btn-ghost btn-xs opacity-50 hover:opacity-100 flex-shrink-0"
								onclick={() => ackAlert(a.id)}
								title="Acknowledge"
							>✓</button>
						{:else}
							<span class="text-xs opacity-30 flex-shrink-0">ack'd</span>
						{/if}
					</div>
				{/each}
			{/if}
		</div>

	<!-- SLOW QUERIES -->
	{:else}
		<div class="flex-1 overflow-y-auto p-3">
			<div class="text-xs opacity-40 mb-2">Queries exceeding 500 ms — last 1 hour</div>
			<div class="flex flex-col gap-2">
				{#each slowQueries as sq (sq.id)}
					<div class="bg-base-200 rounded-lg border border-base-300 p-3 flex flex-col gap-1.5">
						<div class="flex items-center gap-2">
							<span class="badge badge-xs {sq.durationMs > 3000 ? 'badge-error' : sq.durationMs > 1000 ? 'badge-warning' : 'badge-neutral'}">
								{sq.durationMs > 999 ? `${(sq.durationMs / 1000).toFixed(1)}s` : `${sq.durationMs}ms`}
							</span>
							<span class="font-mono text-xs opacity-50">{sq.host}</span>
							<span class="text-xs opacity-30 ml-auto">{sq.ts} · {sq.user}</span>
						</div>
						<pre class="text-xs font-mono opacity-70 whitespace-pre-wrap break-all">{sq.query}</pre>
					</div>
				{/each}
			</div>
		</div>
	{/if}

</div>
