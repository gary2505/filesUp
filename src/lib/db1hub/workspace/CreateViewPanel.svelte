<!--
FILE: src/lib/db1hub/workspace/CreateViewPanel.svelte
PURPOSE: Create View designer — P2 tab, not a modal.
         Builder mode: table picker + column checkboxes + filter rows + sort + optional joins.
         SQL mode: raw SELECT editor (wraps into CREATE VIEW on execute).
         Result preview: runs SELECT … LIMIT 100 before creating.
         SQL preview: always shows final CREATE VIEW DDL.
-->
<script lang="ts">
	// 🔍 SEARCH: "create view panel" | "new view designer" | "view builder"
	// CRITICAL for next agent:
	// 1) viewSql is $derived from builderState — never set it directly in Builder mode
	// 2) manualSqlEdit flag: when true, Builder reflects "SQL was manually edited" — don't clobber
	// 3) safeInvoke returns null on any backend error — show createError, keep tab open
	// 4) onCreated fires BEFORE onClose (same pattern as CreateTablePanel)
	// 5) Preview runs the SELECT body only (no CREATE VIEW wrapper) with LIMIT 100
	// 6) SQLite: CREATE TEMP VIEW, IF NOT EXISTS, schema-qualified ("main"."name")
	import { safeInvoke } from '../system/ipc';
	import type { BackendSchemaObject } from '../types/db1hub.types';

	interface FilterRow {
		id: string;
		column: string;
		op: string;
		value: string;
	}

	interface JoinRow {
		id: string;
		table: string;
		leftCol: string;
		rightCol: string;
		type: 'INNER JOIN' | 'LEFT JOIN' | 'LEFT OUTER JOIN' | 'CROSS JOIN';
	}

	interface SortRow {
		id: string;
		column: string;
		dir: 'ASC' | 'DESC';
	}

	interface PreviewRow {
		[col: string]: unknown;
	}

	interface Props {
		dbId: string;
		dbLabel?: string;
		driver?: string;
		onClose: () => void;
		onCreated: (viewName: string) => void;
	}
	let { dbId, dbLabel = 'Database', driver = 'sqlite', onClose, onCreated }: Props = $props();

	// ── Mode ─────────────────────────────────────────────────────────────
	type TabMode = 'builder' | 'sql';
	let mode = $state<TabMode>('builder');

	// ── View identity ─────────────────────────────────────────────────────
	let viewName   = $state('');
	let schema     = $state('main');
	let temporary  = $state(false);

	// ── Schema loading ────────────────────────────────────────────────────
	// 🔍 SEARCH: "create-view schema objects" — loads tables/views for the builder
	let schemaObjects = $state<BackendSchemaObject[]>([]);
	let schemaLoading = $state(false);

	$effect(() => {
		if (!dbId) return;
		schemaLoading = true;
		safeInvoke<BackendSchemaObject[] | null>('db_schema', { connectionId: dbId }, () => null).then((res) => {
			schemaObjects = res ?? [];
			schemaLoading = false;
		});
	});

	let tables = $derived(schemaObjects.filter((o) => o.kind === 'table'));

	// ── Builder state ─────────────────────────────────────────────────────
	let fromTable     = $state('');
	// 🔍 SEARCH: "selected columns set" — Set of column names checked in the builder
	let selectedCols  = $state<Set<string>>(new Set());
	// ordered list for display (preserves check order)
	let colOrder      = $state<string[]>([]);
	let filters       = $state<FilterRow[]>([]);
	let sorts         = $state<SortRow[]>([]);
	let joins         = $state<JoinRow[]>([]);
	let showJoins     = $state(false);

	// columns available on fromTable (+ joined tables)
	let fromTableObj  = $derived(tables.find((t) => t.name === fromTable) ?? null);
	let fromCols      = $derived(fromTableObj?.columns.map((c) => c.name) ?? []);

	// All joined table column names — for filter / sort dropdowns
	let allQueryCols  = $derived.by<string[]>(() => {
		const base = fromCols.map((c) => (fromTable ? `${fromTable}.${c}` : c));
		const joined = joins.flatMap((j) => {
			const obj = tables.find((t) => t.name === j.table);
			return (obj?.columns ?? []).map((c) => `${j.table}.${c.name}`);
		});
		// unqualified names for simple queries (no joins)
		if (joins.length === 0) return fromCols;
		return [...base, ...joined];
	});

	const FILTER_OPS = ['=', '!=', '>', '>=', '<', '<=', 'LIKE', 'NOT LIKE', 'IS NULL', 'IS NOT NULL'];
	const JOIN_TYPES: JoinRow['type'][] = ['INNER JOIN', 'LEFT JOIN', 'LEFT OUTER JOIN', 'CROSS JOIN'];

	function toggleCol(col: string) {
		if (selectedCols.has(col)) {
			selectedCols.delete(col);
			selectedCols = new Set(selectedCols);
			colOrder = colOrder.filter((c) => c !== col);
		} else {
			selectedCols.add(col);
			selectedCols = new Set(selectedCols);
			colOrder = [...colOrder, col];
		}
		manualSqlEdit = false;
	}

	function addFilter() {
		filters = [...filters, { id: crypto.randomUUID(), column: fromCols[0] ?? '', op: '=', value: '' }];
	}
	function removeFilter(id: string) { filters = filters.filter((f) => f.id !== id); }

	function addSort() {
		sorts = [...sorts, { id: crypto.randomUUID(), column: fromCols[0] ?? '', dir: 'ASC' }];
	}
	function removeSort(id: string) { sorts = sorts.filter((s) => s.id !== id); }

	function addJoin() {
		const next = tables.find((t) => t.name !== fromTable);
		if (!next) return;
		joins = [...joins, { id: crypto.randomUUID(), table: next.name, leftCol: fromCols[0] ?? '', rightCol: next.columns[0]?.name ?? '', type: 'INNER JOIN' }];
	}
	function removeJoin(id: string) { joins = joins.filter((j) => j.id !== id); }

	// ── Builder → SQL derivation ──────────────────────────────────────────
	// 🔍 SEARCH: "builder sql derivation" — $derived.by computes SELECT body from builder state
	// CRITICAL for next agent: only used when manualSqlEdit === false
	let builtSelectBody = $derived.by(() => {
		if (!fromTable) return '';
		// Columns — auto-add AS alias for names with special characters (e.g. hyphens)
		const cols = colOrder.length > 0
			? colOrder.map((c) => {
				const esc = c.replace(/"/g, '""');
				const ref = joins.length > 0 ? `"${fromTable}"."${esc}"` : `"${esc}"`;
				return /[^A-Za-z0-9_]/.test(c) ? `${ref} AS "${esc}"` : ref;
			  }).join(', ')
			: (joins.length > 0 ? `"${fromTable}".*` : '*');

		// FROM + JOINs
		let fromClause = `FROM "${fromTable}"`;
		for (const j of joins) {
			const lq = `"${fromTable}"."${j.leftCol}"`;
			const rq = `"${j.table}"."${j.rightCol}"`;
			fromClause += `\n${j.type} "${j.table}" ON ${lq} = ${rq}`;
		}

		// WHERE
		const whereParts: string[] = [];
		for (const f of filters) {
			if (!f.column) continue;
			const col = joins.length > 0 ? `"${f.column.replace('.', '"."')}"` : `"${f.column}"`;
			if (f.op === 'IS NULL' || f.op === 'IS NOT NULL') {
				whereParts.push(`${col} ${f.op}`);
			} else if (f.op === 'LIKE' || f.op === 'NOT LIKE') {
				whereParts.push(`${col} ${f.op} '${f.value.replace(/'/g, "''")}'`);
			} else {
				const numVal = !isNaN(Number(f.value)) && f.value.trim() !== '';
				whereParts.push(`${col} ${f.op} ${numVal ? f.value : `'${f.value.replace(/'/g, "''")}'`}`);
			}
		}
		const whereClause = whereParts.length > 0 ? `\nWHERE ${whereParts.join('\n  AND ')}` : '';

		// ORDER BY
		const orderParts = sorts.map((s) => {
			const col = joins.length > 0 ? `"${s.column.replace('.', '"."')}"` : `"${s.column}"`;
			return `${col} ${s.dir}`;
		});
		const orderClause = orderParts.length > 0 ? `\nORDER BY ${orderParts.join(', ')}` : '';

		return `SELECT ${cols}\n${fromClause}${whereClause}${orderClause}`;
	});

	// ── Manual SQL mode ───────────────────────────────────────────────────
	let manualSqlEdit = $state(false);
	let sqlBody       = $state('');

	// keep sqlBody in sync when builder changes (unless user has manually edited)
	$effect(() => {
		const built = builtSelectBody;
		if (!manualSqlEdit) sqlBody = built;
	});

	// ── Full CREATE VIEW DDL preview ──────────────────────────────────────
	// 🔍 SEARCH: "create view ddl preview"
	// CRITICAL for next agent: IF NOT EXISTS is always emitted — no checkbox
	let ddlPreview = $derived.by(() => {
		const name = viewName.trim() || '<view_name>';
		const schemaPrefix = schema && schema !== 'main' ? `"${schema}".` : '';
		const tempKw = temporary ? 'TEMP ' : '';
		const body   = sqlBody.trim() || '-- SELECT …';
		return `CREATE ${tempKw}VIEW IF NOT EXISTS ${schemaPrefix}"${name}" AS\n${body};`;
	});

	// ── Preview ───────────────────────────────────────────────────────────
	let previewRows    = $state<PreviewRow[]>([]);
	let previewCols    = $state<string[]>([]);
	let previewLoading = $state(false);
	let previewError   = $state<string | null>(null);

	async function runPreview() {
		if (!sqlBody.trim()) return;
		previewLoading = true;
		previewError = null;
		const sql = `${sqlBody.trim().replace(/;$/, '')}\nLIMIT 100`;
		const res = await safeInvoke<{ columns: string[]; rows: unknown[][] } | null>(
			'db_query', { connectionId: dbId, sql }, () => null
		);
		previewLoading = false;
		if (!res) { previewError = 'Query failed. Check your SQL.'; previewCols = []; previewRows = []; return; }
		previewCols = res.columns;
		previewRows = res.rows.map((row) =>
			Object.fromEntries(res.columns.map((col, i) => [col, row[i]]))
		);
	}

	// ── Create ────────────────────────────────────────────────────────────
	let creating    = $state(false);
	let createError = $state<string | null>(null);

	async function createView() {
		const name = viewName.trim();
		if (!name) { createError = 'View name is required.'; return; }
		if (!sqlBody.trim()) { createError = 'Query body is empty.'; return; }
		creating = true;
		createError = null;
		const res = await safeInvoke<unknown>('db_query', { connectionId: dbId, sql: ddlPreview }, () => null);
		creating = false;
		if (res === null) { createError = 'Failed to create view. Check the SQL preview for errors.'; return; }
		onCreated(name);
		onClose();
	}

	// ── Keyboard ──────────────────────────────────────────────────────────
	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') { onClose(); }
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { void createView(); }
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div class="flex flex-col h-full bg-base-100 overflow-hidden text-sm">

	<!-- ── Header ─────────────────────────────────────────────────────── -->
	<div class="flex items-center gap-2 px-4 py-3 border-b border-base-300 bg-base-200 shrink-0">
		<!-- Eye icon -->
		<svg class="w-4 h-4 text-primary shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
		</svg>
		<span class="font-semibold text-base-content">Create View</span>
		<span class="ml-auto text-xs text-base-content/50 capitalize">{driver} · {dbLabel}</span>
	</div>

	<div class="flex-1 overflow-y-auto">
		<!-- ── Identity row: View name · Schema · From table · Temporary ────────── -->
		<div class="px-4 py-3 border-b border-base-300 flex flex-wrap items-end gap-3">
			<div class="flex flex-col gap-1 flex-1 min-w-36">
				<label class="text-xs text-base-content/60 font-medium" for="cv-name">View name</label>
				<input
					id="cv-name"
					class="input input-bordered input-sm w-full bg-base-100"
					type="text"
					placeholder="e.g. active_customers"
					bind:value={viewName}
					autocomplete="off"
				/>
			</div>
			<div class="flex flex-col gap-1 w-24">
				<label class="text-xs text-base-content/60 font-medium" for="cv-schema">Schema</label>
				<select id="cv-schema" class="select select-bordered select-sm w-full bg-base-100" bind:value={schema}>
					<option value="main">main</option>
					<option value="temp">temp</option>
				</select>
			</div>
			<div class="flex flex-col gap-1 w-44">
				<span class="text-xs text-base-content/60 font-medium">From (base table)</span>
				{#if schemaLoading}
					<span class="text-xs text-base-content/50 h-8 flex items-center">Loading…</span>
				{:else}
					<select
						class="select select-bordered select-sm bg-base-100 w-full"
						bind:value={fromTable}
						onchange={() => { selectedCols = new Set(); colOrder = []; filters = []; sorts = []; joins = []; manualSqlEdit = false; }}
					>
						<option value="">— choose —</option>
						{#each tables as t}
							<option value={t.name}>{t.name}</option>
						{/each}
					</select>
				{/if}
			</div>
			<label class="flex items-center gap-2 cursor-pointer text-xs pb-1.5">
				<input type="checkbox" class="checkbox checkbox-xs" bind:checked={temporary} />
				Temporary
			</label>
		</div>

		<!-- ── Mode tabs ────────────────────────────────────────────── -->
		<div class="flex border-b border-base-300 bg-base-200 shrink-0">
			<button
				class="px-4 py-2 text-xs font-medium border-b-2 transition-colors {mode === 'builder' ? 'border-primary text-primary' : 'border-transparent text-base-content/60 hover:text-base-content'}"
				onclick={() => { mode = 'builder'; }}
			>Builder</button>
			<button
				class="px-4 py-2 text-xs font-medium border-b-2 transition-colors {mode === 'sql' ? 'border-primary text-primary' : 'border-transparent text-base-content/60 hover:text-base-content'}"
				onclick={() => { mode = 'sql'; }}
			>SQL</button>
		</div>

		<!-- ── Builder ──────────────────────────────────────────────── -->
		{#if mode === 'builder'}
			<div class="p-4 flex flex-col gap-4">

				<!-- From table -->
				<div class="flex flex-col gap-1">
					<span class="text-xs font-medium text-base-content/60">From (base table)</span>
					{#if schemaLoading}
						<span class="text-xs text-base-content/50">Loading tables…</span>
					{:else}
						<select
							class="select select-bordered select-sm bg-base-100 w-48"
							bind:value={fromTable}
							onchange={() => { selectedCols = new Set(); colOrder = []; filters = []; sorts = []; joins = []; manualSqlEdit = false; }}
						>
							<option value="">— choose table —</option>
							{#each tables as t}
								<option value={t.name}>{t.name}</option>
							{/each}
						</select>
					{/if}
				</div>

				{#if fromTable}
					<!-- Columns -->
					<div class="flex flex-col gap-1">
						<span class="text-xs font-medium text-base-content/60">Columns</span>
						<div class="grid grid-cols-2 gap-x-6 gap-y-0.5 max-h-48 overflow-y-auto border border-base-300 rounded p-2 bg-base-200">
							{#each fromCols as col}
								<label class="flex items-center gap-2 cursor-pointer text-xs py-0.5 hover:text-primary">
									<input type="checkbox" class="checkbox checkbox-xs" checked={selectedCols.has(col)} onchange={() => toggleCol(col)} />
									{col}
								</label>
							{/each}
						</div>
						{#if colOrder.length > 0}
							<div class="text-xs text-base-content/50 mt-1">
								Selected order: {colOrder.join(', ')}
							</div>
						{/if}
					</div>

					<!-- Filters -->
					<div class="flex flex-col gap-1">
						<div class="flex items-center gap-2">
							<span class="text-xs font-medium text-base-content/60">Filters (WHERE)</span>
							<button class="btn btn-xs btn-ghost text-primary" onclick={addFilter}>+ Add</button>
						</div>
						{#each filters as f (f.id)}
							<div class="flex items-center gap-2">
								<select class="select select-bordered select-xs bg-base-100 w-32" bind:value={f.column}>
									{#each allQueryCols as c}<option value={c}>{c}</option>{/each}
								</select>
								<select class="select select-bordered select-xs bg-base-100 w-28" bind:value={f.op}>
									{#each FILTER_OPS as op}<option value={op}>{op}</option>{/each}
								</select>
								{#if f.op !== 'IS NULL' && f.op !== 'IS NOT NULL'}
									<input class="input input-bordered input-xs bg-base-100 w-28" type="text" placeholder="value" bind:value={f.value} />
								{/if}
								<button class="btn btn-xs btn-ghost text-error" onclick={() => removeFilter(f.id)}>✕</button>
							</div>
						{/each}
					</div>

					<!-- Sort -->
					<div class="flex flex-col gap-1">
						<div class="flex items-center gap-2">
							<span class="text-xs font-medium text-base-content/60">Sort (ORDER BY)</span>
							<button class="btn btn-xs btn-ghost text-primary" onclick={addSort}>+ Add</button>
						</div>
						{#each sorts as s (s.id)}
							<div class="flex items-center gap-2">
								<select class="select select-bordered select-xs bg-base-100 w-36" bind:value={s.column}>
									{#each allQueryCols as c}<option value={c}>{c}</option>{/each}
								</select>
								<select class="select select-bordered select-xs bg-base-100 w-20" bind:value={s.dir}>
									<option value="ASC">ASC</option>
									<option value="DESC">DESC</option>
								</select>
								<button class="btn btn-xs btn-ghost text-error" onclick={() => removeSort(s.id)}>✕</button>
							</div>
						{/each}
					</div>

					<!-- Joins -->
					<div class="flex flex-col gap-1">
						{#if !showJoins}
							<button class="btn btn-xs btn-ghost text-base-content/60 self-start" onclick={() => (showJoins = true)}>+ Join another table</button>
						{:else}
							<div class="flex items-center gap-2">
								<span class="text-xs font-medium text-base-content/60">Joins</span>
								<button class="btn btn-xs btn-ghost text-primary" onclick={addJoin}>+ Add</button>
								<button class="btn btn-xs btn-ghost text-base-content/40" onclick={() => { showJoins = false; joins = []; }}>Hide</button>
							</div>
							{#each joins as j (j.id)}
								<div class="flex items-center gap-2 flex-wrap">
									<select class="select select-bordered select-xs bg-base-100 w-24" bind:value={j.type}>
										{#each JOIN_TYPES as jt}<option value={jt}>{jt}</option>{/each}
									</select>
									<select class="select select-bordered select-xs bg-base-100 w-28" bind:value={j.table}>
										{#each tables.filter((t) => t.name !== fromTable) as t}<option value={t.name}>{t.name}</option>{/each}
									</select>
									<span class="text-xs text-base-content/50">ON</span>
									<select class="select select-bordered select-xs bg-base-100 w-28" bind:value={j.leftCol}>
										{#each fromCols as c}<option value={c}>{fromTable}.{c}</option>{/each}
									</select>
									<span class="text-xs text-base-content/50">=</span>
									<select class="select select-bordered select-xs bg-base-100 w-28" bind:value={j.rightCol}>
										{#each (tables.find((t) => t.name === j.table)?.columns ?? []) as c}<option value={c.name}>{j.table}.{c.name}</option>{/each}
									</select>
									<button class="btn btn-xs btn-ghost text-error" onclick={() => removeJoin(j.id)}>✕</button>
								</div>
							{/each}
						{/if}
					</div>
				{/if}
			</div>

		<!-- ── SQL mode ─────────────────────────────────────────────── -->
		{:else}
			<div class="p-4 flex flex-col gap-2">
				{#if manualSqlEdit}
					<div class="text-xs text-warning bg-warning/10 border border-warning/30 rounded px-3 py-1.5">
						SQL was manually edited. Builder may not be able to sync this query.
					</div>
				{/if}
				<label class="text-xs font-medium text-base-content/60" for="cv-sqlbody">SELECT body (will be wrapped in CREATE VIEW … AS)</label>
				<textarea
					id="cv-sqlbody"
					class="textarea textarea-bordered bg-base-100 font-mono text-xs w-full resize-none"
					rows="10"
					placeholder="SELECT id, name, email&#10;FROM customers&#10;WHERE active = 1"
					bind:value={sqlBody}
					oninput={() => (manualSqlEdit = true)}
				></textarea>
			</div>
		{/if}


		<!-- ── Result preview ────────────────────────────────────────── -->
		<div class="border-t border-base-300 px-4 py-3 flex flex-col gap-2">
			<div class="flex items-center gap-2">
				<span class="text-xs font-medium text-base-content/60">Result Preview · first 100 rows</span>
				<button
					class="btn btn-xs btn-outline"
					disabled={!sqlBody.trim() || previewLoading}
					onclick={runPreview}
				>
					{previewLoading ? 'Running…' : 'Preview Results'}
				</button>
			</div>
			{#if previewError}
				<div class="text-xs text-error bg-error/10 border border-error/30 rounded px-3 py-1">{previewError}</div>
			{:else if previewCols.length > 0}
				<div class="overflow-x-auto max-h-40 rounded border border-base-300">
					<table class="table table-xs w-full">
						<thead class="sticky top-0 bg-base-200">
							<tr>{#each previewCols as col}<th class="text-xs">{col}</th>{/each}</tr>
						</thead>
						<tbody>
							{#each previewRows as row}
								<tr class="hover:bg-base-200">
									{#each previewCols as col}
										<td class="text-xs max-w-32 truncate">{row[col] ?? ''}</td>
									{/each}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>

		<!-- ── SQL preview ───────────────────────────────────────────── -->
		<div class="border-t border-base-300 px-4 py-3 flex flex-col gap-1">
			<span class="text-xs font-medium text-base-content/60">SQL Preview</span>
			<pre class="bg-base-200 rounded border border-base-300 p-3 text-xs font-mono whitespace-pre-wrap overflow-x-auto max-h-32">{ddlPreview}</pre>
		</div>
	</div>

	<!-- ── Footer ──────────────────────────────────────────────────────── -->
	<div class="flex items-center gap-3 px-4 py-3 border-t border-base-300 bg-base-200 shrink-0">
		{#if createError}
			<span class="text-xs text-error flex-1">{createError}</span>
		{:else}
			<span class="flex-1 text-xs text-base-content/40">Ctrl+Enter to create</span>
		{/if}
		<button class="btn btn-sm btn-ghost" onclick={onClose} disabled={creating}>Cancel</button>
		<button
			class="btn btn-sm btn-primary"
			disabled={creating || !viewName.trim() || !sqlBody.trim()}
			onclick={createView}
		>
			{#if creating}
				<span class="loading loading-spinner loading-xs"></span>
			{/if}
			Create View
		</button>
	</div>
</div>
