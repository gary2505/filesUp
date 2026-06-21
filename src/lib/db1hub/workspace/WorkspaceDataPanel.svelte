<!--
FILE: src/lib/db1hub/workspace/WorkspaceDataPanel.svelte
PURPOSE: P2 tab — Data view for a table or view.
         Inline editing with pending-changes model, Row Details panel,
         Filter, Review SQL dialog, safe-key check.
-->
<script lang="ts">
	// 🔍 SEARCH: "workspace data panel"
	// CRITICAL for next agent:
	// 1) Editing is only enabled when a PK column is detected (safeKey check)
	// 2) All edits are LOCAL until user clicks Save Changes — never auto-commit
	// 3) pendingEdits = Map<rowIndex, Map<colName, newValue>>
	// 4) pendingInserts = new rows (no PK yet); pendingDeletes = Set<rowIndex>
	// 5) Review SQL dialog shows the generated DML — user must confirm
	// 6) loadPage resets all pending state — no partial loss
	// 7) Row Details side panel mirrors selected row + reflects pending edits live
	// 8) MSSQL: bracket quoting [name]; pagination via OFFSET/FETCH; requires ORDER BY for OFFSET
	import { tick, untrack } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { safeInvoke } from '../system/ipc';
	import { llog } from '$lib/system/logging/llog';
	import type { BackendSchemaObject, BackendSchemaColumn } from '../types/db1hub.types';

	interface Props {
		dbId: string;
		objectName: string;
		objectKind: 'table' | 'view';
		driver?: string;
		databaseContext?: string;
		objectSqlSchema?: string;
	}
	let { dbId, objectName, objectKind, driver = 'sqlite', databaseContext = '', objectSqlSchema = '' }: Props = $props();

	type Row = Record<string, unknown>;
	type LargeTextEditorState =
		| { mode: 'row'; rowIdx: number; col: string; value: string; originalValue: string }
		| { mode: 'insert'; insertIdx: number; col: string; value: string; originalValue: string };

	interface SaveErrorInfo {
		summary: string;
		detail: string;
		actions: string[];
	}

	interface DbQueryResult {
		columns: string[];
		rows: Row[];
		row_count: number;
		duration_ms: number;
	}

	interface ForeignKeyReferenceInfo {
		schemaName: string;
		tableName: string;
		columnName: string;
	}

	interface ForeignKeyColumnInfo {
		schemaName: string;
		tableName: string;
		columnName: string;
	}

	interface ForeignKeyOption {
		value: string;
		label: string;
	}

	interface ForeignKeyAddField {
		name: string;
		label: string;
		dataType: string;
		required: boolean;
		value: string;
	}

	interface ForeignKeyInlineAddState {
		sourceCol: string;
		inputCol: string;
		value: string;
		saving: boolean;
		error: string | null;
	}

	interface ForeignKeyModalAddState {
		sourceCol: string;
		fields: ForeignKeyAddField[];
		saving: boolean;
		error: string | null;
	}

	// ── Constants ───────────────────────────────────────────────────
	const DEFAULT_PAGE_SIZE = 100;
	const PAGE_SIZE_OPTIONS = [50, 100, 200, 300, 400, 500] as const;
	const DATA_PAGER_WINDOW = 9;
	const DATA_ROW_HEIGHT = 56;
	const DATA_VIRTUALIZE_THRESHOLD = 100;
	const DATA_VIRTUAL_OVERSCAN = 6;
	const SAFE_ID   = /^[A-Za-z_][A-Za-z0-9_]*$/;
	const LARGE_TEXT_PREVIEW_CHARS = 120;
	const LARGE_TEXT_WARNING_BYTES = 1024 * 1024;
	const LARGE_TEXT_TOOLTIP = 'NVARCHAR(MAX) is for very long text. It is usually not a good choice for fields you need to sort, filter, or index often. Use for long notes, JSON, logs, HTML, or descriptions.';
	// 🔍 SEARCH: "driver-aware identifier quoting" — bracket for MSSQL, double-quote for SQLite
	const qm = (s: string) => `[${s.replace(/]/g, ']]')}]`;
	const qd = (s: string) => `"${s.replace(/"/g, '""')}"`;
	const qs = (s: string) => {
		const isMssql = driver === 'mssql';
		if (SAFE_ID.test(s)) return s;
		return isMssql ? qm(s) : qd(s);
	};

	// 🔍 SEARCH: "workspace data target ident" | "mssql schema-qualified target" - MSSQL data/edit SQL must include TABLE_SCHEMA when present, while SQLite keeps the shared bare-name path
	// CRITICAL for next agent:
	// 1) databaseContext picks the active MSSQL database via mssql_use_database; objectSqlSchema picks the table schema inside that DB.
	// 2) Use this helper for SELECT/COUNT/INSERT/UPDATE/DELETE targets so Data tab behavior stays shared across drivers.
	// 3) do-not-break rule: non-MSSQL drivers must keep the original qs(name) behavior.
	function schemaQualifiedIdent(name: string, sqlSchema = ''): string {
		const trimmedSchema = sqlSchema.trim();
		if (driver === 'mssql' && trimmedSchema) return `${qs(trimmedSchema)}.${qs(name)}`;
		return qs(name);
	}

	function targetIdent(name: string): string {
		return schemaQualifiedIdent(name, objectSqlSchema.trim());
	}

	// 🔍 SEARCH: "ensure MSSQL data context" — force the table/view panel into the correct DB before bare-name SQL
	// CRITICAL for next agent:
	// 1) Data panel loads use SELECT/COUNT against bare objectName only
	// 2) In MSSQL multi-DB mode, objectName is not unique without the session DB context
	// 3) databaseContext comes from the workspace tab's objectSchema (DB name)
	async function ensureMssqlDatabaseContext(): Promise<void> {
		const db = databaseContext.trim();
		if (driver !== 'mssql' || !db) return;
		await safeInvoke<string | null>('mssql_use_database', { connectionId: dbId, database: db }, () => null);
	}

	// ── Load state ─────────────────────────────────────────────────────────
	let schemaols  = $state<BackendSchemaColumn[]>([]);
	let schemaObjects = $state<BackendSchemaObject[]>([]);
	let columns    = $state<string[]>([]);
	let rows       = $state<Row[]>([]);
	let loading    = $state(false);
	let error      = $state<string | null>(null);
	let durationMs = $state(0);
	let page       = $state(0);
	let totalCount = $state(0);
	let totalCountReady = $state(false);
	let countLoading = $state(false);
	let pageSize = $state<number>(DEFAULT_PAGE_SIZE);
	let dataGridScrollTop = $state(0);
	let dataGridViewportHeight = $state(0);
	let dataGridScrollEl: HTMLDivElement | null = $state(null);
	let foreignKeysByColumn = $state<Record<string, ForeignKeyColumnInfo>>({});
	let foreignKeyOptionsByColumn = $state<Record<string, ForeignKeyOption[]>>({});
	let foreignKeyLoadingByColumn = $state<Record<string, boolean>>({});
	let foreignKeyLoadFailedByColumn = $state<Record<string, boolean>>({});
	let foreignKeyInlineAdd = $state<ForeignKeyInlineAddState | null>(null);
	let foreignKeyModalAdd = $state<ForeignKeyModalAddState | null>(null);

	// 🔍 SEARCH: "safe key check" — editable only when PK exists
	let pkCols  = $derived(schemaols.filter((c) => c.is_primary).map((c) => c.name));
	let canEdit = $derived(objectKind === 'table' && pkCols.length > 0);
	let schemaColMap = $derived.by(() => new Map(schemaols.map((c) => [c.name, c])));
	// 🔍 SEARCH: "mssql identity PK insert guard" | "disable identity pk input" — MSSQL identity primary keys must stay server-generated on new rows
	// CRITICAL for next agent:
	// 1) Only block INSERT editing for MSSQL PK identity columns; existing-row edit behavior stays unchanged here.
	// 2) Review SQL must also omit identity PK values even if stale local state somehow exists.
	// 3) Do-not-break rule: SQLite/Postgres/MySQL keep the original insert editing flow for all columns.
	function isIdentityPkColumn(col: string): boolean {
		const meta = getSchemaCol(col);
		return driver === 'mssql' && !!meta?.is_primary && !!meta?.is_identity;
	}

	// 🔍 SEARCH: "data tab page size state" | "rows per page selector"
	// CRITICAL for next agent:
	// 1) Page size is user-selectable for the current Data tab instance only.
	// 2) Default is 100 rows/page; allowed values are 50/100/200/300/400/500.
	// 3) Total row count is loaded independently so the first page can render before COUNT(*) finishes.
	let pageStart = $derived(rows.length > 0 ? page * pageSize + 1 : 0);
	let pageEnd   = $derived(rows.length > 0 ? page * pageSize + rows.length : 0);
	let hasPrev   = $derived(page > 0);
	let hasNext   = $derived(totalCountReady ? pageEnd < totalCount : rows.length === pageSize);
	let totalPages = $derived(totalCountReady && totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0);
	let dataTableColspan = $derived(columns.length + 1 + (canEdit ? 1 : 0));
	let visiblePageNumbers = $derived.by(() => {
		if (totalPages <= 0) return [] as number[];
		const halfWindow = Math.floor(DATA_PAGER_WINDOW / 2);
		let start = Math.max(1, page + 1 - halfWindow);
		let end = Math.min(totalPages, start + DATA_PAGER_WINDOW - 1);
		start = Math.max(1, end - DATA_PAGER_WINDOW + 1);
		const pages: number[] = [];
		for (let current = start; current <= end; current += 1) pages.push(current);
		return pages;
	});

	$effect(() => {
		const el = dataGridScrollEl;
		if (!el) return;
		dataGridViewportHeight = el.clientHeight;
		const ro = new ResizeObserver(() => {
			dataGridViewportHeight = el.clientHeight;
		});
		ro.observe(el);
		return () => ro.disconnect();
	});

	function getSchemaCol(col: string): BackendSchemaColumn | undefined {
		return schemaColMap.get(col);
	}

	function isRequiredInsertColumn(col: string): boolean {
		const meta = getSchemaCol(col);
		return !isIdentityPkColumn(col) && !!meta && !meta.nullable;
	}

	function isEmptyInsertValue(value: unknown): boolean {
		return value === null || value === undefined || String(value) === '';
	}

	function insertFieldFocusKey(insertIdx: number, col: string): string {
		return `${insertIdx}:${encodeURIComponent(col)}`;
	}

	function firstInsertEditableColumn(): string | null {
		return columns.find((col) => !isIdentityPkColumn(col)) ?? null;
	}

	function isForeignKeyColumn(col: string): boolean {
		return !!foreignKeysByColumn[col];
	}

	function getForeignKeyInfo(col: string): ForeignKeyColumnInfo | null {
		return foreignKeysByColumn[col] ?? null;
	}

	function getForeignKeyOptions(col: string): ForeignKeyOption[] {
		return foreignKeyOptionsByColumn[col] ?? [];
	}

	function isForeignKeyOptionsLoading(col: string): boolean {
		return !!foreignKeyLoadingByColumn[col];
	}

	function didForeignKeyOptionsFail(col: string): boolean {
		return !!foreignKeyLoadFailedByColumn[col];
	}

	function hasLoadedForeignKeyOptions(col: string): boolean {
		return Object.prototype.hasOwnProperty.call(foreignKeyOptionsByColumn, col);
	}

	function isTextLikeDataType(dataType: string): boolean {
		return /(CHAR|TEXT|CLOB|STRING|VARCHAR|NVARCHAR|NCHAR|XML|JSON)/i.test(dataType);
	}

	function findForeignKeyReferenceObject(reference: ForeignKeyColumnInfo): BackendSchemaObject | undefined {
		return schemaObjects.find((obj) =>
			obj.kind === 'table' &&
			obj.name === reference.tableName &&
			(!reference.schemaName || obj.obj_schema === reference.schemaName)
		);
	}

	function chooseForeignKeyLabelColumn(reference: ForeignKeyColumnInfo): string | null {
		const refObj = findForeignKeyReferenceObject(reference);
		if (!refObj) return null;
		const candidates = refObj.columns.filter((col) => col.name !== reference.columnName);
		const preferred = candidates.find((col) =>
			isTextLikeDataType(col.data_type) &&
			/^(name|title|label|display_name|displayname|full_name|fullname|email|username|user_name|code|description)$/i.test(col.name)
		);
		if (preferred) return preferred.name;
		const textCandidate = candidates.find((col) =>
			isTextLikeDataType(col.data_type) &&
			!/(^id$|_id$|^created|^updated|^modified|^deleted|^password)/i.test(col.name)
		);
		if (textCandidate) return textCandidate.name;
		const fallback = candidates.find((col) => isTextLikeDataType(col.data_type))
			?? candidates.find((col) => !col.is_primary);
		return fallback?.name ?? null;
	}

	function buildForeignKeyOptionLabel(value: unknown, labelValue: unknown): string {
		const valueText = displayString(value);
		const labelText = displayString(labelValue).trim();
		if (!labelText || labelText === valueText) return valueText;
		return `${valueText} — ${labelText}`;
	}

	function getReferenceEditableColumns(reference: ForeignKeyColumnInfo): BackendSchemaColumn[] {
		const refObj = findForeignKeyReferenceObject(reference);
		if (!refObj) return [];
		return refObj.columns.filter((col) => !col.is_identity);
	}

	function buildForeignKeyAddFields(reference: ForeignKeyColumnInfo, cols: BackendSchemaColumn[]): ForeignKeyAddField[] {
		return cols.map((col) => ({
			name: col.name,
			label: humanizeIdentifier(col.name),
			dataType: col.data_type,
			required: !col.nullable,
			value: '',
		}));
	}

	function isInlineForeignKeyAddOpen(col: string): boolean {
		return foreignKeyInlineAdd?.sourceCol === col;
	}

	function inlineForeignKeyInputLabel(col: string): string {
		if (!foreignKeyInlineAdd || foreignKeyInlineAdd.sourceCol !== col) return 'New item';
		return humanizeIdentifier(foreignKeyInlineAdd.inputCol);
	}

	function appendForeignKeyOption(col: string, option: ForeignKeyOption): void {
		const current = foreignKeyOptionsByColumn[col] ?? [];
		if (current.some((item) => item.value === option.value)) return;
		foreignKeyOptionsByColumn = { ...foreignKeyOptionsByColumn, [col]: [...current, option] };
	}

	function clearForeignKeyAddUi(col?: string): void {
		if (!col || foreignKeyInlineAdd?.sourceCol === col) foreignKeyInlineAdd = null;
		if (!col || foreignKeyModalAdd?.sourceCol === col) foreignKeyModalAdd = null;
	}

	function beginForeignKeyAdd(col: string): void {
		const reference = getForeignKeyInfo(col);
		if (!reference) return;
		const editableCols = getReferenceEditableColumns(reference);
		const requiredCols = editableCols.filter((item) => !item.nullable);
		const textCols = editableCols.filter((item) => isTextLikeDataType(item.data_type));
		clearForeignKeyAddUi();

		if (requiredCols.length > 1) {
			foreignKeyModalAdd = {
				sourceCol: col,
				fields: buildForeignKeyAddFields(reference, requiredCols),
				saving: false,
				error: null,
			};
			return;
		}

		const inlineCol = requiredCols[0] ?? (textCols.length === 1 ? textCols[0] : null) ?? (editableCols.length === 1 ? editableCols[0] : null);
		if (inlineCol) {
			foreignKeyInlineAdd = {
				sourceCol: col,
				inputCol: inlineCol.name,
				value: '',
				saving: false,
				error: null,
			};
			void tick().then(() => {
				document.querySelector<HTMLInputElement>(`[data-fk-inline-input="${encodeURIComponent(col)}"]`)?.focus();
			});
			return;
		}

		foreignKeyModalAdd = {
			sourceCol: col,
			fields: buildForeignKeyAddFields(reference, editableCols),
			saving: false,
			error: null,
		};
	}

	function updateForeignKeyModalField(name: string, value: string): void {
		if (!foreignKeyModalAdd) return;
		foreignKeyModalAdd = {
			...foreignKeyModalAdd,
			fields: foreignKeyModalAdd.fields.map((field) => field.name === name ? { ...field, value } : field),
			error: null,
		};
	}

	function buildForeignKeyInsertSql(reference: ForeignKeyColumnInfo, fields: Array<{ name: string; value: string }>): string {
		const target = schemaQualifiedIdent(reference.tableName, reference.schemaName);
		const nonEmptyFields = fields.filter((field) => field.value.trim() !== '');
		if (nonEmptyFields.length === 0) {
			return driver === 'mssql'
				? `INSERT INTO ${target} OUTPUT INSERTED.${qs(reference.columnName)} DEFAULT VALUES;`
				: `INSERT INTO ${target} DEFAULT VALUES RETURNING ${qs(reference.columnName)} AS _value;`;
		}
		const colsSql = nonEmptyFields.map((field) => qs(field.name)).join(', ');
		const valsSql = nonEmptyFields.map((field) => `'${field.value.replace(/'/g, "''")}'`).join(', ');
		return driver === 'mssql'
			? `INSERT INTO ${target} (${colsSql}) OUTPUT INSERTED.${qs(reference.columnName)} VALUES (${valsSql});`
			: `INSERT INTO ${target} (${colsSql}) VALUES (${valsSql}) RETURNING ${qs(reference.columnName)} AS _value;`;
	}

	async function createForeignKeyItem(col: string, fields: Array<{ name: string; value: string }>): Promise<{ value: string | null; error: string | null }> {
		const reference = getForeignKeyInfo(col);
		if (!reference) return { value: null, error: 'Foreign key reference not found.' };
		await ensureMssqlDatabaseContext();
		const sql = buildForeignKeyInsertSql(reference, fields);
		try {
			const raw = await invoke<DbQueryResult>('db_query', { connectionId: dbId, sql });
			const insertedValue = displayString(raw?.rows?.[0]?._value ?? raw?.rows?.[0]?.[reference.columnName]);
			if (!insertedValue) return { value: null, error: 'The database did not return the new key value.' };
			return { value: insertedValue, error: null };
		} catch (err: unknown) {
			return { value: null, error: normalizeSaveBackendError(err) || 'Failed to add the new item.' };
		}
	}

	async function finalizeForeignKeyItem(col: string, insertedValue: string, fields: Array<{ name: string; value: string }>): Promise<void> {
		const reference = getForeignKeyInfo(col);
		const labelColumn = reference ? chooseForeignKeyLabelColumn(reference) : null;
		const labelValue = labelColumn ? (fields.find((field) => field.name === labelColumn)?.value ?? '') : '';
		appendForeignKeyOption(col, {
			value: insertedValue,
			label: buildForeignKeyOptionLabel(insertedValue, labelValue),
		});
		detailInsertEdit(col, insertedValue);
		clearForeignKeyAddUi(col);
	}

	async function saveInlineForeignKeyItem(col: string): Promise<void> {
		if (!foreignKeyInlineAdd || foreignKeyInlineAdd.sourceCol !== col || foreignKeyInlineAdd.saving) return;
		const value = foreignKeyInlineAdd.value.trim();
		if (!value) {
			foreignKeyInlineAdd = { ...foreignKeyInlineAdd, error: 'Enter a value first.' };
			return;
		}
		foreignKeyInlineAdd = { ...foreignKeyInlineAdd, saving: true, error: null };
		const payload = [{ name: foreignKeyInlineAdd.inputCol, value }];
		const result = await createForeignKeyItem(col, payload);
		if (!result.value) {
			foreignKeyInlineAdd = { ...foreignKeyInlineAdd, saving: false, error: result.error ?? 'Failed to add the new item.' };
			return;
		}
		await finalizeForeignKeyItem(col, result.value, payload);
	}

	async function saveModalForeignKeyItem(): Promise<void> {
		if (!foreignKeyModalAdd || foreignKeyModalAdd.saving) return;
		for (const field of foreignKeyModalAdd.fields) {
			if (field.required && !field.value.trim()) {
				foreignKeyModalAdd = { ...foreignKeyModalAdd, error: `${field.label} is required.` };
				return;
			}
		}
		foreignKeyModalAdd = { ...foreignKeyModalAdd, saving: true, error: null };
		const payload = foreignKeyModalAdd.fields.map((field) => ({ name: field.name, value: field.value.trim() }));
		const result = await createForeignKeyItem(foreignKeyModalAdd.sourceCol, payload);
		if (!result.value) {
			foreignKeyModalAdd = { ...foreignKeyModalAdd, saving: false, error: result.error ?? 'Failed to add the new item.' };
			return;
		}
		await finalizeForeignKeyItem(foreignKeyModalAdd.sourceCol, result.value, payload);
	}

	function handleForeignKeySelect(col: string, value: string): void {
		if (value === '__fk_add_new__') {
			beginForeignKeyAdd(col);
			return;
		}
		clearForeignKeyAddUi(col);
		detailInsertEdit(col, value);
	}

	async function loadForeignKeys(id: string, name: string): Promise<void> {
		if (objectKind !== 'table') {
			foreignKeysByColumn = {};
			return;
		}
		await ensureMssqlDatabaseContext();
		let sql = '';
		if (driver === 'mssql') {
			const objectIdExpr = objectSqlSchema.trim()
				? `${qm(objectSqlSchema.trim())}.${qm(name)}`
				: qm(name);
			const objectIdLiteral = objectIdExpr.replace(/'/g, "''");
			sql = `SELECT COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS [from], OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS [ref_schema], OBJECT_NAME(fk.referenced_object_id) AS [ref_table], COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS [ref_column] FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id WHERE fk.parent_object_id = OBJECT_ID(N'${objectIdLiteral}') ORDER BY fkc.constraint_column_id`;
		} else if (driver === 'sqlite') {
			sql = `PRAGMA foreign_key_list("${name.replace(/"/g, '""')}")`;
		} else {
			foreignKeysByColumn = {};
			return;
		}
		const raw = await safeInvoke<DbQueryResult | null>('db_query', { connectionId: id, sql }, () => null);
		const next: Record<string, ForeignKeyColumnInfo> = {};
		for (const row of raw?.rows ?? []) {
			const from = String(row['from'] ?? row['FROM'] ?? '').trim();
			const tableName = String(row['ref_table'] ?? row['table'] ?? row['TABLE'] ?? '').trim();
			const columnName = String(row['ref_column'] ?? row['to'] ?? row['TO'] ?? '').trim();
			const schemaName = String(row['ref_schema'] ?? row['REF_SCHEMA'] ?? '').trim();
			if (!from || !tableName || !columnName) continue;
			next[from] = { schemaName, tableName, columnName };
		}
		foreignKeysByColumn = next;
	}

	async function loadForeignKeyOptions(col: string, reference: ForeignKeyColumnInfo): Promise<void> {
		if (foreignKeyLoadingByColumn[col] || hasLoadedForeignKeyOptions(col)) return;
		foreignKeyLoadingByColumn = { ...foreignKeyLoadingByColumn, [col]: true };
		foreignKeyLoadFailedByColumn = { ...foreignKeyLoadFailedByColumn, [col]: false };
		await ensureMssqlDatabaseContext();
		const labelColumn = chooseForeignKeyLabelColumn(reference);
		const orderColumn = labelColumn || reference.columnName;
		const target = schemaQualifiedIdent(reference.tableName, reference.schemaName);
		const sql = driver === 'mssql'
			? `SELECT TOP 500 ${qs(reference.columnName)} AS _value${labelColumn ? `, ${qs(labelColumn)} AS _label` : ''} FROM ${target} WHERE ${qs(reference.columnName)} IS NOT NULL ORDER BY ${qs(orderColumn)}, ${qs(reference.columnName)}`
			: `SELECT ${qs(reference.columnName)} AS _value${labelColumn ? `, ${qs(labelColumn)} AS _label` : ''} FROM ${target} WHERE ${qs(reference.columnName)} IS NOT NULL ORDER BY ${qs(orderColumn)}, ${qs(reference.columnName)} LIMIT 500`;
		const raw = await safeInvoke<DbQueryResult | null>('db_query', { connectionId: dbId, sql }, () => null);
		if (!raw) {
			foreignKeyOptionsByColumn = { ...foreignKeyOptionsByColumn, [col]: [] };
			foreignKeyLoadingByColumn = { ...foreignKeyLoadingByColumn, [col]: false };
			foreignKeyLoadFailedByColumn = { ...foreignKeyLoadFailedByColumn, [col]: true };
			return;
		}
		const nextOptions = (raw?.rows ?? [])
			.map((row) => {
				const value = row['_value'];
				const valueText = displayString(value);
				if (!valueText) return null;
				return {
					value: valueText,
					label: buildForeignKeyOptionLabel(value, row['_label']),
				};
			})
			.filter((option): option is ForeignKeyOption => option !== null);
		foreignKeyOptionsByColumn = { ...foreignKeyOptionsByColumn, [col]: nextOptions };
		foreignKeyLoadingByColumn = { ...foreignKeyLoadingByColumn, [col]: false };
		foreignKeyLoadFailedByColumn = { ...foreignKeyLoadFailedByColumn, [col]: false };
	}

	$effect(() => {
		const entries = Object.entries(foreignKeysByColumn);
		for (const [col, reference] of entries) {
			if (foreignKeyLoadingByColumn[col] || hasLoadedForeignKeyOptions(col)) continue;
			void loadForeignKeyOptions(col, reference);
		}
	});

	function isLargeTextColumn(col: string): boolean {
		if (driver !== 'mssql') return false;
		const meta = getSchemaCol(col);
		if (!meta) return false;
		const type = meta.data_type.toUpperCase();
		return meta.max_length === -1 && (type === 'NVARCHAR' || type === 'VARCHAR');
	}

	function largeTextTypeLabel(col: string): string {
		const meta = getSchemaCol(col);
		if (!meta) return 'NVARCHAR(MAX)';
		const type = meta.data_type.toUpperCase();
		return meta.max_length === -1 ? `${type}(MAX)` : type;
	}

	function displayString(val: unknown): string {
		return val === null || val === undefined ? '' : String(val);
	}

	function approximateUnicodeBytes(val: string): number {
		return val.length * 2;
	}

	function formatByteSize(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 10 * 1024 ? 0 : 1)} KB`;
		if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
		return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
	}

	function largeTextPreview(val: unknown, maxChars = LARGE_TEXT_PREVIEW_CHARS): string {
		const compact = displayString(val).replace(/\s+/g, ' ').trim();
		if (!compact) return '';
		return compact.length > maxChars ? `${compact.slice(0, maxChars - 1)}…` : compact;
	}

	function largeTextSummary(col: string, val: unknown): string {
		const raw = displayString(val);
		const parts = [largeTextTypeLabel(col), 'Unicode text'];
		if (raw) parts.push(formatByteSize(approximateUnicodeBytes(raw)));
		return parts.join(' · ');
	}

	function looksLikeJson(value: string): boolean {
		const trimmed = value.trim();
		if (!trimmed) return false;
		if (!((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))) return false;
		try { JSON.parse(trimmed); return true; } catch { return false; }
	}

	function countFindMatches(haystack: string, needle: string): number {
		if (!needle) return 0;
		const lowerHaystack = haystack.toLowerCase();
		const lowerNeedle = needle.toLowerCase();
		let count = 0;
		let idx = 0;
		while (idx <= lowerHaystack.length) {
			const found = lowerHaystack.indexOf(lowerNeedle, idx);
			if (found === -1) break;
			count += 1;
			idx = found + Math.max(1, lowerNeedle.length);
		}
		return count;
	}

	// ── Sort ──────────────────────────────────────────────────────────────
	let sortCol = $state<string | null>(null);
	let sortAsc = $state(true);
	function toggleSort(col: string) {
		if (sortCol === col) sortAsc = !sortAsc;
		else { sortCol = col; sortAsc = true; }
		dataGridScrollTop = 0;
		void loadPage(dbId, objectName, page);
	}

	// ── Filter ────────────────────────────────────────────────────────────
	let showFilter     = $state(false);
	let filterCol      = $state('');
	let filterOp       = $state('contains');
	let filterVal      = $state('');
	let filterAdvanced = $state(false);
	let filterWhere    = $state('');
	let activeWhere    = $state('');

	const FILTER_OPS = ['contains', 'equals', 'starts with', 'ends with', 'is null', 'is not null', '>', '<', '>=', '<='];

	function buildWhereClause(): string {
		if (filterAdvanced) return filterWhere.trim();
		if (!filterCol) return '';
		const col = qs(filterCol);
		if (filterOp === 'is null')     return `${col} IS NULL`;
		if (filterOp === 'is not null') return `${col} IS NOT NULL`;
		const v = filterVal.replace(/'/g, "''");
		if (filterOp === 'contains')    return `${col} LIKE '%${v}%'`;
		if (filterOp === 'starts with') return `${col} LIKE '${v}%'`;
		if (filterOp === 'ends with')   return `${col} LIKE '%${v}'`;
		if (filterOp === 'equals')      return `${col} = '${v}'`;
		return `${col} ${filterOp} '${v}'`;
	}

	function applyFilter() {
		activeWhere = buildWhereClause();
		showFilter = false;
		page = 0;
		dataGridScrollTop = 0;
		void reloadData(dbId, objectName, 0);
	}

	function clearFilter() {
		activeWhere = ''; filterCol = columns[0] ?? ''; filterVal = ''; filterWhere = '';
		page = 0;
		dataGridScrollTop = 0;
		void reloadData(dbId, objectName, 0);
	}

	// ── Pending changes ────────────────────────────────────────────────────
	// 🔍 SEARCH: "pending edits model" — Map<rowIndex, Map<colName, newValue>>
	let pendingEdits   = $state(new Map<number, Map<string, unknown>>());
	let pendingDeletes = $state(new Set<number>());
	let pendingInserts = $state<Row[]>([]);

	let pendingCount = $derived(pendingEdits.size + pendingDeletes.size + pendingInserts.length);
	// 🔍 SEARCH: "data footer action state" | "has pending changes" - footer action buttons stay visible but disabled until the user actually edits something
	// CRITICAL for next agent:
	// 1) Review SQL and Save Changes must be visible on open for discoverability.
	// 2) They only enable after there is at least one pending edit/insert/delete.
	// 3) The footer no longer exposes a Revert All action button.
	let hasPendingChanges = $derived(pendingCount > 0);

	function getPending(rowIdx: number, col: string): unknown {
		return pendingEdits.get(rowIdx)?.get(col);
	}
	function hasPendingEdit(rowIdx: number, col: string): boolean {
		return pendingEdits.get(rowIdx)?.has(col) ?? false;
	}
	function isDeleted(rowIdx: number) { return pendingDeletes.has(rowIdx); }

	function setPendingEdit(rowIdx: number, col: string, value: unknown) {
		const next = new Map(pendingEdits);
		if (!next.has(rowIdx)) next.set(rowIdx, new Map());
		const rowMap = new Map(next.get(rowIdx)!);
		rowMap.set(col, value);
		next.set(rowIdx, rowMap);
		pendingEdits = next;
	}

	function clearPendingEdit(rowIdx: number, col: string) {
		const next = new Map(pendingEdits);
		const current = next.get(rowIdx);
		if (!current) return;
		const rowMap = new Map(current);
		rowMap.delete(col);
		if (rowMap.size === 0) next.delete(rowIdx); else next.set(rowIdx, rowMap);
		pendingEdits = next;
	}

	function revertRow(rowIdx: number) {
		const ne = new Map(pendingEdits); ne.delete(rowIdx); pendingEdits = ne;
		const nd = new Set(pendingDeletes); nd.delete(rowIdx); pendingDeletes = nd;
	}

	function revertAll() {
		pendingEdits   = new Map();
		pendingDeletes = new Set();
		pendingInserts = [];
	}

	function markDelete(rowIdx: number) {
		const nd = new Set(pendingDeletes);
		if (nd.has(rowIdx)) nd.delete(rowIdx); else nd.add(rowIdx);
		pendingDeletes = nd;
	}

	function changePageSize(nextSize: number) {
		if (!PAGE_SIZE_OPTIONS.includes(nextSize as (typeof PAGE_SIZE_OPTIONS)[number]) || pageSize === nextSize) return;
		pageSize = nextSize;
		page = 0;
		dataGridScrollTop = 0;
		void reloadData(dbId, objectName, 0, totalCountReady);
	}

	function goToPage(nextPage: number) {
		if (nextPage < 0) return;
		if (totalPages > 0 && nextPage >= totalPages) return;
		if (!totalCountReady && nextPage > page + (rows.length === pageSize ? 1 : 0)) return;
		page = nextPage;
		dataGridScrollTop = 0;
		void loadPage(dbId, objectName, nextPage);
	}

	function goFirst() {
		if (!hasPrev) return;
		goToPage(0);
	}

	function goLast() {
		if (!totalCountReady || totalPages <= 0) return;
		goToPage(totalPages - 1);
	}

	let pendingInsertFocusRequest = $state<number | null>(null);

	function addRow() {
		const blank: Row = {};
		for (const col of columns) blank[col] = null;
		selectedInsertIdx = pendingInserts.length;
		selectedRowIdx    = null;
		showDetails       = true;
		pendingInserts    = [...pendingInserts, blank];
		pendingInsertFocusRequest = pendingInserts.length;
	}

	$effect(() => {
		const insertIdx = pendingInsertFocusRequest;
		if (insertIdx === null || selectedInsertIdx !== insertIdx || largeTextEditor !== null) return;
		const row = pendingInserts[insertIdx];
		if (!row) return;
		const focusCol = firstInsertEditableColumn();
		if (!focusCol) {
			pendingInsertFocusRequest = null;
			return;
		}
		const focusKey = insertFieldFocusKey(insertIdx, focusCol);
		void tick().then(() => {
			document.querySelector<HTMLElement>(`[data-insert-focus-key="${focusKey}"]`)?.focus();
			pendingInsertFocusRequest = null;
		});
	});

	// ── Inline cell editing ────────────────────────────────────────────────
	// 🔍 SEARCH: "inline cell edit state"
	let editingCell = $state<{ rowIdx: number; col: string } | null>(null);
	let editValue   = $state('');
	let largeTextEditor = $state<LargeTextEditorState | null>(null);
	let largeTextWrap = $state(true);
	let largeTextFind = $state('');
	let largeTextNotice = $state<string | null>(null);
	let largeTextTextarea = $state<HTMLTextAreaElement | undefined>(undefined);
	let largeTextSearchCursor = $state(0);
	let largeTextCharCount = $derived(largeTextEditor ? Array.from(largeTextEditor.value).length : 0);
	let largeTextApproxBytes = $derived(largeTextEditor ? approximateUnicodeBytes(largeTextEditor.value) : 0);
	let largeTextFindMatches = $derived(largeTextEditor ? countFindMatches(largeTextEditor.value, largeTextFind.trim()) : 0);
	let largeTextDirty = $derived(largeTextEditor ? largeTextEditor.value !== largeTextEditor.originalValue : false);

	function currentRowValue(rowIdx: number, col: string): unknown {
		return hasPendingEdit(rowIdx, col) ? getPending(rowIdx, col) : rows[rowIdx]?.[col];
	}

	function currentInsertValue(insertIdx: number, col: string): unknown {
		return pendingInserts[insertIdx]?.[col];
	}

	function updateLargeTextNotice(value: string, mode: 'paste' | 'manual' = 'manual') {
		const bytes = approximateUnicodeBytes(value);
		if (mode === 'paste' && bytes >= LARGE_TEXT_WARNING_BYTES) {
			largeTextNotice = `Large text pasted. This value is about ${formatByteSize(bytes)}. Saving may take longer.`;
			return;
		}
		if (largeTextNotice?.startsWith('Large text pasted') && bytes < LARGE_TEXT_WARNING_BYTES) {
			largeTextNotice = null;
		}
	}

	async function openLargeTextEditor(state: LargeTextEditorState) {
		largeTextEditor = state;
		largeTextWrap = true;
		largeTextFind = '';
		largeTextNotice = null;
		largeTextSearchCursor = 0;
		showDetails = true;
		await tick();
		largeTextTextarea?.focus();
	}

	function openLargeTextEditorForRow(rowIdx: number, col: string) {
		selectedRowIdx = rowIdx;
		selectedInsertIdx = null;
		void openLargeTextEditor({
			mode: 'row',
			rowIdx,
			col,
			value: displayString(currentRowValue(rowIdx, col)),
			originalValue: displayString(currentRowValue(rowIdx, col)),
		});
	}

	function openLargeTextEditorForInsert(insertIdx: number, col: string) {
		selectedInsertIdx = insertIdx;
		selectedRowIdx = null;
		void openLargeTextEditor({
			mode: 'insert',
			insertIdx,
			col,
			value: displayString(currentInsertValue(insertIdx, col)),
			originalValue: displayString(currentInsertValue(insertIdx, col)),
		});
	}

	function closeLargeTextEditor() {
		largeTextEditor = null;
		largeTextFind = '';
		largeTextNotice = null;
		largeTextSearchCursor = 0;
	}

	function startEdit(rowIdx: number, col: string) {
		if (isLargeTextColumn(col)) {
			openLargeTextEditorForRow(rowIdx, col);
			return;
		}
		if (!canEdit) return;
		const cur = hasPendingEdit(rowIdx, col) ? getPending(rowIdx, col) : rows[rowIdx][col];
		editValue   = cur === null || cur === undefined ? '' : String(cur);
		editingCell = { rowIdx, col };
	}

	function commitEdit() {
		if (!editingCell) return;
		const { rowIdx, col } = editingCell;
		const original = rows[rowIdx][col];
		const newVal: unknown = editValue === '' && original === null ? null : editValue;
		if (String(newVal) !== String(original)) {
			setPendingEdit(rowIdx, col, newVal);
		} else {
			clearPendingEdit(rowIdx, col);
		}
		editingCell = null;
	}

	function cancelEdit() { editingCell = null; }

	// ── Insert row editing ─────────────────────────────────────────────────
	let editingInsert = $state<{ insertIdx: number; col: string } | null>(null);
	let editInsertVal = $state('');
	// 🔍 SEARCH: "data row virtualization guards" - keep virtualization disabled while inserts or inline editors are active.
	// CRITICAL for next agent: these guards depend on pendingInserts/editingCell/editingInsert declarations,
	// so keep this block below those states to avoid TDZ type-check failures.
	let useRowVirtualization = $derived(
		rows.length > DATA_VIRTUALIZE_THRESHOLD &&
		pendingInserts.length === 0 &&
		editingCell === null &&
		editingInsert === null
	);
	let visibleRowStart = $derived(
		useRowVirtualization
			? Math.max(0, Math.floor(dataGridScrollTop / DATA_ROW_HEIGHT) - DATA_VIRTUAL_OVERSCAN)
			: 0
	);
	let visibleRowEnd = $derived(
		useRowVirtualization
			? Math.min(
				rows.length,
				Math.ceil((dataGridScrollTop + Math.max(1, dataGridViewportHeight)) / DATA_ROW_HEIGHT) + DATA_VIRTUAL_OVERSCAN
			)
			: rows.length
	);
	let virtualTopPad = $derived(useRowVirtualization ? visibleRowStart * DATA_ROW_HEIGHT : 0);
	let virtualBottomPad = $derived(
		useRowVirtualization ? Math.max(0, (rows.length - visibleRowEnd) * DATA_ROW_HEIGHT) : 0
	);
	let renderedPageRows = $derived.by(() => {
		const start = useRowVirtualization ? visibleRowStart : 0;
		const end = useRowVirtualization ? visibleRowEnd : rows.length;
		return rows.slice(start, end).map((row, offset) => ({ row, pageIndex: start + offset }));
	});

	function startInsertEdit(insertIdx: number, col: string) {
		if (isIdentityPkColumn(col)) return;
		if (isLargeTextColumn(col)) {
			openLargeTextEditorForInsert(insertIdx, col);
			return;
		}
		editInsertVal = String(pendingInserts[insertIdx][col] ?? '');
		editingInsert = { insertIdx, col };
	}

	function commitInsertEdit() {
		if (!editingInsert) return;
		const { insertIdx, col } = editingInsert;
		const updated = [...pendingInserts];
		updated[insertIdx] = { ...updated[insertIdx], [col]: editInsertVal || null };
		pendingInserts = updated;
		editingInsert = null;
	}

	function saveLargeTextEditor() {
		if (!largeTextEditor) return;
		const nextValue: unknown = largeTextEditor.value === '' ? null : largeTextEditor.value;
		if (largeTextEditor.mode === 'row') {
			const original = rows[largeTextEditor.rowIdx]?.[largeTextEditor.col];
			if (String(nextValue) !== String(original)) setPendingEdit(largeTextEditor.rowIdx, largeTextEditor.col, nextValue);
			else clearPendingEdit(largeTextEditor.rowIdx, largeTextEditor.col);
		} else {
			if (isIdentityPkColumn(largeTextEditor.col)) {
				closeLargeTextEditor();
				return;
			}
			const updated = [...pendingInserts];
			updated[largeTextEditor.insertIdx] = { ...updated[largeTextEditor.insertIdx], [largeTextEditor.col]: nextValue };
			pendingInserts = updated;
		}
		closeLargeTextEditor();
	}

	async function copyLargeTextValue() {
		if (!largeTextEditor) return;
		try {
			await navigator.clipboard.writeText(largeTextEditor.value);
			largeTextNotice = 'Copied.';
		} catch {
			largeTextNotice = 'Copy failed — clipboard unavailable.';
		}
	}

	async function pasteLargeTextValue() {
		if (!largeTextEditor) return;
		try {
			const pasted = await navigator.clipboard.readText();
			const text = pasted ?? '';
			const current = largeTextEditor.value;
			const start = largeTextTextarea?.selectionStart ?? current.length;
			const end = largeTextTextarea?.selectionEnd ?? current.length;
			const nextValue = `${current.slice(0, start)}${text}${current.slice(end)}`;
			largeTextEditor = { ...largeTextEditor, value: nextValue };
			updateLargeTextNotice(nextValue, 'paste');
			await tick();
			largeTextTextarea?.focus();
			largeTextTextarea?.setSelectionRange(start + text.length, start + text.length);
		} catch {
			largeTextNotice = 'Paste failed — clipboard unavailable.';
		}
	}

	function clearLargeTextValue() {
		if (!largeTextEditor) return;
		largeTextEditor = { ...largeTextEditor, value: '' };
		updateLargeTextNotice('');
		largeTextTextarea?.focus();
	}

	function formatLargeTextJson() {
		if (!largeTextEditor || !looksLikeJson(largeTextEditor.value)) return;
		try {
			largeTextEditor = { ...largeTextEditor, value: JSON.stringify(JSON.parse(largeTextEditor.value), null, 2) };
			largeTextNotice = 'JSON formatted.';
		} catch {
			largeTextNotice = 'JSON formatting failed.';
		}
	}

	async function findNextLargeTextMatch() {
		if (!largeTextEditor) return;
		const needle = largeTextFind.trim();
		if (!needle) return;
		const haystack = largeTextEditor.value.toLowerCase();
		const search = needle.toLowerCase();
		let idx = haystack.indexOf(search, largeTextSearchCursor);
		if (idx === -1) idx = haystack.indexOf(search, 0);
		if (idx === -1) {
			largeTextNotice = 'No matches found.';
			largeTextSearchCursor = 0;
			return;
		}
		largeTextNotice = null;
		largeTextSearchCursor = idx + Math.max(1, search.length);
		await tick();
		largeTextTextarea?.focus();
		largeTextTextarea?.setSelectionRange(idx, idx + search.length);
	}

	// ── Row Details ────────────────────────────────────────────────────────
	// 🔍 SEARCH: "row details side panel"
	let selectedRowIdx    = $state<number | null>(null);
	let selectedInsertIdx = $state<number | null>(null);
	let showDetails       = $state(false);

	let selectedRowData = $derived.by(() => {
		if (selectedRowIdx === null) return null;
		const base = rows[selectedRowIdx] ?? {};
		const result: Row = { ...base };
		const edits = pendingEdits.get(selectedRowIdx);
		if (edits) for (const [k, v] of edits) result[k] = v;
		return result;
	});

	let selectedInsertData = $derived(
		selectedInsertIdx !== null ? (pendingInserts[selectedInsertIdx] ?? null) : null
	);

	function selectRow(idx: number) { selectedRowIdx = idx; selectedInsertIdx = null; showDetails = true; if (largeTextEditor?.mode !== 'row' || largeTextEditor.rowIdx !== idx) closeLargeTextEditor(); }

	function detailEdit(col: string, val: string) {
		if (selectedRowIdx === null || !canEdit) return;
		const original = rows[selectedRowIdx][col];
		const newVal: unknown = val === '' && original === null ? null : val;
		if (String(newVal) !== String(original)) setPendingEdit(selectedRowIdx, col, newVal);
	}

	function detailInsertEdit(col: string, val: string) {
		if (selectedInsertIdx === null) return;
		if (isIdentityPkColumn(col)) return;
		const updated = [...pendingInserts];
		updated[selectedInsertIdx] = { ...updated[selectedInsertIdx], [col]: val === '' ? null : val };
		pendingInserts = updated;
	}

	// ── Cell context menu ──────────────────────────────────────────────────
	let ctxMenu = $state<{ x: number; y: number; rowIdx: number; col: string } | null>(null);

	function openCtxMenu(e: MouseEvent, rowIdx: number, col: string) {
		e.preventDefault();
		ctxMenu = { x: e.clientX, y: e.clientY, rowIdx, col };
	}

	function ctxSetNull() {
		if (!ctxMenu || !canEdit) return;
		setPendingEdit(ctxMenu.rowIdx, ctxMenu.col, null);
		ctxMenu = null;
	}

	function ctxCopy() {
		if (!ctxMenu) return;
		const val = rows[ctxMenu.rowIdx][ctxMenu.col];
		navigator.clipboard.writeText(val === null ? '' : String(val)).catch(() => {});
		ctxMenu = null;
	}

	// ── Review SQL ────────────────────────────────────────────────────────
	// 🔍 SEARCH: "review SQL dialog"
	let showReview = $state(false);
	let saving     = $state(false);
	let saveError  = $state<SaveErrorInfo | null>(null);
	let saveErrorSqlSnapshot = $state('');
	let saveErrorSqlCopied = $state(false);
	let saveErrorCopyResetTimer: ReturnType<typeof setTimeout> | null = null;

	let reviewSQL = $derived.by(() => {
		const sqls: string[] = [];
		const tbl = targetIdent(objectName);

		for (const [rowIdx, colMap] of pendingEdits) {
			if (pendingDeletes.has(rowIdx)) continue;
			const row       = rows[rowIdx];
			const setClauses = [...colMap.entries()]
				.map(([c, v]) => `  ${qs(c)} = ${v === null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`}`)
				.join(',\n');
			const where = pkCols.map((c) => `${qs(c)} = '${String(row[c]).replace(/'/g, "''")}'`).join(' AND ');
			sqls.push(`UPDATE ${tbl}\nSET\n${setClauses}\nWHERE ${where};`);
		}

		for (const ins of pendingInserts) {
			// 🔍 SEARCH: "review SQL identity omit" | "mssql insert skip identity" — never emit server-generated identity PK values in INSERT SQL
			// CRITICAL for next agent:
			// 1) MSSQL identity PK columns stay excluded from INSERT column/value lists.
			// 2) This protects against stale local state even though the UI disables the field.
			// 3) Non-MSSQL drivers still include any non-null inserted columns as before.
			const cols2 = columns.filter((c) => !isIdentityPkColumn(c) && ins[c] !== null);
			if (!cols2.length) continue;
			const vals = cols2.map((c) => ins[c] === null ? 'NULL' : `'${String(ins[c]).replace(/'/g, "''")}'`).join(', ');
			sqls.push(`INSERT INTO ${tbl} (${cols2.map(qs).join(', ')})\nVALUES (${vals});`);
		}

		for (const rowIdx of pendingDeletes) {
			const row   = rows[rowIdx];
			const where = pkCols.map((c) => `${qs(c)} = '${String(row[c]).replace(/'/g, "''")}'`).join(' AND ');
			sqls.push(`DELETE FROM ${tbl}\nWHERE ${where};`);
		}

		return sqls.join('\n\n');
	});

	function normalizeSaveBackendError(err: unknown): string {
		const raw = String((err as { message?: string })?.message ?? err ?? '').trim();
		if (!raw) return '';
		return raw
			.replace(/^error invoking command [`']?db_query[`']?:\s*/i, '')
			.replace(/^Query failed:\s*/i, '')
			.replace(/\s+/g, ' ')
			.trim();
	}

	function stripIdentifierWrapper(value: string): string {
		return value.trim().replace(/^[\["'`]+|[\]"'`]+$/g, '');
	}

	function humanizeIdentifier(value: string): string {
		return stripIdentifierWrapper(value)
			.replace(/[_-]+/g, ' ')
			.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
			.replace(/\s+/g, ' ')
			.trim()
			.replace(/\b\w/g, (letter) => letter.toUpperCase());
	}

	function pluralizeLabel(value: string): string {
		if (/s$/i.test(value)) return value;
		if (/[^aeiou]y$/i.test(value)) return `${value.slice(0, -1)}ies`;
		return `${value}s`;
	}

	// 🔍 SEARCH: "data tab foreign key parse" | "fk reference table parse"
	// CRITICAL for next agent:
	// 1) MSSQL FK save errors include the referenced table + referenced column in the backend error text.
	// 2) We parse that pair so the UI can check whether the parent table is empty before showing a short message.
	// 3) Keep the fallback generic branch for drivers/messages that do not expose the referenced table details.
	function parseForeignKeyReference(rawMessage: string): ForeignKeyReferenceInfo | null {
		const match = rawMessage.match(/table\s+["']([^"']+)["']\s*,\s*column\s+["']([^"']+)["']/i);
		if (!match) return null;
		const qualifiedTable = match[1].split('.').map(stripIdentifierWrapper).filter(Boolean);
		if (qualifiedTable.length === 0) return null;
		const tableName = qualifiedTable[qualifiedTable.length - 1] ?? '';
		const schemaName = qualifiedTable.length >= 2 ? (qualifiedTable[qualifiedTable.length - 2] ?? '') : '';
		const columnName = stripIdentifierWrapper(match[2]);
		if (!tableName || !columnName) return null;
		return { schemaName, tableName, columnName };
	}

	async function loadReferencedTableRowCount(reference: ForeignKeyReferenceInfo): Promise<number | null> {
		await ensureMssqlDatabaseContext();
		const sql = `SELECT COUNT(*) AS _count FROM ${schemaQualifiedIdent(reference.tableName, reference.schemaName)}`;
		const raw = await safeInvoke<DbQueryResult | null>('db_query', { connectionId: dbId, sql }, () => null);
		if (!raw?.rows?.[0]) return null;
		const countValue = raw.rows[0]._count ?? raw.rows[0]['COUNT(*)'] ?? 0;
		return Number(countValue);
	}

	async function buildForeignKeySaveErrorInfo(cleaned: string): Promise<SaveErrorInfo | null> {
		const reference = parseForeignKeyReference(cleaned);
		if (!reference) return null;
		const rowCount = await loadReferencedTableRowCount(reference);
		if (rowCount === null) return null;

		const singularLabel = humanizeIdentifier(reference.tableName);
		const pluralLabel = pluralizeLabel(singularLabel);
		const lowerTableName = reference.tableName.toLowerCase();

		if (lowerTableName === 'role' || lowerTableName === 'roles') {
			if (rowCount === 0) {
				return {
					summary: 'The Roles table is empty. Please add at least one role before assigning it to a user.',
					detail: '',
					actions: [],
				};
			}
			return {
				summary: 'The Role ID you entered does not match any existing role. Please enter a valid Role ID.',
				detail: '',
				actions: [],
			};
		}

		const idLabel = reference.columnName.toLowerCase() === 'id'
			? `${singularLabel} ID`
			: `${singularLabel} ${humanizeIdentifier(reference.columnName)}`;

		if (rowCount === 0) {
			return {
				summary: `The ${pluralLabel} table is empty. Please add at least one ${singularLabel.toLowerCase()} before using it here.`,
				detail: '',
				actions: [],
			};
		}

		return {
			summary: `The ${idLabel} you entered does not match any existing ${singularLabel.toLowerCase()}. Please enter a valid ${idLabel}.`,
			detail: '',
			actions: [],
		};
	}

	async function buildSaveErrorInfo(rawMessage: string): Promise<SaveErrorInfo> {
		const cleaned = rawMessage || 'The database returned no error text.';
		const actions = [
			'Review the SQL batch below to find the failing UPDATE, INSERT, or DELETE statement.',
			'Fix the edited values or remove the failing row change, then click Save Changes again.',
			'Reload data if another user, tab, or process changed this table before you saved.',
		];
		let summary = `The database rejected the save batch for table "${objectName}".`;

		if (/unique|duplicate|primary key/i.test(cleaned)) {
			summary = 'A duplicate value violated a UNIQUE or PRIMARY KEY rule.';
			actions[1] = 'Change the duplicate value or undo the conflicting row change, then save again.';
		} else if (/not null|null constraint/i.test(cleaned)) {
			summary = 'A required column is missing a value.';
			actions[1] = 'Fill in the required column value, or undo that edit, then save again.';
		} else if (/foreign key/i.test(cleaned)) {
			const foreignKeyInfo = await buildForeignKeySaveErrorInfo(cleaned);
			if (foreignKeyInfo) return foreignKeyInfo;
			summary = 'A FOREIGN KEY rule blocked the save.';
			actions[1] = 'Use a referenced value that already exists, or remove that relationship change, then save again.';
		} else if (/check constraint/i.test(cleaned)) {
			summary = 'A CHECK constraint rejected one of the edited values.';
			actions[1] = 'Adjust the failing value so it matches the table rule, then save again.';
		} else if (/convert|conversion|datatype|type mismatch|out of range|overflow|truncated|cannot store/i.test(cleaned)) {
			summary = 'One of the edited values does not fit the target column type or size.';
			actions[1] = 'Correct the value format, length, or numeric range, then save again.';
		} else if (/locked|busy|deadlock|timeout/i.test(cleaned)) {
			summary = 'The table is busy or locked, so the save could not finish.';
			actions[1] = 'Wait a moment, then retry Save Changes. If the lock remains, reload the data first.';
		} else if (/syntax/i.test(cleaned)) {
			summary = 'The generated SQL batch was rejected by the database parser.';
			actions[1] = 'Review the SQL text, then reload the data or adjust the edits before trying again.';
		}

		const statementLabel = pendingCount === 1 ? 'statement' : 'statements';
		return {
			summary,
			detail: `What happened: the database returned this error while saving ${pendingCount} ${statementLabel}: ${cleaned}`,
			actions,
		};
	}

	async function copySaveErrorSql(): Promise<void> {
		try {
			await navigator.clipboard.writeText(reviewSQL);
			saveErrorSqlCopied = true;
			if (saveErrorCopyResetTimer) clearTimeout(saveErrorCopyResetTimer);
			saveErrorCopyResetTimer = setTimeout(() => {
				saveErrorSqlCopied = false;
				saveErrorCopyResetTimer = null;
			}, 1600);
		} catch {
			// no-op
		}
	}

	async function reloadAfterSaveError(): Promise<void> {
		saveError = null;
		saveErrorSqlSnapshot = '';
		saveErrorSqlCopied = false;
		showReview = false;
		revertAll();
		dataGridScrollTop = 0;
		await reloadData(dbId, objectName, page);
	}

	$effect(() => {
		reviewSQL;
		if (!saveError || saveErrorSqlSnapshot === reviewSQL) return;
		saveError = null;
		saveErrorSqlSnapshot = '';
		saveErrorSqlCopied = false;
		if (saveErrorCopyResetTimer) {
			clearTimeout(saveErrorCopyResetTimer);
			saveErrorCopyResetTimer = null;
		}
	});

	async function saveChanges() {
		if (!reviewSQL.trim()) return;
		saving    = true;
		saveError = null;
		await ensureMssqlDatabaseContext();
		let result: unknown | null = null;
		let rawError = '';
		try {
			result = await invoke<unknown>('db_query', { connectionId: dbId, sql: reviewSQL });
		} catch (err: unknown) {
			rawError = normalizeSaveBackendError(err);
		}
		saving = false;
		if (result !== null) {
			showReview = false;
			saveErrorSqlSnapshot = '';
			revertAll();
			dataGridScrollTop = 0;
			void reloadData(dbId, objectName, page);
		} else {
			saveErrorSqlSnapshot = reviewSQL;
			saveError = await buildSaveErrorInfo(rawError);
		}
	}

	// ── Schema + data load ────────────────────────────────────────────────
	async function loadSchema(id: string, name: string) {
		await ensureMssqlDatabaseContext();
		const schema = await safeInvoke<BackendSchemaObject[] | null>(
			'db_schema', { connectionId: id }, () => null
		);
		schemaObjects = schema ?? [];
		if (schema) {
			// 🔍 SEARCH: "workspace data schema match" | "mssql schema object match" - pick the exact MSSQL DB/schema object so PK detection enables editing on the intended table
			// CRITICAL for next agent:
			// 1) MSSQL can repeat table names across databases and SQL schemas, so name-only lookup is unsafe.
			// 2) databaseContext = DB name, objectSqlSchema = TABLE_SCHEMA; narrow db_schema lookup with both when present.
			// 3) do-not-break rule: SQLite/Postgres/MySQL keep the old name-based behavior.
			const dbCtx = databaseContext.trim();
			const sqlSchema = objectSqlSchema.trim();
			const obj  = schema.find((o) =>
				o.name === name &&
				(driver !== 'mssql' || !dbCtx || o.schema === dbCtx) &&
				(driver !== 'mssql' || !sqlSchema || o.obj_schema === sqlSchema)
			);
			schemaols  = obj?.columns ?? [];
			if (!filterCol && schemaols.length > 0) filterCol = schemaols[0].name;
		}
		await loadForeignKeys(id, name);
	}

	

	async function loadCount(id: string, name: string, where: string): Promise<number> {
		countLoading = true;
		totalCountReady = false;
		await ensureMssqlDatabaseContext();
		const w   = where ? ` WHERE ${where}` : '';
		const sql = `SELECT COUNT(*) AS _count FROM ${targetIdent(name)}${w}`;
		const raw = await safeInvoke<{ columns: string[]; rows: Row[]; row_count: number; duration_ms: number } | null>(
			'db_query', { connectionId: id, sql }, () => null
		);
		if (raw?.rows?.[0]) {
			const val = raw.rows[0]['_count'] ?? raw.rows[0]['COUNT(*)'] ?? 0;
			totalCount = Number(val);
			totalCountReady = true;
			countLoading = false;
			return totalCount;
		}
		totalCount = 0;
		totalCountReady = true;
		countLoading = false;
		return 0;
	}

	// 🔍 SEARCH: "data tab smart select" | "async count + page query" - huge tables load page rows first, COUNT(*) updates totals in parallel
	// CRITICAL for next agent:
	// 1) SQL paging is always applied using the selected pageSize — no full-table SELECT for the Data tab.
	// 2) COUNT(*) is separate so very large tables can show page 1 before totalCount finishes.
	// 3) Virtualization only applies to the already-loaded page rows; it never replaces server paging.
	function buildDataSelectSql(name: string, p: number): string {
		const isMssql = driver === 'mssql';
		const offset = p * pageSize;
		const target = targetIdent(name);

		if (isMssql) {
			let sql = `SELECT * FROM ${target}`;
			if (activeWhere) sql += ` WHERE ${activeWhere}`;
			if (sortCol) sql += ` ORDER BY ${qs(sortCol)} ${sortAsc ? 'ASC' : 'DESC'}`;
			else if (pkCols.length > 0) sql += ` ORDER BY ${pkCols.map(qs).join(', ')} ASC`;
			else sql += ' ORDER BY (SELECT NULL)';
			sql += ` OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY`;
			return sql;
		}

		let sql = `SELECT * FROM ${target}`;
		if (activeWhere) sql += ` WHERE ${activeWhere}`;
		if (sortCol) sql += ` ORDER BY ${qs(sortCol)} ${sortAsc ? 'ASC' : 'DESC'}`;
		else if (pkCols.length > 0) sql += ` ORDER BY ${pkCols.map(qs).join(', ')} ASC`;
		sql += ` LIMIT ${pageSize} OFFSET ${offset}`;
		return sql;
	}

	async function loadPage(id: string, name: string, p: number) {
		await ensureMssqlDatabaseContext();
		loading = true;
		error   = null;
		rows    = [];
		editingCell   = null;
		editingInsert = null;
		selectedRowIdx = null;
		closeLargeTextEditor();

		const sql = buildDataSelectSql(name, p);

		const raw = await safeInvoke<{
			columns: string[];
			rows: Row[];
			row_count: number;
			duration_ms: number;
		} | null>('db_query', { connectionId: id, sql }, () => null);

		if (raw) {
			// 🔍 SEARCH: "data tab zero row columns" | "schema column fallback" - backend can return zero columns for empty result sets, but the grid should still show the table schema
			// CRITICAL for next agent:
			// 1) db_query currently derives columns from the first row in some backends.
			// 2) When a table/view has zero rows, fall back to schema columns so Data tab doesn't collapse to "No rows returned" forever.
			// 3) Keep backend-returned columns when present because they reflect query aliases/order.
			columns    = raw.columns.length > 0 ? raw.columns : schemaols.map((c) => c.name);
			rows       = raw.rows;
			durationMs = raw.duration_ms;
			if (!filterCol && columns.length > 0) filterCol = columns[0];
		} else {
			error = 'Query failed — check connection.';
		}
		loading = false;
	}

	async function reloadData(id: string, name: string, p: number, skipCount = false): Promise<void> {
		const countPromise = skipCount ? Promise.resolve(totalCount) : loadCount(id, name, activeWhere);
		await loadPage(id, name, p);
		await countPromise;
	}

	let openLoadSeq = 0;
	$effect(() => {
		const openKey = `${dbId}|${objectName}|${objectKind}|${driver}|${databaseContext}|${objectSqlSchema}`;
		if (!dbId || !objectName || !openKey) return;
		const seq = ++openLoadSeq;
		untrack(() => {
			page = 0;
			pageSize = DEFAULT_PAGE_SIZE;
			activeWhere = '';
			filterVal = '';
			filterWhere = '';
			showFilter = false;
			sortCol = null;
			sortAsc = true;
			totalCount = 0;
			totalCountReady = false;
			countLoading = false;
			dataGridScrollTop = 0;
			foreignKeysByColumn = {};
			foreignKeyOptionsByColumn = {};
			foreignKeyLoadingByColumn = {};
			foreignKeyLoadFailedByColumn = {};
			foreignKeyInlineAdd = null;
			foreignKeyModalAdd = null;
		});
		void (async () => {
			await loadSchema(dbId, objectName);
			if (seq !== openLoadSeq) return;
			await reloadData(dbId, objectName, 0);
		})();
	});

	$effect(() => {
		if (!totalCountReady || totalPages <= 0 || page < totalPages) return;
		const lastPage = Math.max(0, totalPages - 1);
		if (page === lastPage) return;
		page = lastPage;
		dataGridScrollTop = 0;
		void loadPage(dbId, objectName, lastPage);
	});

	function goPrev() { if (!hasPrev) return; goToPage(page - 1); }
	function goNext() { if (!hasNext) return; goToPage(page + 1); }

	function cellDisplay(val: unknown): string {
		if (val === null || val === undefined) return '';
		return String(val);
	}
</script>

<!-- 🔍 SEARCH: "data panel global handlers" -->
<svelte:window
	onkeydown={(e) => {
		if (ctxMenu    && e.key === 'Escape') ctxMenu    = null;
		if (foreignKeyModalAdd && e.key === 'Escape') { foreignKeyModalAdd = null; return; }
		if (largeTextEditor && e.key === 'Escape') { closeLargeTextEditor(); return; }
		if (largeTextEditor && e.ctrlKey && e.key === 'Enter') { saveLargeTextEditor(); e.preventDefault(); return; }
		if (showReview && e.key === 'Escape') showReview = false;
	}}
	onclick={(e) => {
		if (ctxMenu && !(e.target as Element).closest('[data-ctx-menu]')) ctxMenu = null;
	}}
/>

<div class="flex flex-col h-full overflow-hidden bg-base-100">

	<!-- ── Toolbar ──────────────────────────────────────────────────────── -->
	<div class="flex items-center gap-1.5 px-3 py-1.5 border-b border-base-300 shrink-0 bg-base-200 flex-wrap">
		<svg class="w-3.5 h-3.5 opacity-50 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/>
		</svg>
		<span class="text-sm font-medium">{objectName}</span>
		<span class="text-xs opacity-40">· {pageSize} rows/page</span>
		{#if activeWhere}
			<span class="badge badge-warning badge-xs gap-1">
				filter
				<button onclick={clearFilter} aria-label="Clear filter" class="opacity-70 hover:opacity-100 ml-0.5">×</button>
			</span>
		{/if}

		<div class="ml-auto flex items-center gap-1">
			<button
				class="btn btn-ghost btn-xs gap-1 {showFilter ? 'btn-active' : ''}"
				onclick={() => (showFilter = !showFilter)}
				title="Filter"
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/></svg>
				Filter
			</button>
			{#if canEdit}
				<button class="btn btn-ghost btn-xs gap-1" onclick={addRow} title="Add row">
					<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
					Row
				</button>
			{/if}
			<button
				class="btn btn-ghost btn-xs"
				onclick={() => { dataGridScrollTop = 0; void reloadData(dbId, objectName, page); }}
				disabled={loading} title="Refresh" aria-label="Refresh"
			>⟳</button>
			<button
				class="btn btn-ghost btn-xs {showDetails ? 'btn-active' : ''}"
				onclick={() => { showDetails = !showDetails; if (showDetails === false) closeLargeTextEditor(); }}
				title="Row details" aria-label="Toggle row details"
			>
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="18" rx="1"/><rect x="14" y="3" width="7" height="18" rx="1"/></svg>
			</button>
		</div>
		<span class="text-xs opacity-40 w-full text-right -mt-0.5">
			{#if loading}
				loading…
			{:else if error}
			{:else if countLoading && !totalCountReady}
				counting rows… · {durationMs}ms
			{:else}
				{totalCount.toLocaleString()} rows · {durationMs}ms
			{/if}
		</span>
	</div>

	<!-- ── Filter bar ────────────────────────────────────────────────────── -->
	{#if showFilter}
		<div class="px-3 py-2 border-b border-base-300 bg-base-200/60 shrink-0 space-y-1.5">
			<label class="flex items-center gap-1.5 text-xs cursor-pointer">
				<input type="checkbox" class="checkbox checkbox-xs" bind:checked={filterAdvanced} />
				Advanced WHERE
			</label>
			{#if filterAdvanced}
				<input
					class="input input-xs input-bordered w-full font-mono text-xs"
					type="text"
					placeholder="e.g. active = 1 AND created_at >= '2026-01-01'"
					bind:value={filterWhere}
					aria-label="WHERE clause"
				/>
			{:else}
				<div class="flex items-center gap-2 flex-wrap">
					<select class="select select-xs select-bordered text-xs" bind:value={filterCol} aria-label="Column">
						{#each columns as col}<option value={col}>{col}</option>{/each}
					</select>
					<select class="select select-xs select-bordered text-xs" bind:value={filterOp} aria-label="Operator">
						{#each FILTER_OPS as op}<option value={op}>{op}</option>{/each}
					</select>
					{#if filterOp !== 'is null' && filterOp !== 'is not null'}
						<input
							class="input input-xs input-bordered text-xs w-40"
							type="text" placeholder="value"
							bind:value={filterVal}
							aria-label="Filter value"
						/>
					{/if}
				</div>
			{/if}
			<div class="flex items-center gap-2">
				<button class="btn btn-primary btn-xs" onclick={applyFilter}>Apply</button>
				{#if activeWhere}<button class="btn btn-ghost btn-xs" onclick={clearFilter}>Clear</button>{/if}
			</div>
		</div>
	{/if}

	<!-- ── Main area: grid + optional Row Details ─────────────────────────── -->
	<div class="flex-1 flex overflow-hidden min-h-0">

		<!-- Data grid -->
		<div class="flex-1 flex flex-col overflow-hidden">
			{#if loading}
				<div class="flex flex-1 items-center gap-2 p-4 text-xs opacity-50">
					<span class="loading loading-spinner loading-xs"></span><span>Loading…</span>
				</div>
			{:else if error}
				<p class="flex-1 p-4 text-xs text-error">{error}</p>
			{:else if columns.length === 0}
				<p class="flex-1 p-4 text-xs opacity-40 italic">No rows returned.</p>
			{:else}
				{#if !canEdit && objectKind === 'table'}
					<!-- 🔍 SEARCH: "no safe key warning" -->
					<div class="mx-3 mt-2 p-2.5 text-xs bg-warning/10 border border-warning/30 rounded-lg shrink-0">
						<strong>Read-only:</strong> This table has no primary key. Editing is disabled because rows cannot be safely identified.
					</div>
				{/if}
				<!-- 🔍 SEARCH: "data tab page-local virtualization" | "virtual spacer rows" -->
				<!-- CRITICAL for next agent:
				1) SQL paging stays primary; virtualization only trims DOM work inside the current page.
				2) Spacer rows preserve the scrollbar height while tbody renders a slice of page rows.
				3) Virtualization auto-disables during inline edit/insert states to keep editor DOM stable. -->
				<div
					bind:this={dataGridScrollEl}
					class="flex-1 overflow-auto"
					onscroll={(e) => {
						dataGridScrollTop = (e.currentTarget as HTMLDivElement).scrollTop;
					}}
				>
					<table class="table table-xs table-pin-rows w-full text-xs">
						<thead>
							<tr class="bg-base-200">
								<th class="w-10 text-center opacity-40 select-none">#</th>
								{#each columns as col}
									<th class="cursor-pointer select-none hover:bg-base-300" onclick={() => toggleSort(col)}>
										<div class="flex items-center gap-1">
											<span class="truncate max-w-32">{col}</span>
											{#if sortCol === col}<span class="text-primary">{sortAsc ? '↑' : '↓'}</span>{/if}
										</div>
										{#if isLargeTextColumn(col)}
											<div class="text-[10px] font-normal opacity-50 mt-0.5" title={LARGE_TEXT_TOOLTIP}>{largeTextTypeLabel(col)}</div>
										{/if}
									</th>
								{/each}
								{#if canEdit}<th class="w-10"></th>{/if}
							</tr>
						</thead>
						<tbody>
							{#if useRowVirtualization && virtualTopPad > 0}
								<tr aria-hidden="true" class="pointer-events-none">
									<td colspan={dataTableColspan} style={`height:${virtualTopPad}px;padding:0;border:0;`}></td>
								</tr>
							{/if}
							{#each renderedPageRows as item (item.pageIndex)}
								{@const row = item.row}
								{@const i = item.pageIndex}
								{@const deleted = isDeleted(i)}
								<!-- svelte-ignore a11y_click_events_have_key_events -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<tr
									class="hover cursor-pointer {deleted ? 'opacity-40 line-through bg-error/10' : ''} {selectedRowIdx === i ? 'bg-primary/10' : ''}"
									style={`height:${DATA_ROW_HEIGHT}px;`}
									onclick={() => selectRow(i)}
								>
									<td class="text-center opacity-30 select-none">{page * pageSize + i + 1}</td>
									{#each columns as col}
										{@const isPending      = hasPendingEdit(i, col)}
										{@const displayVal     = isPending ? getPending(i, col) : row[col]}
										{@const displayText    = displayString(displayVal)}
										{@const isEditingThis  = editingCell?.rowIdx === i && editingCell?.col === col}
										{@const isLargeText    = isLargeTextColumn(col)}
										<!-- svelte-ignore a11y_click_events_have_key_events -->
										<!-- svelte-ignore a11y_no_static_element_interactions -->
										<td
											class="max-w-48 p-0 {isPending ? 'bg-warning/20' : ''}"
											ondblclick={() => {
												if (deleted) return;
												if (isLargeText) openLargeTextEditorForRow(i, col);
												else if (canEdit) startEdit(i, col);
											}}
											oncontextmenu={(e) => openCtxMenu(e, i, col)}
											data-ctx-menu
										>
											{#if isEditingThis}
												<!-- svelte-ignore a11y_autofocus -->
												<input
													class="input input-xs w-full font-mono border-0 bg-warning/30 px-1 py-0"
													type="text"
													autofocus
													bind:value={editValue}
													onblur={commitEdit}
													onkeydown={(e) => {
														if (e.key === 'Enter') { commitEdit(); e.preventDefault(); }
														else if (e.key === 'Escape') { cancelEdit(); e.preventDefault(); }
														else if (e.key === 'Tab') { commitEdit(); }
													}}
												/>
											{:else if isLargeText}
												<div class="px-2 py-1.5 flex items-start gap-2 min-w-0">
													<div class="min-w-0 flex-1">
														<div class="text-[11px] leading-snug break-words text-base-content/80" style="display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;">
															{#if displayVal === null}
																<span class="opacity-30 italic">NULL</span>
															{:else if displayText === ''}
																<span class="opacity-30 italic">Enter or paste long Unicode text...</span>
															{:else}{largeTextPreview(displayVal)}{/if}
														</div>
														<div class="mt-1 text-[10px] opacity-50 truncate" title={LARGE_TEXT_TOOLTIP}>{largeTextSummary(col, displayVal)}</div>
													</div>
													<button
														class="btn btn-ghost btn-xs h-6 min-h-6 px-2 shrink-0"
														onclick={(e) => { e.stopPropagation(); openLargeTextEditorForRow(i, col); }}
														title={displayText ? 'Edit large text' : 'Open large text editor'}
													>{canEdit && !deleted ? (displayText ? 'Edit' : 'Open') : 'Open'}</button>
												</div>
											{:else}
												<div class="px-2 py-1 truncate">
													{#if displayVal === null || displayVal === undefined}
														<span class="opacity-30 italic">NULL</span>
													{:else}{cellDisplay(displayVal)}{/if}
												</div>
											{/if}
										</td>
									{/each}
									{#if canEdit}
										<td class="text-center py-1 px-1">
											<button
												class="btn btn-ghost btn-xs px-1 opacity-0 hover:opacity-100 {deleted ? 'text-success' : 'text-error'}"
												onclick={(e) => { e.stopPropagation(); markDelete(i); }}
												title={deleted ? 'Unmark delete' : 'Delete row'}
											>{deleted ? '↩' : '✕'}</button>
										</td>
									{/if}
								</tr>
							{/each}
							{#if useRowVirtualization && virtualBottomPad > 0}
								<tr aria-hidden="true" class="pointer-events-none">
									<td colspan={dataTableColspan} style={`height:${virtualBottomPad}px;padding:0;border:0;`}></td>
								</tr>
							{/if}
							<!-- 🔍 SEARCH: "pending insert rows" -->
							{#each pendingInserts as ins, ii}
								<tr class="bg-success/10">
									<td class="text-center text-success font-bold select-none">+</td>
									{#each columns as col}
										{@const isEditingIns = editingInsert?.insertIdx === ii && editingInsert?.col === col}
										{@const isLargeTextIns = isLargeTextColumn(col)}
										{@const isIdentityPkIns = isIdentityPkColumn(col)}
										{@const insertText = displayString(ins[col])}
										<!-- svelte-ignore a11y_click_events_have_key_events -->
										<!-- svelte-ignore a11y_no_static_element_interactions -->
										<td class="p-0 max-w-48">
											{#if isEditingIns}
												<!-- svelte-ignore a11y_autofocus -->
												<input
													class="input input-xs w-full font-mono border-0 bg-success/20 px-1 py-0"
													type="text" autofocus
													bind:value={editInsertVal}
													onblur={commitInsertEdit}
													onkeydown={(e) => {
														if (e.key === 'Enter') { commitInsertEdit(); e.preventDefault(); }
														else if (e.key === 'Escape') { editingInsert = null; e.preventDefault(); }
													}}
												/>
											{:else if isIdentityPkIns}
												<div class="px-2 py-1 truncate opacity-50 italic bg-base-200/60" title="Identity primary key is generated by SQL Server on insert.">IDENTITY</div>
											{:else if isLargeTextIns}
												<div class="px-2 py-1.5 flex items-start gap-2 min-w-0">
													<div class="min-w-0 flex-1 cursor-pointer" ondblclick={() => startInsertEdit(ii, col)} role="button" tabindex="0" onkeydown={(e) => { if (e.key === 'Enter') startInsertEdit(ii, col); }}>
														<div class="text-[11px] leading-snug break-words text-base-content/80" style="display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;">
															{#if ins[col] === null}
																<span class="opacity-30 italic">NULL</span>
															{:else if insertText === ''}
																<span class="opacity-30 italic">Enter or paste long Unicode text...</span>
															{:else}{largeTextPreview(ins[col])}{/if}
														</div>
														<div class="mt-1 text-[10px] opacity-50 truncate" title={LARGE_TEXT_TOOLTIP}>{largeTextSummary(col, ins[col])}</div>
													</div>
													<button class="btn btn-ghost btn-xs h-6 min-h-6 px-2 shrink-0" onclick={(e) => { e.stopPropagation(); openLargeTextEditorForInsert(ii, col); }}>{insertText ? 'Edit' : 'Open'}</button>
												</div>
											{:else}
												<div
													class="px-2 py-1 truncate cursor-pointer hover:bg-success/20"
													ondblclick={() => startInsertEdit(ii, col)}
													role="button"
													tabindex="0"
													onkeydown={(e) => { if (e.key === 'Enter') startInsertEdit(ii, col); }}
												>
													{#if ins[col] === null}
														<span class="opacity-30 italic">NULL</span>
													{:else}{cellDisplay(ins[col])}{/if}
												</div>
											{/if}
										</td>
									{/each}
									<td class="text-center py-1 px-1">
										<button
											class="btn btn-ghost btn-xs px-1 text-error opacity-50 hover:opacity-100"
											onclick={() => {
												if (selectedInsertIdx === ii) { selectedInsertIdx = null; }
												else if (selectedInsertIdx !== null && selectedInsertIdx > ii) { selectedInsertIdx -= 1; }
												pendingInserts = pendingInserts.filter((_, idx) => idx !== ii);
											}}
											aria-label="Remove new row"
										>✕</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>

		<!-- ── Row Details side panel ─────────────────────────────────── -->
		{#if showDetails && (largeTextEditor !== null || selectedRowData !== null || selectedInsertData !== null)}
			<!-- 🔍 SEARCH: "row details side panel render" -->
			<div class="{largeTextEditor ? 'w-[38rem]' : 'w-56'} shrink-0 border-l border-base-300 overflow-y-auto bg-base-100 flex flex-col">
				<div class="flex items-center justify-between px-3 py-2 border-b border-base-300 bg-base-200 shrink-0">
					<span class="text-xs font-semibold">
						{#if largeTextEditor}
							{largeTextEditor.mode === 'insert' || canEdit ? 'Edit' : 'View'} {largeTextEditor.col}
						{:else}{selectedInsertData !== null ? 'New Row' : 'Row Details'}{/if}
					</span>
					<div class="flex items-center gap-1">
						{#if !largeTextEditor && canEdit && selectedRowIdx !== null && (pendingEdits.has(selectedRowIdx) || pendingDeletes.has(selectedRowIdx))}
							<button class="btn btn-ghost btn-xs text-xs" onclick={() => revertRow(selectedRowIdx!)}>Revert</button>
						{/if}
						<button class="btn btn-ghost btn-xs px-1" onclick={() => { closeLargeTextEditor(); showDetails = false; }} aria-label="Close details">
							<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
						</button>
					</div>
				</div>
				<div class="px-3 py-2 space-y-3 text-xs flex-1">
					{#if largeTextEditor}
						<div class="space-y-3 h-full flex flex-col">
							<div class="space-y-1">
								<div class="text-sm font-semibold">{largeTextEditor.mode === 'insert' || canEdit ? 'Edit' : 'View'} {largeTextEditor.col}</div>
								<div class="text-xs opacity-60" title={LARGE_TEXT_TOOLTIP}>{largeTextTypeLabel(largeTextEditor.col)} · Unicode text · up to 2 GB</div>
							</div>
							<div class="flex flex-wrap items-center gap-1.5">
								<button class="btn btn-ghost btn-xs" onclick={copyLargeTextValue}>Copy</button>
								<button class="btn btn-ghost btn-xs" onclick={() => void pasteLargeTextValue()} disabled={largeTextEditor.mode === 'row' && !canEdit}>Paste</button>
								<button class="btn btn-ghost btn-xs" onclick={clearLargeTextValue} disabled={largeTextEditor.mode === 'row' && !canEdit}>Clear</button>
								{#if looksLikeJson(largeTextEditor.value)}
									<button class="btn btn-ghost btn-xs" onclick={formatLargeTextJson} disabled={largeTextEditor.mode === 'row' && !canEdit}>Format JSON</button>
								{/if}
								<label class="btn btn-ghost btn-xs gap-1 cursor-pointer">
									<input type="checkbox" class="checkbox checkbox-xs" bind:checked={largeTextWrap} />
									Wrap text {largeTextWrap ? 'ON' : 'OFF'}
								</label>
							</div>
							<div class="flex flex-wrap items-center gap-2">
								<input
									class="input input-xs input-bordered flex-1 min-w-40"
									type="text"
									placeholder="Find inside text"
									bind:value={largeTextFind}
									oninput={() => { largeTextSearchCursor = 0; largeTextNotice = null; }}
								/>
								<button class="btn btn-ghost btn-xs" onclick={() => void findNextLargeTextMatch()} disabled={!largeTextFind.trim()}>Find</button>
								<span class="text-[11px] opacity-50">{largeTextFindMatches} match{largeTextFindMatches === 1 ? '' : 'es'}</span>
							</div>
							{#if largeTextNotice}
								<div class="alert alert-info text-xs py-2">{largeTextNotice}</div>
							{/if}
							<textarea
								bind:this={largeTextTextarea}
								class="textarea textarea-bordered w-full flex-1 min-h-[18rem] font-mono text-xs leading-relaxed"
								wrap={largeTextWrap ? 'soft' : 'off'}
								placeholder="Enter or paste long Unicode text..."
								spellcheck="false"
								readonly={largeTextEditor.mode === 'row' && !canEdit}
								value={largeTextEditor.value}
								oninput={(e) => {
									largeTextEditor = largeTextEditor ? { ...largeTextEditor, value: (e.target as HTMLTextAreaElement).value } : null;
									updateLargeTextNotice((e.target as HTMLTextAreaElement).value);
								}}
							></textarea>
							<div class="flex items-center justify-between text-[11px] opacity-60 gap-3 flex-wrap">
								<span>Characters: {largeTextCharCount.toLocaleString()}</span>
								<span>Size: ~{formatByteSize(largeTextApproxBytes)}</span>
							</div>
							<div class="flex items-center justify-end gap-2 pt-1">
								<button class="btn btn-ghost btn-sm" onclick={closeLargeTextEditor}>Cancel</button>
								<button class="btn btn-primary btn-sm" onclick={saveLargeTextEditor} disabled={(largeTextEditor.mode === 'row' && !canEdit) || !largeTextDirty}>Save</button>
							</div>
						</div>
					{:else if selectedInsertData !== null}
						<!-- New row fields -->
						{#each columns as col}
							{@const requiredInsert = isRequiredInsertColumn(col)}
							{@const insertFocusKey = selectedInsertIdx !== null ? insertFieldFocusKey(selectedInsertIdx, col) : ''}
							<div class="space-y-0.5">
								<div class="font-medium opacity-60">{col}{#if requiredInsert}<span class="text-error ml-0.5">*</span>{/if}</div>
									{#if isIdentityPkColumn(col)}
										<input
											class="input input-xs input-bordered w-full font-mono text-xs opacity-60"
											type="text"
											value="IDENTITY"
											disabled
											aria-label={col}
										/>
									{:else if isLargeTextColumn(col)}
									<div class="rounded-lg border border-base-300 bg-base-200/30 px-3 py-2 space-y-2">
										<div class="text-[11px] opacity-50" title={LARGE_TEXT_TOOLTIP}>{largeTextSummary(col, selectedInsertData[col])}</div>
										<div class="min-h-[1rem] font-mono text-[11px] leading-snug break-words text-base-content/80" style="display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;">
											{#if selectedInsertData[col] === null}
												
											{:else if displayString(selectedInsertData[col]) === ''}
												
											{:else}{largeTextPreview(selectedInsertData[col], 160)}{/if}
										</div>
										<button class="btn btn-ghost btn-xs" data-insert-focus-key={insertFocusKey} onclick={() => openLargeTextEditorForInsert(selectedInsertIdx!, col)}>{displayString(selectedInsertData[col]) ? 'Edit' : 'Open'} large text editor</button>
									</div>
								{:else if isForeignKeyColumn(col)}
									{@const fkInfo = getForeignKeyInfo(col)}
									{@const fkOptions = getForeignKeyOptions(col)}
									{@const fkLoading = isForeignKeyOptionsLoading(col)}
									{@const fkLoadFailed = didForeignKeyOptionsFail(col)}
									{@const currentFkValue = selectedInsertData[col] === null || selectedInsertData[col] === undefined ? '' : String(selectedInsertData[col])}
									<select
										class="select select-xs select-bordered w-full font-mono text-xs"
										value={currentFkValue}
										onchange={(e) => handleForeignKeySelect(col, (e.target as HTMLSelectElement).value)}
										data-insert-focus-key={insertFocusKey}
										aria-label={col}
									>
										{#if currentFkValue && !fkOptions.some((option) => option.value === currentFkValue)}
											<option value={currentFkValue}>{currentFkValue}</option>
										{/if}
										<option value="">{fkLoading ? 'Loading list…' : fkLoadFailed ? 'Failed to load list' : fkOptions.length === 0 ? 'No items' : `Select ${humanizeIdentifier(fkInfo?.tableName ?? col)}`}</option>
										{#each fkOptions as option}
											<option value={option.value}>{option.label}</option>
										{/each}
										<option value="__fk_add_new__">+ Add new item</option>
									</select>
									{#if isInlineForeignKeyAddOpen(col)}
										<div class="mt-2 rounded-lg border border-base-300 bg-base-200/30 p-2 space-y-2">
											<div class="text-[11px] opacity-60">{inlineForeignKeyInputLabel(col)}</div>
											<input
												class="input input-xs input-bordered w-full"
												type="text"
												value={foreignKeyInlineAdd?.sourceCol === col ? foreignKeyInlineAdd.value : ''}
												oninput={(e) => {
													if (!foreignKeyInlineAdd || foreignKeyInlineAdd.sourceCol !== col) return;
													foreignKeyInlineAdd = { ...foreignKeyInlineAdd, value: (e.target as HTMLInputElement).value, error: null };
												}}
												data-fk-inline-input={encodeURIComponent(col)}
												onkeydown={(e) => {
													if (e.key === 'Enter') { void saveInlineForeignKeyItem(col); e.preventDefault(); }
													else if (e.key === 'Escape') { clearForeignKeyAddUi(col); e.preventDefault(); }
												}}
											/>
											{#if foreignKeyInlineAdd?.sourceCol === col && foreignKeyInlineAdd.error}
												<div class="text-[11px] text-error">{foreignKeyInlineAdd.error}</div>
											{/if}
											<div class="flex items-center justify-end gap-2">
												<button class="btn btn-ghost btn-xs" onclick={() => clearForeignKeyAddUi(col)} disabled={foreignKeyInlineAdd?.sourceCol === col && foreignKeyInlineAdd.saving}>Cancel</button>
												<button class="btn btn-primary btn-xs" onclick={() => void saveInlineForeignKeyItem(col)} disabled={foreignKeyInlineAdd?.sourceCol === col && foreignKeyInlineAdd.saving}>
													{#if foreignKeyInlineAdd?.sourceCol === col && foreignKeyInlineAdd.saving}<span class="loading loading-spinner loading-xs"></span>{/if}
													Add
												</button>
											</div>
										</div>
									{/if}
								{:else}
									<input
										class="input input-xs input-bordered w-full font-mono text-xs"
										type="text"
										placeholder=""
										value={selectedInsertData[col] === null ? '' : String(selectedInsertData[col])}
										oninput={(e) => detailInsertEdit(col, (e.target as HTMLInputElement).value)}
										data-insert-focus-key={insertFocusKey}
										aria-label={col}
									/>
								{/if}
							</div>
						{/each}
					{:else if selectedRowData !== null}
						<!-- Existing row fields -->
						{#each columns as col}
							{@const rawVal = selectedRowData[col]}
							{@const edited = selectedRowIdx !== null && hasPendingEdit(selectedRowIdx, col)}
							<div class="space-y-0.5">
								<div class="font-medium opacity-60">{col}</div>
								{#if isLargeTextColumn(col)}
									<div class="rounded-lg border border-base-300 bg-base-200/30 px-3 py-2 space-y-2 {edited ? 'border-warning/50 bg-warning/10' : ''}">
										<div class="text-[11px] opacity-50" title={LARGE_TEXT_TOOLTIP}>{largeTextSummary(col, rawVal)}</div>
										<div class="font-mono text-[11px] leading-snug break-words text-base-content/80" style="display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;">
											{#if rawVal === null}
												<span class="opacity-30 italic">NULL</span>
											{:else if displayString(rawVal) === ''}
												<span class="opacity-30 italic">Enter or paste long Unicode text...</span>
											{:else}{largeTextPreview(rawVal, 160)}{/if}
										</div>
										<button class="btn btn-ghost btn-xs" onclick={() => openLargeTextEditorForRow(selectedRowIdx!, col)}>{canEdit ? (displayString(rawVal) ? 'Edit' : 'Open') : 'Open'} large text editor</button>
									</div>
								{:else if canEdit && selectedRowIdx !== null}
									<input
										class="input input-xs input-bordered w-full font-mono text-xs {edited ? 'input-warning' : ''}"
										type="text"
										value={rawVal === null ? '' : String(rawVal)}
										oninput={(e) => detailEdit(col, (e.target as HTMLInputElement).value)}
										aria-label={col}
									/>
								{:else}
									<div class="font-mono opacity-80 break-all {rawVal === null ? 'italic opacity-30' : ''}">
										{rawVal === null ? 'NULL' : String(rawVal)}
									</div>
								{/if}
							</div>
						{/each}
					{/if}
				</div>
			</div>
		{/if}
	</div>

	<!-- ── Pending changes bar ───────────────────────────────────────────── -->
	<!-- 🔍 SEARCH: "pending changes bar" -->
	<div class="flex items-center gap-2 px-3 py-2 border-t border-warning/40 bg-warning/5 shrink-0 text-xs">
		<span class="font-medium text-warning-content opacity-80">
			{pendingCount} unsaved {pendingCount === 1 ? 'change' : 'changes'}
		</span>
		<div class="ml-auto flex items-center gap-1.5">
			{#if saveError}
				<div class="max-w-[42rem] rounded-lg border border-error/30 bg-error/5 px-3 py-2">
					<p class="text-error text-xs font-semibold">{saveError.summary}</p>
					{#if saveError.detail}
						<p class="text-[11px] text-error/80 mt-1">{saveError.detail}</p>
					{/if}
					<div class="flex flex-wrap items-center gap-1.5 mt-2">
						<button class="btn btn-ghost btn-xs" onclick={() => (showReview = true)}>Review SQL</button>
						<button class="btn btn-ghost btn-xs" onclick={saveChanges} disabled={saving || !hasPendingChanges}>Retry save</button>
						<button class="btn btn-ghost btn-xs" onclick={() => void copySaveErrorSql()}>{saveErrorSqlCopied ? 'Copied SQL' : 'Copy SQL'}</button>
						<button class="btn btn-ghost btn-xs text-warning" onclick={() => void reloadAfterSaveError()}>Reload data (discard edits)</button>
					</div>
				</div>
			{/if}
			<button class="btn btn-ghost btn-xs" onclick={() => (showReview = true)} disabled={!hasPendingChanges}>Review SQL</button>
			<button class="btn btn-primary btn-xs gap-1" onclick={saveChanges} disabled={saving || !hasPendingChanges}>
				{#if saving}<span class="loading loading-spinner loading-xs"></span>{/if}
				Save Changes
			</button>
		</div>
	</div>

	<!-- ── Pagination footer ─────────────────────────────────────────────── -->
	{#if !loading && !error && columns.length > 0}
		<div class="flex items-center gap-2 px-3 py-1.5 border-t border-base-300 shrink-0 bg-base-200 text-xs flex-wrap">
			<label class="flex items-center gap-1.5">
				<span class="opacity-60">Rows per page</span>
				<select
					class="select select-xs select-bordered text-xs"
					value={String(pageSize)}
					onchange={(e) => changePageSize(Number((e.target as HTMLSelectElement).value))}
					aria-label="Rows per page"
				>
					{#each PAGE_SIZE_OPTIONS as option}
						<option value={option}>{option}</option>
					{/each}
				</select>
			</label>
			<div class="flex items-center gap-1 ml-auto flex-wrap justify-end">
				<button class="btn btn-ghost btn-xs px-1.5" onclick={goFirst} disabled={!hasPrev || loading} aria-label="First page">&lt;&lt;</button>
				<button class="btn btn-ghost btn-xs px-1.5" onclick={goPrev} disabled={!hasPrev || loading} aria-label="Previous page">&lt;</button>
				{#each visiblePageNumbers as pageNumber}
					<button class="btn btn-xs px-2 {pageNumber === page + 1 ? 'btn-primary' : 'btn-ghost'}" onclick={() => goToPage(pageNumber - 1)}>{pageNumber}</button>
				{/each}
				<button class="btn btn-ghost btn-xs px-1.5" onclick={goNext} disabled={!hasNext || loading} aria-label="Next page">&gt;</button>
				<button class="btn btn-ghost btn-xs px-1.5" onclick={goLast} disabled={!totalCountReady || totalPages <= 1 || loading} aria-label="Last page">&gt;&gt;</button>
			</div>
			<span class="opacity-50">
				{#if pageEnd > 0}
					{pageStart}–{pageEnd} of {#if totalCountReady}{totalCount.toLocaleString()}{:else}…{/if}
				{:else if countLoading && !totalCountReady}
					0 rows loaded · counting total…
				{:else}
					0 rows
				{/if}
			</span>
		</div>
	{/if}
</div>

<!-- ── Cell right-click menu ──────────────────────────────────────────────── -->
{#if ctxMenu}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="fixed z-[60] bg-base-100 border border-base-300 rounded-lg shadow-xl py-1 min-w-36 text-xs"
		style="left:{ctxMenu.x}px;top:{ctxMenu.y}px"
		data-ctx-menu
		role="menu"
	>
		<button class="w-full text-left px-3 py-1.5 hover:bg-base-200" onclick={ctxCopy} role="menuitem">Copy value</button>
		{#if canEdit}
			<button class="w-full text-left px-3 py-1.5 hover:bg-base-200" onclick={ctxSetNull} role="menuitem">Set NULL</button>
		{/if}
	</div>
{/if}

<!-- ── Review SQL / Save dialog ───────────────────────────────────────────── -->
{#if showReview}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
		onclick={(e) => { if (e.target === e.currentTarget) showReview = false; }}
	>
		<div class="bg-base-100 border border-base-300 rounded-xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden">
			<div class="flex items-center justify-between px-5 pt-4 pb-2 border-b border-base-300 shrink-0">
				<div>
					<h2 class="text-sm font-semibold">Review Changes</h2>
					<p class="text-xs opacity-50 mt-0.5">{pendingCount} statement{pendingCount !== 1 ? 's' : ''} to execute</p>
				</div>
				<button class="btn btn-ghost btn-xs px-1" onclick={() => (showReview = false)} aria-label="Close">
					<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
				</button>
			</div>
			<div class="flex-1 overflow-y-auto px-5 py-4">
				<pre class="bg-base-200 rounded-lg p-4 font-mono text-xs whitespace-pre-wrap text-base-content/80 leading-relaxed">{reviewSQL}</pre>
				{#if saveError}
					<div class="alert alert-error mt-3 items-start">
						<div class="text-xs leading-relaxed">
							<p class="font-semibold">{saveError.summary}</p>
							{#if saveError.detail}<p class="mt-1">{saveError.detail}</p>{/if}
							{#if saveError.actions.length > 0}
								<div class="mt-2">
									<p class="font-medium">What to do:</p>
									<ul class="list-disc pl-4 mt-1 space-y-1">
										{#each saveError.actions as action}
											<li>{action}</li>
										{/each}
									</ul>
								</div>
							{/if}
							<div class="flex flex-wrap gap-2 mt-3">
								<button class="btn btn-ghost btn-xs" onclick={saveChanges} disabled={saving || !hasPendingChanges}>Retry save</button>
								<button class="btn btn-ghost btn-xs" onclick={() => void copySaveErrorSql()}>{saveErrorSqlCopied ? 'Copied SQL' : 'Copy SQL'}</button>
								<button class="btn btn-ghost btn-xs text-warning" onclick={() => void reloadAfterSaveError()}>Reload data (discard edits)</button>
							</div>
						</div>
					</div>
				{/if}
			</div>
			<div class="flex items-center justify-end gap-2 px-5 py-3 border-t border-base-300 shrink-0 bg-base-200">
				<button class="btn btn-ghost btn-sm" onclick={() => (showReview = false)}>Cancel</button>
				<button class="btn btn-primary btn-sm gap-1" onclick={saveChanges} disabled={saving}>
					{#if saving}<span class="loading loading-spinner loading-xs"></span> Saving…{:else}Save Changes{/if}
				</button>
			</div>
		</div>
	</div>
{/if}

{#if foreignKeyModalAdd}
	<!-- 🔍 SEARCH: "foreign key add modal" | "fk add new item modal" -->
	<!-- CRITICAL for next agent:
	1) FK dropdown always keeps "+ Add new item" inside the same insert-form workflow.
	2) Multi-required referenced tables open a small modal with all NN fields.
	3) Save inserts into the FK table immediately, appends the new option locally, and selects it in the current row. -->
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-sm"
		onclick={(e) => { if (e.target === e.currentTarget) foreignKeyModalAdd = null; }}
	>
		<div class="bg-base-100 border border-base-300 rounded-xl shadow-2xl w-full max-w-md max-h-[80vh] flex flex-col overflow-hidden">
			<div class="flex items-center justify-between px-4 py-3 border-b border-base-300 bg-base-200 shrink-0">
				<div>
					<h2 class="text-sm font-semibold">Add new item</h2>
					<p class="text-xs opacity-50 mt-0.5">Fill the required fields for this list item.</p>
				</div>
				<button class="btn btn-ghost btn-xs px-1" onclick={() => (foreignKeyModalAdd = null)} aria-label="Close">
					<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
				</button>
			</div>
			<div class="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-xs">
				{#each foreignKeyModalAdd.fields as field}
					<div class="space-y-1">
						<div class="font-medium opacity-70">{field.label}{#if field.required}<span class="text-error ml-0.5">*</span>{/if}</div>
						<input
							class="input input-xs input-bordered w-full"
							type="text"
							value={field.value}
							oninput={(e) => updateForeignKeyModalField(field.name, (e.target as HTMLInputElement).value)}
							placeholder={field.required ? '' : field.dataType.toUpperCase()}
						/>
					</div>
				{/each}
				{#if foreignKeyModalAdd.error}
					<div class="text-xs text-error">{foreignKeyModalAdd.error}</div>
				{/if}
			</div>
			<div class="flex items-center justify-end gap-2 px-4 py-3 border-t border-base-300 bg-base-200 shrink-0">
				<button class="btn btn-ghost btn-sm" onclick={() => (foreignKeyModalAdd = null)} disabled={foreignKeyModalAdd.saving}>Cancel</button>
				<button class="btn btn-primary btn-sm" onclick={() => void saveModalForeignKeyItem()} disabled={foreignKeyModalAdd.saving}>
					{#if foreignKeyModalAdd.saving}<span class="loading loading-spinner loading-xs"></span>{/if}
					Add item
				</button>
			</div>
		</div>
	</div>
{/if}


