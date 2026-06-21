<!--
====================================================================
FILE: src/lib/db1hub/workspace/WorkspaceSpPanel.svelte
LINES: ~900
USED BY: src/lib/db1hub/panels/P2-Workspace.svelte, src/lib/db1hub/panels/db-tree.svelte
PURPOSE: Table-context stored procedure/script generator for DB1Hub workspace tabs. It builds editable SQL from schema metadata, seeded template state, and user-selected parameters/columns.
TRIGGER: Imported by src/lib/db1hub/panels/P2-Workspace.svelte and mounted when activeTab.view === 'sp'; often pre-seeded from src/lib/db1hub/panels/db-tree.svelte flows via initialSpTemplateId/spInitKey.
EVENT FLOW: DB tree / tab state → P2-Workspace.svelte → WorkspaceSpPanel mount → safeInvoke(db_schema|mssql_use_database) → derived/effects rebuild SQL → editor + notes UI
FUNCTIONS: loadSchema, buildAutoParams, buildTemplateBody, buildFullProcedureSql, rebuildGeneratedSql, syncSelectedColumnsForTable, syncAutoParameters
CRITICAL:
- MSSQL routing must keep database context (`USE [...]`) separate from SQL schema/table qualification.
- `create-errorlog-table` is table-agnostic and must always target `dbo.ErrorLog`, never the clicked table name.
- Effects here are tightly coupled; avoid equivalent Set/array reassignments or the panel can loop/rebuild unnecessarily.
====================================================================
-->

<script lang="ts">
	// 🔍 SEARCH: "WorkspaceSpPanel" | "table context sp generator"
	// CRITICAL for next agent:
	// 1) This is a table-context SP generator tab that reuses the Queries split layout: left editor/notes, right generator controls.
	// 2) div1 (top-left) is the editable full procedure script; div3 controls regenerate that script from template + table metadata.
	// 3) The generator uses db_schema metadata only — no backend save/parse yet; this tab is for fast SP drafting.
	// 4) Safe UX rule: collapse the global AI side panel on mount for more workspace width.
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { invoke } from '@tauri-apps/api/core';
	import { llog } from '$lib/system/logging/llog';
	import { safeInvoke } from '../system/ipc';
	import { connections } from '../stores/connection.store';
	import { panelLayout, toggleP4 } from '../stores/panel-layout.store';
	import type { BackendSchemaColumn, BackendSchemaObject } from '../types/db1hub.types';
	import { SP_TEMPLATE_OPTIONS, getSpTemplatePurpose, type SpTemplateId } from './sp-template-options';
	import {
		buildSharedAdminMaintenanceErrorLogCatchLines,
		buildSharedErrorLogTableLines,
		ERRORLOG_WHY_COMMENT_LINES,
		getSharedParamGroup,
		type SharedSpParamGroupId,
		type SharedSpParamSpec,
	} from './sp-template-shared';

	interface Props {
		dbId: string;
		objectName?: string;
		databaseContext?: string;
		objectSqlSchema?: string;
		initialTemplateId?: string;
		/** true only when opened from a procedure tree node — objectName is a SP name, not a table name */
		existingSp?: boolean;
	}

	interface SpParamRow {
		id: string;
		name: string;
		type: string;
		source: 'auto' | 'manual';
		autoKey?: string;
	}

	interface QueryResult {
		columns: string[];
		rows: Record<string, unknown>[];
		row_count: number;
		duration_ms: number;
	}

	interface SpParseNoexecResult {
		ok: boolean;
		duration_ms: number;
		error_message: string | null;
		error_line: number | null;
		error_code: number | null;
	}

	interface SpPretestFlowBlockDto {
		block_order: number;
		block_type: string;
		block_label: string;
		status: 'executed' | 'failed' | 'skipped';
		sql_preview: string;
		error_code: number | null;
		error_message: string | null;
		var_snapshot: string | null;
		rows_affected: number | null;
		transaction_state: string | null;
	}

	interface SpPretestFlowResult {
		ok: boolean;
		duration_ms: number;
		blocks: SpPretestFlowBlockDto[];
		error_message: string | null;
		error_line: number | null;
		error_code: number | null;
	}

	interface SpCreateResult {
		created: boolean;
		create_duration_ms: number;
		create_error: string | null;
		server_test_ran: boolean;
		server_test_ok: boolean;
		server_test_duration_ms: number | null;
		server_test_error: string | null;
	}

	interface SpStructureCheckItem {
		label: string;
		ok: boolean;
		detail: string;
	}

	type SpParseIndicator = 'idle' | 'success' | 'warning' | 'error';
	type SpFlowStatus = 'executed' | 'failed' | 'skipped';

	interface SpExecutionFlowItem {
		index: number;
		label: string;
		sql: string;
		status: SpFlowStatus;
		errorCode: string | null;
		errorText: string | null;
	}

	let { dbId, objectName = '', databaseContext = '', objectSqlSchema = 'dbo', initialTemplateId = '', existingSp = false }: Props = $props();

	let sql = $state('');
	let editorPct = $state(80);
	let hSplitPct = $state(80);
	let div2Expanded = $state(false);
	let vDragging = $state(false);
	let hDragging = $state(false);
	let leftPanelEl = $state<HTMLElement | undefined>(undefined);
	let containerEl = $state<HTMLElement | undefined>(undefined);
	let textareaEl = $state<HTMLTextAreaElement | undefined>(undefined);
	let highlightEl = $state<HTMLPreElement | undefined>(undefined);
	let textareaScrollTop = $state(0);
	let loading = $state(false);
	let errorMsg = $state<string | null>(null);
	// 🔍 SEARCH: "sp sql copied" | "copy icon checkmark" — transient copy feedback for div1 SQL pane
	// CRITICAL for next agent:
	// 1) Mirrors the Queries tab UX: copy icon becomes ✓ for ~1.2s after successful click.
	// 2) This state belongs to the div1 SQL editor only; notes-panel copy remains separate.
	// 3) Do-not-break rule: keep the button absolute in the editor wrapper so it never interferes with textarea/highlight scroll sync.
	let spSqlCopied = $state(false);
	// 🔍 SEARCH: "pretest sql copied" | "pretest preview copy icon" — transient copy feedback for PreTest SQL preview block
	// CRITICAL for next agent:
	// 1) This state is scoped to the PreTest SQL preview card only.
	// 2) Button text flips to ✓ for ~1.2s after successful clipboard copy.
	// 3) Do-not-break rule: copy source must be the currently rendered notesPreviewSql string.
	let pretestSqlCopied = $state(false);
	// 🔍 SEARCH: "sp stage gate state" | "pretest execution flow" — div2 toolbar + 3-stage Parse/PreTest/Create state
	// CRITICAL for next agent:
	// 1) Stage order is strict: SP Parse -> SP PreTest -> Create SP.
	// 2) Any SQL/template edit resets PreTest/Create and forces rerun from SP Parse.
	// 3) Do-not-break rule: keep these states local to div2 so generator rebuilds never mutate div1 text directly.
	let spActionRunning = $state<'parse' | 'pretest' | 'create' | null>(null);
	let spActionStatus = $state<'idle' | 'success' | 'warning' | 'error'>('idle');
	let spActionMessage = $state('Stage flow: SP Parse → SP PreTest → Create SP.');
	let spActionDetail = $state<string | null>(null);
	let spTestResult = $state<QueryResult | null>(null);
	let spExecutionFlow = $state<SpExecutionFlowItem[]>([]);
	let preTestErrorExpanded = $state<Set<number>>(new Set());
	let parseErrorLine = $state<number | null>(null);
	let parseGatePassed = $state(false);
	let preTestGatePassed = $state(false);
	let createGatePassed = $state(false);
	// 🔍 SEARCH: "parse structure checklist" | "parse button icon state" — Parse-specific checklist + button feedback
	// CRITICAL for next agent:
	// 1) Parse keeps its own indicator so the Parse button can stay green/warn/red even after the status card content changes.
	// 2) Warning mode means SQL compiled, but one or more required SP structure checks are missing.
	// 3) Do-not-break rule: warning/error states force div1 to 80% so div2 can expose the missing-structure/error details.
	let spParseIndicator = $state<SpParseIndicator>('idle');
	let spStructureChecks = $state<SpStructureCheckItem[]>([]);
	let lastParseSnapshotKey = '';

	let tableMap = $state<Map<string, BackendSchemaObject>>(new Map());
	let rightTableName = $state('');
	let selectedColumnNames = $state<Set<string>>(new Set());
	// 🔍 SEARCH: "initialTemplateId" | "seed initial template"
	// CRITICAL for next agent:
	// 1) P1 can open this SP tab with a seeded template (for example Insert record from table right-click).
	// 2) Repeat opens of the same table SP tab are remounted by the keyed wrapper in P2-Workspace.svelte.
	// 3) Blank opens should default to Empty procedure so div3 actions stay active immediately.
	let templateId = $state<SpTemplateId | ''>('');
	let procedureNameInput = $state('dbo.usp_name');
	let purpose = $state('');
	let author = $state('');
	let tags = $state('n/a');
	let parameterRows = $state<SpParamRow[]>([]);
	let disabledAutoParamKeys = $state<Set<string>>(new Set());
	let generatedBody = $state('-- procedure body here');
	let generatedReturns = $state('n/a');
	let generationNotes = $state<string[]>(['Pick a template and table to generate a starter stored procedure.']);
	let lastAutoGenerationKey = '';
	let initialTemplateSeeded = $state(false);
	let initialProcedureSeeded = $state(false);
	// 🔍 SEARCH: "existing SP mode" — true when panel loaded definition from DB (double-click or Edit Procedure)
	let existingSpMode = $state(false);
	let existingSpLoading = $state(false);

	// 🔍 SEARCH: "related SPs state" — tracks SPs that reference the current table (table-context SP tab only)
	interface RelatedSpRow {
		schemaName: string;
		procedureName: string;
		modifyDate: string;
		maySelect: boolean;
		mayInsert: boolean;
		mayUpdate: boolean;
		mayDelete: boolean;
	}
	let relatedSps = $state<RelatedSpRow[]>([]);
	let relatedSpsLoaded = $state(false);
	let relatedSpsLoading = $state(false);
 	let highlightedSqlHtml = $derived.by(() => highlightSql(sql));
	// 🔍 SEARCH: "pickerMode" — true when multiple related SPs found and user hasn't opened one yet
	let pickerMode = $derived(relatedSpsLoaded && relatedSps.length > 1 && !existingSpMode);
	// 🔍 SEARCH: "sp picker back button" | "Back to list"
	// CRITICAL for next agent:
	// 1) Only show the Back button for procedures explicitly opened from the related-SP picker list.
	// 2) Direct procedure opens (tree double-click, edit procedure, single auto-open result) must keep the Back button hidden.
	// 3) Returning to the list must restore table-context draft state instead of leaving the loaded procedure definition in place.
	let openedFromRelatedList = $state(false);
	let showBackToRelatedList = $derived(openedFromRelatedList && relatedSpsLoaded && relatedSps.length > 1 && existingSpMode);

	let conn = $derived($connections.find((c) => c.id === dbId) ?? null);
	let tableNames = $derived([...tableMap.keys()]);
	let currentTable = $derived(rightTableName ? (tableMap.get(rightTableName) ?? null) : null);
	let currentColumns = $derived(currentTable?.columns ?? []);
	let selectedColumns = $derived.by(() => currentColumns.filter((col) => selectedColumnNames.has(col.name)));
	let selectedOrAllColumns = $derived.by(() => selectedColumns.length > 0 ? selectedColumns : currentColumns);
	let manualParameterRows = $derived(parameterRows.filter((row) => row.source === 'manual'));
	// 🔍 SEARCH: "effectiveDatabaseContext" | "effectiveSqlSchema"
	// CRITICAL for next agent:
	// 1) MSSQL SP generation must use DATABASE name for `USE [...]` and SQL schema for table references.
	// 2) Some tab opens can carry a stale/default `main`; for MSSQL treat that as invalid and fall back to current table / connection metadata.
	// 3) SQLite/non-MSSQL should keep `main` behavior untouched.
	function normalizeContextValue(value: string | undefined | null): string {
		return value?.trim() ?? '';
	}

	function normalizeMssqlContextValue(value: string | undefined | null): string {
		const trimmed = normalizeContextValue(value);
		return trimmed.toLowerCase() === 'main' ? '' : trimmed;
	}

	let effectiveDatabaseContext = $derived.by(() => {
		if (conn?.driver === 'mssql') {
			return normalizeMssqlContextValue(currentTable?.schema)
				|| normalizeMssqlContextValue(databaseContext)
				|| normalizeMssqlContextValue(conn?.database)
				|| 'dbname';
		}
		return normalizeContextValue(databaseContext)
			|| normalizeContextValue(currentTable?.schema)
			|| normalizeContextValue(conn?.database)
			|| 'main';
	});

	let effectiveSqlSchema = $derived.by(() => {
		if (conn?.driver === 'mssql') {
			return normalizeMssqlContextValue(currentTable?.obj_schema)
				|| normalizeMssqlContextValue(objectSqlSchema)
				|| 'dbo';
		}
		return normalizeContextValue(currentTable?.obj_schema)
			|| normalizeContextValue(objectSqlSchema)
			|| 'main';
	});
	// 🔍 SEARCH: "errorlog template object name" | "create-errorlog table agnostic" - keep Create ErrorLog output detached from clicked table context
	// CRITICAL for next agent:
	// 1) The Create ErrorLog template must never inherit the currently selected table name like dbo.usp_Role.
	// 2) For this template, the visible object label is always dbo.ErrorLog because the generated SQL creates that shared table directly.
	// 3) Do-not-break rule: other templates must continue using the normal procedure-name flow.
	const ERRORLOG_TEMPLATE_OBJECT_NAME = 'dbo.ErrorLog';
	let procedureNameParts = $derived.by(() => {
		const raw = procedureNameInput.trim();
		if (!raw) return { schema: 'dbo', name: 'usp_name' };
		const parts = raw.split('.').map((part) => part.trim()).filter(Boolean);
		if (parts.length >= 2) {
			return { schema: parts[0] || 'dbo', name: parts.slice(1).join('.') || 'usp_name' };
		}
		return { schema: 'dbo', name: raw };
	});

	function bracket(value: string): string {
		return `[${value.replace(/\]/g, ']]')}]`;
	}

	function escapeHtml(value: string): string {
		return value
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&#39;');
	}

	// 🔍 SEARCH: "highlightSql" | "sql-token" | "sql-comment"
	// CRITICAL for next agent:
	// 1) div1 keeps a real textarea for editing/caret/selection, with a highlighted PRE mirrored underneath.
	// 2) Token colors are lightweight regex-driven, not a full SQL parser; extend the keyword/type sets here if new templates need more color.
	// 3) Block comments (/* ... */) and line comments (-- ...) intentionally get a separate color to match the user's request.
	const SQL_KEYWORDS = new Set([
		'ADD', 'ALTER', 'AND', 'AS', 'ASC', 'BEGIN', 'BETWEEN', 'BY', 'CASE', 'CHECK', 'COLUMN', 'CREATE', 'DATABASE', 'DATEADD',
		'DECLARE', 'DEFAULT', 'DELETE', 'DESC', 'DISTINCT', 'DROP', 'ELSE', 'END', 'EXEC', 'EXECUTE', 'EXISTS', 'FROM', 'GO',
		'GROUP', 'HAVING', 'IF', 'IN', 'INDEX', 'INNER', 'INSERT', 'INTO', 'IS', 'JOIN', 'LEFT', 'LIKE', 'MERGE', 'NOT', 'NULL',
		'ON', 'OR', 'ORDER', 'OUTPUT', 'OUTER', 'PRIMARY', 'PROCEDURE', 'QUOTED_IDENTIFIER', 'RETURN', 'RETURNS', 'RIGHT',
		'SCOPE_IDENTITY', 'SELECT', 'SET', 'SETS', 'STATISTICS', 'TABLE', 'THEN', 'TOP', 'TRUNCATE', 'UNION', 'UNIQUE', 'UPDATE',
		'USE', 'USING', 'VALUES', 'VIEW', 'WHEN', 'WHERE'
	]);
	const SQL_TYPES = new Set([
		'BIGINT', 'BINARY', 'BIT', 'CHAR', 'DATE', 'DATETIME', 'DATETIME2', 'DATETIMEOFFSET', 'DECIMAL', 'FLOAT', 'IMAGE', 'INT',
		'MONEY', 'NCHAR', 'NTEXT', 'NUMERIC', 'NVARCHAR', 'REAL', 'SMALLDATETIME', 'SMALLINT', 'SMALLMONEY', 'TEXT', 'TIME',
		'TINYINT', 'UNIQUEIDENTIFIER', 'VARBINARY', 'VARCHAR', 'XML'
	]);

	function wrapToken(text: string, className: string): string {
		return `<span class="${className}">${escapeHtml(text)}</span>`;
	}

	function readQuotedString(input: string, start: number): { text: string; end: number } {
		let idx = start + 1;
		while (idx < input.length) {
			if (input[idx] === "'") {
				if (input[idx + 1] === "'") {
					idx += 2;
					continue;
				}
				idx += 1;
				break;
			}
			idx += 1;
		}
		return { text: input.slice(start, idx), end: idx };
	}

	function readBracketIdentifier(input: string, start: number): { text: string; end: number } {
		let idx = start + 1;
		while (idx < input.length) {
			if (input[idx] === ']') {
				if (input[idx + 1] === ']') {
					idx += 2;
					continue;
				}
				idx += 1;
				break;
			}
			idx += 1;
		}
		return { text: input.slice(start, idx), end: idx };
	}

	function readWord(input: string, start: number): { text: string; end: number } {
		let idx = start;
		while (idx < input.length && /[@#$A-Za-z0-9_]/.test(input[idx])) idx += 1;
		return { text: input.slice(start, idx), end: idx };
	}

	function readNumber(input: string, start: number): { text: string; end: number } {
		let idx = start;
		while (idx < input.length && /[0-9.]/.test(input[idx])) idx += 1;
		return { text: input.slice(start, idx), end: idx };
	}

	function highlightSql(input: string): string {
		if (!input) return '&nbsp;';
		// Normalize CRLF→LF: SQL Server returns \r\n; bare \r in token text causes carriage-return artifacts in <pre>
		input = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
		let html = '';
		let idx = 0;
		while (idx < input.length) {
			const nextTwo = input.slice(idx, idx + 2);
			if (nextTwo === '/*') {
				const end = input.indexOf('*/', idx + 2);
				const comment = end >= 0 ? input.slice(idx, end + 2) : input.slice(idx);
				html += wrapToken(comment, 'sql-comment');
				idx += comment.length;
				continue;
			}
			if (nextTwo === '--') {
				const end = input.indexOf('\n', idx);
				const comment = end >= 0 ? input.slice(idx, end) : input.slice(idx);
				html += wrapToken(comment, 'sql-comment');
				idx += comment.length;
				continue;
			}
			if (input[idx] === "'") {
				const token = readQuotedString(input, idx);
				html += wrapToken(token.text, 'sql-string');
				idx = token.end;
				continue;
			}
			if (input[idx] === '[') {
				const token = readBracketIdentifier(input, idx);
				html += wrapToken(token.text, 'sql-identifier');
				idx = token.end;
				continue;
			}
			if (/[0-9]/.test(input[idx])) {
				const token = readNumber(input, idx);
				html += wrapToken(token.text, 'sql-number');
				idx = token.end;
				continue;
			}
			if (/[@#$A-Za-z_]/.test(input[idx])) {
				const token = readWord(input, idx);
				const upper = token.text.toUpperCase();
				if (SQL_KEYWORDS.has(upper)) {
					html += wrapToken(token.text, 'sql-keyword');
				} else if (SQL_TYPES.has(upper)) {
					html += wrapToken(token.text, 'sql-type');
				} else if (token.text.startsWith('@')) {
					html += wrapToken(token.text, 'sql-parameter');
				} else {
					html += escapeHtml(token.text);
				}
				idx = token.end;
				continue;
			}
			html += escapeHtml(input[idx]);
			idx += 1;
		}
		return html;
	}

	function normalizeParamName(value: string): string {
		const trimmed = value.trim();
		if (!trimmed) return '@Param';
		return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
	}

	function buildAutoParamKey(name: string, type: string): string {
		return `${normalizeParamName(name)}|${(type || 'NVARCHAR(50)').trim().toUpperCase()}`;
	}

	function formatParamEditorValue(row: Pick<SpParamRow, 'name' | 'type'>): string {
		return `${normalizeParamName(row.name)} ${(row.type || 'NVARCHAR(50)').trim() || 'NVARCHAR(50)'}`;
	}

	function parseParamEditorValue(value: string, fallbackType = 'NVARCHAR(50)'): { name: string; type: string } {
		const trimmed = value.trim();
		if (!trimmed) return { name: '@Param', type: fallbackType };
		const parts = trimmed.split(/\s+/);
		const rawName = parts.shift() || '@Param';
		const rawType = parts.join(' ').trim();
		return {
			name: normalizeParamName(rawName),
			type: rawType || fallbackType,
		};
	}

	function formatDateStamp(): string {
		return new Date().toISOString().slice(0, 19).replace('T', ' ');
	}

	function formatSqlType(col: BackendSchemaColumn): string {
		const base = (col.data_type || 'NVARCHAR').trim().toUpperCase();
		if (['CHAR', 'NCHAR', 'VARCHAR', 'NVARCHAR', 'BINARY', 'VARBINARY'].includes(base)) {
			if (col.max_length == null || col.max_length <= 0) return `${base}(MAX)`;
			return `${base}(${col.max_length})`;
		}
		return base;
	}

	function buildQualifiedTableName(tableName: string): string {
		const sqlSchema = effectiveSqlSchema;
		return `${bracket(sqlSchema)}.${bracket(tableName)}`;
	}

	function inferKeyColumns(cols: BackendSchemaColumn[]): BackendSchemaColumn[] {
		const primary = cols.filter((col) => col.is_primary);
		if (primary.length > 0) return primary;
		return cols.length > 0 ? [cols[0]] : [];
	}

	function inferReportColumn(cols: BackendSchemaColumn[]): BackendSchemaColumn | null {
		return cols.find((col) => /date|time/i.test(col.data_type) || /date/i.test(col.name))
			?? cols[0]
			?? null;
	}

	function inferNumericColumn(cols: BackendSchemaColumn[]): BackendSchemaColumn | null {
		return cols.find((col) => /int|decimal|numeric|money|float|real/i.test(col.data_type)) ?? null;
	}

	function inferStringFilterColumn(cols: BackendSchemaColumn[]): BackendSchemaColumn | null {
		return cols.find((col) => /^name$/i.test(col.name))
			?? cols.find((col) => /char|text/i.test(col.data_type))
			?? null;
	}

	function makeParamRow(name: string, type: string, source: 'auto' | 'manual' = 'auto', autoKey?: string): SpParamRow {
		return { id: crypto.randomUUID(), name, type, source, autoKey };
	}

	// 🔍 SEARCH: "workspace shared param groups" | "shared auto param adapter"
	// CRITICAL for next agent:
	// 1) Shared param groups come from sp-template-shared.ts so the fast generator and full designer stay aligned on duplicated param packs.
	// 2) This adapter only converts shared specs into the local `@name TYPE` row format used by div3.
	// 3) Do-not-break rule: output/default text formatting here must remain stable because autoKey matching depends on it.
	function formatSharedWorkspaceParamType(spec: SharedSpParamSpec): string {
		const baseType = spec.type.trim().toUpperCase() || 'NVARCHAR';
		let formattedType = baseType;
		if (spec.length?.trim()) {
			formattedType = `${baseType}(${spec.length.trim()})`;
		} else if (spec.precision?.trim() || spec.scale?.trim()) {
			formattedType = `${baseType}(${spec.precision?.trim() || '18'}, ${spec.scale?.trim() || '0'})`;
		}
		if (spec.defaultValue?.trim()) {
			formattedType = `${formattedType} = ${spec.defaultValue.trim()}`;
		}
		if (spec.direction === 'Output') {
			formattedType = `${formattedType} OUTPUT`;
		}
		return formattedType;
	}

	function buildSharedWorkspaceParamRows(groupId: SharedSpParamGroupId): SpParamRow[] {
		return getSharedParamGroup(groupId).map((spec) => {
			const type = formatSharedWorkspaceParamType(spec);
			return makeParamRow(spec.name, type, 'auto', buildAutoParamKey(spec.name, type));
		});
	}

	// 🔍 SEARCH: "insert template output params" | "sp insert try catch"
	// CRITICAL for next agent:
	// 1) Insert-record template always appends @NewID, @ErrorNumber, and @ErrorMessage output params.
	// 2) These are status/output params only — never include them in the INSERT column/value lists.
	// 3) Do-not-break rule: other templates keep their existing parameter generation unchanged.
	function buildInsertStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('insert-status');
	}

	function buildUpdateStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('rows-affected-status');
	}

	function buildDeleteStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('rows-deleted-status');
	}

	// 🔍 SEARCH: "batch processing params" | "batch update outputs"
	// CRITICAL for next agent:
	// 1) Batch Processing always exposes @RowsAffected, @ErrorNumber, and @ErrorMessage outputs.
	// 2) The input params (@Status and optional @FilterValue) are derived from the selected table metadata in buildAutoParams().
	// 3) Do-not-break rule: keep this aligned with the SSMS-style batch update template used across WorkspaceSpPanel templates.
	function buildBatchStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('rows-affected-status');
	}

	// 🔍 SEARCH: "logging audit params" | "audit output params"
	// CRITICAL for next agent:
	// 1) Logging/Audit always exposes @NewAuditLogID, @ErrorNumber, and @ErrorMessage outputs.
	// 2) Input params stay fixed to the audit pattern so the generated SQL matches the user's SSMS example.
	// 3) Do-not-break rule: keep @LogDate optional because the body defaults it with GETDATE() when omitted.
	function buildAuditStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('audit-status');
	}

	// 🔍 SEARCH: "validation check params" | "isvalid output"
	// CRITICAL for next agent:
	// 1) Validation / Check SP always exposes @IsValid, @ErrorNumber, and @ErrorMessage outputs.
	// 2) The key input parameter comes from the table primary key when available.
	// 3) Do-not-break rule: keep this template read-only and pre-DML focused.
	function buildValidationStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('validation-status');
	}

	// 🔍 SEARCH: "merge template output params" | "sp upsert status params"
	// CRITICAL for next agent:
	// 1) Upsert/MERGE template always appends @AffectedID, @Action, @ErrorNumber, and @ErrorMessage output params.
	// 2) Status params are metadata only — keep them out of MERGE source column lists and INSERT target lists.
	// 3) Do-not-break rule: MERGE matching still uses the real table key columns, not the synthetic status outputs.
	function buildMergeStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('merge-status');
	}

	function buildReportFilterParams(): SpParamRow[] {
		return [
			makeParamRow('@NameFilter', 'NVARCHAR(50) = NULL', 'auto', buildAutoParamKey('@NameFilter', 'NVARCHAR(50) = NULL')),
			makeParamRow('@StartDate', 'DATE = NULL', 'auto', buildAutoParamKey('@StartDate', 'DATE = NULL')),
			makeParamRow('@EndDate', 'DATE = NULL', 'auto', buildAutoParamKey('@EndDate', 'DATE = NULL')),
			...buildSharedWorkspaceParamRows('error-outputs'),
		];
	}

	// 🔍 SEARCH: "maintenance template output params" | "admin rebuild indexes"
	// CRITICAL for next agent:
	// 1) Admin-maintenance template always appends @RowsAffected, @ErrorNumber, and @ErrorMessage output params.
	// 2) The generated maintenance body uses ALTER INDEX ALL ... REBUILD as the default example.
	// 3) Do-not-break rule: this remains a template/example only; callers must still review SQL before execution.
	function buildMaintenanceStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('rows-affected-status');
	}

	// 🔍 SEARCH: "cursor template params" | "cursor iteration outputs"
	// CRITICAL for next agent:
	// 1) CURSOR iteration template only exposes @ErrorNumber and @ErrorMessage outputs by default.
	// 2) The generated cursor SQL derives ID/Name/update columns from table metadata where possible.
	// 3) Do-not-break rule: keep the cursor name stable as `cur` because the cleanup block checks CURSOR_STATUS('local','cur').
	function buildCursorStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('error-outputs');
	}

	// 🔍 SEARCH: "commit rollback template params" | "transactional insert update"
	// CRITICAL for next agent:
	// 1) COMMIT/ROLLBACK template uses the selected table for INSERT and a placeholder dbo.OtherTable for the related UPDATE.
	// 2) Generated params must include insert inputs, @OtherValue, plus @NewID/@RowsAffected/@ErrorNumber/@ErrorMessage outputs.
	// 3) Do-not-break rule: this is a starter transaction template — keep placeholder table/column names explicit for manual review.
	function buildTransactionStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('transaction-shared');
	}

	// 🔍 SEARCH: "read template output params" | "sp select error outputs"
	// CRITICAL for next agent:
	// 1) Read/select template always appends @ErrorNumber and @ErrorMessage output params.
	// 2) The key lookup param still comes from the real table key column(s); error outputs are status-only.
	// 3) Do-not-break rule: read template remains a single-row key lookup, now wrapped in validation + TRY/CATCH.
	function buildReadStatusParams(): SpParamRow[] {
		return buildSharedWorkspaceParamRows('error-outputs');
	}

	function sameStringSet(a: Set<string>, b: Set<string>): boolean {
		if (a.size !== b.size) return false;
		for (const value of a) {
			if (!b.has(value)) return false;
		}
		return true;
	}

	function sameParamRows(a: SpParamRow[], b: SpParamRow[]): boolean {
		if (a.length !== b.length) return false;
		return a.every((row, index) => {
			const other = b[index];
			return !!other
				&& row.id === other.id
				&& row.name === other.name
				&& row.type === other.type
				&& row.source === other.source
				&& row.autoKey === other.autoKey;
		});
	}

	// 🔍 SEARCH: "auto parameter checklist" | "disabledAutoParamKeys"
	// CRITICAL for next agent:
	// 1) div3 shows generated auto params as persistent checklist rows even when a row is currently unchecked/removed.
	// 2) Row checkbox is the add/remove control for auto params; unchecked keys are tracked in disabledAutoParamKeys.
	// 3) Matching uses autoKey so edited `@name TYPE` text survives sync/rebuild without being recreated as a new row.
	// 4) Effect-loop guard: never assign an equivalent Set/array here, or Svelte will keep retriggering the same effect.

	function buildAutoParams(nextTemplateId: SpTemplateId, table: BackendSchemaObject | null, cols: BackendSchemaColumn[]): SpParamRow[] {
		if (!table) return [];
		const keyCols = inferKeyColumns(table.columns);
		const writableCols = cols.filter((col) => !col.is_identity);
		const nonKeyWritableCols = writableCols.filter((col) => !col.is_primary);
		const preferredReadCols = keyCols.length > 0 ? keyCols : writableCols.slice(0, 1);
		if (nextTemplateId === 'read-data') {
			return [
				...preferredReadCols.map((col) => makeParamRow(`@${col.name}`, formatSqlType(col), 'auto', buildAutoParamKey(`@${col.name}`, formatSqlType(col)))),
				...buildReadStatusParams(),
			];
		}
		if (nextTemplateId === 'insert-record') {
			return [
				...writableCols.map((col) => makeParamRow(`@${col.name}`, formatSqlType(col), 'auto', buildAutoParamKey(`@${col.name}`, formatSqlType(col)))),
				...buildInsertStatusParams(),
			];
		}
		if (nextTemplateId === 'update-record') {
			return [
				...[...keyCols, ...nonKeyWritableCols].map((col) => makeParamRow(`@${col.name}`, formatSqlType(col), 'auto', buildAutoParamKey(`@${col.name}`, formatSqlType(col)))),
				...buildUpdateStatusParams(),
			];
		}
		if (nextTemplateId === 'delete-record') {
			return [
				...preferredReadCols.map((col) => makeParamRow(`@${col.name}`, formatSqlType(col), 'auto', buildAutoParamKey(`@${col.name}`, formatSqlType(col)))),
				...buildDeleteStatusParams(),
			];
		}
		if (nextTemplateId === 'upsert-merge') {
			return [
				...[...keyCols, ...nonKeyWritableCols].map((col) => makeParamRow(`@${col.name}`, formatSqlType(col), 'auto', buildAutoParamKey(`@${col.name}`, formatSqlType(col)))),
				...buildMergeStatusParams(),
			];
		}
		if (nextTemplateId === 'commit-rollback') {
			return [
				...writableCols.map((col) => makeParamRow(`@${col.name}`, formatSqlType(col), 'auto', buildAutoParamKey(`@${col.name}`, formatSqlType(col)))),
				...buildTransactionStatusParams(),
			];
		}
		if (nextTemplateId === 'batch-processing') {
			const batchStatusCol = writableCols.find((col) => /^status$/i.test(col.name))
				?? writableCols.find((col) => /char|text/i.test(col.data_type))
				?? writableCols[0]
				?? null;
			const batchFilterCol = inferStringFilterColumn(table.columns.filter((col) => !batchStatusCol || col.name !== batchStatusCol.name))
				?? table.columns.find((col) => !batchStatusCol || col.name !== batchStatusCol.name)
				?? null;
			return [
				makeParamRow('@Status', batchStatusCol ? formatSqlType(batchStatusCol) : 'NVARCHAR(20)', 'auto', buildAutoParamKey('@Status', batchStatusCol ? formatSqlType(batchStatusCol) : 'NVARCHAR(20)')),
				makeParamRow('@FilterValue', `${batchFilterCol ? formatSqlType(batchFilterCol) : 'NVARCHAR(50)'} = NULL`, 'auto', buildAutoParamKey('@FilterValue', `${batchFilterCol ? formatSqlType(batchFilterCol) : 'NVARCHAR(50)'} = NULL`)),
				...buildBatchStatusParams(),
			];
		}
		if (nextTemplateId === 'logging-audit') {
			const userIdCol = table.columns.find((col) => /^user_?id$/i.test(col.name)) ?? inferNumericColumn(table.columns);
			const actionCol = table.columns.find((col) => /^action$/i.test(col.name)) ?? table.columns.find((col) => /char|text/i.test(col.data_type));
			const tableNameCol = table.columns.find((col) => /^table_?name$/i.test(col.name)) ?? table.columns.find((col) => /char|text/i.test(col.data_type) && col.name !== actionCol?.name);
			const recordIdCol = table.columns.find((col) => /^record_?id$/i.test(col.name)) ?? inferKeyColumns(table.columns)[0] ?? inferNumericColumn(table.columns);
			const detailsCol = table.columns.find((col) => /^details$/i.test(col.name))
				?? table.columns.find((col) => /^description$/i.test(col.name))
				?? table.columns.find((col) => /char|text/i.test(col.data_type) && ![actionCol?.name, tableNameCol?.name].includes(col.name));
			const logDateCol = table.columns.find((col) => /^log_?date$/i.test(col.name))
				?? table.columns.find((col) => /date|time/i.test(col.data_type));
			return [
				makeParamRow('@UserID', userIdCol ? formatSqlType(userIdCol) : 'INT', 'auto', buildAutoParamKey('@UserID', userIdCol ? formatSqlType(userIdCol) : 'INT')),
				makeParamRow('@Action', actionCol ? formatSqlType(actionCol) : 'NVARCHAR(100)', 'auto', buildAutoParamKey('@Action', actionCol ? formatSqlType(actionCol) : 'NVARCHAR(100)')),
				makeParamRow('@TableName', tableNameCol ? formatSqlType(tableNameCol) : 'NVARCHAR(128)', 'auto', buildAutoParamKey('@TableName', tableNameCol ? formatSqlType(tableNameCol) : 'NVARCHAR(128)')),
				makeParamRow('@RecordID', `${recordIdCol ? formatSqlType(recordIdCol) : 'INT'} = NULL`, 'auto', buildAutoParamKey('@RecordID', `${recordIdCol ? formatSqlType(recordIdCol) : 'INT'} = NULL`)),
				makeParamRow('@Details', `${detailsCol ? formatSqlType(detailsCol) : 'NVARCHAR(1000)'} = NULL`, 'auto', buildAutoParamKey('@Details', `${detailsCol ? formatSqlType(detailsCol) : 'NVARCHAR(1000)'} = NULL`)),
				makeParamRow('@LogDate', `${logDateCol ? formatSqlType(logDateCol) : 'DATETIME'} = NULL`, 'auto', buildAutoParamKey('@LogDate', `${logDateCol ? formatSqlType(logDateCol) : 'DATETIME'} = NULL`)),
				...buildAuditStatusParams(),
			];
		}
		if (nextTemplateId === 'validation-check') {
			const keyCol = inferKeyColumns(table.columns)[0] ?? preferredReadCols[0] ?? null;
			return [
				...(keyCol ? [makeParamRow(`@${keyCol.name}`, formatSqlType(keyCol), 'auto', buildAutoParamKey(`@${keyCol.name}`, formatSqlType(keyCol)))] : [makeParamRow('@ID', 'INT', 'auto', buildAutoParamKey('@ID', 'INT'))]),
				...buildValidationStatusParams(),
			];
		}
		if (nextTemplateId === 'cursor-iteration') {
			return buildCursorStatusParams();
		}
		if (nextTemplateId === 'report-procedure') {
			return buildReportFilterParams();
		}
		if (nextTemplateId === 'admin-maintenance') {
			return buildMaintenanceStatusParams();
		}
		return [];
	}

	let autoParameterOptions = $derived.by(() => templateId ? buildAutoParams(templateId, currentTable, selectedOrAllColumns) : []);

	function formatParameterBlock(rows: SpParamRow[]): string {
		if (rows.length === 0) return '    -- parameters here';
		const normalized = rows.map((row) => ({
			name: normalizeParamName(row.name),
			type: row.type.trim() || 'NVARCHAR(50)',
		}));
		return ['    -- parameters here', ...normalized.map((row, index) => index === 0
			? `    ${row.name} ${row.type}`
			: `    ,${row.name} ${row.type}`)].join('\n');
	}

	function formatProcedureSignatureBlock(rows: SpParamRow[]): string {
		if (rows.length === 0) return '';
		const normalized = rows.map((row) => ({
			name: normalizeParamName(row.name),
			type: (row.type || 'NVARCHAR(50)').trim() || 'NVARCHAR(50)',
		}));
		return normalized.map((row, index) => index === 0
			? `    ${row.name} ${row.type}`
			: `    ,${row.name} ${row.type}`).join('\n');
	}

	function parseExecutionParam(row: SpParamRow): { name: string; typeSql: string; defaultSql: string | null; isOutput: boolean; baseType: string } {
		const normalizedName = normalizeParamName(row.name);
		const rawType = (row.type || 'NVARCHAR(50)').trim();
		const isOutput = /\bOUTPUT\b/i.test(rawType);
		const withoutOutput = rawType.replace(/\bOUTPUT\b/gi, '').replace(/\s+/g, ' ').trim();
		const eqIndex = withoutOutput.indexOf('=');
		const typeSql = (eqIndex >= 0 ? withoutOutput.slice(0, eqIndex) : withoutOutput).trim() || 'NVARCHAR(50)';
		const defaultSql = eqIndex >= 0 ? withoutOutput.slice(eqIndex + 1).trim() || null : null;
		const baseType = (typeSql.match(/^[A-Za-z0-9_]+/)?.[0] || 'NVARCHAR').toUpperCase();
		return { name: normalizedName, typeSql, defaultSql, isOutput, baseType };
	}

	function makeExecutionVarName(paramName: string): string {
		return paramName.replace(/^@/, '').replace(/[^A-Za-z0-9_]/g, '_') || 'param';
	}

	function buildAutoSampleLiteral(baseType: string): string {
		if (['INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'NUMERIC', 'FLOAT', 'REAL', 'MONEY', 'SMALLMONEY'].includes(baseType)) return '1';
		if (baseType === 'BIT') return '1';
		if (baseType === 'DATE') return "CAST('2026-01-01' AS DATE)";
		if (['DATETIME', 'DATETIME2', 'SMALLDATETIME', 'DATETIMEOFFSET'].includes(baseType)) return "CAST('2026-01-01T09:00:00' AS DATETIME2)";
		if (baseType === 'TIME') return "CAST('09:00:00' AS TIME)";
		if (baseType === 'UNIQUEIDENTIFIER') return "'00000000-0000-0000-0000-000000000001'";
		if (['BINARY', 'VARBINARY', 'IMAGE'].includes(baseType)) return '0x01';
		if (baseType === 'XML') return "N'<root />'";
		return "N'DB1Hub test'";
	}

	function escapeSqlForNVarCharBatch(sqlText: string): string {
		return sqlText.replace(/'/g, "''");
	}

	function stripGoLines(sqlText: string): string {
		return sqlText
			.split(/\r?\n/)
			.filter((line) => !/^\s*GO\s*$/i.test(line))
			.join('\n')
			.trim();
	}

	// 🔍 SEARCH: "strip SQL comments for checks" | "parse checklist ignore comments" — structure warnings must ignore commented-out SQL like --SET NOCOUNT ON
	// CRITICAL for next agent:
	// 1) Parse checklist rules must inspect live SQL semantics, not commented text.
	// 2) This strips both block comments and single-line -- comments before regex checks run.
	// 3) Do-not-break rule: keep this lightweight for warnings only; it is not a full SQL parser.
	function stripSqlCommentsForChecks(sqlText: string): string {
		return sqlText
			.replace(/\/\*[\s\S]*?\*\//g, ' ')
			.replace(/--.*$/gm, '')
			.trim();
	}

	function formatSpActionContext(): string {
		return [
			`db=${dbId}`,
			`driver=${conn?.driver ?? 'unknown'}`,
			`dbctx=${effectiveDatabaseContext || '-'}`,
			`proc=${procedureNameInput.trim() || '-'}`,
			`template=${templateId || '-'}`,
		].join('|');
	}

	function flattenErrorMessage(message: string): string {
		return message.replace(/\s+/g, ' ').trim();
	}

	// 🔍 SEARCH: "edited div1 sql parse source" | "extract current procedure batch" — Parse/Test must inspect the live edited SQL, not only regenerated template state
	// CRITICAL for next agent:
	// 1) Users can edit div1 directly, so Parse/Test/structure warnings must read from `sql` first.
	// 2) SQL Server still requires CREATE/ALTER PROCEDURE to be the first statement in the batch, so we extract just the procedure batch and normalize it.
	// 3) Do-not-break rule: keep CREATE/ALTER header rewrite stable because Test Execute swaps in a disposable procedure name.
	function extractExecutableProcedureSqlFromEditor(targetProcedureName = procedureNameParts.name.trim() || 'usp_name'): string {
		if (templateId === 'create-errorlog-table') return stripGoLines(sql || generatedBody);
		const strippedSql = stripGoLines(sql);
		const match = strippedSql.match(/\bCREATE(?:\s+OR\s+ALTER)?\s+PROCEDURE\b[\s\S]*$/i);
		const extractedSql = (match?.[0] ?? buildExecutableProcedureSql(targetProcedureName)).trim();
		const procedureSchema = procedureNameParts.schema.trim() || 'dbo';
		return extractedSql.replace(
			/\bCREATE(?:\s+OR\s+ALTER)?\s+PROCEDURE\s+[^\s(]+/i,
			`CREATE OR ALTER PROCEDURE ${bracket(procedureSchema)}.${bracket(targetProcedureName)}`,
		);
	}

	function setParseLayout(indicator: SpParseIndicator): void {
		if (div2Expanded) return;
		editorPct = indicator === 'warning' || indicator === 'error' ? 80 : 80;
	}

	function toggleDiv2Expand(): void {
		div2Expanded = !div2Expanded;
		editorPct = div2Expanded ? 20 : 80;
	}

	function buildParseSnapshotKey(): string {
		return [
			templateId || '-',
			procedureNameInput,
			sql,
			generatedBody,
			generatedReturns,
			parameterRows.map((row) => `${row.id}:${row.name}:${row.type}:${row.source}:${row.autoKey ?? ''}`).join('|'),
		].join('||');
	}

	// 🔍 SEARCH: "inspect procedure structure" | "parse warning checklist" — lightweight SP structure audit after SQL Parse succeeds
	// CRITICAL for next agent:
	// 1) This is intentionally heuristic, not a full SQL parser — it only checks the required guardrails the user asked for.
	// 2) Warning status is emitted only when SQL compiles but one or more required checklist items are missing.
	// 3) Do-not-break rule: keep these checks tolerant enough for generated SP variants, not only the Country example.
	function inspectProcedureStructure(sqlText: string): SpStructureCheckItem[] {
		const inspectedSql = stripSqlCommentsForChecks(sqlText);
		const inputParams = parameterRows.filter((row) => !/\bOUTPUT\b/i.test(row.type));
		const firstInputParamName = normalizeParamName(inputParams[0]?.name || '@ID');
		const numericValidationExample = `IF ${firstInputParamName} IS NULL OR ${firstInputParamName} <= 0`;
		const tryBlockMatch = inspectedSql.match(/BEGIN TRY([\s\S]*?)END TRY/i);
		const catchBlockMatch = inspectedSql.match(/BEGIN CATCH([\s\S]*?)END CATCH/i);
		const tryBlockSql = tryBlockMatch?.[1] ?? '';
		const catchBlockSql = catchBlockMatch?.[1] ?? '';
		const hasInputValidation = inputParams.length === 0
			? true
			: inputParams.some((row) => {
				const name = normalizeParamName(row.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
				const nullCheck = new RegExp(`\\bIF\\s+${name}\\s+IS\\s+NULL`, 'i');
				const comparisonCheck = new RegExp(`\\bIF\\s+${name}[\\s\\S]{0,120}(<=|<|=)`, 'i');
				const ok = nullCheck.test(inspectedSql) || comparisonCheck.test(inspectedSql);
				// 🔍 SEARCH: "inspect validation llog trace" | "tmp hasInputValidation debug"
				llog('SP_INSPECT', 'INPUT_PARAM_CHECK', `param=${name}|nullMatch=${nullCheck.test(inspectedSql)}|cmpMatch=${comparisonCheck.test(inspectedSql)}|ok=${ok}`, '');
				return ok;
			});
		const hasOutputParameters = ['@ErrorNumber', '@ErrorMessage'].every((name) => parameterRows.some((row) => normalizeParamName(row.name) === name && /\bOUTPUT\b/i.test(row.type)));
		const hasNoCount = /\bSET\s+NOCOUNT\s+ON\b/i.test(inspectedSql);
		const hasTryCatch = /\bBEGIN\s+TRY\b/i.test(inspectedSql) && /\bBEGIN\s+CATCH\b/i.test(inspectedSql) && /\bEND\s+CATCH\b/i.test(inspectedSql);
		const hasErrorReporting = /ERROR_NUMBER\s*\(/i.test(inspectedSql) && /ERROR_MESSAGE\s*\(/i.test(inspectedSql);
		const hasSuccessResultSet = /\bSELECT\b/i.test(tryBlockSql) || /result set on success/i.test(generatedReturns);
		const hasReturnOnError = /\bRETURN\b/i.test(catchBlockSql) || /\bRETURN\b/i.test(inspectedSql.match(/\bIF\b[\s\S]*?(BEGIN[\s\S]*?END)/i)?.[0] ?? '');
		return [
			{ label: 'Input validation', ok: hasInputValidation, detail: hasInputValidation ? 'Good. Checks input parameter values before execution.' : `Missing input validation for required input parameters. Example: Checks for NULL or invalid ${firstInputParamName} like ${numericValidationExample}.` },
			{ label: 'Output parameters', ok: hasOutputParameters, detail: hasOutputParameters ? 'Good. Uses @ErrorNumber and @ErrorMessage.' : 'Missing @ErrorNumber OUTPUT and/or @ErrorMessage OUTPUT parameters.' },
			{ label: 'SET NOCOUNT ON', ok: hasNoCount, detail: hasNoCount ? 'Good. SET NOCOUNT ON is included.' : 'SET NOCOUNT ON not included.' },
			{ label: 'TRY...CATCH block', ok: hasTryCatch, detail: hasTryCatch ? 'Good. Runtime error handling exists.' : 'Missing BEGIN TRY / BEGIN CATCH runtime error handling.' },
			{ label: 'Error reporting', ok: hasErrorReporting, detail: hasErrorReporting ? 'Good. Returns SQL Server error number and message.' : 'Missing ERROR_NUMBER() and ERROR_MESSAGE() reporting.' },
			{ label: 'Result set on success', ok: hasSuccessResultSet, detail: hasSuccessResultSet ? 'Good. Returns a success result set from the TRY block.' : 'Missing a success SELECT/result set in the TRY block.' },
			{ label: 'Return on error', ok: hasReturnOnError, detail: hasReturnOnError ? 'Good. Procedure exits on invalid input or runtime error.' : 'Missing RETURN in validation and/or CATCH error exit path.' },
		];
	}

	function parseButtonIcon(indicator: SpParseIndicator): string {
		if (indicator === 'success') return '☑';
		if (indicator === 'warning') return '⚠';
		if (indicator === 'error') return '⛔';
		return '';
	}

	// 🔍 SEARCH: "build executable sp sql" | "disposable test sp" — SQL used by Parse / Execution Plan / Test Execute in div2
	// CRITICAL for next agent:
	// 1) Parse uses CREATE OR ALTER without GO so db_query can compile the draft SP in one batch.
	// 2) Execution Plan / Test Execute target a disposable procedure name with __db1hub_test suffix so the real SP name is untouched.
	// 3) Do-not-break rule: create-errorlog-table stays table-direct and skips the CREATE PROCEDURE wrapper.
	function buildExecutableProcedureSql(targetProcedureName = procedureNameParts.name.trim() || 'usp_name'): string {
		if (templateId === 'create-errorlog-table') return generatedBody;
		const procedureSchema = procedureNameParts.schema.trim() || 'dbo';
		const paramsBlock = formatProcedureSignatureBlock(parameterRows);
		const procedureHeader = `CREATE OR ALTER PROCEDURE ${bracket(procedureSchema)}.${bracket(targetProcedureName)}`;
		const bodyBlock = generatedBody.split('\n').map((line) => line ? `    ${line}` : '').join('\n');
		return [
			procedureHeader,
			...(paramsBlock ? [paramsBlock] : []),
			'AS',
			'BEGIN',
			'    SET NOCOUNT ON;',
			bodyBlock,
			'END;',
		].join('\n');
	}

	// 🔍 SEARCH: "sp_executesql create wrapper" | "create proc first statement batch" — wraps CREATE/ALTER PROC in its own dynamic batch for Parse/Test
	// CRITICAL for next agent:
	// 1) SQL Server requires CREATE/ALTER PROCEDURE to be the first statement in its batch.
	// 2) We satisfy that by sending the generated procedure text through sys.sp_executesql as a standalone dynamic batch.
	// 3) Do-not-break rule: Parse/Test still use the current connection database context; do not inject USE here.
	function buildExecutableProcedureBatchSql(targetProcedureName = procedureNameParts.name.trim() || 'usp_name'): string {
		const executableSql = extractExecutableProcedureSqlFromEditor(targetProcedureName);
		return `EXEC sys.sp_executesql N'${escapeSqlForNVarCharBatch(executableSql)}';`;
	}

	function buildDisposableTestProcedureName(): string {
		const baseName = procedureNameParts.name.trim() || 'usp_name';
		return baseName.endsWith('__db1hub_test') ? baseName : `${baseName}__db1hub_test`;
	}

	function buildTestExecSql(targetProcedureName: string): string {
		if (templateId === 'create-errorlog-table') return '';
		const procedureSchema = procedureNameParts.schema.trim() || 'dbo';
		const parsedParams = parameterRows.map(parseExecutionParam);
		const outputParams = parsedParams.filter((row) => row.isOutput);
		const inputParams = parsedParams.filter((row) => !row.isOutput);
		const declarations = outputParams.map((row) => `DECLARE @out_${makeExecutionVarName(row.name)} ${row.typeSql};`);
		const assignments = [
			...inputParams.map((row) => `${row.name} = ${row.defaultSql || buildAutoSampleLiteral(row.baseType)}`),
			...outputParams.map((row) => `${row.name} = @out_${makeExecutionVarName(row.name)} OUTPUT`),
		];
		const execLine = `EXEC ${bracket(procedureSchema)}.${bracket(targetProcedureName)}${assignments.length ? ` ${assignments.join(', ')}` : ''};`;
		const outputSelect = outputParams.length > 0
			? `SELECT ${outputParams.map((row) => `@out_${makeExecutionVarName(row.name)} AS ${bracket(row.name.replace(/^@/, ''))}`).join(', ')};`
			: '';
		return [...declarations, execLine, ...(outputSelect ? [outputSelect] : [])].join('\n');
	}

	// 🔍 SEARCH: "sp pretest temp log" | "tmp_SP_test_log bootstrap"
	// CRITICAL for next agent:
	// 1) PreTest preview must include a session-scoped temp table bootstrap before any instrumented execution.
	// 2) The temp table exists only for the current SQL session; use tempdb object lookup to keep it idempotent.
	// 3) Do-not-break rule: keep this SQL block at the top of the PreTest batch so backend execution can consume it directly.
	function buildPretestLogTableBootstrapSql(): string {
		return [
			"IF OBJECT_ID('tempdb..#tmp_SP_test_log') IS NULL",
			'BEGIN',
			'    CREATE TABLE #tmp_SP_test_log',
			'    (',
			'        log_id INT IDENTITY(1,1) PRIMARY KEY,',
			'        block_order SMALLINT NOT NULL,',
			'        block_type NVARCHAR(30) NOT NULL,',
			'        block_label NVARCHAR(100) NOT NULL,',
			'        branch_taken NVARCHAR(100) NULL,',
			'        var_snapshot NVARCHAR(MAX) NULL,',
			'        rows_affected INT NULL,',
			'        duration_ms INT NULL,',
			'        error_number INT NULL,',
			'        error_message NVARCHAR(500) NULL,',
			'        logged_ms INT NOT NULL DEFAULT DATEDIFF(ms, \'2026-01-01\', GETUTCDATE())',
			'    );',
			'END;'
		].join('\n');
	}

	function buildPretestPreviewSql(): string {
		const disposableProcedureName = buildDisposableTestProcedureName();
		const createBatchSql = buildExecutableProcedureBatchSql(disposableProcedureName);
		const execSql = buildTestExecSql(disposableProcedureName);
		return [
			buildPretestLogTableBootstrapSql(),
			'BEGIN TRANSACTION;',
			'BEGIN TRY',
			createBatchSql,
			...(execSql ? [execSql] : []),
			'    SELECT * FROM #tmp_SP_test_log ORDER BY block_order, log_id;',
			'    ROLLBACK TRANSACTION;',
			'END TRY',
			'BEGIN CATCH',
			'    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;',
			"    IF OBJECT_ID('tempdb..#tmp_SP_test_log') IS NOT NULL",
			'        SELECT * FROM #tmp_SP_test_log ORDER BY block_order, log_id;',
			'    THROW;',
			'END CATCH;'
		].join('\n');
	}

	function buildExecutionPlanSql(): string {
		return buildPretestPreviewSql();
	}

	function buildInsertBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const insertCols = cols.filter((col) => !col.is_identity);
		// 🔍 SEARCH: "insert-body llog trace" | "tmp validation debug"
		llog('SP_INSERT', 'BUILD_COLS', `table=${table.name}|total=${cols.length}|insertable=${insertCols.length}`, insertCols.map((c) => `${c.name}:nullable=${c.nullable}:type=${c.data_type}`).join(' | '));
		if (insertCols.length === 0) {
			return {
				body: '-- No writable columns available for INSERT.',
				returns: 'The new record\'s ID on success, or error number and message on failure.',
				notes: ['All selected columns are identity/read-only.'],
			};
		}
		// 🔍 SEARCH: "insert input validation" | "required insert params guard"
		// CRITICAL for next agent:
		// 1) String/char columns ALWAYS get null/empty validation regardless of DB nullable flag — empty strings are invalid SP inputs.
		// 2) Non-string columns only get validation when NOT nullable in DB schema.
		// 3) Do-not-break rule: bit/tinyint/auto timestamp columns (UpdatedTime, IsDeleted, IsDisabled patterns) are skipped — they are typically defaulted.
		const isStringCol = (col: BackendSchemaColumn) => /char|text/i.test(col.data_type);
		const isAutoDefaultCol = (col: BackendSchemaColumn) => /^(UpdatedTime|CreatedTime|IsDeleted|IsDisabled|IsActive|UpdatedAt|CreatedAt)$/i.test(col.name) || /^(bit|tinyint|datetime|timestamp)$/i.test(col.data_type);
		const validationCols = insertCols.filter((col) => !isAutoDefaultCol(col) && (isStringCol(col) || !col.nullable));
		llog('SP_INSERT', 'VALIDATION_COLS', `validating=${validationCols.length}|names=${validationCols.map((c) => c.name).join(',')}`, `skipped=${insertCols.filter((c) => !validationCols.includes(c)).map((c) => c.name).join(',') || 'none'}`);
		const requiredValidationLines = validationCols
			.flatMap((col) => {
				const errorLabel = col.name;
				if (isStringCol(col)) {
					return [
						`IF @${col.name} IS NULL OR LTRIM(RTRIM(@${col.name})) = N''`,
						'BEGIN',
						'    SET @ErrorNumber = 50001;',
						`    SET @ErrorMessage = N'${errorLabel} is required.';`,
						'    RETURN;',
						'END',
						'',
					];
				}
				return [
					`IF @${col.name} IS NULL`,
					'BEGIN',
					'    SET @ErrorNumber = 50001;',
					`    SET @ErrorMessage = N'${col.name} is required.';`,
					'    RETURN;',
					'END',
					'',
				];
			});
		const columnLines = insertCols.map((col, index) => index === 0 ? `           ( ${bracket(col.name)}` : `            ,${bracket(col.name)}`);
		const valueLines = insertCols.map((col, index) => index === 0 ? `           ( @${col.name}` : `            ,@${col.name}`);
		return {
			body: [
				'SET @NewID = NULL;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				...(requiredValidationLines.length > 0 ? ['-- Input validation'] : []),
				...requiredValidationLines,
				'BEGIN TRY',
				`    INSERT INTO ${buildQualifiedTableName(table.name)}`,
				...columnLines,
				'           )',
				'VALUES',
				...valueLines,
				'           );',
				'',
				'SET @NewID = CAST(SCOPE_IDENTITY() AS INT);',
				'SELECT @NewID AS NewID;',
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'The new record\'s ID on success, or error number and message on failure.',
			notes: [`Insert uses ${insertCols.length} writable column(s).`, 'Insert template now validates required input parameters and returns output status parameters with TRY/CATCH error details.'],
		};
	}

	function buildReadBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const readCols = cols.length > 0 ? cols : table.columns;
		const keyCol = inferKeyColumns(table.columns)[0] ?? readCols[0];
		const alias = 't';
		const keyValidation = keyCol
			? /int|decimal|numeric|money|float|real/i.test(keyCol.data_type)
				? `IF @${keyCol.name} IS NULL OR @${keyCol.name} <= 0`
				: `IF @${keyCol.name} IS NULL`
			: '';
		return {
			body: [
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				...(keyCol
					? [
						keyValidation,
						'BEGIN',
							'    SET @ErrorNumber = 50004; -- Custom error code for invalid ID',
							`    SET @ErrorMessage = N'${keyCol.name} must be a valid value.';`,
							'    RETURN;',
						'END',
						'',
					]
					: []),
				'BEGIN TRY',
				'SELECT',
				...readCols.map((col, index) => `${index === 0 ? '    ' : '    ,'}${alias}.${bracket(col.name)}`),
				`FROM ${buildQualifiedTableName(table.name)} AS ${alias}`,
				keyCol ? `WHERE ${alias}.${bracket(keyCol.name)} = @${keyCol.name};` : ';',
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'Result set on success, or error number and message on failure.',
			notes: [keyCol ? `Read template filters by ${keyCol.name} with TRY/CATCH error outputs.` : 'Read template has no key column; update WHERE clause manually.'],
		};
	}

	function buildUpdateBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const keyCols = inferKeyColumns(table.columns);
		const updateCols = cols.filter((col) => !col.is_identity && !col.is_primary);
		if (updateCols.length === 0) {
			return {
				body: '-- No non-key writable columns selected for UPDATE.',
				returns: 'Rows affected on success, or error number and message on failure.',
				notes: ['Select at least one non-key column to build UPDATE.'],
			};
		}
		const keyValidationLines = keyCols.flatMap((col, index) => {
			const condition = /int|decimal|numeric|money|float|real/i.test(col.data_type)
				? `@${col.name} IS NULL OR @${col.name} <= 0`
				: `@${col.name} IS NULL`;
			return [
				`${index === 0 ? '' : ''}IF ${condition}`,
				'BEGIN',
				`    SET @ErrorNumber = 50002; -- Custom error code for invalid key`,
				`    SET @ErrorMessage = N'${col.name} must be a valid value.';`,
				'    RETURN;',
				'END',
				'',
			];
		});
		const requiredStringValidationLines = updateCols
			.filter((col) => !col.nullable && /char|text/i.test(col.data_type))
			.flatMap((col) => [
				`IF @${col.name} IS NULL OR LTRIM(RTRIM(@${col.name})) = N''`,
				'BEGIN',
				`    SET @ErrorNumber = 50001; -- Custom error code for invalid input`,
				`    SET @ErrorMessage = N'${col.name} cannot be NULL or empty.';`,
				'    RETURN;',
				'END',
				'',
			]);
		const whereClause = keyCols.length > 0
			? keyCols.map((col, index) => `${index === 0 ? 'WHERE' : '  AND'} ${bracket(col.name)} = @${col.name}`).join('\n')
			: 'WHERE -- add condition';
		return {
			body: [
				'SET @RowsAffected = 0;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				...keyValidationLines,
				...requiredStringValidationLines,
				'BEGIN TRY',
				`UPDATE ${buildQualifiedTableName(table.name)}`,
				'SET',
				...updateCols.map((col, index) => `${index === 0 ? '    ' : '    ,'}${bracket(col.name)} = @${col.name}`),
				`  ${whereClause};`,
				'',
				'SET @RowsAffected = @@ROWCOUNT;',
				'SELECT @RowsAffected AS RowsAffected;',
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'Rows affected on success, or error number and message on failure.',
			notes: [
				keyCols.length > 0 ? `Update WHERE clause uses ${keyCols.map((col) => col.name).join(', ')}.` : 'Update template needs a manual WHERE clause.',
				'Update template now returns @RowsAffected plus TRY/CATCH error details.',
			],
		};
	}

	function buildDeleteBody(table: BackendSchemaObject): { body: string; returns: string; notes: string[] } {
		const keyCols = inferKeyColumns(table.columns);
		const keyValidationLines = keyCols.flatMap((col) => {
			const condition = /int|decimal|numeric|money|float|real/i.test(col.data_type)
				? `@${col.name} IS NULL OR @${col.name} <= 0`
				: `@${col.name} IS NULL`;
			return [
				`IF ${condition}`,
				'BEGIN',
				`    SET @ErrorNumber = 50003; -- Custom error code for invalid key`,
				`    SET @ErrorMessage = N'${col.name} must be a valid value.';`,
				'    RETURN;',
				'END',
				'',
			];
		});
		const whereClause = keyCols.length > 0
			? keyCols.map((col, index) => `${index === 0 ? 'WHERE' : '  AND'} ${bracket(col.name)} = @${col.name}`).join('\n')
			: 'WHERE -- add condition';
		return {
			body: [
				'SET @RowsDeleted = 0;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				...keyValidationLines,
				'BEGIN TRY',
				`DELETE FROM ${buildQualifiedTableName(table.name)}`,
				`${whereClause};`,
				'',
				'SET @RowsDeleted = @@ROWCOUNT;',
				'SELECT @RowsDeleted AS RowsDeleted;',
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'Rows deleted on success, or error number and message on failure.',
			notes: [
				keyCols.length > 0 ? `Delete WHERE clause uses ${keyCols.map((col) => col.name).join(', ')}.` : 'Delete template needs a manual WHERE clause.',
				'Delete template now returns @RowsDeleted plus TRY/CATCH error details.',
			],
		};
	}

	function buildMergeBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const keyCols = inferKeyColumns(table.columns);
		const mergeCols = cols.filter((col) => !col.is_identity);
		const nonKeyCols = mergeCols.filter((col) => !col.is_primary);
		if (keyCols.length === 0) {
			return {
				body: '-- MERGE template needs a key column. Add one or edit manually.',
				returns: 'Affected ID and action on success, or error number and message on failure.',
				notes: ['No primary key detected for MERGE.'],
			};
		}
		const sourceCols = mergeCols.length > 0 ? mergeCols : keyCols;
		const onClause = keyCols.map((col, index) => `${index === 0 ? '    ON ' : '   AND '}target.${bracket(col.name)} = src.${bracket(col.name)}`).join('\n');
		const updateSet = nonKeyCols.length > 0
			? nonKeyCols.map((col, index) => `${index === 0 ? '            ' : '            ,'}${bracket(col.name)} = source.${bracket(col.name)}`).join('\n')
			: '            -- no non-key columns selected for update';
		const requiredStringValidationLines = nonKeyCols
			.filter((col) => !col.nullable && /char|text/i.test(col.data_type))
			.flatMap((col) => [
				`IF @${col.name} IS NULL OR LTRIM(RTRIM(@${col.name})) = N''`,
				'BEGIN',
				`    SET @ErrorNumber = 50001; -- Custom error code for invalid input`,
				`    SET @ErrorMessage = N'${col.name} cannot be NULL or empty.';`,
				'    RETURN;',
				'END',
				'',
			]);
		const mergeResultKeyName = keyCols[0]?.name || 'ID';
		return {
			body: [
				'DECLARE @MergeResults TABLE',
				'(',
				'    [AffectedID] INT,',
				'    [MergeAction] NVARCHAR(10)',
				');',
				'',
				'SET @AffectedID = NULL;',
				"SET @Action = N'';",
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				...requiredStringValidationLines,
				'BEGIN TRY',
				`MERGE ${buildQualifiedTableName(table.name)} AS target`,
				`USING (SELECT ${sourceCols.map((col, index) => `${index === 0 ? '' : ', ' }@${col.name} AS ${bracket(col.name)}`).join('')}) AS source`,
				onClause,
				'WHEN MATCHED THEN',
				'    UPDATE SET',
				updateSet,
				'WHEN NOT MATCHED THEN',
				`    INSERT (${sourceCols.map((col) => bracket(col.name)).join(', ')})`,
				`    VALUES (${sourceCols.map((col) => `source.${bracket(col.name)}`).join(', ')})`,
				`OUTPUT TRY_CAST(inserted.${bracket(mergeResultKeyName)} AS INT), $action INTO @MergeResults ([AffectedID], [MergeAction]);`,
				'',
				'SELECT TOP 1',
				'    @AffectedID = [AffectedID],',
				'    @Action = [MergeAction]',
				'FROM @MergeResults;',
				'',
				`IF @${mergeResultKeyName} IS NULL AND @AffectedID IS NOT NULL`,
				`    SET @${mergeResultKeyName} = @AffectedID;`,
				'',
				"SELECT @AffectedID AS AffectedID, @Action AS [Action];",
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'Affected ID and action on success, or error number and message on failure.',
			notes: [
				`MERGE uses ${keyCols.map((col) => col.name).join(', ')} as key column(s).`,
				'Upsert template now returns @AffectedID and @Action with TRY/CATCH error details.',
			],
		};
	}

	function buildTransactionBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const insertCols = cols.filter((col) => !col.is_identity);
		const stringValidationCols = insertCols.filter((col) => !col.nullable && /char|text/i.test(col.data_type));
		// 🔍 SEARCH: "transaction template label" | "schema qualified notes"
		// CRITICAL for next agent:
		// 1) WorkspaceSpPanel does not import db-tree display helpers; keep the note label local here.
		// 2) This is display-only text for generator notes — SQL generation still uses buildQualifiedTableName().
		// 3) Do-not-break rule: keep the visible label schema-qualified for MSSQL clarity.
		const tableDisplayLabel = `${effectiveSqlSchema}.${table.name}`;
		if (insertCols.length === 0) {
			return {
				body: '-- No writable columns available for transactional INSERT/UPDATE.',
				returns: 'New ID, rows affected, or error number and message on failure.',
				notes: ['All selected columns are identity/read-only.'],
			};
		}
		const columnLines = insertCols.map((col, index) => index === 0 ? `           ( ${bracket(col.name)}` : `            ,${bracket(col.name)}`);
		const valueLines = insertCols.map((col, index) => index === 0 ? `           ( @${col.name}` : `            ,@${col.name}`);
		const validationLines = stringValidationCols.flatMap((col) => [
			`IF @${col.name} IS NULL OR LTRIM(RTRIM(@${col.name})) = N''`,
			'BEGIN',
			`    SET @ErrorNumber = 50001; -- Custom error code for invalid input`,
			`    SET @ErrorMessage = N'${col.name} cannot be NULL or empty.';`,
			'    RETURN;',
			'END',
			'',
		]);
		return {
			body: [
				'SET @NewID = NULL;',
				'SET @RowsAffected = 0;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				...validationLines,
				'BEGIN TRY',
				'BEGIN TRANSACTION;',
				'',
				`INSERT INTO ${buildQualifiedTableName(table.name)}`,
				...columnLines,
				'           )',
				'VALUES',
				...valueLines,
				'           );',
				'',
				'SET @NewID = CAST(SCOPE_IDENTITY() AS INT);',
				'',
				`UPDATE ${bracket('dbo')}.${bracket('OtherTable')}`,
				`SET ${bracket('OtherValue')} = @OtherValue`,
				`WHERE ${bracket('ID')} = @NewID;`,
				'',
				'SET @RowsAffected = @@ROWCOUNT;',
				'',
				'COMMIT TRANSACTION;',
				'SELECT @NewID AS NewID, @RowsAffected AS RowsAffected;',
				'END TRY',
				'BEGIN CATCH',
				'    IF @@TRANCOUNT > 0',
				'        ROLLBACK TRANSACTION;',
				'',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'New ID, rows affected, or error number and message on failure.',
			notes: [
				`Transactional template inserts into ${tableDisplayLabel} then updates dbo.OtherTable using the new ID.`,
				'Review placeholder dbo.OtherTable / OtherValue names before execution.',
			],
		};
	}

	function buildBatchBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const writableCols = (cols.length > 0 ? cols : table.columns).filter((col) => !col.is_identity);
		const statusCol = writableCols.find((col) => /^status$/i.test(col.name))
			?? writableCols.find((col) => /char|text/i.test(col.data_type))
			?? writableCols[0]
			?? null;
		const filterCol = inferStringFilterColumn(table.columns.filter((col) => !statusCol || col.name !== statusCol.name))
			?? table.columns.find((col) => !statusCol || col.name !== statusCol.name)
			?? null;
		if (!statusCol) {
			return {
				body: '-- Batch Processing needs at least one writable column to update. Select a different table or columns and try again.',
				returns: 'Rows affected on success, or error number and message on failure.',
				notes: ['No writable target column was found for the batch update template.'],
			};
		}
		return {
			body: [
				'SET @RowsAffected = 0;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				'BEGIN TRY',
				'    BEGIN TRANSACTION;',
				'',
				'    -- Batch update',
				`    UPDATE ${buildQualifiedTableName(table.name)}`,
				`    SET ${bracket(statusCol.name)} = @Status`,
				filterCol
					? `    WHERE (@FilterValue IS NULL OR ${bracket(filterCol.name)} = @FilterValue);`
					: '    WHERE 1 = 1;',
				'',
				'    SET @RowsAffected = @@ROWCOUNT;',
				'',
				'    COMMIT TRANSACTION;',
				'    SELECT @RowsAffected AS RowsAffected;',
				'END TRY',
				'BEGIN CATCH',
				'    IF @@TRANCOUNT > 0',
				'        ROLLBACK TRANSACTION;',
				'',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'Rows affected on success, or error number and message on failure.',
			notes: [
				`Batch Processing updates ${statusCol.name}${filterCol ? ` for rows matching ${filterCol.name}` : ' for all matching rows in the selected table'}.`,
				'Review the target column, filter column, and update logic before execution.',
			],
		};
	}

	function buildAuditBody(table: BackendSchemaObject): { body: string; returns: string; notes: string[] } {
		const auditIdCol = table.columns.find((col) => col.is_identity)
			?? inferKeyColumns(table.columns)[0]
			?? inferNumericColumn(table.columns)
			?? null;
		const userIdCol = table.columns.find((col) => /^user_?id$/i.test(col.name)) ?? inferNumericColumn(table.columns);
		const actionCol = table.columns.find((col) => /^action$/i.test(col.name)) ?? table.columns.find((col) => /char|text/i.test(col.data_type));
		const tableNameCol = table.columns.find((col) => /^table_?name$/i.test(col.name))
			?? table.columns.find((col) => /char|text/i.test(col.data_type) && col.name !== actionCol?.name)
			?? null;
		const recordIdCol = table.columns.find((col) => /^record_?id$/i.test(col.name)) ?? inferNumericColumn(table.columns);
		const detailsCol = table.columns.find((col) => /^details$/i.test(col.name))
			?? table.columns.find((col) => /^description$/i.test(col.name))
			?? table.columns.find((col) => /char|text/i.test(col.data_type) && ![actionCol?.name, tableNameCol?.name].includes(col.name))
			?? null;
		const logDateCol = table.columns.find((col) => /^log_?date$/i.test(col.name))
			?? table.columns.find((col) => /date|time/i.test(col.data_type))
			?? null;
		const insertMappings = [
			userIdCol ? { col: userIdCol, param: '@UserID' } : null,
			actionCol ? { col: actionCol, param: '@Action' } : null,
			tableNameCol ? { col: tableNameCol, param: '@TableName' } : null,
			recordIdCol ? { col: recordIdCol, param: '@RecordID' } : null,
			detailsCol ? { col: detailsCol, param: '@Details' } : null,
			logDateCol ? { col: logDateCol, param: '@LogDate' } : null,
		].filter((entry): entry is { col: BackendSchemaColumn; param: string } => !!entry);
		if (insertMappings.length < 3) {
			return {
				body: '-- Logging/Audit needs user, action, and target columns. Select an audit-style table or edit the generated SQL manually.',
				returns: 'New audit log ID on success, or error number and message on failure.',
				notes: ['The selected table does not look like an audit table yet, so the audit insert could not be generated safely.'],
			};
		}
		return {
			body: [
				'SET @NewAuditLogID = NULL;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				'IF @LogDate IS NULL',
				'    SET @LogDate = GETDATE();',
				'',
				'BEGIN TRY',
				`    INSERT INTO ${buildQualifiedTableName(table.name)}`,
				`    (${insertMappings.map(({ col }, index) => `${index === 0 ? '        ' : '        ,'}${bracket(col.name)}`).join('\n')}`,
				'    )',
				'    VALUES',
				`    (${insertMappings.map(({ param }, index) => `${index === 0 ? '        ' : '        ,'}${param}`).join('\n')}`,
				'    );',
				'',
				auditIdCol?.is_identity
					? `    SET @NewAuditLogID = CAST(SCOPE_IDENTITY() AS INT);`
					: '    SET @NewAuditLogID = NULL;',
				'    SELECT @NewAuditLogID AS NewAuditLogID;',
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'New audit log ID on success, or error number and message on failure.',
			notes: [
				`Logging/Audit inserts into ${effectiveSqlSchema}.${table.name} using audit-style columns inferred from metadata.`,
				'Review column mappings and identity handling before execution.',
			],
		};
	}

	function buildValidationBody(table: BackendSchemaObject): { body: string; returns: string; notes: string[] } {
		const keyCol = inferKeyColumns(table.columns)[0] ?? table.columns[0] ?? null;
		const activeCol = table.columns.find((col) => /^is_?active$/i.test(col.name))
			?? table.columns.find((col) => /^active$/i.test(col.name))
			?? table.columns.find((col) => col.data_type.toUpperCase() === 'BIT')
			?? null;
		if (!keyCol) {
			return {
				body: '-- Validation / Check SP needs a key column. Select a table with a primary key or edit the generated SQL manually.',
				returns: '1 if valid, 0 if not, or error number and message on failure.',
				notes: ['No key column was found for the validation template.'],
			};
		}
		const keyCondition = /int|decimal|numeric|money|float|real/i.test(keyCol.data_type)
			? `@${keyCol.name} IS NULL OR @${keyCol.name} <= 0`
			: `@${keyCol.name} IS NULL`;
		const invalidMessage = /int|decimal|numeric|money|float|real/i.test(keyCol.data_type)
			? `${keyCol.name} must be a positive value.`
			: `${keyCol.name} is required.`;
		return {
			body: [
				'SET @IsValid = 0;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				`IF ${keyCondition}`,
				'BEGIN',
				'    SET @ErrorNumber = 50010; -- Custom error code for invalid ID',
				`    SET @ErrorMessage = N'${invalidMessage}';`,
				'    RETURN;',
				'END',
				'',
				'BEGIN TRY',
				'    IF EXISTS (',
				`        SELECT 1 FROM ${buildQualifiedTableName(table.name)}`,
				activeCol
					? `        WHERE ${bracket(keyCol.name)} = @${keyCol.name} AND ${bracket(activeCol.name)} = 1`
					: `        WHERE ${bracket(keyCol.name)} = @${keyCol.name}`,
				'    )',
				'        SET @IsValid = 1;',
				'    ELSE',
				'        SET @IsValid = 0;',
				'',
				'    SELECT @IsValid AS IsValid;',
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: '1 if valid, 0 if not, or error number and message on failure.',
			notes: [
				activeCol
					? `Validation checks that ${keyCol.name} exists and ${activeCol.name} = 1 before DML.`
					: `Validation checks that ${keyCol.name} exists before DML.`,
				'Review the validation condition and add any business-specific rules before execution.',
			],
		};
	}

	// 🔍 SEARCH: "errorlog table body" | "CreateErrorLogTable"
	// CRITICAL for next agent:
	// 1) This template is intentionally table-agnostic — it creates dbo.ErrorLog and does not depend on the selected table metadata.
	// 2) Keep the schema, column sizes, and defaults aligned with the SSMS version requested by the user.
	// 3) Do-not-break rule: this template has no parameters and no result set; it should still render even if no table is selected.
	function buildErrorLogTableBody(): { body: string; returns: string; notes: string[] } {
		return {
			body: buildSharedErrorLogTableLines().join('\n'),
			returns: 'No result set on success.',
			notes: ['Create ErrorLog Table creates dbo.ErrorLog only if it does not already exist.', 'Review the target schema and table definition before execution.'],
		};
	}

	function buildCursorBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const tableCols = cols.length > 0 ? cols : table.columns;
		const keyCol = inferKeyColumns(table.columns)[0] ?? tableCols[0] ?? null;
		const nameCol = inferStringFilterColumn(tableCols) ?? tableCols.find((col) => /char|text/i.test(col.data_type)) ?? tableCols[0] ?? null;
		const updateCol = tableCols.find((col) => /^description$/i.test(col.name))
			?? tableCols.find((col) => !col.is_primary && !col.is_identity && /char|text/i.test(col.data_type))
			?? tableCols.find((col) => !col.is_primary && !col.is_identity)
			?? null;
		if (!keyCol || !nameCol || !updateCol) {
			return {
				body: '-- Cursor template needs key, source, and update columns. Adjust the selected columns/table and try again.',
				returns: 'No result set on success, or error number and message on failure.',
				notes: ['Cursor template could not infer the required ID/Name/update columns from the current table metadata.'],
			};
		}
		return {
			body: [
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				`DECLARE @${keyCol.name} ${formatSqlType(keyCol)}, @${nameCol.name} ${formatSqlType(nameCol)};`,
				'',
				'BEGIN TRY',
				'    DECLARE cur CURSOR LOCAL FAST_FORWARD FOR',
				`        SELECT ${bracket(keyCol.name)}, ${bracket(nameCol.name)} FROM ${buildQualifiedTableName(table.name)};`,
				'',
				'    OPEN cur;',
				`    FETCH NEXT FROM cur INTO @${keyCol.name}, @${nameCol.name};`,
				'',
				'    WHILE @@FETCH_STATUS = 0',
				'    BEGIN',
				`        UPDATE ${buildQualifiedTableName(table.name)}`,
				`        SET ${bracket(updateCol.name)} =`,
				'            CASE',
				`                WHEN @${nameCol.name} LIKE 'A%' THEN 'Starts with A'`,
				`                WHEN @${nameCol.name} LIKE 'B%' THEN 'Starts with B'`,
				"                ELSE 'Other'",
				'            END',
				`        WHERE ${bracket(keyCol.name)} = @${keyCol.name};`,
				'',
				`        FETCH NEXT FROM cur INTO @${keyCol.name}, @${nameCol.name};`,
				'    END',
				'',
				'    CLOSE cur;',
				'    DEALLOCATE cur;',
				'END TRY',
				'BEGIN CATCH',
				"    IF CURSOR_STATUS('local','cur') >= -1",
				'    BEGIN',
				'        CLOSE cur;',
				'        DEALLOCATE cur;',
				'    END',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'No result set on success, or error number and message on failure.',
			notes: [
				`Cursor template iterates ${keyCol.name}/${nameCol.name} and updates ${updateCol.name} with CASE logic.`,
				'Review the cursor query, CASE branches, and target update column before execution.',
			],
		};
	}

	function buildReportBody(table: BackendSchemaObject, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		const reportCols = cols.length > 0 ? cols : table.columns;
		const reportDateCol = inferReportColumn(reportCols);
		const reportNameCol = inferStringFilterColumn(reportCols);
		const orderCol = reportDateCol ?? reportCols[0] ?? null;
		if (reportCols.length === 0) {
			return {
				body: '-- Select a table with at least one column to build a report procedure.',
				returns: 'Result set on success, or error number and message on failure.',
				notes: ['No columns available for report generation.'],
			};
		}
		const whereParts: string[] = [];
		if (reportNameCol) {
			whereParts.push(`(@NameFilter IS NULL OR t.${bracket(reportNameCol.name)} LIKE '%' + @NameFilter + '%')`);
		}
		if (reportDateCol && /date|time/i.test(reportDateCol.data_type)) {
			whereParts.push(`(@StartDate IS NULL OR t.${bracket(reportDateCol.name)} >= @StartDate)`);
			whereParts.push(`(@EndDate IS NULL OR t.${bracket(reportDateCol.name)} <= @EndDate)`);
		}
		return {
			body: [
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				'BEGIN TRY',
				'SELECT',
				...reportCols.map((col, index) => `${index === 0 ? '    ' : '    ,'}t.${bracket(col.name)}`),
				`FROM ${buildQualifiedTableName(table.name)} AS t`,
				...(whereParts.length > 0
					? [
						`WHERE ${whereParts[0]}`,
						...whereParts.slice(1).map((part) => `  AND ${part}`),
					]
					: []),
				...(orderCol ? [`ORDER BY t.${bracket(orderCol.name)} DESC;`] : [';']),
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'Result set on success, or error number and message on failure.',
			notes: [
				reportNameCol ? `Report uses ${reportNameCol.name} for @NameFilter.` : 'No text column found for @NameFilter; the parameter remains optional and unused.',
				reportDateCol && /date|time/i.test(reportDateCol.data_type)
					? `Report uses ${reportDateCol.name} for @StartDate/@EndDate filtering.`
					: 'No date column found for @StartDate/@EndDate; those parameters remain optional and unused.',
			],
		};
	}

	// 🔍 SEARCH: "maintenance body errorlog comments" | "admin rebuild errorlog help" - inline SQL guidance before optional ErrorLog insert
	// CRITICAL for next agent:
	// 1) The maintenance template must explain inside the generated SQL what dbo.ErrorLog is before checking whether it exists.
	// 2) Keep the help text short and actionable: mention creating dbo.ErrorLog once from the Create ErrorLog Table template.
	// 3) Do-not-break rule: these comments are informational only and must stay above the IF EXISTS guard without changing runtime behavior.
	function buildMaintenanceBody(table: BackendSchemaObject): { body: string; returns: string; notes: string[] } {
		return {
			body: [
				'SET @RowsAffected = 0;',
				'SET @ErrorNumber = 0;',
				"SET @ErrorMessage = N'';",
				'',
				'BEGIN TRY',
				`ALTER INDEX ALL ON ${buildQualifiedTableName(table.name)} REBUILD;`,
				'',
				'SET @RowsAffected = 1;',
				'SELECT @RowsAffected AS RowsAffected;',
				'END TRY',
				'BEGIN CATCH',
				'    SET @ErrorNumber = ERROR_NUMBER();',
				'    SET @ErrorMessage = ERROR_MESSAGE();',
				'',
				...buildSharedAdminMaintenanceErrorLogCatchLines('    '),
				'    SELECT @ErrorNumber AS ErrorNumber, @ErrorMessage AS ErrorMessage;',
				'    RETURN;',
				'END CATCH',
			].join('\n'),
			returns: 'Number of objects affected on success, or error number and message on failure.',
			notes: ['Admin maintenance uses ALTER INDEX ALL ... REBUILD as the default example for the selected table.', 'If dbo.ErrorLog exists, the CATCH block also writes the error details there before returning output params.'],
		};
	}

	function buildTemplateBody(nextTemplateId: SpTemplateId, table: BackendSchemaObject | null, cols: BackendSchemaColumn[]): { body: string; returns: string; notes: string[] } {
		if (nextTemplateId === 'create-errorlog-table') return buildErrorLogTableBody();
		if (!table) {
			return {
				body: '-- Select a table in div3 to generate procedure SQL.',
				returns: 'n/a',
				notes: ['Pick a table from the dropdown to enable template generation.'],
			};
		}
		if (nextTemplateId === 'read-data') return buildReadBody(table, cols);
		if (nextTemplateId === 'insert-record') return buildInsertBody(table, cols);
		if (nextTemplateId === 'update-record') return buildUpdateBody(table, cols);
		if (nextTemplateId === 'delete-record') return buildDeleteBody(table);
		if (nextTemplateId === 'upsert-merge') return buildMergeBody(table, cols);
		if (nextTemplateId === 'commit-rollback') return buildTransactionBody(table, cols);
		if (nextTemplateId === 'batch-processing') return buildBatchBody(table, cols);
		if (nextTemplateId === 'logging-audit') return buildAuditBody(table);
		if (nextTemplateId === 'validation-check') return buildValidationBody(table);
		if (nextTemplateId === 'cursor-iteration') return buildCursorBody(table, cols);
		if (nextTemplateId === 'report-procedure') return buildReportBody(table, cols);
		if (nextTemplateId === 'admin-maintenance') return buildMaintenanceBody(table);
		return {
			body: '-- procedure body here',
			returns: 'n/a',
			notes: ['Empty procedure keeps only the wrapper so you can write the body manually.'],
		};
	}

	// 🔍 SEARCH: "build full sql errorlog direct" | "create-errorlog no wrapper" - emit direct dbo.ErrorLog script instead of table-bound procedure wrapper
	// CRITICAL for next agent:
	// 1) Create ErrorLog is the only template here that emits direct table-creation SQL instead of CREATE PROCEDURE wrapping.
	// 2) Its header/object label must stay dbo.ErrorLog even when the panel was opened from a specific table like Role.
	// 3) Do-not-break rule: keep USE/GO framing intact so the script still runs in the selected MSSQL database.
	function buildFullProcedureSql(): string {
		const procedureSchema = procedureNameParts.schema.trim() || 'dbo';
		const procedureName = procedureNameParts.name.trim() || 'usp_name';
		const isCreateErrorLogTemplate = templateId === 'create-errorlog-table';
		const headerObjectName = isCreateErrorLogTemplate ? ERRORLOG_TEMPLATE_OBJECT_NAME : `${procedureSchema}.${procedureName}`;
		const effectivePurpose = purpose.trim() || getSpTemplatePurpose(templateId);
		const purposeBlock = isCreateErrorLogTemplate
			? ERRORLOG_WHY_COMMENT_LINES.join('\n')
			: `Purpose: ${effectivePurpose}`;
		const header = [
			`/* Procedure: ${headerObjectName}  Script Date: ${formatDateStamp()}`,
			purposeBlock,
			`Author: ${author.trim()}`,
			'Modify Date: 2030-00-00  12:00:00',
			`Tags: ${tags.trim() || 'n/a'}`,
			`Returns: ${generatedReturns || 'n/a'}`,
			'*/',
		].join('\r\n');
		const databaseName = effectiveDatabaseContext;
		if (isCreateErrorLogTemplate) {
			return [
				header,
				`USE ${bracket(databaseName)}`,
				'GO',
				generatedBody,
				'GO',
			].join('\r\n');
		}
		return [
			header,
			`USE ${bracket(databaseName)}`,
			'GO',
			'SET ANSI_NULLS ON',
			'GO',
			'SET QUOTED_IDENTIFIER ON',
			'GO',
			`DROP PROCEDURE IF EXISTS ${procedureSchema}.${procedureName};`,
			'GO',
			`CREATE PROCEDURE ${procedureSchema}.${procedureName}`,
			formatParameterBlock(parameterRows),
			'AS',
			'BEGIN',
			'    SET NOCOUNT ON;',
			generatedBody.split(/\r?\n/).map((line) => line ? `    ${line}` : '').join('\r\n'),
			'END;',
			'GO',
		].join('\r\n');
	}

	function rebuildGeneratedSql(): void {
		// 🔍 SEARCH: "preserve loaded SP definition" — skip template rebuild when editing an existing SP loaded from DB
		if (existingSpMode) return;
		if (!templateId) {
			generatedBody = '-- procedure body here';
			generatedReturns = 'n/a';
			generationNotes = ['Pick a template from div3 to generate the procedure body.'];
			sql = buildFullProcedureSql();
			return;
		}
		const built = buildTemplateBody(templateId, currentTable, selectedOrAllColumns);
		generatedBody = built.body;
		generatedReturns = built.returns;
		generationNotes = built.notes;
		sql = buildFullProcedureSql();
	}

	let notesPreviewSql = $derived.by(() => parseGatePassed ? buildPretestPreviewSql() : generatedBody);

	async function ensureMssqlDatabaseContext(): Promise<void> {
		const dbName = effectiveDatabaseContext.trim();
		if (conn?.driver !== 'mssql' || !dbName || dbName === 'dbname') return;
		await safeInvoke<string | null>('mssql_use_database', { connectionId: dbId, database: dbName }, () => null);
	}

	// 🔍 SEARCH: "loadExistingSpDefinition" — fetches SP text from sys.sql_modules when opened from DB tree
	// CRITICAL for next agent: called on mount when objectName is set and initialTemplateId is empty (existing SP mode).
	// Sets existingSpMode=true to block rebuildGeneratedSql() from overwriting the loaded definition.
	async function loadExistingSpDefinition(): Promise<void> {
		openedFromRelatedList = false;
		existingSpLoading = true;
		await ensureMssqlDatabaseContext();
		const safeName = objectName.replace(/'/g, "''");
		const safeSchema = (objectSqlSchema || 'dbo').replace(/'/g, "''");
		const raw = await safeInvoke<{ columns: string[]; rows: Record<string, unknown>[]; row_count: number; duration_ms: number } | null>(
			'db_query',
			{
				connectionId: dbId,
				sql: `SELECT sm.definition AS definition FROM sys.procedures AS sp INNER JOIN sys.schemas AS sc ON sc.schema_id = sp.schema_id INNER JOIN sys.sql_modules AS sm ON sm.object_id = sp.object_id WHERE sc.name = '${safeSchema}' AND sp.name = '${safeName}';`,
			},
			() => null,
		);
		existingSpLoading = false;
		const definition = String(raw?.rows?.[0]?.definition ?? '').trim().replace(/\r\n/g, '\n').replace(/\r/g, '\n');
		//llog('WorkspaceSpPanel', 'LOAD_EXISTING_SP', `proc=${safeSchema}.${safeName}`, `found=${!!definition}|chars=${definition.length}`);
		if (definition) {
			sql = definition.replace(/CREATE\s+PROCEDURE\b/i, 'CREATE OR ALTER PROCEDURE');
			existingSpMode = true;
		} else {
			errorMsg = `Definition not found for ${objectSqlSchema || 'dbo'}.${objectName}.`;
		}
	}

	// 🔍 SEARCH: "loadSpDefinitionByName" — loads SP definition by explicit schema+name (used by related-SPs picker)
	async function loadSpDefinitionByName(schema: string, procName: string, options?: { fromRelatedList?: boolean }): Promise<void> {
		const fromRelatedList = options?.fromRelatedList ?? false;
		existingSpLoading = true;
		await ensureMssqlDatabaseContext();
		const safeName = procName.replace(/'/g, "''");
		const safeSchema = (schema || 'dbo').replace(/'/g, "''");
		const raw = await safeInvoke<{ columns: string[]; rows: Record<string, unknown>[]; row_count: number; duration_ms: number } | null>(
			'db_query',
			{
				connectionId: dbId,
				sql: `SELECT sm.definition AS definition FROM sys.procedures AS sp INNER JOIN sys.schemas AS sc ON sc.schema_id = sp.schema_id INNER JOIN sys.sql_modules AS sm ON sm.object_id = sp.object_id WHERE sc.name = '${safeSchema}' AND sp.name = '${safeName}';`,
			},
			() => null,
		);
		existingSpLoading = false;
		const definition = String(raw?.rows?.[0]?.definition ?? '').trim().replace(/\r\n/g, '\n').replace(/\r/g, '\n');
		if (definition) {
			sql = definition.replace(/CREATE\s+PROCEDURE\b/i, 'CREATE OR ALTER PROCEDURE');
			existingSpMode = true;
			openedFromRelatedList = fromRelatedList;
			procedureNameInput = `${schema}.${procName}`;
		} else {
			openedFromRelatedList = false;
			errorMsg = `Definition not found for ${schema}.${procName}.`;
		}
	}

	// 🔍 SEARCH: "returnToRelatedSpList" | "restore picker mode"
	// CRITICAL for next agent:
	// 1) Returning to list is local to the table-context SP panel; it must not create/close workspace tabs.
	// 2) Reset status/parse state so the side panel stops describing the previously loaded stored procedure.
	// 3) Rebuild the generator draft after leaving existingSpMode so Add New SP returns to a clean table-context starter state.
	function returnToRelatedSpList(): void {
		if (!showBackToRelatedList) return;
		openedFromRelatedList = false;
		existingSpMode = false;
		existingSpLoading = false;
		errorMsg = null;
		procedureNameInput = objectName ? `dbo.usp_${objectName}` : 'dbo.usp_name';
		lastParseSnapshotKey = '';
		spParseIndicator = 'idle';
		spStructureChecks = [];
		parseGatePassed = false;
		preTestGatePassed = false;
		createGatePassed = false;
		spExecutionFlow = [];
		preTestErrorExpanded = new Set();
		parseErrorLine = null;
		spActionStatus = 'idle';
		spActionMessage = 'Stage flow: SP Parse → SP PreTest → Create SP.';
		spActionDetail = null;
		rebuildGeneratedSql();
	}

	// 🔍 SEARCH: "loadRelatedSps" — finds SPs referencing the current table via sys.dm_sql_referencing_entities
	// CRITICAL for next agent:
	// - Uses sys.dm_sql_referencing_entities (NOT sp_depends or sys.sql_expression_dependencies).
	//   sys.dm_sql_referencing_entities returns objects that reference a specified entity — always current, not stale.
	// - DML flags come from sys.sql_modules LIKE scan (best-effort; no parser).
	// - 0 results → stay in template mode; 1 result → auto-open it; >1 → show picker grid.
	async function loadRelatedSps(): Promise<void> {
		if (!objectName || existingSp) return;
		relatedSpsLoading = true;
		await ensureMssqlDatabaseContext();
		const safeName = objectName.replace(/'/g, "''");
		const safeSchema = (objectSqlSchema || 'dbo').replace(/'/g, "''");
		const raw = await safeInvoke<{ columns: string[]; rows: Record<string, unknown>[]; row_count: number; duration_ms: number } | null>(
			'db_query',
			{
				connectionId: dbId,
				// sys.dm_sql_referencing_entities — opposite direction to sys.dm_sql_referenced_entities:
				// returns every object that has a dependency ON the given entity (table → SPs/views/functions/triggers).
				// Filter to type='P' (stored procedures) via JOIN to sys.procedures.
				sql: `SELECT r.referencing_schema_name AS schema_name, r.referencing_entity_name AS procedure_name, CONVERT(varchar(20), p.modify_date, 120) AS modify_date, CASE WHEN m.definition LIKE '%INSERT%${safeName}%' THEN 1 ELSE 0 END AS may_insert, CASE WHEN m.definition LIKE '%UPDATE%${safeName}%' THEN 1 ELSE 0 END AS may_update, CASE WHEN m.definition LIKE '%DELETE%${safeName}%' THEN 1 ELSE 0 END AS may_delete, CASE WHEN (m.definition LIKE '%FROM%${safeName}%' OR m.definition LIKE '%JOIN%${safeName}%') THEN 1 ELSE 0 END AS may_select FROM sys.dm_sql_referencing_entities(N'${safeSchema}.${safeName}', N'OBJECT') AS r JOIN sys.procedures p ON p.name = r.referencing_entity_name AND SCHEMA_NAME(p.schema_id) = r.referencing_schema_name JOIN sys.sql_modules m ON m.object_id = p.object_id ORDER BY r.referencing_schema_name, r.referencing_entity_name;`,
			},
			() => null,
		);
		relatedSpsLoading = false;
		relatedSpsLoaded = true;
		relatedSps = (raw?.rows ?? []).map((r) => ({
			schemaName: String(r['schema_name'] ?? ''),
			procedureName: String(r['procedure_name'] ?? ''),
			modifyDate: String(r['modify_date'] ?? ''),
			maySelect: Number(r['may_select']) === 1,
			mayInsert: Number(r['may_insert']) === 1,
			mayUpdate: Number(r['may_update']) === 1,
			mayDelete: Number(r['may_delete']) === 1,
		}));
		if (relatedSps.length === 1) {
			// Auto-open the single related SP
			await loadSpDefinitionByName(relatedSps[0].schemaName, relatedSps[0].procedureName);
		}
	}

	async function dropRelatedSp(schema: string, procName: string): Promise<void> {
		const safe = (s: string) => s.replace(/'/g, "''");
		await safeInvoke<unknown>('db_query', {
			connectionId: dbId,
			sql: `DROP PROCEDURE [${safe(schema)}].[${safe(procName)}];`,
		}, () => null);
		relatedSps = relatedSps.filter((r) => !(r.schemaName === schema && r.procedureName === procName));
	}

	async function loadSchema(): Promise<void> {
		if (!dbId) return;
		loading = true;
		errorMsg = null;
		await ensureMssqlDatabaseContext();
		const schema = await safeInvoke<BackendSchemaObject[] | null>('db_schema', { connectionId: dbId }, () => null);
		if (!schema) {
			loading = false;
			errorMsg = 'Failed to load table metadata for the SP generator.';
			return;
		}
		const next = new Map<string, BackendSchemaObject>();
		for (const obj of schema) {
			if (obj.kind === 'table') next.set(obj.name, obj);
		}
		tableMap = next;
		if ((!rightTableName || !next.has(rightTableName)) && next.size > 0) {
			rightTableName = next.has(objectName) ? objectName : [...next.keys()][0] ?? '';
		}
		loading = false;
	}

	function syncSelectedColumnsForTable(table: BackendSchemaObject | null): void {
		if (!table) {
			selectedColumnNames = new Set();
			return;
		}
		selectedColumnNames = new Set(table.columns.map((col) => col.name));
		if (templateId === 'create-errorlog-table') return;
		const currentFullName = procedureNameInput.trim();
		if (!currentFullName || currentFullName === 'dbo.usp_name' || currentFullName === `dbo.usp_${objectName}`) {
			procedureNameInput = `dbo.usp_${table.name}`;
		}
	}

	function addManualParam(): void {
		parameterRows = [...parameterRows, makeParamRow(`@Manual${parameterRows.length + 1}`, 'NVARCHAR(50)', 'manual')];
	}

	function updateManualParam(id: string, patch: Partial<SpParamRow>): void {
		parameterRows = parameterRows.map((row) => row.id === id ? { ...row, ...patch } : row);
	}

	function removeManualParam(id: string): void {
		parameterRows = parameterRows.filter((row) => row.id !== id);
	}

	function syncAutoParameters(): void {
		if (!templateId) {
			const manualRows = parameterRows.filter((row) => row.source !== 'auto');
			if (!sameParamRows(parameterRows, manualRows)) {
				parameterRows = manualRows;
			}
			return;
		}
		const generatedRows = autoParameterOptions.filter((row) => !disabledAutoParamKeys.has(row.autoKey || buildAutoParamKey(row.name, row.type)));
		const existingAutoRows = new Map(parameterRows.filter((row) => row.source === 'auto').map((row) => [row.autoKey || buildAutoParamKey(row.name, row.type), row]));
		const syncedAutoRows = generatedRows.map((row) => {
			const autoKey = row.autoKey || buildAutoParamKey(row.name, row.type);
			const existing = existingAutoRows.get(autoKey);
			return existing ? { ...existing, autoKey, source: 'auto' as const } : { ...row, autoKey };
		});
		const keepRows = parameterRows.filter((row) => row.source !== 'auto');
		const nextRows = [...syncedAutoRows, ...keepRows];
		if (!sameParamRows(parameterRows, nextRows)) {
			parameterRows = nextRows;
		}
	}

	function isAutoParamEnabled(autoKey: string): boolean {
		return parameterRows.some((row) => row.source === 'auto' && (row.autoKey || buildAutoParamKey(row.name, row.type)) === autoKey);
	}

	function getAutoParamRow(autoKey: string): SpParamRow | null {
		return parameterRows.find((row) => row.source === 'auto' && (row.autoKey || buildAutoParamKey(row.name, row.type)) === autoKey) ?? null;
	}

	function setAutoParamEnabled(option: SpParamRow, enabled: boolean): void {
		const autoKey = option.autoKey || buildAutoParamKey(option.name, option.type);
		if (enabled) {
			disabledAutoParamKeys = new Set([...disabledAutoParamKeys].filter((key) => key !== autoKey));
			if (!isAutoParamEnabled(autoKey)) {
				parameterRows = [...parameterRows.filter((row) => !(row.source === 'auto' && (row.autoKey || buildAutoParamKey(row.name, row.type)) === autoKey)), { ...option, autoKey, source: 'auto' }];
			}
			return;
		}
		disabledAutoParamKeys = new Set([...disabledAutoParamKeys, autoKey]);
		parameterRows = parameterRows.filter((row) => !(row.source === 'auto' && (row.autoKey || buildAutoParamKey(row.name, row.type)) === autoKey));
	}

	function updateAutoParamText(autoKey: string, value: string, fallbackType: string): void {
		const parsed = parseParamEditorValue(value, fallbackType);
		parameterRows = parameterRows.map((row) => row.source === 'auto' && (row.autoKey || buildAutoParamKey(row.name, row.type)) === autoKey
			? { ...row, ...parsed, autoKey }
			: row);
	}

	function toggleManualParamEnabled(id: string, enabled: boolean): void {
		if (enabled) return;
		removeManualParam(id);
	}

	function updateManualParamText(id: string, value: string): void {
		const row = parameterRows.find((item) => item.id === id);
		const parsed = parseParamEditorValue(value, row?.type || 'NVARCHAR(50)');
		updateManualParam(id, parsed);
	}

	function toggleColumn(name: string): void {
		const next = new Set(selectedColumnNames);
		next.has(name) ? next.delete(name) : next.add(name);
		selectedColumnNames = next;
	}

	function selectAllColumns(): void {
		selectedColumnNames = new Set(currentColumns.map((col) => col.name));
	}

	function clearAllColumns(): void {
		selectedColumnNames = new Set();
	}

	function copySql(): void {
		navigator.clipboard.writeText(sql).then(() => {
			spSqlCopied = true;
			setTimeout(() => { spSqlCopied = false; }, 1200);
		}).catch(() => {});
	}

	// 🔍 SEARCH: "copyPretestSql" | "pretest preview clipboard"
	// CRITICAL for next agent:
	// 1) Copies the currently displayed PreTest preview SQL (notesPreviewSql) to clipboard.
	// 2) Keeps the same UX pattern as the main SQL editor copy control.
	function copyPretestSql(): void {
		navigator.clipboard.writeText(notesPreviewSql).then(() => {
			pretestSqlCopied = true;
			setTimeout(() => { pretestSqlCopied = false; }, 1200);
		}).catch(() => {});
	}

	// 🔍 SEARCH: "pretest block flow" | "sp three-stage gate"
	// CRITICAL for next agent:
	// 1) Stage flow is strict: Parse must pass before PreTest, and PreTest must pass before Create SP.
	// 2) PreTest builds a lightweight execution-flow list from the current editable SQL and marks failed+skipped blocks.
	// 3) Do-not-break rule: any editor/template change resets PreTest/Create gates, forcing Parse -> PreTest rerun.
	function buildExecutionBlocksForFlow(sqlText: string): SpExecutionFlowItem[] {
		const bodyMatch = sqlText.match(/\bAS\b([\s\S]*)$/i);
		const bodySql = (bodyMatch?.[1] ?? sqlText)
			.replace(/^\s*BEGIN\s*/i, '')
			.replace(/\s*END\s*;?\s*$/i, '')
			.trim();
		const rawBlocks = bodySql
			.split(/;\s*(?:\r?\n|$)/)
			.map((line) => line.trim())
			.filter((line) => line && !/^--/.test(line));
		if (rawBlocks.length === 0) {
			return [{
				index: 1,
				label: 'Body block 1',
				sql: 'No executable body statements detected.',
				status: 'executed',
				errorCode: null,
				errorText: null,
			}];
		}
		return rawBlocks.map((stmt, idx) => ({
			index: idx + 1,
			label: `Body block ${idx + 1}`,
			sql: stmt,
			status: 'executed',
			errorCode: null,
			errorText: null,
		}));
	}

	function togglePreTestErrorExpanded(index: number): void {
		if (preTestErrorExpanded.has(index)) {
			preTestErrorExpanded = new Set([...preTestErrorExpanded].filter((item) => item !== index));
			return;
		}
		preTestErrorExpanded = new Set([...preTestErrorExpanded, index]);
	}

	function buildCreateSpSql(): string {
		if (templateId === 'create-errorlog-table') return stripGoLines(sql || generatedBody);
		return buildExecutableProcedureBatchSql();
	}

	async function parseGeneratedProcedure(): Promise<void> {
		if (spActionRunning) return;
		spActionRunning = 'parse';
		spActionStatus = 'idle';
		spActionMessage = 'SP Parse (NOEXEC) running…';
		spActionDetail = null;
		spStructureChecks = [];
		spTestResult = null;
		spExecutionFlow = [];
		preTestErrorExpanded = new Set();
		spParseIndicator = 'idle';
		parseErrorLine = null;
		parseGatePassed = false;
		preTestGatePassed = false;
		createGatePassed = false;
		//llog('WorkspaceSpPanel', 'PARSE_START', formatSpActionContext(), 'started');
		const procedureSql = extractExecutableProcedureSqlFromEditor();
		const parseResult = await invoke<SpParseNoexecResult>('sp_parse_noexec', {
			connectionId: dbId,
			procedureSql: procedureSql,
		}).catch((e: unknown) => ({
			ok: false,
			duration_ms: 0,
			error_message: String((e as { message?: string })?.message ?? e),
			error_line: null,
			error_code: null,
		}));
		spActionRunning = null;
		if (parseResult.ok) {
			const structureChecks = inspectProcedureStructure(procedureSql);
			const missingChecks = structureChecks.filter((item) => !item.ok);
			spStructureChecks = structureChecks;
			spActionDetail = null;
			lastParseSnapshotKey = buildParseSnapshotKey();
			parseGatePassed = true;
			parseErrorLine = null;
			if (missingChecks.length > 0) {
				spParseIndicator = 'warning';
				spActionStatus = 'warning';
				spActionMessage = 'SP Parse completed with warnings. Run SP PreTest next.';
				setParseLayout('warning');
				//llog('WorkspaceSpPanel', 'PARSE_WARN', formatSpActionContext(), flattenErrorMessage(missingChecks.map((item) => `${item.label}: ${item.detail}`).join(' | ')));
			} else {
				spParseIndicator = 'success';
				spActionStatus = 'success';
				spActionMessage = `✅ Parse OK (${parseResult.duration_ms}ms). Run SP PreTest to validate execution flow.`;
				setParseLayout('success');
				//llog('WorkspaceSpPanel', 'PARSE_OK', formatSpActionContext(), 'accepted');
			}
		} else {
			spStructureChecks = [];
			lastParseSnapshotKey = buildParseSnapshotKey();
			spParseIndicator = 'error';
			spActionStatus = 'error';
			spActionMessage = '❌ Parse Failed';
			parseErrorLine = parseResult.error_line;
			spActionDetail = `${parseResult.error_code ? `Code ${parseResult.error_code} · ` : ''}${parseResult.error_line ? `Line ${parseResult.error_line} · ` : ''}${parseResult.error_message || 'Unknown SQL Server error.'}`;
			setParseLayout('error');
			parseGatePassed = false;
			preTestGatePassed = false;
			createGatePassed = false;
			//llog('WorkspaceSpPanel', 'PARSE_FAIL', formatSpActionContext(), flattenErrorMessage(parseResult.error_message || 'Unknown SQL Server error.'));
		}
	}

	async function preTestGeneratedProcedure(): Promise<void> {
		if (spActionRunning || !parseGatePassed) return;
		spActionRunning = 'pretest';
		spActionStatus = 'idle';
		spActionMessage = 'SP PreTest running with transaction rollback…';
		spActionDetail = null;
		spTestResult = null;
		const procedureSql = extractExecutableProcedureSqlFromEditor();
		const executionSql = buildExecutionPlanSql();
		spExecutionFlow = buildExecutionBlocksForFlow(procedureSql);
		preTestErrorExpanded = new Set();
		// 🔍 SEARCH: "pretest llog trace" | "pretest exec sql debug"
		//llog('WorkspaceSpPanel', 'PRETEST_START', formatSpActionContext(), 'started');
		//llog('WorkspaceSpPanel', 'PRETEST_EXEC_SQL', `chars=${executionSql.length}`, executionSql.slice(0, 300));
		//llog('WorkspaceSpPanel', 'PRETEST_PROC_SQL', `chars=${procedureSql.length}`, procedureSql.slice(0, 300));
		const flowResult = await invoke<SpPretestFlowResult>('sp_pretest_flow', {
			connectionId: dbId,
			procedureSql: procedureSql,
			executionSql: executionSql,
		}).catch((e: unknown) => {
			const errStr = String((e as { message?: string })?.message ?? e);
			//llog('WorkspaceSpPanel', 'PRETEST_INVOKE_ERR', formatSpActionContext(), flattenErrorMessage(errStr));
			return {
				ok: false,
				duration_ms: 0,
				blocks: [],
				error_message: errStr,
				error_line: null,
				error_code: null,
			};
		});
		spActionRunning = null;
		spTestResult = {
			columns: [],
			rows: [],
			row_count: flowResult.blocks.length,
			duration_ms: flowResult.duration_ms,
		};
		if (flowResult.blocks.length > 0) {
			spExecutionFlow = flowResult.blocks.map((block) => ({
				index: block.block_order,
				label: `${block.block_label} · ${block.block_type}`,
				sql: block.sql_preview,
				status: block.status,
				errorCode: block.error_code != null ? String(block.error_code) : null,
				errorText: block.error_message,
			}));
			// 🔍 SEARCH: "pretest block llog trace" | "pretest block errors"
			for (const block of flowResult.blocks) {
				llog('WorkspaceSpPanel', 'PRETEST_BLOCK', `order=${block.block_order}|type=${block.block_type}|label=${block.block_label}|status=${block.status}`, block.error_message ? `err=${block.error_code}|msg=${flattenErrorMessage(block.error_message)}` : 'ok');
			}
		}
		if (flowResult.ok) {
			preTestGatePassed = true;
			createGatePassed = false;
			spActionStatus = 'success';
			spActionMessage = `✅ PreTest OK (${flowResult.duration_ms}ms)`;
			spActionDetail = null;
			//llog('WorkspaceSpPanel', 'PRETEST_OK', formatSpActionContext(), `blocks=${flowResult.blocks.length}|ms=${flowResult.duration_ms}`);
		} else {
			const rawError = flowResult.error_message || 'Unknown SQL Server error.';
			const first50 = rawError.slice(0, 50);
			preTestGatePassed = false;
			createGatePassed = false;
			spActionStatus = 'error';
			spActionMessage = '❌ PreTest Failed';
			spActionDetail = `${flowResult.error_code ? `Code ${flowResult.error_code} · ` : ''}${flowResult.error_line ? `Line ${flowResult.error_line} · ` : ''}${first50}${rawError.length > 50 ? '…' : ''}`;
			//llog('WorkspaceSpPanel', 'PRETEST_FAIL', formatSpActionContext(), flattenErrorMessage(rawError));
		}
	}

	async function createStoredProcedure(): Promise<void> {
		if (spActionRunning || !preTestGatePassed) return;
		spActionRunning = 'create';
		spActionStatus = 'idle';
		spActionMessage = 'Creating SP in database…';
		spActionDetail = null;
		//llog('WorkspaceSpPanel', 'CREATE_SP_START', formatSpActionContext(), 'started');
		const createSql = buildCreateSpSql();
		const finalTestSql = templateId === 'create-errorlog-table'
			? null
			: buildTestExecSql(procedureNameParts.name.trim() || 'usp_name');
		const createResult = await invoke<SpCreateResult>('sp_create_procedure', {
			connectionId: dbId,
			createSql: createSql,
			finalTestSql: finalTestSql,
		}).catch((e: unknown) => ({
			created: false,
			create_duration_ms: 0,
			create_error: String((e as { message?: string })?.message ?? e),
			server_test_ran: false,
			server_test_ok: false,
			server_test_duration_ms: null,
			server_test_error: null,
		}));
		spActionRunning = null;
		spTestResult = {
			columns: [],
			rows: [],
			row_count: createResult.created ? 1 : 0,
			duration_ms: createResult.create_duration_ms,
		};
		if (createResult.created) {
			createGatePassed = true;
			const procFullName = `${procedureNameParts.schema.trim() || 'dbo'}.${procedureNameParts.name.trim() || 'usp_name'}`;
			if (createResult.server_test_ran && createResult.server_test_ok) {
				spActionStatus = 'success';
				spActionMessage = `✅ Stored procedure ${procFullName} was created successfully.`;
				spActionDetail = `${createResult.create_duration_ms} ms${createResult.server_test_duration_ms != null ? ` · Server: ${createResult.server_test_duration_ms} ms` : ''}`;
			} else if (createResult.server_test_ran && !createResult.server_test_ok) {
				spActionStatus = 'warning';
				spActionMessage = `✅ Stored procedure ${procFullName} was created successfully. · ⚠ Server Test Failed`;
				spActionDetail = createResult.server_test_error || 'Server test failed after create.';
			} else {
				spActionStatus = 'success';
				spActionMessage = `✅ Stored procedure ${procFullName} was created successfully.`;
				spActionDetail = `${createResult.create_duration_ms} ms`;
			}
			//llog('WorkspaceSpPanel', 'CREATE_SP_OK', formatSpActionContext(), `create_ms=${createResult.create_duration_ms}|server_test=${createResult.server_test_ran ? (createResult.server_test_ok ? 'ok' : 'fail') : 'skip'}`);
		} else {
			createGatePassed = false;
			spActionStatus = 'error';
			spActionMessage = '❌ Create Failed';
			spActionDetail = createResult.create_error || 'Unknown SQL Server error.';
			//llog('WorkspaceSpPanel', 'CREATE_SP_FAIL', formatSpActionContext(), flattenErrorMessage(createResult.create_error || 'Unknown SQL Server error.'));
		}
	}

	function syncHighlightScroll(): void {
		if (!textareaEl || !highlightEl) return;
		highlightEl.scrollTop = textareaEl.scrollTop;
		highlightEl.scrollLeft = textareaEl.scrollLeft;
		textareaScrollTop = textareaEl.scrollTop;
	}

	function onVDividerDown(e: PointerEvent): void {
		e.preventDefault();
		vDragging = true;
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
	}

	function onHDividerDown(e: PointerEvent): void {
		e.preventDefault();
		hDragging = true;
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
	}

	function onContainerMove(e: PointerEvent): void {
		if (vDragging && leftPanelEl) {
			const rect = leftPanelEl.getBoundingClientRect();
			const pct = ((e.clientY - rect.top) / rect.height) * 100;
			editorPct = Math.min(95, Math.max(40, pct));
		}
		if (hDragging && containerEl) {
			const rect = containerEl.getBoundingClientRect();
			const pct = ((e.clientX - rect.left) / rect.width) * 100;
			hSplitPct = Math.min(88, Math.max(50, pct));
		}
	}

	function onContainerUp(): void {
		vDragging = false;
		hDragging = false;
	}

	$effect(() => {
		const parseSnapshotKey = buildParseSnapshotKey();
		if (!lastParseSnapshotKey || parseSnapshotKey === lastParseSnapshotKey || spActionRunning === 'parse') return;
		lastParseSnapshotKey = '';
		spParseIndicator = 'idle';
		spStructureChecks = [];
		parseGatePassed = false;
		preTestGatePassed = false;
		createGatePassed = false;
		spExecutionFlow = [];
		preTestErrorExpanded = new Set();
		parseErrorLine = null;
		spActionStatus = 'idle';
		spActionMessage = 'Stage flow reset. Run SP Parse → SP PreTest again.';
		spActionDetail = null;
		if (!spActionDetail) setParseLayout('idle');
	});

	onMount(() => {
		if (get(panelLayout).p4Open) toggleP4();
		void loadSchema();
		// 🔍 SEARCH: "open existing SP on mount" — load definition when opened from DB tree (no initialTemplateId = not a new-from-table open)
		if (existingSp && objectName) {
			void loadExistingSpDefinition();
		} else if (!existingSp && objectName) {
			// Table-context SP tab: find related SPs that reference this table
			void loadRelatedSps();
		}
	});

	// 🔍 SEARCH: "seed initial template state" | "seed initial procedure name"
	// CRITICAL for next agent:
	// 1) Seed prop-driven defaults inside effects, not directly in $state(...), to avoid Svelte state_referenced_locally warnings.
	// 2) These one-time seeds only apply to a fresh tab open; later user edits must win.
	// 3) Do-not-break rule: repeated same-tab remounts still rely on the keyed parent tab wrapper, not local resets here.
	$effect(() => {
		if (!initialTemplateSeeded) {
			const seededTemplateId = SP_TEMPLATE_OPTIONS.some((option) => option.id === initialTemplateId)
				? initialTemplateId as SpTemplateId
				: 'empty-procedure';
			templateId = seededTemplateId;
			initialTemplateSeeded = true;
		}
		if (!initialProcedureSeeded) {
			if (existingSp && objectName) {
				// Existing SP opened from tree: use qualified name directly (objectName already has the usp_ prefix)
				procedureNameInput = `${objectSqlSchema.trim() || 'dbo'}.${objectName}`;
			} else {
				procedureNameInput = objectName ? `dbo.usp_${objectName}` : 'dbo.usp_name';
			}
			initialProcedureSeeded = true;
		}
	});

	$effect(() => {
		if (templateId === 'create-errorlog-table' && procedureNameInput !== ERRORLOG_TEMPLATE_OBJECT_NAME) {
			procedureNameInput = ERRORLOG_TEMPLATE_OBJECT_NAME;
		}
	});

	$effect(() => {
		sql;
		queueMicrotask(() => syncHighlightScroll());
	});

	let lastSyncedTable = '';
	$effect(() => {
		const table = currentTable;
		const tableName = table?.name ?? '';
		if (tableName && tableName !== lastSyncedTable) {
			lastSyncedTable = tableName;
			syncSelectedColumnsForTable(table);
		}
	});

	$effect(() => {
		const autoKey = `${templateId}|${rightTableName}|${[...selectedColumnNames].sort().join('|')}`;
		if (!templateId) {
			const emptyDisabledKeys = new Set<string>();
			const manualRows = parameterRows.filter((row) => row.source !== 'auto');
			if (!sameStringSet(disabledAutoParamKeys, emptyDisabledKeys)) {
				disabledAutoParamKeys = emptyDisabledKeys;
			}
			if (!sameParamRows(parameterRows, manualRows)) {
				parameterRows = manualRows;
			}
			if (lastAutoGenerationKey) {
				lastAutoGenerationKey = '';
			}
			return;
		}
		if (lastAutoGenerationKey && autoKey !== lastAutoGenerationKey) {
			const emptyDisabledKeys = new Set<string>();
			if (!sameStringSet(disabledAutoParamKeys, emptyDisabledKeys)) {
				disabledAutoParamKeys = emptyDisabledKeys;
			}
		}
		if (autoKey === lastAutoGenerationKey) return;
		lastAutoGenerationKey = autoKey;
		syncAutoParameters();
	});

	$effect(() => {
		const tableName = rightTableName;
		const templateKey = templateId;
		const procedureKey = procedureNameInput;
		const purposeKey = purpose;
		const authorKey = author;
		const tagsKey = tags;
		const autoDisabledKey = [...disabledAutoParamKeys].sort().join('|');
		const colKey = [...selectedColumnNames].sort().join('|');
		const parameterKey = parameterRows.map((row) => `${row.id}:${row.name}:${row.type}:${row.source}:${row.autoKey ?? ''}`).join('|');
		void tableName;
		void templateKey;
		void procedureKey;
		void purposeKey;
		void authorKey;
		void tagsKey;
		void autoDisabledKey;
		void colKey;
		void parameterKey;
		rebuildGeneratedSql();
	});
</script>

<div
	class="flex h-full overflow-hidden bg-base-100"
	bind:this={containerEl}
	onpointermove={onContainerMove}
	onpointerup={onContainerUp}
	role="presentation"
>
	<div class="flex flex-col overflow-hidden shrink-0" style="width: {hSplitPct}%; min-width: 260px;" bind:this={leftPanelEl}>
		<div class="relative shrink-0 overflow-hidden" style="height: {editorPct}%">
			{#if relatedSpsLoading}
				<!-- 🔍 SEARCH: "related SPs loading spinner" -->
				<div class="flex items-center justify-center h-full gap-2 text-base-content/50 text-xs">
					<span class="loading loading-spinner loading-xs"></span>
					Checking for related stored procedures…
				</div>
			{:else if pickerMode}
				<!-- 🔍 SEARCH: "related SPs picker grid" — shown when >1 SP references this table -->
				<div class="flex flex-col h-full overflow-hidden">
					<div class="flex items-center gap-2 px-3 py-2 border-b border-base-300 bg-base-200 shrink-0">
						<svg class="w-3.5 h-3.5 opacity-60 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
						<span class="text-xs font-medium">Related stored procedures for <span class="font-mono text-primary">{objectSqlSchema || 'dbo'}.{objectName}</span></span>
					</div>
					<div class="flex-1 overflow-y-auto">
						<table class="table table-xs w-full">
							<thead class="sticky top-0 bg-base-200 z-[1]">
								<tr>
									<th class="text-xs font-medium py-1.5">Procedure</th>
									<th class="text-xs font-medium py-1.5">Usage</th>
									<th class="text-xs font-medium py-1.5">Modified</th>
									<th class="w-6"></th>
								</tr>
							</thead>
							<tbody>
								{#each relatedSps as sp (sp.schemaName + '.' + sp.procedureName)}
									<tr
										class="group/sprow cursor-pointer hover:bg-base-200"
										onclick={() => loadSpDefinitionByName(sp.schemaName, sp.procedureName, { fromRelatedList: true })}
										role="button"
										tabindex="0"
										onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') void loadSpDefinitionByName(sp.schemaName, sp.procedureName, { fromRelatedList: true }); }}
									>
										<td class="text-xs font-mono py-1.5">
											<span class="opacity-50">{sp.schemaName}.</span><span class="font-semibold">{sp.procedureName}</span>
										</td>
										<td class="py-1.5">
											<div class="flex items-center gap-0.5">
												{#if sp.maySelect}<span class="badge badge-xs badge-ghost opacity-70" title="SELECT">S</span>{/if}
												{#if sp.mayInsert}<span class="badge badge-xs badge-success opacity-70" title="INSERT">I</span>{/if}
												{#if sp.mayUpdate}<span class="badge badge-xs badge-warning opacity-70" title="UPDATE">U</span>{/if}
												{#if sp.mayDelete}<span class="badge badge-xs badge-error opacity-70" title="DELETE">D</span>{/if}
											</div>
										</td>
										<td class="text-xs opacity-50 py-1.5 tabular-nums">{sp.modifyDate.slice(0, 10)}</td>
										<td class="py-1.5">
											<!-- svelte-ignore a11y_click_events_have_key_events -->
											<!-- svelte-ignore a11y_no_static_element_interactions -->
											<div
												class="opacity-0 group-hover/sprow:opacity-100 transition-opacity"
												onclick={(e) => { e.stopPropagation(); void dropRelatedSp(sp.schemaName, sp.procedureName); }}
												title="Drop procedure"
												role="button"
												tabindex="-1"
											>
												<svg class="w-3 h-3 text-error hover:text-error/80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
											</div>
										</td>
									</tr>
								{/each}
								<!-- + Add New SP row -->
								<tr>
									<td colspan="4" class="py-1">
										<button
											class="btn btn-ghost btn-xs gap-1 text-xs w-full justify-start opacity-60 hover:opacity-100"
											onclick={() => { relatedSpsLoaded = false; relatedSps = []; }}
											title="Create a new stored procedure for this table"
										>
											<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
											Add New SP
										</button>
									</td>
								</tr>
							</tbody>
						</table>
					</div>
				</div>
			{:else}
				{#if parseErrorLine}
				<div
					class="absolute left-0 right-0 z-[1] pointer-events-none bg-error/15 border-l-2 border-error"
					style={`top: ${Math.max(0, ((parseErrorLine - 1) * 24) - textareaScrollTop)}px; height: 24px;`}
				></div>
				{/if}
			<div class="absolute top-2 z-10 flex items-center gap-1" style="right: 20px;">
				{#if showBackToRelatedList}
					<button
						class="btn btn-ghost btn-xs p-0 opacity-40 hover:opacity-100"
						style="width:24px;height:24px;min-height:unset;"
						title="Back to list"
						aria-label="Back to list"
						onclick={returnToRelatedSpList}
					><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg></button>
				{/if}
				<button
					class="btn btn-ghost btn-xs p-0 opacity-40 hover:opacity-100"
					style="width:24px;height:24px;min-height:unset;"
					title={spSqlCopied ? 'Copied!' : 'Copy SQL'}
					aria-label={spSqlCopied ? 'SQL copied' : 'Copy SQL'}
					onclick={copySql}
				>{#if spSqlCopied}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>{:else}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>{/if}</button>
			</div>
			<pre
				bind:this={highlightEl}
				class="absolute inset-0 overflow-auto pointer-events-none bg-base-100 font-mono text-sm p-3 leading-6 whitespace-pre-wrap break-words"
				aria-hidden="true"
			><code>{@html highlightedSqlHtml}</code></pre>
			<textarea
				bind:this={textareaEl}
				bind:value={sql}
				onscroll={syncHighlightScroll}
				class="absolute inset-0 w-full h-full resize-none bg-transparent text-transparent caret-base-content selection:bg-primary/25 font-mono text-sm p-3 border-0 focus:outline-none leading-6"
				style="-webkit-text-fill-color: transparent;"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				aria-label="Stored procedure template editor"
			></textarea>
			{/if}
		</div>

		<div
			class="h-1.5 shrink-0 bg-base-300 hover:bg-primary/30 cursor-row-resize select-none flex items-center justify-center"
			onpointerdown={onVDividerDown}
			role="separator"
			aria-orientation="horizontal"
			aria-label="Resize SP editor and notes"
			title="Drag to resize"
		>
			<div class="w-8 h-0.5 rounded-full bg-base-content/20"></div>
		</div>

		<div class="flex-1 overflow-hidden border-t border-base-300 bg-base-200/40">
			<div class="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-base-300 bg-base-200 shrink-0">
				<button class="btn btn-ghost btn-xs" onclick={parseGeneratedProcedure} disabled={!!spActionRunning}>
					{#if spActionRunning === 'parse'}
						SP Parsing…
					{:else}
						SP Parse{#if parseButtonIcon(spParseIndicator)} <span class={spParseIndicator === 'success' ? 'text-success' : spParseIndicator === 'warning' ? 'text-warning' : spParseIndicator === 'error' ? 'text-error' : ''}>{parseButtonIcon(spParseIndicator)}</span>{/if}
					{/if}
				</button>
				<button class="btn btn-ghost btn-xs" onclick={preTestGeneratedProcedure} disabled={!!spActionRunning || !parseGatePassed}>
					{spActionRunning === 'pretest' ? 'SP PreTesting…' : 'SP PreTest'}
				</button>
				<button class="btn btn-primary btn-xs" onclick={createStoredProcedure} disabled={!!spActionRunning || !preTestGatePassed}>
					{spActionRunning === 'create' ? 'Creating SP…' : 'Create SP'}
				</button>
				<div class="ml-auto"></div>
				<button
					class="btn btn-ghost btn-xs p-0 opacity-60 hover:opacity-100"
					style="width:24px;height:24px;min-height:unset;"
					title={div2Expanded ? 'Toggle Panel (collapse)' : 'Toggle Panel (expand)'}
					aria-label={div2Expanded ? 'Collapse panel' : 'Expand panel'}
					onclick={toggleDiv2Expand}
				>{#if div2Expanded}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>{:else}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="18 15 12 9 6 15"/></svg>{/if}</button>
				<button
					class="btn btn-ghost btn-xs p-0 opacity-60 hover:opacity-100"
					style="width:24px;height:24px;min-height:unset;"
					title="Back to list"
					aria-label="Back to list"
					onclick={returnToRelatedSpList}
					hidden={!showBackToRelatedList}
				><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg></button>
				<button
					class="btn btn-ghost btn-xs p-0 opacity-60 hover:opacity-100"
					style="width:24px;height:24px;min-height:unset;"
					title={spSqlCopied ? 'Copied!' : 'Copy SQL'}
					aria-label={spSqlCopied ? 'SQL copied' : 'Copy SQL'}
					onclick={copySql}
				>{#if spSqlCopied}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>{:else}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>{/if}</button>
			</div>
			<div class="h-full overflow-auto p-3 text-xs space-y-3">
				{#if loading}
					<div class="flex items-center gap-2 opacity-70">
						<span class="loading loading-spinner loading-xs"></span>
						<span>Loading tables…</span>
					</div>
				{:else}
					{#if errorMsg}
						<div class="alert alert-error py-2 text-xs">{errorMsg}</div>
					{/if}
					<div class="rounded border border-base-300 bg-base-100 p-3 space-y-2">
						<div class="flex flex-wrap items-center gap-2">
							<div class="font-semibold opacity-70">{spActionStatus === 'warning' ? `Parsed with ${spStructureChecks.filter((item) => !item.ok).length} warning${spStructureChecks.filter((item) => !item.ok).length === 1 ? '' : 's'}.` : 'SP test status'}</div>
							{#if spActionStatus !== 'warning'}
								<span class={`badge badge-xs ${spActionStatus === 'success' ? 'badge-success' : spActionStatus === 'error' ? 'badge-error' : 'badge-ghost'}`}>{spActionRunning ? 'running' : spActionStatus}</span>
							{/if}
							<span class={`badge badge-xs ${preTestGatePassed ? 'badge-success' : spActionStatus === 'error' && spActionMessage.includes('PreTest') ? 'badge-error' : 'badge-ghost'}`}>
								{preTestGatePassed ? '✅ PreTest OK' : spActionStatus === 'error' && spActionMessage.includes('PreTest') ? '❌ PreTest Failed' : 'PreTest pending'}
							</span>
							{#if spTestResult}
								<span class="badge badge-ghost badge-xs">rows {spTestResult.row_count}</span>
								<span class="badge badge-ghost badge-xs">cols {spTestResult.columns.length}</span>
								<span class="badge badge-ghost badge-xs">{spTestResult.duration_ms}ms</span>
							{/if}
						</div>
						{#if spActionMessage}
							<div class="opacity-70">{spActionMessage}</div>
						{/if}
						{#if spActionDetail}
							<div class="rounded border border-error/30 bg-error/10 px-2 py-1.5 font-mono text-[11px] leading-5 whitespace-pre-wrap break-words">{spActionDetail}</div>
						{/if}
						{#if spParseIndicator === 'warning' && spStructureChecks.length > 0}
							<div class="rounded border border-warning/30 bg-warning/10 px-2 py-2 space-y-1.5 text-[11px] leading-5">
								{#each spStructureChecks as item}
									<div class="flex gap-2">
										<span class={item.ok ? 'text-success' : 'text-warning'}>{item.ok ? '✔' : '⚠'}</span>
										<div>
											<div class="font-semibold">{item.label}</div>
											<div class="opacity-80">{item.detail}</div>
										</div>
									</div>
								{/each}
							</div>
						{/if}
						{#if spExecutionFlow.length > 0}
							<div class="rounded border border-base-300 bg-base-100 p-2 space-y-2">
								<div class="font-semibold opacity-70">Execution Flow</div>
								<div class="space-y-1.5">
									{#each spExecutionFlow as flow}
										<div class={`rounded border px-2 py-1.5 ${flow.status === 'failed' ? 'border-error/40 bg-error/10' : flow.status === 'skipped' ? 'border-base-300 bg-base-200/40 opacity-50' : 'border-success/30 bg-success/10'}`}>
											<div class="flex items-start gap-2">
												<span>{flow.status === 'executed' ? '✅' : flow.status === 'failed' ? '❌' : '⏭'}</span>
												<div class="flex-1 min-w-0">
													<div class="font-semibold">{flow.label}</div>
													<div class="font-mono text-[11px] opacity-80 truncate">{flow.sql}</div>
													{#if flow.status === 'failed'}
														<div class="mt-1 text-[11px]">
															{flow.errorCode ? `Code ${flow.errorCode}` : 'Code n/a'} · {(flow.errorText || '').slice(0, 50)}{(flow.errorText || '').length > 50 ? '…' : ''}
															{#if (flow.errorText || '').length > 50}
																<button class="btn btn-link btn-xs px-1 min-h-0 h-auto align-baseline" onclick={() => togglePreTestErrorExpanded(flow.index)}>{preTestErrorExpanded.has(flow.index) ? 'Less' : 'More…'}</button>
															{/if}
														</div>
														{#if preTestErrorExpanded.has(flow.index)}
															<div class="mt-1 font-mono text-[11px] whitespace-pre-wrap break-words">{flow.errorText}</div>
														{/if}
													{/if}
												</div>
											</div>
										</div>
									{/each}
								</div>
							</div>
						{/if}
					</div>
					<div class="rounded border border-base-300 bg-base-100 p-3">
						<div class="flex items-center justify-between gap-2 mb-1">
							<div class="font-semibold opacity-70">PreTest SQL preview</div>
							<button
								class="btn btn-ghost btn-xs p-0 opacity-50 hover:opacity-100"
								style="width:24px;height:24px;min-height:unset;"
								title={pretestSqlCopied ? 'Copied!' : 'Copy SP Pretest SQL'}
								aria-label={pretestSqlCopied ? 'PreTest SQL copied' : 'Copy SP Pretest SQL'}
								onclick={copyPretestSql}
							>{#if pretestSqlCopied}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>{:else}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>{/if}</button>
						</div>
						<pre class="font-mono whitespace-pre-wrap leading-5">{notesPreviewSql}</pre>
					</div>
					<div class="rounded border border-base-300 bg-base-100 p-3">
						<div class="font-semibold opacity-70 mb-1">Procedure parameters</div>
						<pre class="font-mono whitespace-pre-wrap leading-5">{formatParameterBlock(parameterRows)}</pre>
					</div>
					<div class="rounded border border-base-300 bg-base-100 p-3">
						<div class="font-semibold opacity-70 mb-1">Notes</div>
						<ul class="space-y-1 list-disc pl-4">
							{#each generationNotes as note}
								<li>{note}</li>
							{/each}
						</ul>
					</div>
				{/if}
			</div>
		</div>
	</div>

	<div
		class="w-1.5 shrink-0 bg-base-300 hover:bg-primary/30 cursor-col-resize select-none flex items-center justify-center"
		onpointerdown={onHDividerDown}
		role="separator"
		aria-orientation="vertical"
		aria-label="Resize SP panels"
		title="Drag to resize"
	>
		<div class="h-8 w-0.5 rounded-full bg-base-content/20"></div>
	</div>

	<div class="flex-1 flex flex-col overflow-hidden min-w-[220px] border-l border-base-300">
		<div class="px-3 py-2 bg-base-200 border-b border-base-300 shrink-0 space-y-2">
			{#if existingSpLoading}
				<div class="flex items-center gap-2 text-xs opacity-60 py-1">
					<span class="loading loading-spinner loading-xs"></span>
					Loading definition…
				</div>
			{:else if existingSpMode}
				<div class="flex items-center justify-between gap-1 rounded bg-info/10 border border-info/30 px-2 py-1">
					<span class="text-[11px] text-info font-medium">Loaded from database</span>
					<button
						class="btn btn-ghost btn-xs text-[10px] h-5 min-h-unset px-1"
						title="Discard loaded script and re-generate from a template"
						onclick={() => { existingSpMode = false; templateId = templateId || 'empty-procedure'; }}
					>Re-generate</button>
				</div>
			{/if}
			<label class="form-control gap-1">
				<span class="label-text text-[11px]">Template</span>
				<select class="select select-xs select-bordered font-mono" bind:value={templateId}>
					{#each SP_TEMPLATE_OPTIONS as option}
						<option value={option.id}>{option.label}</option>
					{/each}
				</select>
			</label>
			<label class="form-control gap-1">
				<span class="label-text text-[11px]">Procedure name</span>
				<input class="input input-xs input-bordered font-mono" bind:value={procedureNameInput} placeholder="dbo.usp_Company" />
			</label>
		</div>

		<div class="px-3 py-2 border-b border-base-300 shrink-0 space-y-2 bg-base-100">
			<div class="flex items-center justify-between">
				<span class="text-[11px] font-semibold uppercase tracking-wide opacity-60">Parameters</span>
				<button class="btn btn-ghost btn-xs" onclick={addManualParam}>+ Add new</button>
			</div>
			<div class="max-h-44 overflow-auto rounded border border-base-300 bg-base-200/40 p-2 space-y-2">
				{#if autoParameterOptions.length === 0 && manualParameterRows.length === 0}
					<div class="text-xs opacity-40 italic">No parameters yet.</div>
				{:else}
					{#if autoParameterOptions.length > 0}
						<div class="text-[10px] font-semibold uppercase tracking-wide opacity-50">Auto parameters</div>
						{#each autoParameterOptions as option (option.autoKey ?? option.id)}
							{@const autoKey = option.autoKey || buildAutoParamKey(option.name, option.type)}
							{@const activeRow = getAutoParamRow(autoKey)}
							<label class="flex items-center gap-2 text-xs">
								<input
									type="checkbox"
									class="checkbox checkbox-xs"
									checked={isAutoParamEnabled(autoKey)}
									onchange={(e) => setAutoParamEnabled(option, (e.currentTarget as HTMLInputElement).checked)}
								/>
								<input
									class="input input-xs input-bordered font-mono flex-1"
									value={formatParamEditorValue(activeRow ?? option)}
									oninput={(e) => updateAutoParamText(autoKey, (e.currentTarget as HTMLInputElement).value, activeRow?.type || option.type)}
									disabled={!isAutoParamEnabled(autoKey)}
								/>
							</label>
						{/each}
					{/if}
					{#if manualParameterRows.length > 0}
						<div class="text-[10px] font-semibold uppercase tracking-wide opacity-50 {autoParameterOptions.length > 0 ? 'pt-2' : ''}">Manual parameters</div>
						{#each manualParameterRows as row (row.id)}
							<label class="flex items-center gap-2 text-xs">
								<input
									type="checkbox"
									class="checkbox checkbox-xs"
									checked={true}
									onchange={(e) => toggleManualParamEnabled(row.id, (e.currentTarget as HTMLInputElement).checked)}
								/>
								<input
									class="input input-xs input-bordered font-mono flex-1"
									value={formatParamEditorValue(row)}
									oninput={(e) => updateManualParamText(row.id, (e.currentTarget as HTMLInputElement).value)}
								/>
							</label>
						{/each}
					{/if}
				{/if}
			</div>
		</div>

		<div class="px-3 py-2 border-b border-base-300 shrink-0 space-y-2 bg-base-100">
			<div class="text-[11px] font-semibold uppercase tracking-wide opacity-60">Table</div>
			<select
				class="select select-xs select-bordered w-full font-mono"
				bind:value={rightTableName}
				onchange={() => syncSelectedColumnsForTable(currentTable)}
			>
				<option value="">— table —</option>
				{#each tableNames as tableName}
					<option value={tableName}>{tableName}</option>
				{/each}
			</select>
		</div>

		<div class="flex-1 overflow-y-auto py-2 px-3 space-y-2 bg-base-100">
			<div class="flex items-center justify-between">
				<span class="text-[11px] font-semibold uppercase tracking-wide opacity-60">Columns</span>
				<div class="flex gap-1">
					<button class="btn btn-ghost btn-xs" onclick={selectAllColumns}>All</button>
					<button class="btn btn-ghost btn-xs" onclick={clearAllColumns}>None</button>
				</div>
			</div>
			{#if currentColumns.length === 0}
				<p class="text-xs opacity-30 italic pt-2">Select a table to show columns.</p>
			{:else}
				<div class="rounded border border-base-300 bg-base-200/40 overflow-hidden">
					{#each currentColumns as col}
						<label class="flex items-center gap-2 px-2 py-1 hover:bg-base-200 cursor-pointer select-none w-full text-xs">
							<input
								type="checkbox"
								class="checkbox checkbox-xs"
								checked={selectedColumnNames.has(col.name)}
								onchange={() => toggleColumn(col.name)}
							/>
							<span class="font-mono truncate flex-1">{col.name}</span>
							<span class="font-mono opacity-50 shrink-0">{col.data_type}</span>
							{#if col.is_primary}<span class="text-warning shrink-0">PK</span>{/if}
							{#if col.is_identity}<span class="opacity-50 shrink-0">ID</span>{/if}
						</label>
					{/each}
				</div>
			{/if}
		</div>
	</div>
</div>

<style>
	/* 🔍 SEARCH: "sql token colors" */
	/* CRITICAL for next agent: use direct DaisyUI CSS variables here because component <style> blocks trigger warnings for @apply. */
	:global(.sql-keyword) {
		color: oklch(var(--s));
	}

	:global(.sql-type) {
		color: oklch(var(--a));
	}

	:global(.sql-comment) {
		color: oklch(var(--su));
		font-style: italic;
	}

	:global(.sql-string) {
		color: oklch(var(--wa));
	}

	:global(.sql-number) {
		color: oklch(var(--in));
	}

	:global(.sql-parameter) {
		color: oklch(var(--p));
	}

	:global(.sql-identifier) {
		color: oklch(var(--bc) / 0.7);
	}
</style>
