<!--
FILE: src/lib/db1hub/cluster/ClusterPreview.svelte
PURPOSE: P3 context preview for Cluster Manager — replication lag sparkline
         and per-node connection bar chart.
-->
<script lang="ts">
	import { onMount } from 'svelte';

	// 🔍 SEARCH: ClusterPreview P3 replication lag history

	interface LagPoint { t: string; lag: number }
	interface NodeBar  { host: string; conns: number; max: number }

	// Simulated lag history (ring buffer)
	let lagHistory: LagPoint[] = $state(
		Array.from({ length: 12 }, (_, i) => ({
			t:   `${(9 + Math.floor(i / 2)).toString().padStart(2, '0')}:${(i % 2 === 0 ? '0' : '3')}0`,
			lag: Math.max(5, 12 + Math.sin(i * 0.8) * 20 + Math.random() * 15 | 0),
		}))
	);

	const nodeBars: NodeBar[] = [
		{ host: 'pg-primary-01',  conns: 87,  max: 200 },
		{ host: 'pg-replica-01',  conns: 23,  max: 100 },
		{ host: 'pg-replica-02',  conns: 18,  max: 100 },
		{ host: 'pg-standby-dr',  conns:  0,  max:  50 },
	];

	let maxLag = $derived(Math.max(...lagHistory.map((p) => p.lag), 1));

	// Sparkline SVG dimensions
	const W = 240, H = 48;
	let sparkPath = $derived(() => {
		const pts = lagHistory.map((p, i) => {
			const x = (i / (lagHistory.length - 1)) * W;
			const y = H - (p.lag / maxLag) * (H - 4) - 2;
			return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
		});
		return pts.join(' ');
	});

	let tickInt: ReturnType<typeof setInterval>;
	onMount(() => {
		tickInt = setInterval(() => {
			lagHistory = [
				...lagHistory.slice(1),
				{
					t:   new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
					lag: Math.max(5, lagHistory[lagHistory.length - 1].lag + (Math.random() * 10 - 5) | 0),
				},
			];
		}, 3000);
		return () => clearInterval(tickInt);
	});

	let currentLag = $derived(lagHistory[lagHistory.length - 1].lag);
</script>

<div class="cluster-preview flex flex-col h-full overflow-hidden bg-base-200">

	<div class="px-3 py-1.5 border-b border-base-300 text-xs font-semibold opacity-60 flex-shrink-0">
		Replication Lag + Connections
	</div>

	<div class="flex-1 overflow-y-auto p-3 flex flex-col gap-4">

		<!-- Lag sparkline -->
		<div class="bg-base-100 rounded-lg border border-base-300 p-3">
			<div class="flex items-center justify-between mb-2">
				<span class="text-xs opacity-60">Replication Lag (ms)</span>
				<span class="text-xs font-mono font-semibold {currentLag > 500 ? 'text-warning' : 'text-success'}">{currentLag} ms</span>
			</div>
			<svg width={W} height={H} class="w-full" viewBox="0 0 {W} {H}" preserveAspectRatio="none">
				<!-- Grid lines -->
				<line x1="0" y1={H / 2} x2={W} y2={H / 2} stroke="currentColor" stroke-opacity="0.1" stroke-dasharray="3 3" />
				<!-- Sparkline -->
				<path d={sparkPath()} fill="none" stroke="oklch(var(--su))" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
				<!-- Latest dot -->
				<circle cx={W} cy={H - (currentLag / maxLag) * (H - 4) - 2} r="3" fill="oklch(var(--su))" />
			</svg>
			<div class="flex justify-between text-xs opacity-30 mt-1">
				<span>{lagHistory[0].t}</span>
				<span>{lagHistory[lagHistory.length - 1].t}</span>
			</div>
		</div>

		<!-- Connection bars -->
		<div class="flex flex-col gap-2">
			<div class="text-xs opacity-60 font-semibold">Active Connections</div>
			{#each nodeBars as nb}
				<div class="flex flex-col gap-0.5">
					<div class="flex justify-between text-xs">
						<span class="font-mono opacity-60 truncate">{nb.host}</span>
						<span class="opacity-40">{nb.conns}/{nb.max}</span>
					</div>
					<progress
						class="progress w-full {nb.conns / nb.max > 0.8 ? 'progress-error' : nb.conns / nb.max > 0.5 ? 'progress-warning' : 'progress-success'}"
						value={nb.conns}
						max={nb.max}
					></progress>
				</div>
			{/each}
		</div>

	</div>
</div>
