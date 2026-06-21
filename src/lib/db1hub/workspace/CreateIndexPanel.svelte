<!--
FILE: src/lib/db1hub/workspace/CreateIndexPanel.svelte
PURPOSE: Shared drawer/modal for creating indexes in SQLite + MSSQL.
         SQLite keeps create/edit parity; MSSQL reuses the same UI with SQL Server-specific options.
-->
<script lang="ts">
	// 🔍 SEARCH: "CreateIndexPanel"
	// CRITICAL for next agent:
	// 1) This is ONE shared index panel for SQLite + MSSQL; keep the base UX aligned across both drivers.
	// 2) SQLite edit mode still preloads metadata from PRAGMA/sqlite_master and saves as DROP + CREATE.
	// 3) MSSQL adds clustered/nonclustered, INCLUDE columns, filtered WHERE, and collapsed advanced options.
	// 4) onSaved fires after success so parent can reload schema.

	import { safeInvoke } from '../system/ipc';
	import type { BackendSchemaColumn } from '../types/db1hub.types';
	import {
		getMssqlFilteredIndexTemplatesForColumn,
		validateMssqlFilteredIndexWhere,
		type MssqlFilteredIndexTemplate,
	} from './mssql-filtered-index-templates';

	const DRIVER_LABELS: Record<string, string> = {
		sqlite: 'SQLite',
		mssql: 'SQL Server',
	};
	const SORT_OPTIONS = ['ASC', 'DESC'];
	const COLLATION_OPTIONS = ['BINARY', 'NOCASE', 'RTRIM'];
	const MSSQL_INDEX_TYPES = ['NONCLUSTERED', 'CLUSTERED'] as const;
	type IndexPanelMode = 'create' | 'edit';
	type MssqlIndexType = (typeof MSSQL_INDEX_TYPES)[number];
	type QueryResult = { rows: Record<string, unknown>[] } | null;

	interface ColRow { id: string; column: string; sort: string; collation: string; }

	interface Props {
		dbId: string;
		tableName: string;
		columns: string[];       // available column names from table schema
		columnDefs?: BackendSchemaColumn[];  // full column definitions for type-aware MSSQL templates
		mode?: IndexPanelMode;
		initialIndexName?: string;
		driver?: string;
		databaseContext?: string;
		objectSqlSchema?: string;
		onClose: () => void;
		onSaved: () => void;
	}
	let {
		dbId,
		tableName,
		columns,
		columnDefs = [] as BackendSchemaColumn[],
		mode = 'create',
		initialIndexName = '',
		driver = 'sqlite',
		databaseContext = '',
		objectSqlSchema = '',
		onClose,
		onSaved,
	}: Props = $props();

	const EMPTY_COL_ROW = (): ColRow => ({
		id: crypto.randomUUID(),
		column: '',
		sort: 'ASC',
		collation: 'BINARY',
	});

	// ── Form state ──────────────────────────────────────────────────────────
	let indexName    = $state('');
	let isUnique     = $state(false);
	let partialOn    = $state(false);
	let whereExpr    = $state('');
	// 🔍 SEARCH: "mssql filtered index template state"
	let filterColumnName   = $state('');
	let selectedTemplateId = $state('');
	let whereManuallyEdited = $state(false);
	// 🔍 SEARCH: "auto-clear WHERE" — unchecking Partial clears expression + template state
	$effect(() => {
		if (!partialOn) {
			whereExpr = '';
			filterColumnName = '';
			selectedTemplateId = '';
			whereManuallyEdited = false;
		}
	});
	let colRows: ColRow[] = $state([EMPTY_COL_ROW()]);
	// 🔍 SEARCH: "mssql index options" — SQL Server-only options live beside the shared form state
	let mssqlIndexType: MssqlIndexType = $state('NONCLUSTERED');
	let includeColumns: string[] = $state([]);
	let showAdvanced = $state(false);
	let fillFactor = $state('');
	let padIndex = $state(false);
	let sortInTempdb = $state(false);
	let statisticsNoRecompute = $state(false);
	let ignoreDupKey = $state(false);
	let saving       = $state(false);
	let loadingIndex = $state(false);
	let errorMsg     = $state<string | null>(null);
	let loadKey = '';
	let isSqlite = $derived(driver === 'sqlite');
	let isMssql = $derived(driver === 'mssql');
	let driverLabel = $derived(DRIVER_LABELS[driver] ?? driver.toUpperCase());

	// ── Name auto-gen ────────────────────────────────────────────────────────
	// 🔍 SEARCH: "auto-generate index name" — updates when colRows change; user edits override
	let autoName = $derived.by(() => {
		const cols = colRows.map((r) => r.column).filter(Boolean);
		if (!cols.length) return '';
		return `idx_${tableName}_${cols.join('_')}`;
	});
	let nameEdited = $state(false);
	// When auto-name changes and user hasn't manually edited, sync it
	$effect(() => {
		if (!nameEdited) indexName = autoName;
	});
	let collationOptions = $derived.by(() => Array.from(new Set([...COLLATION_OPTIONS, ...colRows.map((r) => r.collation).filter(Boolean)])));

	// ── Validation ─────────────────────────────────────────────────────────
	let validCols  = $derived(colRows.filter((r) => r.column !== ''));
	let selectedKeyColumns = $derived.by(() => validCols.map((r) => r.column));
	let availableIncludeColumns = $derived.by(() => columns.filter((col) => !selectedKeyColumns.includes(col)));
	let fillFactorInvalid = $derived.by(() => {
		const raw = fillFactor.trim();
		if (!raw) return false;
		const value = Number(raw);
		return !Number.isInteger(value) || value < 1 || value > 100;
	});
	let dupColWarn = $derived.by(() => {
		const seen = new Set<string>();
		for (const r of colRows) {
			if (r.column && seen.has(r.column)) return true;
			seen.add(r.column);
		}
		return false;
	});
	$effect(() => {
		if (!isUnique && ignoreDupKey) ignoreDupKey = false;
	});
	$effect(() => {
		if (!isMssql) return;
		const allowed = new Set(availableIncludeColumns);
		const next = includeColumns.filter((col) => allowed.has(col));
		if (next.length !== includeColumns.length || next.some((col, i) => col !== includeColumns[i])) {
			includeColumns = next;
		}
	});
	// 🔍 SEARCH: "mssql filtered index template derived"
	// CRITICAL for next agent: filterColumn drives the template list; changing it may clear selectedTemplateId
	const GROUP_ORDER: Record<string, number> = { recommended: 0, common: 1, status: 2, dates: 3, numbers: 4 };
	const GROUP_LABELS: Record<string, string> = {
		recommended: 'Recommended',
		common: 'Common',
		status: 'Status / Boolean',
		dates: 'Dates',
		numbers: 'Numbers',
	};
	let filterColumn = $derived.by(() => {
		if (!filterColumnName || !columnDefs.length) return null;
		return columnDefs.find((c) => c.name === filterColumnName) ?? null;
	});
	let availableTemplates = $derived.by((): MssqlFilteredIndexTemplate[] => {
		if (!filterColumn) return [];
		return getMssqlFilteredIndexTemplatesForColumn(filterColumn, columnDefs);
	});
	let groupedTemplates = $derived.by(() => {
		const groups: Record<string, { label: string; items: MssqlFilteredIndexTemplate[] }> = {};
		for (const tpl of availableTemplates) {
			if (!groups[tpl.group]) groups[tpl.group] = { label: GROUP_LABELS[tpl.group] ?? tpl.group, items: [] };
			groups[tpl.group].items.push(tpl);
		}
		return Object.entries(groups)
			.sort(([a], [b]) => (GROUP_ORDER[a] ?? 99) - (GROUP_ORDER[b] ?? 99))
			.map(([, v]) => v);
	});
	let selectedTemplateDescription = $derived(
		availableTemplates.find((t) => t.id === selectedTemplateId)?.description ?? '',
	);
	let whereValidationError = $derived.by(() => {
		if (!isMssql || !partialOn || !whereExpr.trim()) return null;
		return validateMssqlFilteredIndexWhere(whereExpr);
	});
	let canCreate  = $derived(
		indexName.trim().length > 0 &&
		validCols.length > 0 &&
		!dupColWarn &&
		(!partialOn || whereExpr.trim().length > 0) &&
		(!isMssql || !partialOn || whereValidationError === null) &&
		(!isMssql || !fillFactorInvalid)
	);
	// Force NONCLUSTERED when filtered index is enabled (MSSQL filtered indexes must be NONCLUSTERED)
	$effect(() => { if (isMssql && partialOn) mssqlIndexType = 'NONCLUSTERED'; });
	// Default filterColumnName to first key column when partial index is first enabled
	$effect(() => {
		if (isMssql && partialOn && !filterColumnName) {
			filterColumnName = validCols[0]?.column ?? columns[0] ?? '';
		}
	});
	// Clear invalid selected template when filter column changes
	$effect(() => {
		const col = filterColumnName;
		const tplId = selectedTemplateId;
		if (!col || !tplId || !filterColumn) return;
		const templates = getMssqlFilteredIndexTemplatesForColumn(filterColumn, columnDefs);
		if (!templates.some((t) => t.id === tplId)) {
			selectedTemplateId = '';
			if (whereExpr.trim()) whereManuallyEdited = true;
		}
	});

	// ── Live SQL preview ────────────────────────────────────────────────────
	// 🔍 SEARCH: "create index SQL preview"
	// CRITICAL for next agent:
	// 1) SQLite keeps IF NOT EXISTS + COLLATE + optional WHERE.
	// 2) MSSQL builds schema-qualified CREATE INDEX with INCLUDE / WHERE / WITH options.
	// 3) Edit mode stays DROP + CREATE so preview mirrors the executed SQL.
	let previewSQL = $derived.by(() => {
		if (!indexName.trim() || validCols.length === 0) return '';
		const qd = (s: string) => `"${s.replace(/"/g, '""')}"`;
		const qm = (s: string) => `[${s.replace(/]/g, ']]')}]`;
		const q = (s: string) => driver === 'mssql' ? qm(s) : qd(s);
		const target = driver === 'mssql' && objectSqlSchema.trim()
			? `${q(objectSqlSchema.trim())}.${q(tableName)}`
			: q(tableName);
		const colList = validCols.map((r) => {
			let s = q(r.column);
			if (r.sort !== 'ASC') s += ` ${r.sort}`;
			if (isSqlite && r.collation !== 'BINARY') s += ` COLLATE ${r.collation}`;
			return s;
		}).join(', ');
		const unique = isUnique ? 'UNIQUE ' : '';
		let createSql = '';
		if (isMssql) {
			createSql = `CREATE ${unique}${mssqlIndexType} INDEX ${q(indexName.trim())}\nON ${target} (${colList})`;
			if (includeColumns.length) {
				createSql += `\nINCLUDE (${includeColumns.map((col) => q(col)).join(', ')})`;
			}
			if (partialOn && whereExpr.trim()) createSql += `\nWHERE ${whereExpr.trim()}`;
			const withOptions: string[] = [];
			const fillValue = fillFactor.trim() ? Number(fillFactor.trim()) : null;
			if (fillValue !== null && Number.isInteger(fillValue) && fillValue >= 1 && fillValue <= 100) {
				withOptions.push(`FILLFACTOR = ${fillValue}`);
			}
			if (padIndex) withOptions.push('PAD_INDEX = ON');
			if (sortInTempdb) withOptions.push('SORT_IN_TEMPDB = ON');
			if (statisticsNoRecompute) withOptions.push('STATISTICS_NORECOMPUTE = ON');
			if (ignoreDupKey && isUnique) withOptions.push('IGNORE_DUP_KEY = ON');
			if (withOptions.length) createSql += `\nWITH (${withOptions.join(', ')})`;
		} else {
			const ine = mode === 'create' ? 'IF NOT EXISTS ' : '';
			createSql = `CREATE ${unique}INDEX ${ine}${q(indexName.trim())}\nON ${target} (${colList})`;
			if (partialOn && whereExpr.trim()) createSql += `\nWHERE ${whereExpr.trim()}`;
		}
		createSql += ';';
		if (mode !== 'edit' || !initialIndexName.trim()) return createSql;
		const dropSql = isMssql
			? `DROP INDEX ${q(initialIndexName.trim())} ON ${target};`
			: `DROP INDEX IF EXISTS ${q(initialIndexName.trim())};`;
		return `${dropSql}\n${createSql}`;
	});

	// ── Column row helpers ──────────────────────────────────────────────────
	function addColRow() {
		colRows = [...colRows, EMPTY_COL_ROW()];
	}
	function removeColRow(id: string) {
		if (colRows.length === 1) return;
		colRows = colRows.filter((r) => r.id !== id);
	}
	function updateColRow(id: string, patch: Partial<ColRow>) {
		colRows = colRows.map((r) => r.id === id ? { ...r, ...patch } : r);
	}
	function toggleIncludeColumn(column: string, checked: boolean): void {
		if (checked) {
			if (includeColumns.includes(column)) return;
			includeColumns = [...includeColumns, column].sort((a, b) => columns.indexOf(a) - columns.indexOf(b));
			return;
		}
		includeColumns = includeColumns.filter((col) => col !== column);
	}

	// 🔍 SEARCH: "ensure MSSQL index context" — CREATE/DROP INDEX must execute in the correct active DB
	async function ensureMssqlDatabaseContext(): Promise<void> {
		const db = databaseContext.trim();
		if (driver !== 'mssql' || !db) return;
		await safeInvoke('mssql_use_database', { connectionId: dbId, database: db }, () => null);
	}

	function resetFormForCreate(): void {
		indexName = '';
		isUnique = false;
		partialOn = false;
		whereExpr = '';
		filterColumnName = '';
		selectedTemplateId = '';
		whereManuallyEdited = false;
		colRows = [EMPTY_COL_ROW()];
		mssqlIndexType = 'NONCLUSTERED';
		includeColumns = [];
		showAdvanced = false;
		fillFactor = '';
		padIndex = false;
		sortInTempdb = false;
		statisticsNoRecompute = false;
		ignoreDupKey = false;
		nameEdited = false;
		errorMsg = null;
	}

	// 🔍 SEARCH: "applySelectedTemplate" — applies chosen template; overwrites WHERE and clears manual-edit flag
	function applySelectedTemplate(templateId: string): void {
		if (!templateId || !filterColumnName || !filterColumn) return;
		const templates = getMssqlFilteredIndexTemplatesForColumn(filterColumn, columnDefs);
		const tpl = templates.find((t) => t.id === templateId);
		if (!tpl) return;
		whereExpr = tpl.buildWhere({ columnName: filterColumnName });
		whereManuallyEdited = false;
	}

	function onWhereManualEdit(): void {
		whereManuallyEdited = true;
	}

	function parseWhereClause(rawSql: string): string {
		const match = rawSql.match(/\bWHERE\b([\s\S]*?)\s*;?$/i);
		return match?.[1]?.trim() || '';
	}

	async function loadIndexForEdit(): Promise<void> {
		if (mode !== 'edit' || !initialIndexName.trim()) return;
		loadingIndex = true;
		errorMsg = null;
		// 🔍 SEARCH: "loadIndexForEdit MSSQL branch"
		if (driver === 'mssql') {
			await ensureMssqlDatabaseContext();
			const escIdx = initialIndexName.replace(/'/g, "''");
			const escTbl = tableName.replace(/'/g, "''");
			const escSch = (objectSqlSchema.trim() || 'dbo').replace(/'/g, "''");
			const [keyResult, inclResult] = await Promise.all([
				safeInvoke<QueryResult>('db_query', { connectionId: dbId, sql: `SELECT i.is_unique, CAST(i.has_filter AS BIT) AS has_filter, ISNULL(i.filter_definition,'') AS filter_def, i.type_desc, c.name AS col_name, CAST(ic.is_descending_key AS BIT) AS is_desc FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.is_included_column=0 JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id JOIN sys.tables t ON t.object_id=i.object_id JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE i.name=N'${escIdx}' AND t.name=N'${escTbl}' AND s.name=N'${escSch}' ORDER BY ic.key_ordinal` }, () => null),
				safeInvoke<QueryResult>('db_query', { connectionId: dbId, sql: `SELECT c.name FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id AND ic.is_included_column=1 JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id JOIN sys.tables t ON t.object_id=i.object_id JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE i.name=N'${escIdx}' AND t.name=N'${escTbl}' AND s.name=N'${escSch}' ORDER BY ic.key_ordinal` }, () => null),
			]);
			const keyRows = keyResult?.rows ?? [];
			if (!keyRows.length) {
				errorMsg = `Failed to load index definition for ${initialIndexName}.`;
				loadingIndex = false;
				return;
			}
			const first = keyRows[0];
			indexName = initialIndexName;
			isUnique = Boolean(first.is_unique);
			const filterDef = String(first.filter_def ?? '').trim();
			partialOn = Boolean(first.has_filter) && filterDef.length > 0;
			whereExpr = filterDef;
			const typeDesc = String(first.type_desc ?? 'NONCLUSTERED').toUpperCase();
			mssqlIndexType = (MSSQL_INDEX_TYPES as readonly string[]).includes(typeDesc) ? typeDesc as MssqlIndexType : 'NONCLUSTERED';
			colRows = keyRows.map((row) => ({ id: crypto.randomUUID(), column: String(row.col_name ?? ''), sort: Boolean(row.is_desc) ? 'DESC' : 'ASC', collation: 'BINARY' }));
			includeColumns = (inclResult?.rows ?? []).map((r) => String(r.name ?? '')).filter(Boolean);
			nameEdited = true;
			loadingIndex = false;
			return;
		}
		if (driver !== 'sqlite') { loadingIndex = false; return; }
		const safeTableName = tableName.replace(/'/g, "''");
		const safeIndexName = initialIndexName.replace(/'/g, "''");
		const [listResult, xinfoResult, ddlResult] = await Promise.all([
			safeInvoke<QueryResult>('db_query', {
				connectionId: dbId,
				sql: `PRAGMA index_list("${tableName.replace(/"/g, '""')}")`,
			}, () => null),
			safeInvoke<QueryResult>('db_query', {
				connectionId: dbId,
				sql: `PRAGMA index_xinfo("${initialIndexName.replace(/"/g, '""')}")`,
			}, () => null),
			safeInvoke<QueryResult>('db_query', {
				connectionId: dbId,
				sql: `SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='${safeTableName}' AND name='${safeIndexName}' LIMIT 1`,
			}, () => null),
		]);

		const listRows = listResult?.rows ?? [];
		const listRow = listRows.find((row) => String(row.name ?? '') === initialIndexName) ?? null;
		const xinfoRows = (xinfoResult?.rows ?? [])
			.filter((row) => Boolean(row.key ?? true) && Number(row.cid ?? -1) >= 0 && String(row.name ?? '').trim())
			.sort((a, b) => Number(a.seqno ?? 0) - Number(b.seqno ?? 0));
		const rawSql = String(ddlResult?.rows?.[0]?.sql ?? '').trim();

		if (!listRow || xinfoRows.length === 0) {
			errorMsg = `Failed to load index definition for ${initialIndexName}.`;
			loadingIndex = false;
			return;
		}

		indexName = initialIndexName;
		isUnique = Boolean(listRow.unique ?? false);
		partialOn = Boolean(listRow.partial ?? false) || /\bWHERE\b/i.test(rawSql);
		whereExpr = parseWhereClause(rawSql);
		colRows = xinfoRows.map((row) => ({
			id: crypto.randomUUID(),
			column: String(row.name ?? ''),
			sort: Boolean(row.desc ?? false) ? 'DESC' : 'ASC',
			collation: String(row.coll ?? 'BINARY').toUpperCase() || 'BINARY',
		}));
		nameEdited = true;
		loadingIndex = false;
	}

	$effect(() => {
		const nextKey = `${mode}|${driver}|${dbId}|${databaseContext}|${objectSqlSchema}|${tableName}|${initialIndexName}`;
		if (nextKey === loadKey) return;
		loadKey = nextKey;
		if (mode === 'edit') {
			void loadIndexForEdit();
			return;
		}
		resetFormForCreate();
	});

	// ── Execute ─────────────────────────────────────────────────────────────
	// 🔍 SEARCH: "save index execute"
	async function saveIndex() {
		if (!canCreate || saving) return;
		saving = true;
		errorMsg = null;
		await ensureMssqlDatabaseContext();
		const result = await safeInvoke<{ columns: string[]; rows: unknown[]; row_count: number; duration_ms: number } | null>(
			'db_query',
			{ connectionId: dbId, sql: previewSQL },
			() => null
		);
		saving = false;
		if (result !== null) {
			onSaved();
			onClose();
		} else {
			errorMsg = mode === 'edit'
				? 'Failed to save index changes — check SQL preview for errors.'
				: 'Failed to create index — check SQL preview for errors.';
		}
	}

	// 🔍 SEARCH: "CreateIndexPanel drag" — translate-based drag so initial centering is preserved
	let dragX = $state(0), dragY = $state(0);
	let _dragging = false, _sx = 0, _sy = 0, _sdx = 0, _sdy = 0;
	function dragStart(e: PointerEvent) {
		_dragging = true; _sx = e.clientX; _sy = e.clientY; _sdx = dragX; _sdy = dragY;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}
	function dragMove(e: PointerEvent) {
		if (!_dragging) return;
		dragX = _sdx + (e.clientX - _sx);
		dragY = _sdy + (e.clientY - _sy);
	}
	function dragEnd() { _dragging = false; }

	function stopEvent(event: Event): void {
		event.stopPropagation();
	}

	function stopPointerEvent(event: PointerEvent): void {
		event.stopPropagation();
	}
</script>

<!-- 🔍 SEARCH: "CreateIndexPanel backdrop" — modal overlay -->
<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onClose(); }} />
<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
	onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}
>
	<div
		class="relative bg-base-100 border border-base-300 rounded-xl shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden"
		style="transform:translate({dragX}px,{dragY}px)"
		onclick={stopEvent}
		tabindex="-1"
		role="dialog"
		aria-modal="true"
		aria-label={mode === 'edit' ? 'Edit Index' : 'Create Index'}
	>
		<!-- ── Header ───────────────────────────────────────────────── -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<!-- 🔍 SEARCH: "CreateIndexPanel header drag" -->
		<div
			class="flex items-center justify-between px-5 pt-4 pb-2 border-b border-base-300 shrink-0 cursor-move select-none"
			onpointerdown={dragStart}
			onpointermove={dragMove}
			onpointerup={dragEnd}
		>
			<div class="flex items-center gap-2 min-w-0 flex-1 mr-2">
				<span class="text-xs opacity-50 shrink-0">Table: <span class="font-mono">{tableName}</span></span>
				<span class="text-xs opacity-40 shrink-0">·</span>
				<span class="text-xs opacity-50 shrink-0">{driverLabel}</span>
				<span class="text-xs opacity-40 shrink-0">·</span>
				<span class="text-xs font-medium shrink-0">Index name</span>
				<input
					id="idx-name"
					class="input input-xs input-bordered font-mono text-xs min-w-0 flex-1 max-w-[16rem]"
					type="text"
					placeholder="idx_table_column"
					bind:value={indexName}
					disabled={loadingIndex}
					onpointerdown={stopPointerEvent}
					oninput={() => (nameEdited = indexName !== autoName)}
				/>
				{#if nameEdited && autoName && indexName !== autoName}
					<button
						class="text-xs text-primary hover:underline shrink-0"
						type="button"
						onpointerdown={stopPointerEvent}
						onclick={() => { nameEdited = false; indexName = autoName; }}
					>↩</button>
				{/if}
			</div>
			<button class="btn btn-ghost btn-xs px-1 shrink-0" type="button" onpointerdown={stopPointerEvent} onclick={(e) => { e.stopPropagation(); onClose(); }} aria-label="Close">
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
			</button>
		</div>

		<!-- ── Scrollable body ─────────────────────────────────────────── -->
		<div class="flex-1 overflow-y-auto px-5 py-4 space-y-5">
			{#if loadingIndex}
				<div class="flex items-center gap-2 text-xs opacity-60">
					<span class="loading loading-spinner loading-xs"></span>
					<span>Loading index definition…</span>
				</div>
			{/if}

			<!-- 🔍 SEARCH: "index type + structure inline" — Type (left) + MSSQL Structure (right) side by side -->
			<div class="flex gap-6">
				<div class="space-y-1.5 flex-1">
					<div class="text-xs font-medium">Type</div>
					<label class="flex items-center gap-2 text-xs cursor-pointer">
						<input type="radio" class="radio radio-xs" name="idx-type" value={false} checked={!isUnique} onchange={() => (isUnique = false)} disabled={loadingIndex} />
						Normal index
					</label>
					<label class="flex items-center gap-2 text-xs cursor-pointer">
						<input type="radio" class="radio radio-xs" name="idx-type" value={true} checked={isUnique} onchange={() => (isUnique = true)} disabled={loadingIndex} />
						Unique index
					</label>
				</div>
				{#if isMssql}
					<div class="space-y-1.5 flex-1">
						<div class="text-xs font-medium">Structure</div>
						{#each MSSQL_INDEX_TYPES as indexType}
							<label class="flex items-center gap-2 text-xs cursor-pointer">
								<input
									type="radio"
									class="radio radio-xs"
									name="mssql-idx-structure"
									value={indexType}
									checked={mssqlIndexType === indexType}
									onchange={() => (mssqlIndexType = indexType)}
									disabled={loadingIndex}
								/>
								{indexType === 'CLUSTERED' ? 'Clustered index' : 'Nonclustered index'}
							</label>
						{/each}
					</div>
				{/if}
			</div>

			<!-- ── Columns builder ────────────────────────────────────── -->
			<div class="space-y-1.5">
				<div class="text-xs font-medium">Key columns</div>
				{#if dupColWarn}
					<div class="alert alert-warning py-1 text-xs">Duplicate column selected — each column can only appear once per index.</div>
				{/if}
				<div class="border border-base-300 rounded-lg overflow-hidden text-xs">
					<table class="w-full">
						<thead>
							<tr class="bg-base-200 text-base-content/60">
								<th class="py-1.5 px-2 text-left font-medium w-6">#</th>
								<th class="py-1.5 px-2 text-left font-medium">Column</th>
								<th class="py-1.5 px-2 text-left font-medium w-24">Sort</th>
								{#if isSqlite}
									<th class="py-1.5 px-2 text-left font-medium w-28">Collation</th>
								{/if}
								<th class="w-8"></th>
							</tr>
						</thead>
						<tbody>
							{#each colRows as row, i (row.id)}
								<tr class="border-t border-base-300">
									<td class="py-1.5 px-2 text-center opacity-40">{i + 1}</td>
									<td class="py-1.5 px-2">
										<select
											class="select select-sm select-bordered w-full font-mono text-xs"
											value={row.column}
											disabled={loadingIndex}
											onchange={(e) => updateColRow(row.id, { column: (e.currentTarget as HTMLSelectElement).value })}
										>
											<option value="">— pick column —</option>
											{#each columns as col}
												<option value={col}>{col}</option>
											{/each}
										</select>
									</td>
									<td class="py-1.5 px-2">
										<select
											class="select select-xs select-bordered w-full"
											value={row.sort}
											disabled={loadingIndex}
											onchange={(e) => updateColRow(row.id, { sort: (e.currentTarget as HTMLSelectElement).value })}
										>
											{#each SORT_OPTIONS as s}
												<option value={s}>{s}</option>
											{/each}
										</select>
									</td>
									{#if isSqlite}
										<td class="py-1.5 px-2">
											<select
												class="select select-xs select-bordered w-full"
												value={row.collation}
												disabled={loadingIndex}
												onchange={(e) => updateColRow(row.id, { collation: (e.currentTarget as HTMLSelectElement).value })}
											>
												{#each collationOptions as c}
													<option value={c}>{c}</option>
												{/each}
											</select>
										</td>
									{/if}
									<td class="py-1 px-1 text-center">
										<button
											class="btn btn-ghost btn-xs px-1 text-error opacity-50 hover:opacity-100 disabled:invisible"
											type="button"
											onpointerdown={stopPointerEvent}
											onclick={() => removeColRow(row.id)}
											disabled={colRows.length === 1 || loadingIndex}
											aria-label="Remove column"
										>×</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
					<button
						class="w-full py-1.5 text-xs hover:bg-base-200 text-base-content/50 hover:text-base-content border-t border-base-300 text-left px-4"
						type="button"
						onclick={addColRow}
						disabled={loadingIndex}
					>+ Add column</button>
				</div>
			</div>

			{#if isMssql}
				<!-- ── Included columns ───────────────────────────────────── -->
				<div class="space-y-1.5">
					<div class="text-xs font-medium">Included columns</div>
					<div class="border border-base-300 rounded-lg p-3 text-xs">
						{#if availableIncludeColumns.length > 0}
							<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
								{#each availableIncludeColumns as col}
									<label class="flex items-center gap-2 cursor-pointer min-w-0">
										<input
											type="checkbox"
											class="checkbox checkbox-xs"
											checked={includeColumns.includes(col)}
											onchange={(e) => toggleIncludeColumn(col, (e.currentTarget as HTMLInputElement).checked)}
											disabled={loadingIndex}
										/>
										<span class="font-mono truncate">{col}</span>
									</label>
								{/each}
							</div>
						{:else}
							<div class="opacity-40 italic">All table columns are already used as key columns.</div>
						{/if}
					</div>
					<p class="text-[11px] opacity-50">Included columns stay out of the key order but are stored with the index for covering reads.</p>
				</div>
			{/if}

			<!-- ── Partial / filtered index ──────────────────────────────── -->
			<!-- 🔍 SEARCH: "filtered index WHERE block" | "mssql filtered index template UI" -->
			<div class="space-y-1.5">
				<label class="flex items-center gap-2 text-xs cursor-pointer">
					<input type="checkbox" class="checkbox checkbox-xs" bind:checked={partialOn} disabled={loadingIndex} />
					{isMssql ? 'Filtered index (WHERE)' : 'Partial index (WHERE)'}
				</label>
				{#if partialOn && isMssql}
					<!-- MSSQL: template-driven filtered index UI -->
					<div class="border border-base-300 rounded-lg p-3 space-y-3 text-xs">
						<!-- Filter column + Template side by side -->
						<div class="flex gap-3">
							<!-- Left: Filter column -->
							<div class="flex-1 space-y-1 min-w-0">
								<div class="text-[11px] font-medium opacity-70">Filter column</div>
								<select
									class="select select-xs select-bordered w-full font-mono text-xs"
									bind:value={filterColumnName}
									disabled={loadingIndex}
									onchange={() => { selectedTemplateId = ''; whereManuallyEdited = !!whereExpr.trim(); }}
								>
									<option value="">— choose —</option>
									{#each columns as col}
										<option value={col}>{col}</option>
									{/each}
								</select>
							</div>
							<!-- Right: Template -->
							<div class="flex-1 space-y-1 min-w-0">
								<div class="text-[11px] font-medium opacity-70">Template</div>
								<select
									class="select select-xs select-bordered w-full text-xs"
									value={selectedTemplateId}
									disabled={loadingIndex || !filterColumnName}
									onchange={(e) => {
										const val = (e.currentTarget as HTMLSelectElement).value;
										selectedTemplateId = val;
										applySelectedTemplate(val);
									}}
								>
									<option value="">— pick a template —</option>
									{#each groupedTemplates as group}
										<optgroup label={group.label}>
											{#each group.items as tpl (tpl.id)}
												<option value={tpl.id}>{tpl.label}</option>
											{/each}
										</optgroup>
									{/each}
								</select>
							</div>
						</div>
						{#if selectedTemplateDescription}
							<p class="text-[11px] opacity-50 italic">{selectedTemplateDescription}</p>
						{/if}
						<!-- WHERE input -->
						<div class="space-y-1">
							<div class="text-[11px] font-medium opacity-70">WHERE condition</div>
							<input
								class="input input-sm input-bordered w-full font-mono text-xs"
								type="text"
								placeholder="e.g. [IsDeleted] = 0"
								bind:value={whereExpr}
								disabled={loadingIndex}
								oninput={onWhereManualEdit}
								aria-label="WHERE condition"
							/>
							{#if whereManuallyEdited && selectedTemplateId}
								<p class="text-[11px] opacity-40">Manually edited — pick another template to reset.</p>
							{/if}
							{#if whereValidationError}
								<p class="text-xs text-error">{whereValidationError}</p>
							{:else if !whereExpr.trim()}
								<p class="text-xs text-warning">Enter a WHERE condition or pick a template above.</p>
							{/if}
						</div>
						<p class="text-[11px] opacity-40">A filtered index stores only rows matching this condition. Use for common subsets like active rows, not-deleted rows, or non-null values.</p>
					</div>
				{:else if partialOn}
					<!-- SQLite / other: plain WHERE input -->
					<input
						class="input input-sm input-bordered w-full font-mono text-xs"
						type="text"
						placeholder="e.g. active = 1"
						bind:value={whereExpr}
						disabled={loadingIndex}
						aria-label="WHERE condition"
					/>
					{#if !whereExpr.trim()}
						<p class="text-xs text-warning">Enter a WHERE condition for the partial index.</p>
					{/if}
				{/if}
			</div>

			{#if isMssql}
				<!-- ── MSSQL advanced options ─────────────────────────────── -->
				<div class="space-y-2">
					<button
						class="btn btn-ghost btn-xs px-0 min-h-0 h-auto normal-case"
						type="button"
						onclick={() => (showAdvanced = !showAdvanced)}
					>
						<span class="font-mono text-[11px]">{showAdvanced ? '▾' : '▸'}</span>
						<span>SQL Server advanced options</span>
					</button>
					{#if showAdvanced}
						<div class="border border-base-300 rounded-lg p-3 space-y-3 text-xs">
							<div class="space-y-1.5">
								<label class="text-xs font-medium" for="idx-fill-factor">Fill factor</label>
								<input
									id="idx-fill-factor"
									class="input input-sm input-bordered w-full max-w-[10rem] font-mono text-xs"
									type="number"
									min="1"
									max="100"
									placeholder="1-100"
									bind:value={fillFactor}
									disabled={loadingIndex}
								/>
								{#if fillFactorInvalid}
									<p class="text-warning">Fill factor must be a whole number from 1 to 100.</p>
								{/if}
							</div>
							<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
								<label class="flex items-center gap-2 cursor-pointer">
									<input type="checkbox" class="checkbox checkbox-xs" bind:checked={padIndex} disabled={loadingIndex} />
									PAD_INDEX = ON
								</label>
								<label class="flex items-center gap-2 cursor-pointer">
									<input type="checkbox" class="checkbox checkbox-xs" bind:checked={sortInTempdb} disabled={loadingIndex} />
									SORT_IN_TEMPDB = ON
								</label>
								<label class="flex items-center gap-2 cursor-pointer">
									<input type="checkbox" class="checkbox checkbox-xs" bind:checked={statisticsNoRecompute} disabled={loadingIndex} />
									STATISTICS_NORECOMPUTE = ON
								</label>
								<label class="flex items-center gap-2 cursor-pointer opacity-90">
									<input type="checkbox" class="checkbox checkbox-xs" bind:checked={ignoreDupKey} disabled={loadingIndex || !isUnique} />
									IGNORE_DUP_KEY = ON
								</label>
							</div>
							{#if !isUnique}
								<p class="text-[11px] opacity-50">IGNORE_DUP_KEY becomes available for unique indexes.</p>
							{/if}
						</div>
					{/if}
				</div>
			{/if}

			<!-- ── SQL Preview ────────────────────────────────────────── -->
			<div class="space-y-1.5">
				<div class="text-xs font-medium">SQL Preview</div>
				{#if previewSQL}
					<pre class="bg-base-200 rounded-lg p-3 font-mono text-xs whitespace-pre-wrap text-base-content/80 leading-relaxed">{previewSQL}</pre>
				{:else}
					<div class="bg-base-200 rounded-lg p-3 text-xs opacity-30 italic">Pick a column to see SQL…</div>
				{/if}
			</div>

			{#if errorMsg}
				<div class="alert alert-error text-xs py-2">{errorMsg}</div>
			{/if}
		</div>

		<!-- ── Footer ──────────────────────────────────────────────────── -->
		<div class="flex items-center justify-end gap-2 px-5 py-3 border-t border-base-300 shrink-0 bg-base-200">
			<button class="btn btn-ghost btn-sm" type="button" onclick={onClose}>Cancel</button>
			<button
				class="btn btn-primary btn-sm gap-1"
				type="button"
				onclick={saveIndex}
				disabled={!canCreate || saving || loadingIndex}
				title={canCreate ? (mode === 'edit' ? 'Save Index' : 'Create Index') : 'Fill in name and at least one column'}
			>
				{#if saving}
					<span class="loading loading-spinner loading-xs"></span> {mode === 'edit' ? 'Saving…' : 'Creating…'}
				{:else}
					{mode === 'edit' ? 'Save Index' : 'Create Index'}
				{/if}
			</button>
		</div>
	</div>
</div>
