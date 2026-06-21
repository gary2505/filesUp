<!--
FILE: src/lib/db1hub/import-export/steps/IEStepFormat.svelte
PURPOSE: Step 3 — Format selector + format-specific options
         Only shows formats from caps.exportFormats / caps.importFormats.
         Never shows Parquet for SQL Server, never SQL dump for Redis, etc.
-->
<script lang="ts">
	// 🔍 SEARCH: "IEStepFormat" | "import-export format selector"
	// CRITICAL for next agent:
	// 1) Format list comes from caps — never hardcode driver checks here
	// 2) CSV options (delimiter, encoding, headers, NULL) always shown for csv format
	// 3) JSON options (pretty, extendedJson) shown for json/extended_json
	// 4) Parquet options (compression) shown for parquet
	// 5) native_dump shows label text only (no options — handled by backend command)

	import type { ImportExportState, Db1DriverCapabilities, ExportFormat, ImportFormat } from '../import-export.types';

	interface Props {
		state: ImportExportState;
		caps: Db1DriverCapabilities;
		patch: (p: Partial<ImportExportState>) => void;
	}
	let { state, caps, patch }: Props = $props();

	const isExport = $derived(state.direction === 'export' || state.direction === 'backup' || state.direction === 'transfer');
	const formats = $derived(isExport ? caps.exportFormats : caps.importFormats);

	const formatLabels = $derived<Record<string, string>>({
		csv:           'CSV',
		json:          'JSON',
		jsonl:         'JSON Lines (JSONL)',
		extended_json: 'Extended JSON (MongoDB)',
		sql_insert:    'SQL INSERT statements',
		parquet:       'Parquet',
		xlsx:          'Excel (XLSX)',
		native_dump:   caps.nativeDumpLabel ?? 'Native Dump',
		redis_json:    'JSON (Redis key dump)',
		cassandra_csv: 'CSV (Cassandra COPY)',
	});

	function selectFormat(f: string) {
		patch({ format: f as ExportFormat });
	}
</script>

<div class="space-y-4 max-w-lg">
	<p class="text-sm font-medium">Format</p>

	<!-- Format buttons -->
	<div class="flex flex-wrap gap-2">
		{#each formats as f}
			<button
				type="button"
				class="btn btn-sm"
				class:btn-primary={state.format === f}
				class:btn-outline={state.format !== f}
				onclick={() => selectFormat(f)}
			>
				{formatLabels[f] ?? f}
			</button>
		{/each}
	</div>

	<!-- CSV options -->
	{#if state.format === 'csv' || state.format === 'cassandra_csv'}
		<div class="border border-base-300 rounded-lg p-3 space-y-3">
			<p class="text-xs font-medium opacity-70">CSV options</p>

			{#if isExport}
				<label class="flex items-center gap-2 cursor-pointer">
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={state.csvOptions.includeHeaders}
						onchange={(e) => patch({ csvOptions: { ...state.csvOptions, includeHeaders: e.currentTarget.checked } })}
					/>
					<span class="label-text text-xs">Include header row</span>
				</label>
			{/if}

			<div class="grid grid-cols-2 gap-3">
				<label class="form-control">
					<span class="label-text text-xs mb-1">Delimiter</span>
					<input
						class="input input-sm input-bordered w-full font-mono"
						type="text"
						maxlength="3"
						value={state.csvOptions.delimiter}
						oninput={(e) => patch({ csvOptions: { ...state.csvOptions, delimiter: e.currentTarget.value } })}
					/>
				</label>

				<label class="form-control">
					<span class="label-text text-xs mb-1">Encoding</span>
					<select
						class="select select-sm select-bordered w-full"
						value={state.csvOptions.encoding}
						onchange={(e) => patch({ csvOptions: { ...state.csvOptions, encoding: e.currentTarget.value } })}
					>
						<option>UTF-8</option>
						<option>UTF-16</option>
						<option>ISO-8859-1</option>
						<option>Windows-1252</option>
					</select>
				</label>

				<label class="form-control">
					<span class="label-text text-xs mb-1">NULL value</span>
					<input
						class="input input-sm input-bordered w-full"
						type="text"
						placeholder="(empty)"
						value={state.csvOptions.nullValue}
						oninput={(e) => patch({ csvOptions: { ...state.csvOptions, nullValue: e.currentTarget.value } })}
					/>
				</label>
			</div>

			<!-- Cassandra PK warning -->
			{#if state.format === 'cassandra_csv' && !isExport}
				<div class="alert alert-warning py-2 text-xs">
					Import requires primary-key values in all rows. For very large datasets, use a bulk loader instead.
				</div>
			{/if}
		</div>
	{/if}

	<!-- JSON options -->
	{#if state.format === 'json' || state.format === 'jsonl' || state.format === 'extended_json'}
		<div class="border border-base-300 rounded-lg p-3 space-y-3">
			<p class="text-xs font-medium opacity-70">JSON options</p>

			{#if isExport && state.format === 'json'}
				<label class="flex items-center gap-2 cursor-pointer">
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={state.jsonOptions.pretty}
						onchange={(e) => patch({ jsonOptions: { ...state.jsonOptions, pretty: e.currentTarget.checked } })}
					/>
					<span class="label-text text-xs">Pretty print (indented)</span>
				</label>
			{/if}

			{#if caps.adapterGroup === 'mongodb'}
				<label class="flex items-center gap-2 cursor-pointer">
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={state.jsonOptions.extendedJson}
						onchange={(e) => patch({ jsonOptions: { ...state.jsonOptions, extendedJson: e.currentTarget.checked } })}
					/>
					<span class="label-text text-xs">Use Extended JSON (preserves BSON types)</span>
				</label>

				{#if !state.jsonOptions.extendedJson && isExport}
					<div class="alert alert-info py-2 text-xs">
						Relaxed JSON is suitable for reading. For backups, Extended JSON preserves types like ObjectId and Decimal128.
					</div>
				{/if}
			{/if}

		</div>
	{/if}

	<!-- MongoDB CSV warning (shown when csv is selected for mongodb) -->
	{#if caps.adapterGroup === 'mongodb' && state.format === 'csv'}
		<div class="alert alert-warning py-2 text-xs">
			CSV export may lose type information and is not suitable for backups. Use JSON or Extended JSON instead.
		</div>
	{/if}

	<!-- Parquet options -->
	{#if state.format === 'parquet'}
		<div class="border border-base-300 rounded-lg p-3 space-y-3">
			<p class="text-xs font-medium opacity-70">Parquet options</p>
			<label class="form-control">
				<span class="label-text text-xs mb-1">Compression</span>
				<select
					class="select select-sm select-bordered w-full"
					value={state.parquetOptions.compression}
					onchange={(e) => patch({ parquetOptions: { ...state.parquetOptions, compression: e.currentTarget.value as typeof state.parquetOptions.compression } })}
				>
					<option value="snappy">Snappy (recommended)</option>
					<option value="gzip">Gzip</option>
					<option value="zstd">Zstandard</option>
					<option value="none">None</option>
				</select>
			</label>
		</div>
	{/if}

	<!-- Native dump info -->
	{#if state.format === 'native_dump'}
		<div class="alert alert-info py-2 text-xs">
			Uses <strong>{caps.nativeDumpLabel ?? 'native dump tool'}</strong> — runs locally.
			Ensure the required CLI tool is installed and available in PATH.
		</div>
	{/if}

	<!-- Redis JSON info -->
	{#if state.format === 'redis_json'}
		<div class="alert alert-info py-2 text-xs">
			Exports matching keys as a JSON array. Each entry includes key name, type, TTL, and value.
		</div>
	{/if}
</div>
