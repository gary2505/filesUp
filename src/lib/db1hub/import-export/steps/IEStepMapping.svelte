<!--
FILE: src/lib/db1hub/import-export/steps/IEStepMapping.svelte
PURPOSE: Step 4 — Column / field mapping (import only, SQL drivers)
         Maps file columns → target table columns with type + action.
         Shows parse warnings inline per row.
         Not shown for NoSQL Object mode.
-->
<script lang="ts">
	// 🔍 SEARCH: "IEStepMapping" | "import column mapping step"
	// CRITICAL for next agent:
	// 1) columnMappings are populated by parent from file-header detection (backend command)
	// 2) Until backend detection is ready, show editable placeholder rows
	// 3) 'skip' action hides the column from the import
	// 4) 'convert' action means a type cast will be applied at import time
	// 5) parseWarning shows inline per row (e.g. 'Date format ambiguous')

	import type { ImportExportState, Db1DriverCapabilities, Db1ColumnMapping, MappingAction } from '../import-export.types';

	interface Props {
		state: ImportExportState;
		caps: Db1DriverCapabilities;
		patch: (p: Partial<ImportExportState>) => void;
	}
	let { state, caps, patch }: Props = $props();

	function setMappingField<K extends keyof Db1ColumnMapping>(idx: number, key: K, value: Db1ColumnMapping[K]) {
		const mappings = state.columnMappings.map((m, i) =>
			i === idx ? { ...m, [key]: value } : m
		);
		patch({ columnMappings: mappings });
	}

	const ACTION_LABELS: Record<MappingAction, string> = {
		import:  'Import',
		skip:    'Skip',
		convert: 'Convert',
	};

	const okCount = $derived(state.columnMappings.filter((m) => m.action !== 'skip').length);
	const skipCount = $derived(state.columnMappings.filter((m) => m.action === 'skip').length);
	const warnCount = $derived(state.columnMappings.filter((m) => !!m.parseWarning).length);
</script>

<div class="space-y-3 max-w-2xl">
	<div class="flex items-center justify-between">
		<p class="text-sm font-medium">Column mapping</p>
		<div class="flex gap-3 text-xs opacity-60">
			<span>{okCount} importing</span>
			{#if skipCount > 0}<span class="text-warning">{skipCount} skipped</span>{/if}
			{#if warnCount > 0}<span class="text-error">{warnCount} warnings</span>{/if}
		</div>
	</div>

	{#if state.columnMappings.length === 0}
		<div class="alert alert-info py-2 text-xs">
			Column detection will run automatically when you proceed past this step.
			You can review and adjust mappings here after detection.
		</div>
	{:else}
		<div class="overflow-x-auto border border-base-300 rounded-lg">
			<table class="table table-xs w-full">
				<thead>
					<tr class="bg-base-200">
						<th class="text-xs font-medium">File column</th>
						<th class="text-xs font-medium">Target column</th>
						<th class="text-xs font-medium">Source type</th>
						<th class="text-xs font-medium">Target type</th>
						<th class="text-xs font-medium">Action</th>
					</tr>
				</thead>
				<tbody>
					{#each state.columnMappings as mapping, i}
						<tr class:opacity-40={mapping.action === 'skip'}>
							<td class="font-mono text-xs">{mapping.sourceColumn}</td>
							<td>
								<input
									class="input input-xs input-bordered w-full font-mono"
									type="text"
									value={mapping.targetColumn}
									oninput={(e) => setMappingField(i, 'targetColumn', e.currentTarget.value)}
								/>
							</td>
							<td class="font-mono text-xs opacity-60">{mapping.sourceType}</td>
							<td class="font-mono text-xs">{mapping.targetType}</td>
							<td>
								<select
									class="select select-xs select-bordered"
									value={mapping.action}
									onchange={(e) => setMappingField(i, 'action', e.currentTarget.value as MappingAction)}
								>
									{#each Object.keys(ACTION_LABELS) as a}
										<option value={a}>{ACTION_LABELS[a as MappingAction]}</option>
									{/each}
								</select>
							</td>
						</tr>
						{#if mapping.parseWarning}
							<tr>
								<td colspan="5" class="text-xs text-warning py-0.5 pl-2">
									⚠ {mapping.parseWarning}
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>
