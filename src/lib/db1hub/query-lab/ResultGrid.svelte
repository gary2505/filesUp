<!--
FILE: src/lib/db1hub/query-lab/ResultGrid.svelte
PURPOSE: P3 result grid — renders queryResult from store. Columns + scrollable rows.
         Shows error state, empty state, and row count + duration in footer.
-->
<script lang="ts">
	// 🔍 SEARCH: ResultGrid queryResult store consumer
	import { queryResult, queryRunning } from '../stores/query-lab.store';
	import type { QueryRow } from '../stores/query-lab.store';

	let result = $derived($queryResult);
	let running = $derived($queryRunning);

	// 🔍 SEARCH: ResultGrid export CSV JSON
	function toCSV(columns: string[], rows: QueryRow[]): string {
		const header = columns.join(',');
		const body = rows.map((r) =>
			columns.map((c) => {
				const v = r[c] ?? '';
				return typeof v === 'string' && (v.includes(',') || v.includes('"') || v.includes('\n'))
					? `"${v.replace(/"/g, '""')}"`
					: String(v);
			}).join(',')
		).join('\n');
		return `${header}\n${body}`;
	}

	function copyCSV() {
		if (!result || result.error) return;
		navigator.clipboard.writeText(toCSV(result.columns, result.rows));
	}

	function copyJSON() {
		if (!result || result.error) return;
		navigator.clipboard.writeText(JSON.stringify(result.rows, null, 2));
	}
</script>

<div class="result-grid flex flex-col h-full overflow-hidden text-sm">
	{#if running}
		<div class="flex-1 flex items-center justify-center gap-2 text-base-content/50">
			<span class="loading loading-spinner loading-sm"></span>
			<span>Running query…</span>
		</div>

	{:else if result === null}
		<div class="flex-1 flex items-center justify-center text-base-content/30 text-xs">
			Run a query to see results
		</div>

	{:else if result.error}
		<div class="flex-1 p-4">
			<div class="alert alert-error text-xs">
				<span class="font-mono">{result.error}</span>
			</div>
		</div>

	{:else if result.rows.length === 0}
		<div class="flex-1 flex items-center justify-center text-base-content/40 text-xs">
			Query returned 0 rows
		</div>

	{:else}
		<!-- Scrollable table -->
		<div class="flex-1 overflow-auto">
			<table class="table table-xs table-pin-rows w-full">
				<thead>
					<tr>
						{#each result.columns as col}
							<th class="bg-base-300 text-base-content/70 font-mono text-xs whitespace-nowrap">{col}</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each result.rows as row, i}
						<tr class:bg-base-200={i % 2 === 1}>
							{#each result.columns as col}
								<td class="font-mono text-xs whitespace-nowrap max-w-[200px] overflow-hidden text-ellipsis">
									{row[col] ?? 'NULL'}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<!-- Footer: row count + duration + export -->
		<div class="flex items-center gap-3 px-3 py-1 border-t border-base-300 bg-base-200 text-xs opacity-60 flex-shrink-0">
			<span>{result.rowCount} row{result.rowCount !== 1 ? 's' : ''}</span>
			<span>·</span>
			<span>{result.durationMs} ms</span>
			<span class="flex-1"></span>
			<button class="btn btn-ghost btn-xs opacity-60 hover:opacity-100" onclick={copyCSV} title="Copy as CSV">CSV</button>
			<button class="btn btn-ghost btn-xs opacity-60 hover:opacity-100" onclick={copyJSON} title="Copy as JSON">JSON</button>
		</div>
	{/if}
</div>
