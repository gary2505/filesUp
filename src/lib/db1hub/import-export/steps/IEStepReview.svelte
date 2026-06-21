<!--
FILE: src/lib/db1hub/import-export/steps/IEStepReview.svelte
PURPOSE: Step 6 — Review generated command / operation summary before running.
         SQL drivers: show generated SQL command (COPY / INSERT / BULK INSERT / etc.)
         NoSQL drivers: show structured operation summary (no fake SQL)
-->
<script lang="ts">
	// 🔍 SEARCH: "IEStepReview" | "import-export review step"
	// CRITICAL for next agent:
	// 1) SQL review shows the actual command that will be run (generated from state)
	// 2) NoSQL (MongoDB/Redis/Cassandra) shows a structured summary — NOT fake SQL
	// 3) This step is read-only — Back button goes to previous step
	// 4) "Start Export/Import" button is rendered in parent panel footer

	import type { ImportExportState, Db1DriverCapabilities } from '../import-export.types';
	import { isSqlDialect } from '../import-export.types';

	interface Props {
		state: ImportExportState;
		caps: Db1DriverCapabilities;
		patch: (p: Partial<ImportExportState>) => void;
	}
	let { state, caps, patch }: Props = $props();

	const isSql = $derived(isSqlDialect(state.driver));

	// ── Generate command preview text ────────────────────────────────────
	const commandPreview = $derived(generateCommandPreview(state));

	function generateCommandPreview(s: ImportExportState): string {
		const obj = s.schema ? `${s.schema}.${s.objectName}` : s.objectName;
		if (!obj) return '-- Select a source object first';

		if (s.direction === 'export') {
			if (s.driver === 'postgresql' && s.format === 'csv') {
				const cols = s.columnMappings.filter((m) => m.action !== 'skip').map((m) => m.sourceColumn).join(', ');
				return `COPY ${obj}${cols ? ` (${cols})` : ''}\nTO '/path/to/output.csv'\nCSV${s.csvOptions.includeHeaders ? ' HEADER' : ''}\nDELIMITER '${s.csvOptions.delimiter}'\nENCODING '${s.csvOptions.encoding}';`;
			}
			if ((s.driver === 'mysql' || s.driver === 'mariadb') && s.format === 'csv') {
				return `SELECT *\nFROM ${obj}\nINTO OUTFILE '/path/to/output.csv'\nFIELDS TERMINATED BY '${s.csvOptions.delimiter}'\n${s.csvOptions.includeHeaders ? '' : ''}ENCLOSED BY '"'\nLINES TERMINATED BY '\\n';`;
			}
			if (s.driver === 'duckdb' && s.format === 'parquet') {
				return `COPY ${obj}\nTO '/path/to/output.parquet'\n(FORMAT PARQUET, COMPRESSION '${s.parquetOptions.compression.toUpperCase()}');`;
			}
			if (s.driver === 'duckdb' && s.format === 'native_dump') {
				return `EXPORT DATABASE '/path/to/export_dir'\n(FORMAT PARQUET);`;
			}
			if (s.format === 'sql_insert') {
				return `-- INSERT INTO statements will be generated\n-- Source: ${obj}\n-- Rows: ${s.rowSource === 'all_rows' ? 'all' : s.rowSource}`;
			}
		}

		if (s.direction === 'import') {
			if (s.driver === 'postgresql' && s.format === 'csv') {
				return `COPY ${obj}\nFROM '/path/to/input.csv'\nCSV${s.csvOptions.includeHeaders ? ' HEADER' : ''}\nDELIMITER '${s.csvOptions.delimiter}'\nENCODING '${s.csvOptions.encoding}';`;
			}
			if (s.driver === 'duckdb' && s.format === 'native_dump') {
				return `IMPORT DATABASE '/path/to/export_dir';`;
			}
		}

		return `-- ${s.direction.toUpperCase()} ${obj}\n-- Format: ${s.format ?? 'N/A'}\n-- Driver: ${s.driver}`;
	}

	// ── NoSQL operation summary ──────────────────────────────────────────
	const noSqlSummary = $derived(generateNoSqlSummary(state));

	function generateNoSqlSummary(s: ImportExportState): Record<string, string> {
		if (s.driver === 'mongodb') {
			return {
				Operation:   s.direction === 'export' ? 'Export collection' : 'Import collection',
				Collection:  s.objectName || '(not set)',
				Format:      s.format ?? 'JSON',
				'JSON type': s.jsonOptions.extendedJson ? 'Extended JSON' : 'Relaxed JSON',
				Filter:      s.rowSource === 'current_filter' ? 'Current filter applied' : 'All documents',
			};
		}
		if (s.driver === 'redis') {
			return {
				Operation:    s.direction === 'export' ? 'Export keys' : 'Import keys',
				'Key pattern': s.redisKeyPattern,
				'Data types':  s.redisDataTypes.join(', '),
				TTL:           s.redisIncludeTtl ? 'Included' : 'Excluded',
				Conflict:      s.redisConflictMode,
			};
		}
		if (s.driver === 'cassandra') {
			return {
				Operation: s.direction === 'export' ? 'COPY TO' : 'COPY FROM',
				Table:     s.objectName || '(not set)',
				Format:    'CSV',
				Note:      s.direction === 'import' ? 'Primary-key values required in all rows.' : '',
			};
		}
		return { Operation: `${s.direction} ${s.objectName}` };
	}
</script>

<div class="space-y-4 max-w-2xl">
	<p class="text-sm font-medium">Review</p>

	{#if isSql}
		<!-- SQL command preview -->
		<div class="border border-base-300 rounded-lg overflow-hidden">
			<div class="bg-base-200 px-3 py-1.5 text-xs font-medium opacity-60">Generated command</div>
			<pre class="p-3 font-mono text-xs whitespace-pre-wrap overflow-x-auto bg-base-100 text-base-content">{commandPreview}</pre>
		</div>
	{:else}
		<!-- NoSQL operation summary -->
		<div class="border border-base-300 rounded-lg overflow-hidden">
			<div class="bg-base-200 px-3 py-1.5 text-xs font-medium opacity-60">Operation summary</div>
			<div class="p-3 space-y-2">
				{#each Object.entries(noSqlSummary) as [key, val]}
					{#if val}
						<div class="flex gap-3 text-xs">
							<span class="opacity-50 w-28 shrink-0">{key}</span>
							<span class="font-medium">{val}</span>
						</div>
					{/if}
				{/each}
			</div>
		</div>
	{/if}

	<!-- Warnings reminder -->
	{#if caps.warnings.length > 0}
		<div class="flex flex-col gap-1">
			{#each caps.warnings as w}
				<div class="alert alert-warning py-2 text-xs">{w}</div>
			{/each}
		</div>
	{/if}

	<p class="text-xs opacity-50">Click <strong>Start {state.direction.charAt(0).toUpperCase() + state.direction.slice(1)}</strong> to proceed.</p>
</div>
