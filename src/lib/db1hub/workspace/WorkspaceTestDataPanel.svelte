<!--
FILE: src/lib/db1hub/workspace/WorkspaceTestDataPanel.svelte
PURPOSE: MSSQL-only test-data generator for a selected table.
         Left pane = editable SQL script + run/save actions.
         Right pane = row count, per-column templates, saved scripts, and examples.
-->
<script lang="ts">
	import { invoke } from '@tauri-apps/api/core';
	import { showSnackbar } from '../../features/ui/snackbar.store';
	import { invalidateTabViews } from '../stores/workspace.store';
	import { safeInvoke } from '../system/ipc';
	import { db1hub } from '$lib/settings/registry';
	import type { BackendSchemaColumn, BackendSchemaObject } from '../types/db1hub.types';

	interface Props {
		dbId: string;
		objectName: string;
		driver?: string;
		databaseContext?: string;
		objectSqlSchema?: string;
	}

	interface TemplateColumnRow {
		name: string;
		dataType: string;
		nullable: boolean;
		isIdentity: boolean;
		template: string;
	}

	interface SavedScriptRecord {
		id: string;
		name: string;
		rowCount: number;
		templates: Record<string, string>;
		sql: string;
		updatedAt: number;
	}

	interface RunResult {
		kind: 'success' | 'error' | 'info';
		message: string;
	}

	type SqlTypeFamily = 'integer' | 'decimal' | 'string' | 'date' | 'datetime' | 'bit' | 'guid' | 'unknown';

	let { dbId, objectName, driver = 'sqlite', databaseContext = '', objectSqlSchema = '' }: Props = $props();

	const ROW_COUNT_OPTIONS = ['100', '500', '1,000', '3,000', '5,000', '10,000', '50,000', '100,000', '500,000', '1,000,000'] as const;
	const FIRST_NAMES = ['John', 'Jane', 'Alex', 'Maria', 'Sam', 'Chris', 'Emily', 'Daniel', 'Olivia', 'Liam', 'Sophia', 'Noah'];
	const LAST_NAMES = ['Smith', 'Johnson', 'Brown', 'Davis', 'Wilson', 'Taylor', 'Clark', 'Hall', 'Allen', 'Young', 'Walker', 'King'];
	const TEMPLATE_HELP = {
		integer: [
			['[N]', 'Sequence', '1, 2, 3'],
			['[random:1-100]', 'Random integer', '15, 82, 304'],
			['[constant:10]', 'Constant', '10, 10, 10'],
			['[null]', 'Null', 'NULL'],
		],
		decimal: [
			['[random_money:1-1000]', 'Random money', '15.99'],
			['[random_decimal:10-500:2]', 'Random decimal', '102.45'],
			['[constant:99.95]', 'Constant', '99.95'],
			['[null]', 'Null', 'NULL'],
		],
		string: [
			['[random_letters:10]', 'Random letters', 'KDPAXZQRTM'],
			['[random_name]', 'Sample person name', 'John Smith'],
			['ABC[N]', 'Prefix + sequence', 'ABC1, ABC2'],
			['ABC[random:1000-9999]', 'Prefix + random number', 'ABC4821'],
			['[constant:Test Value]', 'Constant', 'Test Value'],
			['[null]', 'Null', 'NULL'],
		],
		date: [
			['[today]', 'Current date', '2026-05-14'],
			['[now]', 'Current date/time', '2026-05-14 10:30:00'],
			['[random_date:1940-01-01:2000-12-31]', 'Random date', '1975-08-14'],
			['[date_sequence:2024-01-01:+1 day]', 'Sequence date', '2024-01-01, 2024-01-02'],
			['[null]', 'Null', 'NULL'],
		],
		bit: [
			['[random_bit]', 'Random bit', '0, 1, 1, 0'],
			['[true]', 'Always true', '1'],
			['[false]', 'Always false', '0'],
			['[null]', 'Null', 'NULL'],
		],
		guid: [
			['[newid]', 'New GUID', 'NEWID()'],
			['[null]', 'Null', 'NULL'],
		],
	};

	let loading = $state(true);
	let error = $state<string | null>(null);
	let tableColumns = $state<BackendSchemaColumn[]>([]);
	let templateRows = $state<TemplateColumnRow[]>([]);
	let rowCountInput = $state('100');
	let generatedSql = $state('');
	let sqlText = $state('');
	let manualSqlDirty = $state(false);
	let runningScript = $state(false);
	let runResult = $state<RunResult | null>(null);
	let sqlCopied = $state(false);
	let savedScripts = $state<SavedScriptRecord[]>([]);
	let currentSavedScriptId = $state<string | null>(null);
	let currentSavedScriptName = $state('');
	let hasUnsavedChanges = $state(false);
	let saveModalOpen = $state(false);
	let saveNameInput = $state('');
	let unsavedPromptOpen = $state(false);
	let unsavedPromptName = $state('');
	let pendingOpenSavedScriptId = $state<string | null>(null);
	let lastLoadKey = '';

	const displayTableName = $derived(objectSqlSchema.trim() ? `${objectSqlSchema.trim()}.${objectName}` : objectName);
	const rowCount = $derived(sanitizeRowCount(rowCountInput));
	const editableTemplateRows = $derived(templateRows.filter((row) => !row.isIdentity));
	const previewExamples = $derived.by(() => templateRows.map((row, index) => ({
		name: row.name,
		dataType: row.dataType,
		template: row.template,
		example: row.isIdentity ? 'IDENTITY (auto)' : previewTemplateValue(row, index + 1),
	})));
	const storageKey = $derived.by(() => buildStorageKey());

	// 🔍 SEARCH: "test data panel init" | "generate test data load"
	// CRITICAL for next agent:
	// 1) This panel is MSSQL-first and must call mssql_use_database before db_schema/db_query when databaseContext is present.
	// 2) Script text is generated from the right-side config, but the left editor stays editable for one-off manual tweaks.
	// 3) Saved scripts persist in localStorage per dbId + db + sqlSchema + table so multiple environments do not collide.
	$effect(() => {
		const nextLoadKey = `${dbId}|${databaseContext}|${objectSqlSchema}|${objectName}|${driver}`;
		if (!dbId || !objectName || nextLoadKey === lastLoadKey) return;
		lastLoadKey = nextLoadKey;
		void initializePanel();
	});

	function buildStorageKey(): string {
		return `db1hub:test-data:${dbId}:${databaseContext.trim()}:${objectSqlSchema.trim()}:${objectName}`;
	}

	async function initializePanel(): Promise<void> {
		loading = true;
		error = null;
		runResult = null;
		await loadSavedScripts();
		try {
			if (driver === 'mssql' && databaseContext.trim()) {
				await safeInvoke<string | null>('mssql_use_database', { connectionId: dbId, database: databaseContext.trim() }, () => null);
			}
			const schema = await safeInvoke<BackendSchemaObject[] | null>('db_schema', { connectionId: dbId }, () => null);
			const tableObject = resolveTableObject(schema ?? []);
			if (!tableObject) {
				error = `Unable to load schema for ${displayTableName}.`;
				tableColumns = [];
				templateRows = [];
				generatedSql = '';
				sqlText = '';
				loading = false;
				return;
			}
			tableColumns = tableObject.columns ?? [];
			rowCountInput = '100';
			templateRows = createDefaultTemplateRows(tableColumns);
			currentSavedScriptId = null;
			currentSavedScriptName = '';
			hasUnsavedChanges = false;
			regenerateSql(false);
		} catch (errValue) {
			error = normalizeError(errValue);
			tableColumns = [];
			templateRows = [];
			generatedSql = '';
			sqlText = '';
		} finally {
			loading = false;
		}
	}

	function resolveTableObject(schemaObjects: BackendSchemaObject[]): BackendSchemaObject | null {
		const targetSqlSchema = objectSqlSchema.trim().toLowerCase();
		return schemaObjects.find((item) =>
			item.kind === 'table' &&
			item.name === objectName &&
			(targetSqlSchema ? (item.obj_schema ?? '').trim().toLowerCase() === targetSqlSchema : true)
		) ?? null;
	}

	function createDefaultTemplateRows(columns: BackendSchemaColumn[]): TemplateColumnRow[] {
		return columns.map((column) => ({
			name: column.name,
			dataType: column.data_type,
			nullable: column.nullable,
			isIdentity: !!column.is_identity,
			template: defaultTemplateForColumn(column),
		}));
	}

	function defaultTemplateForColumn(column: BackendSchemaColumn): string {
		if (column.is_identity) return '[identity]';
		const columnName = column.name.trim().toLowerCase();
		const family = getSqlTypeFamily(column.data_type);
		if (family === 'date' || family === 'datetime') {
			if (/(^|_)(dob|birth|birthday)(_|$)/.test(columnName)) return '[random_date:1940-01-01:2000-12-31]';
			if (/(created|updated|modified|inserted)/.test(columnName)) return family === 'date' ? '[today]' : '[now]';
		}
		if (family === 'string') {
			if (/name/.test(columnName)) return '[random_name]';
			if (/(code|sku|ref|number|no$)/.test(columnName)) return `${smartPrefix(column.name)}[N]`;
			return '[random_letters:10]';
		}
		if (family === 'integer') return '[N]';
		if (family === 'decimal') return '[random_decimal:1-1000:2]';
		if (family === 'bit') return '[random_bit]';
		if (family === 'date') return '[random_date:1940-01-01:2000-12-31]';
		if (family === 'datetime') return '[now]';
		if (family === 'guid') return '[newid]';
		return column.nullable ? '[null]' : '[random_letters:10]';
	}

	function smartPrefix(columnName: string): string {
		const cleaned = columnName.replace(/[^A-Za-z]/g, '').slice(0, 6);
		return cleaned ? cleaned.toUpperCase() : 'VAL';
	}

	function getSqlTypeFamily(dataType: string): SqlTypeFamily {
		const value = dataType.trim().toLowerCase();
		if (/\b(bigint|int|smallint|tinyint)\b/.test(value)) return 'integer';
		if (/\b(decimal|numeric|money|smallmoney|float|real)\b/.test(value)) return 'decimal';
		if (/\b(varchar|nvarchar|char|nchar|text|ntext)\b/.test(value)) return 'string';
		if (/\bdate\b/.test(value) && !/datetime/.test(value)) return 'date';
		if (/\b(datetime|datetime2|smalldatetime|datetimeoffset|time)\b/.test(value)) return 'datetime';
		if (/\bbit\b/.test(value)) return 'bit';
		if (/\buniqueidentifier\b/.test(value)) return 'guid';
		return 'unknown';
	}

	function sanitizeRowCount(value: string): number {
		const numeric = Number(String(value ?? '').replace(/,/g, '').trim());
		if (!Number.isFinite(numeric) || numeric <= 0) return 100;
		return Math.max(1, Math.min(100_000_000, Math.floor(numeric)));
	}

	function formatRowCount(value: number): string {
		return new Intl.NumberFormat('en-US').format(value);
	}

	function handleRowCountInput(value: string): void {
		rowCountInput = value;
		regenerateSql(true);
	}

	function normalizeRowCountDisplay(): void {
		rowCountInput = formatRowCount(rowCount);
		regenerateSql(true);
	}

	function updateTemplate(columnName: string, template: string): void {
		templateRows = templateRows.map((row) => row.name === columnName ? { ...row, template } : row);
		regenerateSql(true);
	}

	function regenerateSql(markDirty = true): void {
		generatedSql = buildGeneratedSql(rowCount, templateRows);
		sqlText = generatedSql;
		manualSqlDirty = false;
		runResult = null;
		if (markDirty) hasUnsavedChanges = true;
	}

	function buildGeneratedSql(targetRows: number, rows: TemplateColumnRow[]): string {
		const insertableRows = rows.filter((row) => !row.isIdentity);
		const headerLines = [
			'-- DB1HUB Generate Test Data',
			`-- Table: ${displayTableName}`,
			`-- Rows: ${formatRowCount(targetRows)}`,
			'-- Review the generated SQL script before running it.',
			'',
		];
		if (driver !== 'mssql') {
			return `${headerLines.join('\n')}-- Generate Test Data currently targets Microsoft SQL Server tables only.`;
		}
		if (insertableRows.length === 0) {
			return `${headerLines.join('\n')}-- No insertable columns were found. This table may be identity/default-only.`;
		}
		const useDatabaseLine = databaseContext.trim() ? `USE ${quoteIdentifier(databaseContext.trim())};\n\n` : '';
		const targetName = buildTargetTableName();
		const columnList = insertableRows.map((row) => `    ${quoteIdentifier(row.name)}`).join(',\n');
		const selectList = insertableRows.map((row) => `    ${buildSqlExpression(row)} AS ${quoteIdentifier(row.name)}`).join(',\n');
		return `${headerLines.join('\n')}${useDatabaseLine}SET NOCOUNT ON;\nDECLARE @RowCount int = ${targetRows};\n\nWITH\nE1(N) AS (\n    SELECT 1 FROM (VALUES (1),(1),(1),(1),(1),(1),(1),(1),(1),(1)) AS v(N)\n),\nE2(N) AS (SELECT 1 FROM E1 a CROSS JOIN E1 b),\nE4(N) AS (SELECT 1 FROM E2 a CROSS JOIN E2 b),\nE8(N) AS (SELECT 1 FROM E4 a CROSS JOIN E4 b),\nSourceRows AS (\n    SELECT TOP (@RowCount)\n        ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS N\n    FROM E8\n)\nINSERT INTO ${targetName} (\n${columnList}\n)\nSELECT\n${selectList}\nFROM SourceRows AS src\nORDER BY src.N;`;
	}

	function buildTargetTableName(): string {
		const schemaName = objectSqlSchema.trim();
		if (schemaName) return `${quoteIdentifier(schemaName)}.${quoteIdentifier(objectName)}`;
		return quoteIdentifier(objectName);
	}

	function buildSqlExpression(row: TemplateColumnRow): string {
		const template = row.template.trim();
		if (!template) return fallbackExpression(row);
		if (template.includes('[') && template.includes(']') && !/^\[[^\]]+\]$/i.test(template)) {
			return buildInterpolatedStringExpression(template, row);
		}
		if (/^\[[^\]]+\]$/i.test(template)) {
			return buildBracketTokenExpression(template.slice(1, -1), row);
		}
		return buildConstantExpression(template, row);
	}

	function fallbackExpression(row: TemplateColumnRow): string {
		if (row.nullable) return 'NULL';
		const family = getSqlTypeFamily(row.dataType);
		if (family === 'integer') return 'src.N';
		if (family === 'decimal') return 'CAST(ROUND(1 + RAND(CHECKSUM(NEWID())) * 999, 2) AS decimal(18, 2))';
		if (family === 'date') return buildBracketTokenExpression('random_date:1940-01-01:2000-12-31', row);
		if (family === 'datetime') return 'GETDATE()';
		if (family === 'bit') return '1';
		if (family === 'guid') return 'NEWID()';
		return buildBracketTokenExpression('random_letters:10', row);
	}

	function buildInterpolatedStringExpression(template: string, row: TemplateColumnRow): string {
		const parts: string[] = [];
		const tokenRe = /\[([^\]]+)\]/g;
		let lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = tokenRe.exec(template)) !== null) {
			const prefix = template.slice(lastIndex, match.index);
			if (prefix) parts.push(sqlStringLiteral(prefix));
			parts.push(`CAST(${buildBracketTokenExpression(match[1], row)} AS nvarchar(200))`);
			lastIndex = match.index + match[0].length;
		}
		const suffix = template.slice(lastIndex);
		if (suffix) parts.push(sqlStringLiteral(suffix));
		if (parts.length === 0) return sqlStringLiteral(template);
		if (parts.length === 1) return parts[0];
		return `CONCAT(${parts.join(', ')})`;
	}

	function buildBracketTokenExpression(token: string, row: TemplateColumnRow): string {
		const value = token.trim();
		const lower = value.toLowerCase();
		if (lower === 'n') return 'src.N';
		if (lower === 'null') return 'NULL';
		if (lower === 'random_bit') return 'ABS(CHECKSUM(NEWID(), src.N, 17)) % 2';
		if (lower === 'true') return '1';
		if (lower === 'false') return '0';
		if (lower === 'today') return 'CAST(GETDATE() AS date)';
		if (lower === 'now') return 'GETDATE()';
		if (lower === 'newid') return 'NEWID()';
		if (lower === 'random_name') return buildRandomNameExpression();
		if (lower === 'randomn') return buildRandomIntExpression(1, 100000);
		const randomRangeMatch = value.match(/^random:([^\-]+)-(.+)$/i);
		if (randomRangeMatch) return buildRandomIntExpression(Number(randomRangeMatch[1]), Number(randomRangeMatch[2]));
		const moneyMatch = value.match(/^random_money:([^\-]+)-(.+)$/i);
		if (moneyMatch) return buildRandomMoneyExpression(Number(moneyMatch[1]), Number(moneyMatch[2]));
		const decimalMatch = value.match(/^random_decimal:([^\-]+)-([^:]+):(\d+)$/i);
		if (decimalMatch) return buildRandomDecimalExpression(Number(decimalMatch[1]), Number(decimalMatch[2]), Number(decimalMatch[3]));
		const lettersMatch = value.match(/^random_letters:(\d+)$/i);
		if (lettersMatch) return buildRandomLettersExpression(Number(lettersMatch[1]), row.name);
		const randomDateMatch = value.match(/^random_date:([^:]+):([^:]+)$/i);
		if (randomDateMatch) return buildRandomDateExpression(randomDateMatch[1], randomDateMatch[2]);
		const dateSequenceMatch = value.match(/^date_sequence:([^:]+):([+-]?\d+)\s*(day|days|month|months|year|years)$/i);
		if (dateSequenceMatch) return buildDateSequenceExpression(dateSequenceMatch[1], Number(dateSequenceMatch[2]), dateSequenceMatch[3]);
		const constantMatch = value.match(/^constant:(.*)$/i);
		if (constantMatch) return buildConstantExpression(constantMatch[1], row);
		return buildConstantExpression(value, row);
	}

	function buildRandomIntExpression(minValue: number, maxValue: number): string {
		const min = Number.isFinite(minValue) ? Math.trunc(minValue) : 1;
		const max = Number.isFinite(maxValue) ? Math.trunc(maxValue) : 100;
		const low = Math.min(min, max);
		const high = Math.max(min, max);
		return `${low} + CAST(FLOOR(RAND(CHECKSUM(NEWID())) * ${high - low + 1}) AS int)`;
	}

	function buildRandomMoneyExpression(minValue: number, maxValue: number): string {
		const low = Number.isFinite(minValue) ? Math.min(minValue, maxValue) : 1;
		const high = Number.isFinite(maxValue) ? Math.max(minValue, maxValue) : 1000;
		return `CAST(ROUND(${low} + RAND(CHECKSUM(NEWID())) * ${high - low}, 2) AS money)`;
	}

	function buildRandomDecimalExpression(minValue: number, maxValue: number, scaleValue: number): string {
		const low = Number.isFinite(minValue) ? Math.min(minValue, maxValue) : 1;
		const high = Number.isFinite(maxValue) ? Math.max(minValue, maxValue) : 1000;
		const scale = Number.isFinite(scaleValue) ? Math.max(0, Math.min(6, Math.trunc(scaleValue))) : 2;
		return `CAST(ROUND(${low} + RAND(CHECKSUM(NEWID())) * ${high - low}, ${scale}) AS decimal(18, ${scale}))`;
	}

	function buildRandomLettersExpression(lengthValue: number, seedName: string): string {
		const length = Math.max(1, Math.min(32, Math.trunc(lengthValue || 10)));
		const parts: string[] = [];
		for (let index = 1; index <= length; index += 1) {
			parts.push(`CHAR(65 + ABS(CHECKSUM(NEWID(), src.N, ${index}, ${sqlStringLiteral(seedName)})) % 26)`);
		}
		return `CONCAT(${parts.join(', ')})`;
	}

	function buildRandomNameExpression(): string {
		const firstList = FIRST_NAMES.map((name) => sqlStringLiteral(name)).join(', ');
		const lastList = LAST_NAMES.map((name) => sqlStringLiteral(name)).join(', ');
		return `CONCAT(CHOOSE(1 + ABS(CHECKSUM(NEWID(), src.N, 31)) % ${FIRST_NAMES.length}, ${firstList}), N' ', CHOOSE(1 + ABS(CHECKSUM(NEWID(), src.N, 59)) % ${LAST_NAMES.length}, ${lastList}))`;
	}

	function buildRandomDateExpression(startDate: string, endDate: string): string {
		const start = startDate.trim() || '1940-01-01';
		const end = endDate.trim() || '2000-12-31';
		return `DATEADD(day, CAST(FLOOR(RAND(CHECKSUM(NEWID())) * (DATEDIFF(day, CAST(${sqlStringLiteral(start)} AS date), CAST(${sqlStringLiteral(end)} AS date)) + 1)) AS int), CAST(${sqlStringLiteral(start)} AS date))`;
	}

	function buildDateSequenceExpression(startDate: string, step: number, unit: string): string {
		const normalizedUnit = unit.toLowerCase().startsWith('month') ? 'month' : unit.toLowerCase().startsWith('year') ? 'year' : 'day';
		const amount = Number.isFinite(step) && step !== 0 ? step : 1;
		return `DATEADD(${normalizedUnit}, (src.N - 1) * ${amount}, CAST(${sqlStringLiteral(startDate.trim() || '2024-01-01')} AS date))`;
	}

	function buildConstantExpression(rawValue: string, row: TemplateColumnRow): string {
		const family = getSqlTypeFamily(row.dataType);
		const value = rawValue.trim();
		if (value.toLowerCase() === 'null') return 'NULL';
		if (family === 'integer') {
			const parsed = Number(value);
			return Number.isFinite(parsed) ? `${Math.trunc(parsed)}` : '0';
		}
		if (family === 'decimal') {
			const parsed = Number(value);
			return Number.isFinite(parsed) ? `${parsed}` : '0';
		}
		if (family === 'bit') {
			if (/^(1|true|yes)$/i.test(value)) return '1';
			if (/^(0|false|no)$/i.test(value)) return '0';
			return row.nullable ? 'NULL' : '0';
		}
		if (family === 'date') return `CAST(${sqlStringLiteral(value || '2000-01-01')} AS date)`;
		if (family === 'datetime') return `CAST(${sqlStringLiteral(value || '2000-01-01 00:00:00')} AS datetime2)`;
		if (family === 'guid') return `CAST(${sqlStringLiteral(value || '00000000-0000-0000-0000-000000000000')} AS uniqueidentifier)`;
		return sqlStringLiteral(value);
	}

	function quoteIdentifier(value: string): string {
		return `[${value.replace(/]/g, ']]')}]`;
	}

	function sqlStringLiteral(value: string): string {
		return `N'${value.replace(/'/g, "''")}'`;
	}

	function previewTemplateValue(row: TemplateColumnRow, rowIndex: number): string {
		if (row.isIdentity) return 'IDENTITY (auto)';
		const template = row.template.trim();
		if (!template) return row.nullable ? 'NULL' : '—';
		if (template.includes('[') && template.includes(']') && !/^\[[^\]]+\]$/i.test(template)) {
			return template.replace(/\[([^\]]+)\]/g, (_full, token) => previewToken(token, row, rowIndex));
		}
		if (/^\[[^\]]+\]$/i.test(template)) {
			return previewToken(template.slice(1, -1), row, rowIndex);
		}
		return previewConstant(template, row);
	}

	function previewToken(token: string, row: TemplateColumnRow, rowIndex: number): string {
		const value = token.trim();
		const lower = value.toLowerCase();
		if (lower === 'n') return `${rowIndex}`;
		if (lower === 'null') return 'NULL';
		if (lower === 'today') return new Date().toISOString().slice(0, 10);
		if (lower === 'now') return new Date().toISOString().replace('T', ' ').slice(0, 19);
		if (lower === 'random_bit') return `${sampleInt(`${row.name}:${token}:${rowIndex}`, 0, 1)}`;
		if (lower === 'true') return '1';
		if (lower === 'false') return '0';
		if (lower === 'newid') return crypto.randomUUID();
		if (lower === 'random_name') {
			const first = FIRST_NAMES[sampleInt(`${row.name}:first:${rowIndex}`, 0, FIRST_NAMES.length - 1)] ?? FIRST_NAMES[0];
			const last = LAST_NAMES[sampleInt(`${row.name}:last:${rowIndex}`, 0, LAST_NAMES.length - 1)] ?? LAST_NAMES[0];
			return `${first} ${last}`;
		}
		if (lower === 'randomn') return `${sampleInt(`${row.name}:${token}:${rowIndex}`, 1, 100000)}`;
		const randomRangeMatch = value.match(/^random:([^\-]+)-(.+)$/i);
		if (randomRangeMatch) return `${sampleInt(`${row.name}:${token}:${rowIndex}`, Number(randomRangeMatch[1]), Number(randomRangeMatch[2]))}`;
		const moneyMatch = value.match(/^random_money:([^\-]+)-(.+)$/i);
		if (moneyMatch) return sampleFloat(`${row.name}:${token}:${rowIndex}`, Number(moneyMatch[1]), Number(moneyMatch[2]), 2);
		const decimalMatch = value.match(/^random_decimal:([^\-]+)-([^:]+):(\d+)$/i);
		if (decimalMatch) return sampleFloat(`${row.name}:${token}:${rowIndex}`, Number(decimalMatch[1]), Number(decimalMatch[2]), Number(decimalMatch[3]));
		const lettersMatch = value.match(/^random_letters:(\d+)$/i);
		if (lettersMatch) return sampleLetters(`${row.name}:${token}:${rowIndex}`, Number(lettersMatch[1]));
		const dateMatch = value.match(/^random_date:([^:]+):([^:]+)$/i);
		if (dateMatch) return sampleDate(`${row.name}:${token}:${rowIndex}`, dateMatch[1], dateMatch[2]);
		const seqMatch = value.match(/^date_sequence:([^:]+):([+-]?\d+)\s*(day|days|month|months|year|years)$/i);
		if (seqMatch) return sampleDateSequence(seqMatch[1], Number(seqMatch[2]), seqMatch[3], rowIndex);
		const constantMatch = value.match(/^constant:(.*)$/i);
		if (constantMatch) return previewConstant(constantMatch[1], row);
		return previewConstant(value, row);
	}

	function previewConstant(value: string, row: TemplateColumnRow): string {
		if (value.trim().toLowerCase() === 'null') return 'NULL';
		if (getSqlTypeFamily(row.dataType) === 'bit') return /^(1|true|yes)$/i.test(value.trim()) ? '1' : '0';
		return value;
	}

	function sampleInt(seed: string, minValue: number, maxValue: number): number {
		const min = Math.min(minValue, maxValue);
		const max = Math.max(minValue, maxValue);
		const hash = seededHash(seed);
		return min + (hash % Math.max(1, max - min + 1));
	}

	function sampleFloat(seed: string, minValue: number, maxValue: number, scale: number): string {
		const min = Math.min(minValue, maxValue);
		const max = Math.max(minValue, maxValue);
		const hash = seededHash(seed) / 2147483647;
		const value = min + hash * (max - min);
		return value.toFixed(Math.max(0, Math.min(6, scale)));
	}

	function sampleLetters(seed: string, lengthValue: number): string {
		const length = Math.max(1, Math.min(32, lengthValue));
		const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
		let output = '';
		for (let index = 0; index < length; index += 1) {
			output += alphabet[sampleInt(`${seed}:${index}`, 0, alphabet.length - 1)] ?? 'A';
		}
		return output;
	}

	function sampleDate(seed: string, start: string, end: string): string {
		const startDate = new Date(start);
		const endDate = new Date(end);
		const min = Number.isFinite(startDate.getTime()) ? startDate.getTime() : new Date('1940-01-01').getTime();
		const max = Number.isFinite(endDate.getTime()) ? endDate.getTime() : new Date('2000-12-31').getTime();
		const low = Math.min(min, max);
		const high = Math.max(min, max);
		const value = low + (seededHash(seed) / 2147483647) * (high - low);
		return new Date(value).toISOString().slice(0, 10);
	}

	function sampleDateSequence(start: string, step: number, unit: string, rowIndex: number): string {
		const date = new Date(start);
		if (!Number.isFinite(date.getTime())) return start;
		const amount = step || 1;
		const next = new Date(date);
		if (/month/i.test(unit)) next.setMonth(next.getMonth() + amount * (rowIndex - 1));
		else if (/year/i.test(unit)) next.setFullYear(next.getFullYear() + amount * (rowIndex - 1));
		else next.setDate(next.getDate() + amount * (rowIndex - 1));
		return next.toISOString().slice(0, 10);
	}

	function seededHash(value: string): number {
		let hash = 2166136261;
		for (let index = 0; index < value.length; index += 1) {
			hash ^= value.charCodeAt(index);
			hash = Math.imul(hash, 16777619);
		}
		return Math.abs(hash);
	}

	function handleSqlEdit(value: string): void {
		sqlText = value;
		manualSqlDirty = sqlText !== generatedSql;
		hasUnsavedChanges = true;
	}

	async function copyScript(): Promise<void> {
		try {
			await navigator.clipboard.writeText(sqlText);
			sqlCopied = true;
			window.setTimeout(() => { sqlCopied = false; }, 1500);
		} catch {
			showSnackbar({ message: 'Unable to copy the SQL script.', kind: 'error' });
		}
	}

	async function runScript(): Promise<void> {
		if (!sqlText.trim()) return;
		runningScript = true;
		runResult = null;
		try {
			if (driver === 'mssql' && databaseContext.trim()) {
				await safeInvoke<string | null>('mssql_use_database', { connectionId: dbId, database: databaseContext.trim() }, () => null);
			}
			const result = await invoke<{ duration_ms?: number }>('db_query', { connectionId: dbId, sql: sqlText });
			invalidateTabViews(dbId, objectName, ['data']);
			const duration = typeof result?.duration_ms === 'number' ? result.duration_ms : null;
			runResult = { kind: 'success', message: duration !== null ? `Script completed in ${duration} ms.` : 'Script completed successfully.' };
			showSnackbar({ message: `Test data script completed for ${displayTableName}.`, kind: 'success' });
		} catch (errValue) {
			const message = normalizeError(errValue);
			runResult = { kind: 'error', message };
			showSnackbar({ message: `Test data script failed: ${message}`, kind: 'error' });
		} finally {
			runningScript = false;
		}
	}

	async function loadSavedScripts(): Promise<void> {
		try {
			const sf = await db1hub.loadSession();
			const map = (sf.testDataScripts as Record<string, SavedScriptRecord[]>) ?? {};
			const parsed = map?.[storageKey];
			savedScripts = Array.isArray(parsed)
				? parsed
					.filter((item): item is SavedScriptRecord => !!item && typeof item.id === 'string' && typeof item.name === 'string')
					.sort((left, right) => right.updatedAt - left.updatedAt)
				: [];
		} catch {
			savedScripts = [];
		}
	}

	function persistSavedScripts(records: SavedScriptRecord[]): void {
		savedScripts = [...records].sort((left, right) => right.updatedAt - left.updatedAt);
		const key = storageKey;
		void db1hub.loadSession().then((sf) => {
			const map = (sf.testDataScripts as Record<string, SavedScriptRecord[]>) ?? {};
			db1hub.saveSession({ testDataScripts: { ...map, [key]: savedScripts } });
		}).catch(() => { /* ignore */ });
	}

	function openSaveModal(): void {
		saveNameInput = currentSavedScriptName || `${objectName} ${formatRowCount(rowCount)}`;
		saveModalOpen = true;
	}

	function closeSaveModal(): void {
		saveModalOpen = false;
	}

	function saveCurrentScript(nameOverride?: string): SavedScriptRecord {
		const name = (nameOverride ?? saveNameInput ?? '').trim() || `${objectName} ${formatRowCount(rowCount)}`;
		const nextRecord: SavedScriptRecord = {
			id: currentSavedScriptId ?? crypto.randomUUID(),
			name,
			rowCount,
			templates: Object.fromEntries(templateRows.map((row) => [row.name, row.template])),
			sql: sqlText,
			updatedAt: Date.now(),
		};
		const nextRecords = savedScripts.filter((record) => record.id !== nextRecord.id);
		nextRecords.unshift(nextRecord);
		persistSavedScripts(nextRecords);
		currentSavedScriptId = nextRecord.id;
		currentSavedScriptName = nextRecord.name;
		hasUnsavedChanges = false;
		manualSqlDirty = sqlText !== generatedSql;
		saveModalOpen = false;
		showSnackbar({ message: `Saved test data script "${nextRecord.name}".`, kind: 'success' });
		return nextRecord;
	}

	function requestOpenSavedScript(recordId: string): void {
		const record = savedScripts.find((item) => item.id === recordId);
		if (!record) return;
		if (hasUnsavedChanges) {
			pendingOpenSavedScriptId = record.id;
			unsavedPromptName = currentSavedScriptName || `${objectName} ${formatRowCount(rowCount)}`;
			unsavedPromptOpen = true;
			return;
		}
		applySavedScript(record);
	}

	function applySavedScript(record: SavedScriptRecord): void {
		rowCountInput = formatRowCount(record.rowCount);
		const templateMap = record.templates ?? {};
		const nextTemplateRows = tableColumns.map((column) => ({
			name: column.name,
			dataType: column.data_type,
			nullable: column.nullable,
			isIdentity: !!column.is_identity,
			template: templateMap[column.name] ?? defaultTemplateForColumn(column),
		}));
		templateRows = nextTemplateRows;
		generatedSql = buildGeneratedSql(record.rowCount, nextTemplateRows);
		sqlText = record.sql || generatedSql;
		manualSqlDirty = sqlText !== generatedSql;
		currentSavedScriptId = record.id;
		currentSavedScriptName = record.name;
		hasUnsavedChanges = false;
		runResult = null;
		unsavedPromptOpen = false;
		pendingOpenSavedScriptId = null;
	}

	function cancelUnsavedPrompt(): void {
		unsavedPromptOpen = false;
		pendingOpenSavedScriptId = null;
	}

	function discardUnsavedAndOpen(): void {
		const record = savedScripts.find((item) => item.id === pendingOpenSavedScriptId);
		if (!record) {
			cancelUnsavedPrompt();
			return;
		}
		applySavedScript(record);
	}

	function saveUnsavedAndOpen(): void {
		const record = savedScripts.find((item) => item.id === pendingOpenSavedScriptId);
		if (!record) {
			cancelUnsavedPrompt();
			return;
		}
		saveCurrentScript(unsavedPromptName);
		applySavedScript(record);
	}

	function deleteSavedScript(recordId: string): void {
		const nextRecords = savedScripts.filter((record) => record.id !== recordId);
		persistSavedScripts(nextRecords);
		if (currentSavedScriptId === recordId) {
			currentSavedScriptId = null;
			currentSavedScriptName = '';
			hasUnsavedChanges = true;
		}
	}

	function normalizeError(errValue: unknown): string {
		if (errValue instanceof Error) return errValue.message;
		return typeof errValue === 'string' ? errValue : 'Unexpected error';
	}
</script>

<div class="h-full flex flex-col min-h-0 bg-base-100">
	<div class="px-4 pt-4 pb-3 border-b border-base-300 space-y-3 shrink-0">
		<div>
			<h1 class="text-xl font-semibold">Generate Test Data for {displayTableName}</h1>
			<p class="text-sm opacity-70 mt-1">For testing only. Create sample data for development, QA, or demo purposes.</p>
		</div>
		<div class="alert alert-warning text-sm py-2">
			<span>Testing only. Do not run generated data scripts on production databases.</span>
		</div>
	</div>

	<div class="flex-1 min-h-0 flex overflow-hidden">
		<div class="w-3/4 min-w-0 h-full border-r border-base-300 flex flex-col bg-base-100">
			<div class="flex items-center justify-between gap-3 px-4 py-3 border-b border-base-300 shrink-0 bg-base-200/60">
				<div>
					<div class="text-sm font-semibold">Generated SQL Script</div>
					<div class="text-xs opacity-60">Review the generated SQL script before running it.</div>
				</div>
				<div class="flex items-center gap-2">
					{#if currentSavedScriptName}
						<span class="badge badge-outline badge-sm">{currentSavedScriptName}{#if hasUnsavedChanges} • Unsaved{/if}</span>
					{:else if hasUnsavedChanges}
						<span class="badge badge-outline badge-sm">Unsaved</span>
					{/if}
					<button class="btn btn-ghost btn-sm px-2" onclick={copyScript} aria-label="Copy generated SQL script" title="Copy script">
						{#if sqlCopied}
							<svg class="w-6 h-6 text-success" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>
						{:else}
							<svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
						{/if}
					</button>
				</div>
			</div>

			{#if loading}
				<div class="flex-1 flex items-center justify-center gap-3 text-sm opacity-60">
					<span class="loading loading-spinner loading-md"></span>
					<span>Loading table metadata…</span>
				</div>
			{:else if error}
				<div class="flex-1 p-4">
					<div class="alert alert-error text-sm">{error}</div>
				</div>
			{:else}
				<div class="flex-1 min-h-0 p-4 flex flex-col gap-3">
					<textarea
						class="textarea textarea-bordered flex-1 min-h-0 w-full font-mono text-xs leading-5 resize-none"
						spellcheck="false"
						value={sqlText}
						oninput={(e) => handleSqlEdit((e.target as HTMLTextAreaElement).value)}
					></textarea>

					<div class="flex items-center justify-between gap-3 flex-wrap">
						<div class="text-xs opacity-60">Generated from the configuration on the right. Manual edits are allowed, and Regenerate will rebuild the script from the current settings.</div>
						<div class="flex items-center gap-2">
							<button class="btn btn-primary btn-sm" onclick={() => void runScript()} disabled={runningScript || !sqlText.trim() || driver !== 'mssql'}>
								{#if runningScript}<span class="loading loading-spinner loading-xs"></span>{/if}
								Run Script
							</button>
							<button class="btn btn-ghost btn-sm" onclick={() => regenerateSql(true)} disabled={!templateRows.length}>Regenerate</button>
							<button class="btn btn-ghost btn-sm" onclick={openSaveModal} disabled={!sqlText.trim()}>Save Script</button>
						</div>
					</div>

					{#if runResult}
						<div class="alert {runResult.kind === 'error' ? 'alert-error' : runResult.kind === 'success' ? 'alert-success' : 'alert-info'} text-sm py-2">
							<span>{runResult.message}</span>
						</div>
					{/if}
				</div>
			{/if}
		</div>

		<div class="w-1/4 min-w-[320px] max-w-[460px] h-full overflow-y-auto bg-base-200/30">
			<div class="p-4 space-y-5">
				<div class="space-y-3">
					<div>
						<h2 class="text-sm font-semibold">Configuration</h2>
						<p class="text-xs opacity-60 mt-1">Select the number of rows to generate and choose a value template for each column.</p>
					</div>
					<div class="space-y-1">
						<label class="text-xs font-medium opacity-70" for="row-count-input">Number of rows to populate</label>
						<input
							id="row-count-input"
							class="input input-sm input-bordered w-full"
							list="db1hub-test-data-row-counts"
							value={rowCountInput}
							oninput={(e) => handleRowCountInput((e.target as HTMLInputElement).value)}
							onblur={normalizeRowCountDisplay}
							placeholder="100"
						/>
						<datalist id="db1hub-test-data-row-counts">
							{#each ROW_COUNT_OPTIONS as option}
								<option value={option}></option>
							{/each}
						</datalist>
						<p class="text-[11px] opacity-60">You can select a predefined row count or enter a custom number. If the value is invalid, DB1HUB will generate 100 rows.</p>
					</div>

					<div class="rounded-xl border border-base-300 bg-base-100 overflow-hidden">
						<div class="px-3 py-2 border-b border-base-300 text-xs font-semibold">Column Templates</div>
						<div class="max-h-[360px] overflow-auto">
							<table class="table table-xs">
								<thead>
									<tr>
										<th>Column</th>
										<th>Type</th>
										<th>Template</th>
									</tr>
								</thead>
								<tbody>
									{#each templateRows as row}
										<tr>
											<td class="font-mono text-[11px] align-top">
												<div>{row.name}</div>
												{#if row.isIdentity}<div class="opacity-50">IDENTITY</div>{/if}
											</td>
											<td class="text-[11px] opacity-70 align-top">{row.dataType}</td>
											<td>
												<input
													class="input input-xs input-bordered w-full font-mono text-[11px]"
													value={row.template}
													disabled={row.isIdentity}
													oninput={(e) => updateTemplate(row.name, (e.target as HTMLInputElement).value)}
													placeholder={row.isIdentity ? 'IDENTITY (auto)' : ''}
												/>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				</div>

				<div class="space-y-2">
					<h3 class="text-sm font-semibold">Generated examples</h3>
					<div class="rounded-xl border border-base-300 bg-base-100 overflow-hidden">
						<div class="max-h-64 overflow-auto">
							<table class="table table-xs">
								<thead>
									<tr>
										<th>Column</th>
										<th>Template</th>
										<th>Example</th>
									</tr>
								</thead>
								<tbody>
									{#each previewExamples as preview}
										<tr>
											<td class="font-mono text-[11px]">{preview.name}</td>
											<td class="font-mono text-[11px] opacity-70">{preview.template}</td>
											<td class="font-mono text-[11px]">{preview.example}</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				</div>

				<div class="space-y-2">
					<h3 class="text-sm font-semibold">Save Scripts</h3>
					<div class="rounded-xl border border-base-300 bg-base-100 overflow-hidden">
						{#if savedScripts.length === 0}
							<div class="px-3 py-3 text-xs opacity-60">No saved scripts yet for this table.</div>
						{:else}
							<div class="divide-y divide-base-300">
								{#each savedScripts as record}
									<div class="group flex items-center gap-2 px-3 py-2 hover:bg-base-200/70">
										<button class="flex-1 min-w-0 text-left" onclick={() => requestOpenSavedScript(record.id)}>
											<div class="text-xs font-medium truncate">{record.name}</div>
											<div class="text-[11px] opacity-60">{formatRowCount(record.rowCount)} rows • {new Date(record.updatedAt).toLocaleString()}</div>
										</button>
										<div class="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
											<button class="btn btn-ghost btn-xs px-1" onclick={() => requestOpenSavedScript(record.id)} aria-label={`Open ${record.name}`} title="Open saved script">
												<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
											</button>
											<button class="btn btn-ghost btn-xs px-1 text-error hover:text-error" onclick={() => deleteSavedScript(record.id)} aria-label={`Delete ${record.name}`} title="Delete saved script">
												<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>
											</button>
										</div>
									</div>
								{/each}
							</div>
						{/if}
					</div>
				</div>

				<!-- 🔍 SEARCH: "test data template guide" | "generate test data help" -->
				<!-- CRITICAL for next agent:
				1) The help block mirrors the templates supported by the SQL generator above.
				2) If you add a new token, update both the parser and this guide so the UI never lies.
				3) Keep defaults MSSQL-friendly and tuned for sample/dev/demo data, not production masking. -->
				<div class="space-y-3">
					<h3 class="text-sm font-semibold">Template Guide</h3>
					<div class="space-y-3">
						<div class="rounded-xl border border-base-300 bg-base-100 p-3">
							<div class="text-xs font-semibold mb-2">Suggested defaults by SQL Server type</div>
							<div class="overflow-auto">
								<table class="table table-xs">
									<thead>
										<tr><th>SQL Server type</th><th>Default template</th></tr>
									</thead>
									<tbody>
										<tr><td>int, bigint, smallint, tinyint</td><td class="font-mono">[N]</td></tr>
										<tr><td>decimal, numeric, money, smallmoney</td><td class="font-mono">[random_decimal:1-1000:2]</td></tr>
										<tr><td>bit</td><td class="font-mono">[random_bit]</td></tr>
										<tr><td>varchar, nvarchar, char, nchar</td><td class="font-mono">[random_letters:10]</td></tr>
										<tr><td>date</td><td class="font-mono">[random_date:1940-01-01:2000-12-31]</td></tr>
										<tr><td>datetime, datetime2, smalldatetime</td><td class="font-mono">[now]</td></tr>
										<tr><td>uniqueidentifier</td><td class="font-mono">[newid]</td></tr>
									</tbody>
								</table>
							</div>
						</div>

						{#each Object.entries(TEMPLATE_HELP) as [group, rows]}
							<div class="rounded-xl border border-base-300 bg-base-100 p-3">
								<div class="text-xs font-semibold capitalize mb-2">{group === 'decimal' ? 'Decimal / money' : group === 'bit' ? 'Bit / boolean' : group === 'guid' ? 'Uniqueidentifier' : group}</div>
								<div class="overflow-auto">
									<table class="table table-xs">
										<thead>
											<tr><th>Template</th><th>Meaning</th><th>Example</th></tr>
										</thead>
										<tbody>
											{#each rows as [template, meaning, example]}
												<tr>
													<td class="font-mono text-[11px]">{template}</td>
													<td>{meaning}</td>
													<td class="font-mono text-[11px]">{example}</td>
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
							</div>
						{/each}
					</div>
				</div>
			</div>
		</div>
	</div>
</div>

{#if saveModalOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-sm" onclick={(e) => { if (e.target === e.currentTarget) closeSaveModal(); }}>
		<div class="w-full max-w-md rounded-xl border border-base-300 bg-base-100 shadow-2xl overflow-hidden">
			<div class="px-4 py-3 border-b border-base-300 bg-base-200">
				<h2 class="text-sm font-semibold">Save Script</h2>
				<p class="text-xs opacity-60 mt-1">Save this generated script for quick reuse on {displayTableName}.</p>
			</div>
			<div class="p-4 space-y-3">
				<label class="form-control gap-1">
					<span class="text-xs font-medium opacity-70">Script name</span>
					<input class="input input-sm input-bordered w-full" value={saveNameInput} oninput={(e) => (saveNameInput = (e.target as HTMLInputElement).value)} />
				</label>
			</div>
			<div class="px-4 py-3 border-t border-base-300 bg-base-200 flex justify-end gap-2">
				<button class="btn btn-ghost btn-sm" onclick={closeSaveModal}>Cancel</button>
				<button class="btn btn-primary btn-sm" onclick={() => saveCurrentScript()}>Save Script</button>
			</div>
		</div>
	</div>
{/if}

{#if unsavedPromptOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-sm" onclick={(e) => { if (e.target === e.currentTarget) cancelUnsavedPrompt(); }}>
		<div class="w-full max-w-lg rounded-xl border border-base-300 bg-base-100 shadow-2xl overflow-hidden">
			<div class="px-4 py-3 border-b border-base-300 bg-base-200">
				<h2 class="text-sm font-semibold">Save current script before opening another one?</h2>
				<p class="text-xs opacity-60 mt-1">If you save now, the current script will be stored and then the selected saved script will open in the left editor.</p>
			</div>
			<div class="p-4 space-y-3">
				<label class="form-control gap-1">
					<span class="text-xs font-medium opacity-70">Name for the current script</span>
					<input class="input input-sm input-bordered w-full" value={unsavedPromptName} oninput={(e) => (unsavedPromptName = (e.target as HTMLInputElement).value)} />
				</label>
			</div>
			<div class="px-4 py-3 border-t border-base-300 bg-base-200 flex justify-between gap-2 flex-wrap">
				<button class="btn btn-ghost btn-sm" onclick={cancelUnsavedPrompt}>Cancel</button>
				<div class="flex items-center gap-2">
					<button class="btn btn-ghost btn-sm" onclick={discardUnsavedAndOpen}>Don’t Save</button>
					<button class="btn btn-primary btn-sm" onclick={saveUnsavedAndOpen}>Save and Open</button>
				</div>
			</div>
		</div>
	</div>
{/if}
