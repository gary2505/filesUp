<!--
FILE: src/lib/db1hub/query-lab/ExplainPlan.svelte
PURPOSE: P3 Explain Plan tab — shows query execution plan with cost/rows/width
         and visual node tree. Mock data until Tauri backend wired.
-->
<script lang="ts">
	import { queryResult } from '../stores/query-lab.store';

	// 🔍 SEARCH: ExplainPlan mock node tree
	interface PlanNode {
		type: string;
		relation?: string;
		alias?: string;
		cost: string;
		rows: number;
		width: number;
		actual?: { rows: number; loops: number; time: string };
		children?: PlanNode[];
	}

	const mockPlan: PlanNode = {
		type: 'Hash Join',
		cost: '0.00..482.50',
		rows: 1200,
		width: 64,
		actual: { rows: 1183, loops: 1, time: '12.842' },
		children: [
			{
				type: 'Seq Scan',
				relation: 'orders',
				alias: 'o',
				cost: '0.00..148.00',
				rows: 8000,
				width: 32,
				actual: { rows: 8000, loops: 1, time: '2.101' },
			},
			{
				type: 'Hash',
				cost: '22.00..22.00',
				rows: 1000,
				width: 32,
				actual: { rows: 1000, loops: 1, time: '0.943' },
				children: [
					{
						type: 'Index Scan',
						relation: 'users',
						alias: 'u',
						cost: '0.29..22.00',
						rows: 1000,
						width: 32,
						actual: { rows: 1000, loops: 1, time: '0.731' },
					},
				],
			},
		],
	};

	let result = $derived($queryResult);

	const costColor = (cost: string) => {
		const val = parseFloat(cost.split('..')[1] ?? cost);
		if (val > 400) return 'text-error';
		if (val > 100) return 'text-warning';
		return 'text-success';
	};
</script>

{#snippet planNode(node: PlanNode, depth: number)}
	<div class="flex flex-col" style="padding-left: {depth * 16}px">
		<div class="flex items-center gap-2 py-1.5 px-2 rounded hover:bg-base-300/50 transition-colors">
			{#if depth > 0}
				<span class="opacity-20 font-mono text-xs">└</span>
			{/if}
			<span class="text-xs font-semibold">{node.type}</span>
			{#if node.relation}
				<span class="text-xs opacity-60 font-mono">on {node.relation}{node.alias ? ` (${node.alias})` : ''}</span>
			{/if}
			<div class="flex-1"></div>
			<span class="text-xs font-mono opacity-50">cost={node.cost}</span>
			<span class="text-xs font-mono {costColor(node.cost)}">rows~{node.rows}</span>
			{#if node.actual}
				<span class="text-xs opacity-40">actual: {node.actual.rows}r · {node.actual.time}ms</span>
			{/if}
		</div>
		{#if node.children}
			{#each node.children as child}
				{@render planNode(child, depth + 1)}
			{/each}
		{/if}
	</div>
{/snippet}

<div class="explain-plan flex flex-col h-full overflow-hidden bg-base-200">
	<div class="px-3 py-1.5 border-b border-base-300 text-xs font-semibold opacity-60 flex-shrink-0 flex items-center gap-2">
		<span>Explain Plan</span>
		{#if !result}
			<span class="badge badge-outline badge-xs opacity-40">run a query first</span>
		{/if}
	</div>

	<div class="flex-1 overflow-y-auto p-3">
		{#if result?.error}
			<div class="text-xs text-error opacity-70">{result.error}</div>
		{:else}
			<!-- Plan summary -->
			<div class="flex gap-3 mb-3 flex-wrap">
				<div class="bg-base-100 rounded px-3 py-1.5 text-xs border border-base-300">
					<div class="opacity-40">Total Cost</div>
					<div class="font-mono font-semibold {costColor(mockPlan.cost)}">{mockPlan.cost.split('..')[1]}</div>
				</div>
				<div class="bg-base-100 rounded px-3 py-1.5 text-xs border border-base-300">
					<div class="opacity-40">Est. Rows</div>
					<div class="font-mono font-semibold">{mockPlan.rows}</div>
				</div>
				{#if mockPlan.actual}
					<div class="bg-base-100 rounded px-3 py-1.5 text-xs border border-base-300">
						<div class="opacity-40">Actual Time</div>
						<div class="font-mono font-semibold">{mockPlan.actual.time} ms</div>
					</div>
				{/if}
			</div>

			<!-- Plan tree -->
			<div class="text-xs font-mono bg-base-100 border border-base-300 rounded p-2">
				{@render planNode(mockPlan, 0)}
			</div>
		{/if}
	</div>
</div>
