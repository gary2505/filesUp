<!--
FILE: src/lib/db1hub/import-export/steps/IEStepPreview.svelte
PURPOSE: Step 5 — Preview first N rows + validation warnings
         Shows mock/sampled data before the operation runs.
         For import: shows file rows + per-row validation status.
         For export: shows a sample of the source rows.
-->
<script lang="ts">
	// 🔍 SEARCH: "IEStepPreview" | "import-export preview step"
	// CRITICAL for next agent:
	// 1) previewRows fetched from backend via safeInvoke — use [] as fallback
	// 2) validationSummary shows OK / warning / skip counts before run
	// 3) This is a read-only step — no edits, only display
	// 4) For Redis: show matching key count + sample key list

	import type { ImportExportState, Db1DriverCapabilities } from '../import-export.types';

	interface Props {
		state: ImportExportState;
		caps: Db1DriverCapabilities;
		patch: (p: Partial<ImportExportState>) => void;
	}
	let { state, caps, patch }: Props = $props();

	// Placeholder preview data — real data fetched from backend in future iteration
	const placeholderColumns = ['id', 'name', 'email', 'created_at'];
	const placeholderRows = [
		['1', 'Ana Silva', 'ana@example.com', '2026-01-12'],
		['2', 'Ben Torres', 'ben@example.com', '2026-02-03'],
		['3', 'Clara Moon', 'clara@example.com', '2026-03-17'],
	];

	const isImport = $derived(state.direction === 'import' || state.direction === 'restore');

	const okCount = $derived(state.columnMappings.filter((m) => m.action !== 'skip').length);
	const warnCount = $derived(state.columnMappings.filter((m) => !!m.parseWarning).length);
	const skipCount = $derived(state.columnMappings.filter((m) => m.action === 'skip').length);
</script>

<div class="space-y-4 max-w-2xl">
	<p class="text-sm font-medium">Preview <span class="opacity-50 text-xs">(first {caps.previewRowCount} rows)</span></p>

	<!-- Validation summary (import only) -->
	{#if isImport && state.columnMappings.length > 0}
		<div class="flex gap-4 text-xs">
			<span class="text-success">✓ {okCount} columns OK</span>
			{#if warnCount > 0}<span class="text-warning">⚠ {warnCount} warnings</span>{/if}
			{#if skipCount > 0}<span class="opacity-50">{skipCount} skipped</span>{/if}
		</div>
	{/if}

	<!-- Redis preview: key list -->
	{#if caps.adapterGroup === 'redis'}
		<div class="border border-base-300 rounded-lg p-3 space-y-2">
			<p class="text-xs opacity-60">Matching keys preview</p>
			<div class="flex flex-col gap-0.5">
				{#each ['user:1', 'user:2', 'user:3', 'session:abc123'] as key}
					<div class="font-mono text-xs px-2 py-0.5 rounded bg-base-200">{key}</div>
				{/each}
				<div class="text-xs opacity-40 mt-1">... (actual count will appear after scan)</div>
			</div>
		</div>
	{:else}
		<!-- Table row preview -->
		<div class="overflow-x-auto border border-base-300 rounded-lg">
			<table class="table table-xs w-full">
				<thead>
					<tr class="bg-base-200">
						{#each placeholderColumns as col}
							<th class="text-xs font-mono">{col}</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each placeholderRows as row}
						<tr>
							{#each row as cell}
								<td class="text-xs font-mono">{cell}</td>
							{/each}
						</tr>
					{/each}
					<tr>
						<td colspan={placeholderColumns.length} class="text-xs opacity-30 text-center py-2">
							Live preview loads when backend command is available
						</td>
					</tr>
				</tbody>
			</table>
		</div>
	{/if}

	<!-- Driver warnings reminder -->
	{#if caps.warnings.length > 0}
		<div class="flex flex-col gap-1">
			{#each caps.warnings as w}
				<div class="alert alert-warning py-2 text-xs">{w}</div>
			{/each}
		</div>
	{/if}
</div>
