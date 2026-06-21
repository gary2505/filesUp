// 🔍 SEARCH: "table designer shared" | "shared create/edit table helpers"
// CRITICAL for next agent:
// 1) Keep create/edit table designer column state aligned here — both panels import these types/helpers.
// 2) MSSQL identifier/size helpers live here so CreateTablePanel and EditTablePanel stay behaviorally identical.
// 3) This file is logic-only; render/UI belongs in TableDesignerColumns.svelte.
import { findType, type DbDriverColumnSpec } from '../types/db-column-types';
import { isReservedKeyword } from '../types/db-reserved-keywords';

export interface TableDesignerColumn {
	id: string;
	name: string;
	type: string;
	pk: boolean;
	autoincrement: boolean;
	increment: number;
	seed: number;
	notNull: boolean;
	unique: boolean;
	size: string;
	scale: string;
	defaultValue: string;
	check: string;
	valueRuleTemplateId: string;
	valueRuleValues: Record<string, string>;
	collation: string;
	fkEnabled: boolean;
	fkTable: string;
	fkField: string;
	originalName: string;
	isExisting: boolean;
	originalType: string;
	originalNotNull: boolean;
	originalDefault: string;
}

export interface TableDesignerFkFieldOption {
	name: string;
	type: string;
	size: string;
	scale: string;
}

export interface TableDesignerValueRuleField {
	key: string;
	label: string;
	placeholder?: string;
	inputType?: 'text' | 'number';
}

export interface TableDesignerValueRuleTemplate {
	id: string;
	label: string;
	constraintToken: string;
	fields: TableDesignerValueRuleField[];
}

export const FK_TYPE_MISMATCH_WARNING = 'FK relationship must have the same type/length/scale.';
export const MSSQL_SAFE_ID = /^[A-Za-z_][A-Za-z0-9_@$#]*$/;

const INTEGER_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'int-positive', label: 'Value must be positive', constraintToken: 'Positive', fields: [] },
	{ id: 'int-zero-or-more', label: 'Value must be zero or more', constraintToken: 'ZeroOrMore', fields: [] },
	{
		id: 'int-between',
		label: 'Value must be between',
		constraintToken: 'Range',
		fields: [
			{ key: 'min', label: 'Min', placeholder: '0', inputType: 'number' },
			{ key: 'max', label: 'Max', placeholder: '120', inputType: 'number' },
		],
	},
	{
		id: 'int-one-of-list',
		label: 'Value must be one of list',
		constraintToken: 'Allowed',
		fields: [{ key: 'values', label: 'Values', placeholder: '1, 2, 3', inputType: 'text' }],
	},
	{ id: 'int-not-zero', label: 'Value cannot be zero', constraintToken: 'NotZero', fields: [] },
	{ id: 'int-even', label: 'Value must be even', constraintToken: 'Even', fields: [] },
];

const DECIMAL_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'decimal-positive', label: 'Amount must be positive', constraintToken: 'Positive', fields: [] },
	{ id: 'decimal-zero-or-more', label: 'Amount can be zero or more', constraintToken: 'ZeroOrMore', fields: [] },
	{
		id: 'decimal-between',
		label: 'Amount must be between',
		constraintToken: 'Range',
		fields: [
			{ key: 'min', label: 'Min', placeholder: '0', inputType: 'number' },
			{ key: 'max', label: 'Max', placeholder: '100', inputType: 'number' },
		],
	},
	{ id: 'decimal-percentage', label: 'Percentage 0–100', constraintToken: 'Percentage', fields: [] },
	{
		id: 'decimal-max-value',
		label: 'Max decimal value',
		constraintToken: 'Max',
		fields: [{ key: 'max', label: 'Max', placeholder: '999999.99', inputType: 'number' }],
	},
];

const TEXT_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'text-not-empty', label: 'Text cannot be empty', constraintToken: 'NotEmpty', fields: [] },
	{
		id: 'text-min-length',
		label: 'Minimum length',
		constraintToken: 'MinLength',
		fields: [{ key: 'min', label: 'Min length', placeholder: '3', inputType: 'number' }],
	},
	{
		id: 'text-max-length',
		label: 'Maximum length',
		constraintToken: 'MaxLength',
		fields: [{ key: 'max', label: 'Max length', placeholder: '50', inputType: 'number' }],
	},
	{
		id: 'text-length-between',
		label: 'Length between',
		constraintToken: 'LengthRange',
		fields: [
			{ key: 'min', label: 'Min length', placeholder: '2', inputType: 'number' },
			{ key: 'max', label: 'Max length', placeholder: '50', inputType: 'number' },
		],
	},
	{
		id: 'text-one-of-list',
		label: 'Must be one of list',
		constraintToken: 'Allowed',
		fields: [{ key: 'values', label: 'Values', placeholder: 'Active, Pending, Closed', inputType: 'text' }],
	},
	{
		id: 'text-contains',
		label: 'Must contain text',
		constraintToken: 'Contains',
		fields: [{ key: 'value', label: 'Text', placeholder: '@', inputType: 'text' }],
	},
	{
		id: 'text-starts-with',
		label: 'Must start with',
		constraintToken: 'StartsWith',
		fields: [{ key: 'value', label: 'Prefix', placeholder: 'INV', inputType: 'text' }],
	},
	{ id: 'text-no-spaces', label: 'Must not contain spaces', constraintToken: 'NoSpaces', fields: [] },
];

const BIT_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'bit-true', label: 'Must be true', constraintToken: 'True', fields: [] },
	{ id: 'bit-false', label: 'Must be false', constraintToken: 'False', fields: [] },
];

const DATE_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'date-today-or-later', label: 'Date must be today or later', constraintToken: 'TodayOrLater', fields: [] },
	{ id: 'date-today-or-earlier', label: 'Date must be today or earlier', constraintToken: 'TodayOrEarlier', fields: [] },
	{
		id: 'date-after',
		label: 'Date must be after',
		constraintToken: 'After',
		fields: [{ key: 'date', label: 'Date', placeholder: '2026-01-01', inputType: 'text' }],
	},
	{
		id: 'date-before',
		label: 'Date must be before',
		constraintToken: 'Before',
		fields: [{ key: 'date', label: 'Date', placeholder: '2030-12-31', inputType: 'text' }],
	},
	{
		id: 'date-between',
		label: 'Date must be between',
		constraintToken: 'Range',
		fields: [
			{ key: 'from', label: 'From', placeholder: '2026-01-01', inputType: 'text' },
			{ key: 'to', label: 'To', placeholder: '2026-12-31', inputType: 'text' },
		],
	},
];

const DATETIME_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'datetime-now-or-later', label: 'Date/time must be now or later', constraintToken: 'NowOrLater', fields: [] },
	{ id: 'datetime-now-or-earlier', label: 'Date/time must be now or earlier', constraintToken: 'NowOrEarlier', fields: [] },
	{
		id: 'datetime-after',
		label: 'Date/time must be after',
		constraintToken: 'After',
		fields: [{ key: 'datetime', label: 'Date/time', placeholder: '2026-01-01T00:00:00', inputType: 'text' }],
	},
	{
		id: 'datetime-between',
		label: 'Date/time must be between',
		constraintToken: 'Range',
		fields: [
			{ key: 'from', label: 'From', placeholder: '2026-01-01T00:00:00', inputType: 'text' },
			{ key: 'to', label: 'To', placeholder: '2026-12-31T23:59:59', inputType: 'text' },
		],
	},
];

const TIME_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{
		id: 'time-between',
		label: 'Time must be between',
		constraintToken: 'Range',
		fields: [
			{ key: 'from', label: 'Start time', placeholder: '09:00:00', inputType: 'text' },
			{ key: 'to', label: 'End time', placeholder: '17:00:00', inputType: 'text' },
		],
	},
	{
		id: 'time-after',
		label: 'Time must be after',
		constraintToken: 'After',
		fields: [{ key: 'time', label: 'Time', placeholder: '08:00:00', inputType: 'text' }],
	},
	{
		id: 'time-before',
		label: 'Time must be before',
		constraintToken: 'Before',
		fields: [{ key: 'time', label: 'Time', placeholder: '18:00:00', inputType: 'text' }],
	},
];

const GUID_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'guid-not-empty', label: 'Cannot be empty GUID', constraintToken: 'NotEmptyGuid', fields: [] },
];

const JSON_VALUE_RULE_TEMPLATES: TableDesignerValueRuleTemplate[] = [
	{ id: 'json-valid', label: 'Must be valid JSON', constraintToken: 'ValidJson', fields: [] },
	{ id: 'json-null-or-valid', label: 'JSON can be null or valid', constraintToken: 'ValidJsonOrNull', fields: [] },
];

function valueRuleColumnRef(columnName: string): string {
	const trimmed = columnName.trim();
	return trimmed ? mssqlQ(trimmed) : '[{columnName}]';
}

function splitValueRuleList(raw: string): string[] {
	return raw.split(',').map((part) => part.trim()).filter(Boolean);
}

function quoteSqlTextLiteral(value: string): string {
	return `N'${value.replace(/'/g, "''")}'`;
}

function quoteSqlLiteral(value: string): string {
	return `'${value.replace(/'/g, "''")}'`;
}

function numericListSql(raw: string): string {
	return splitValueRuleList(raw)
		.filter((part) => /^[+-]?\d+(?:\.\d+)?$/.test(part))
		.join(', ');
}

function textListSql(raw: string): string {
	return splitValueRuleList(raw)
		.map((part) => quoteSqlTextLiteral(part))
		.join(', ');
}

function getValueRuleValue(values: Record<string, string>, key: string): string {
	return values[key]?.trim() ?? '';
}

function isMssqlJsonTextColumn(column: TableDesignerColumn): boolean {
	return column.type.trim().toUpperCase() === 'NVARCHAR' && column.size.trim().toUpperCase() === 'MAX';
}

// 🔍 SEARCH: "value rule templates by type" | "mssql value rule catalog"
// CRITICAL for next agent:
// 1) Value-rule templates are MSSQL-first because functions like LEN(), ISJSON(), GETDATE(), SYSDATETIME() are SQL Server-specific.
// 2) NVARCHAR(MAX) gets JSON templates in addition to the normal text templates.
// 3) Keep template ids stable — they drive generated CHECK SQL and named CK constraint suffixes.
export function getColumnValueRuleTemplates(driver: string, column: TableDesignerColumn): TableDesignerValueRuleTemplate[] {
	if (driver !== 'mssql') return [];
	const token = column.type.trim().toUpperCase();
	if (token === 'INT' || token === 'BIGINT' || token === 'SMALLINT' || token === 'TINYINT') return INTEGER_VALUE_RULE_TEMPLATES;
	if (token === 'DECIMAL' || token === 'NUMERIC' || token === 'MONEY' || token === 'SMALLMONEY') return DECIMAL_VALUE_RULE_TEMPLATES;
	if (token === 'BIT') return BIT_VALUE_RULE_TEMPLATES;
	if (token === 'DATE') return DATE_VALUE_RULE_TEMPLATES;
	if (token === 'DATETIME' || token === 'DATETIME2' || token === 'SMALLDATETIME' || token === 'DATETIMEOFFSET') return DATETIME_VALUE_RULE_TEMPLATES;
	if (token === 'TIME') return TIME_VALUE_RULE_TEMPLATES;
	if (token === 'UNIQUEIDENTIFIER') return GUID_VALUE_RULE_TEMPLATES;
	if (token === 'NVARCHAR' || token === 'VARCHAR' || token === 'NCHAR' || token === 'CHAR' || token === 'TEXT' || token === 'NTEXT') {
		return isMssqlJsonTextColumn(column)
			? [...TEXT_VALUE_RULE_TEMPLATES, ...JSON_VALUE_RULE_TEMPLATES]
			: TEXT_VALUE_RULE_TEMPLATES;
	}
	return [];
}

export function getRecommendedValueRuleTemplate(driver: string, column: TableDesignerColumn): TableDesignerValueRuleTemplate | null {
	const templates = getColumnValueRuleTemplates(driver, column);
	if (templates.length === 0) return null;
	const token = column.type.trim().toUpperCase();
	if (token === 'INT' || token === 'BIGINT' || token === 'SMALLINT' || token === 'TINYINT') return templates.find((t) => t.id === 'int-between') ?? templates[0];
	if (token === 'DECIMAL' || token === 'NUMERIC' || token === 'MONEY' || token === 'SMALLMONEY') return templates.find((t) => t.id === 'decimal-zero-or-more') ?? templates[0];
	if (isMssqlJsonTextColumn(column)) return templates.find((t) => t.id === 'json-valid') ?? templates[0];
	if (token === 'NVARCHAR' || token === 'VARCHAR' || token === 'NCHAR' || token === 'CHAR' || token === 'TEXT' || token === 'NTEXT') return templates.find((t) => t.id === 'text-not-empty') ?? templates[0];
	if (token === 'DATE') return templates.find((t) => t.id === 'date-today-or-later') ?? templates[0];
	if (token === 'DATETIME' || token === 'DATETIME2' || token === 'SMALLDATETIME' || token === 'DATETIMEOFFSET') return templates.find((t) => t.id === 'datetime-now-or-later') ?? templates[0];
	if (token === 'BIT') return null;
	if (token === 'UNIQUEIDENTIFIER') return templates.find((t) => t.id === 'guid-not-empty') ?? templates[0];
	return templates[0] ?? null;
}

// 🔍 SEARCH: "build value rule expression" | "generated CHECK condition"
// CRITICAL for next agent:
// 1) This returns the inner condition only — callers wrap it as CHECK (...).
// 2) Blank/missing template inputs intentionally return '' so incomplete rules never leak broken SQL into preview/create.
// 3) Column-name fallback must stay `[{columnName}]` so the UI mirrors the documented placeholder format.
export function buildValueRuleExpression(driver: string, column: TableDesignerColumn, templateId: string, values: Record<string, string>): string {
	if (driver !== 'mssql') return '';
	const columnRef = valueRuleColumnRef(column.name);
	const min = getValueRuleValue(values, 'min');
	const max = getValueRuleValue(values, 'max');
	const value = getValueRuleValue(values, 'value');
	const listValues = getValueRuleValue(values, 'values');
	const date = getValueRuleValue(values, 'date');
	const from = getValueRuleValue(values, 'from');
	const to = getValueRuleValue(values, 'to');
	const datetime = getValueRuleValue(values, 'datetime');
	const time = getValueRuleValue(values, 'time');

	switch (templateId) {
		case 'int-positive': return `${columnRef} > 0`;
		case 'int-zero-or-more': return `${columnRef} >= 0`;
		case 'int-between': return min && max ? `${columnRef} BETWEEN ${min} AND ${max}` : '';
		case 'int-one-of-list': {
			const items = numericListSql(listValues);
			return items ? `${columnRef} IN (${items})` : '';
		}
		case 'int-not-zero': return `${columnRef} <> 0`;
		case 'int-even': return `${columnRef} % 2 = 0`;
		case 'decimal-positive': return `${columnRef} > 0`;
		case 'decimal-zero-or-more': return `${columnRef} >= 0`;
		case 'decimal-between': return min && max ? `${columnRef} BETWEEN ${min} AND ${max}` : '';
		case 'decimal-percentage': return `${columnRef} BETWEEN 0 AND 100`;
		case 'decimal-max-value': return max ? `${columnRef} <= ${max}` : '';
		case 'text-not-empty': return `LEN(LTRIM(RTRIM(${columnRef}))) > 0`;
		case 'text-min-length': return min ? `LEN(${columnRef}) >= ${min}` : '';
		case 'text-max-length': return max ? `LEN(${columnRef}) <= ${max}` : '';
		case 'text-length-between': return min && max ? `LEN(${columnRef}) BETWEEN ${min} AND ${max}` : '';
		case 'text-one-of-list': {
			const items = textListSql(listValues);
			return items ? `${columnRef} IN (${items})` : '';
		}
		case 'text-contains': return value ? `${columnRef} LIKE ${quoteSqlTextLiteral(`%${value}%`)}` : '';
		case 'text-starts-with': return value ? `${columnRef} LIKE ${quoteSqlTextLiteral(`${value}%`)}` : '';
		case 'text-no-spaces': return `${columnRef} NOT LIKE N'% %'`;
		case 'bit-true': return `${columnRef} = 1`;
		case 'bit-false': return `${columnRef} = 0`;
		case 'date-today-or-later': return `${columnRef} >= CONVERT(date, GETDATE())`;
		case 'date-today-or-earlier': return `${columnRef} <= CONVERT(date, GETDATE())`;
		case 'date-after': return date ? `${columnRef} >= ${quoteSqlLiteral(date)}` : '';
		case 'date-before': return date ? `${columnRef} <= ${quoteSqlLiteral(date)}` : '';
		case 'date-between': return from && to ? `${columnRef} BETWEEN ${quoteSqlLiteral(from)} AND ${quoteSqlLiteral(to)}` : '';
		case 'datetime-now-or-later': return `${columnRef} >= SYSDATETIME()`;
		case 'datetime-now-or-earlier': return `${columnRef} <= SYSDATETIME()`;
		case 'datetime-after': return datetime ? `${columnRef} >= ${quoteSqlLiteral(datetime)}` : '';
		case 'datetime-between': return from && to ? `${columnRef} BETWEEN ${quoteSqlLiteral(from)} AND ${quoteSqlLiteral(to)}` : '';
		case 'time-between': return from && to ? `${columnRef} BETWEEN ${quoteSqlLiteral(from)} AND ${quoteSqlLiteral(to)}` : '';
		case 'time-after': return time ? `${columnRef} >= ${quoteSqlLiteral(time)}` : '';
		case 'time-before': return time ? `${columnRef} <= ${quoteSqlLiteral(time)}` : '';
		case 'guid-not-empty': return `${columnRef} <> '00000000-0000-0000-0000-000000000000'`;
		case 'json-valid': return `ISJSON(${columnRef}) = 1`;
		case 'json-null-or-valid': return `${columnRef} IS NULL OR ISJSON(${columnRef}) = 1`;
		default: return '';
	}
}

export function buildValueRuleSqlPreview(checkExpression: string): string {
	const condition = checkExpression.trim();
	return condition ? `CHECK (${condition})` : '';
}

export function makeTableDesignerColumn(spec: DbDriverColumnSpec, overrides: Partial<TableDesignerColumn> = {}): TableDesignerColumn {
	const effectiveType = overrides.type ?? spec.defaultType;
	const defSize = effectiveType === spec.defaultType ? (spec.defaultSize ?? '') : '';
	const defScale = effectiveType === spec.defaultType ? (spec.defaultScale ?? '') : '';
	return {
		id: crypto.randomUUID(),
		name: '',
		type: spec.defaultType,
		pk: false,
		autoincrement: false,
		increment: 1,
		seed: 1,
		notNull: false,
		unique: false,
		size: defSize,
		scale: defScale,
		defaultValue: '',
		check: '',
		valueRuleTemplateId: '',
		valueRuleValues: {},
		collation: '',
		fkEnabled: false,
		fkTable: '',
		fkField: '',
		originalName: '',
		isExisting: false,
		originalType: effectiveType,
		originalNotNull: false,
		originalDefault: '',
		...overrides,
	};
}

export function validateMssqlSize(sqlToken: string, size: string, scale: string): string | null {
	const rule = findType('mssql', sqlToken)?.sizeRule;
	if (!rule) return null;
	// 🔍 SEARCH: "validateMssqlSize MAX normalize" — accept max/Max/MAX as MAX for int-or-max types
	const s = size.trim().toUpperCase() === 'MAX' ? 'MAX' : size.trim();
	const sc = scale.trim();
	if (rule.kind === 'none') return s ? rule.errorMsg : null;
	if (!s) return null;
	if (rule.kind === 'int-or-max') {
		if (s === 'MAX') return null;
		const n = parseInt(s, 10);
		return (!isNaN(n) && String(n) === s && n >= rule.min! && n <= rule.max!) ? null : rule.errorMsg;
	}
	if (rule.kind === 'int' || rule.kind === 'time-precision') {
		const n = parseInt(s, 10);
		return (!isNaN(n) && String(n) === s && n >= rule.min! && n <= rule.max!) ? null : rule.errorMsg;
	}
	if (rule.kind === 'precision-scale') {
		const p = parseInt(s, 10);
		if (isNaN(p) || String(p) !== s || p < rule.min! || p > rule.max!) return rule.errorMsg;
		if (sc) {
			const scN = parseInt(sc, 10);
			if (isNaN(scN) || String(scN) !== sc || scN < 0 || scN > p) return rule.errorMsg;
		}
		return null;
	}
	return null;
}

export function sanitizeMssqlConstraintToken(value: string): string {
	const sanitized = value
		.trim()
		.replace(/[\[\]]/g, '')
		.replace(/[^A-Za-z0-9_@$#]+/g, '_')
		.replace(/^_+|_+$/g, '');
	return sanitized || 'x';
}

export function buildMssqlConstraintName(prefix: 'PK' | 'UQ' | 'FK', rawTable: string, rawColumn?: string): string {
	const tableToken = sanitizeMssqlConstraintToken(rawTable);
	const columnToken = rawColumn ? `_${sanitizeMssqlConstraintToken(rawColumn)}` : '';
	return `${prefix}_${tableToken}${columnToken}`;
}

export function buildMssqlCheckConstraintName(rawTable: string, rawColumn: string, rawRuleName: string): string {
	const tableToken = sanitizeMssqlConstraintToken(rawTable);
	const columnToken = sanitizeMssqlConstraintToken(rawColumn);
	const ruleToken = sanitizeMssqlConstraintToken(rawRuleName);
	return `CK_${tableToken}_${columnToken}_${ruleToken}`;
}

export function normalizeMssqlObjectName(value: string): string {
	return value.trim();
}

export function formatSqlLiteral(raw: string): string {
	const dv = raw.trim();
	const bare = /^[\d.\-+]/.test(dv) || dv.toUpperCase() === 'NULL' || dv.startsWith('(');
	return bare ? dv : `'${dv.replace(/'/g, "''")}'`;
}

export function mssqlQ(value: string): string {
	return `[${value.replace(/]/g, ']]')}]`;
}

export function mssqlQs(value: string): string {
	return (MSSQL_SAFE_ID.test(value) && !isReservedKeyword('mssql', value)) ? value : mssqlQ(value);
}

export function buildMssqlTypeSuffix(column: TableDesignerColumn): string {
	const typeInfo = findType('mssql', column.type);
	const sizeRule = typeInfo?.sizeRule;
	const normalizedSize = column.size.trim().toUpperCase() === 'MAX' ? 'MAX' : column.size.trim();
	if (!sizeRule || sizeRule.kind === 'none' || !normalizedSize) return '';
	return sizeRule.kind === 'precision-scale' && column.scale.trim()
		? `(${normalizedSize},${column.scale.trim()})`
		: `(${normalizedSize})`;
}

export function buildMssqlColumnDefinition(column: TableDesignerColumn): string {
	const typeInfo = findType('mssql', column.type);
	let line = `${mssqlQs(column.name.trim())} ${column.type}${buildMssqlTypeSuffix(column)}`;
	if (column.autoincrement && typeInfo?.supportsAutoincrement) line += ` IDENTITY(${column.seed},${column.increment})`;
	if (typeInfo?.supportsCollation && column.collation) line += ` COLLATE ${column.collation}`;
	line += column.notNull || column.pk ? ' NOT NULL' : ' NULL';
	if (column.defaultValue.trim()) line += ` DEFAULT ${formatSqlLiteral(column.defaultValue)}`;
	return line;
}

export function buildMssqlCheckConstraintClause(column: TableDesignerColumn, tableNameSql: string): string | null {
	const condition = column.check.trim();
	const columnName = column.name.trim();
	if (!condition || !columnName) return null;
	const template = getColumnValueRuleTemplates('mssql', column).find((item) => item.id === column.valueRuleTemplateId);
	const constraintName = buildMssqlCheckConstraintName(tableNameSql, columnName, template?.constraintToken ?? 'Rule');
	return `CONSTRAINT ${mssqlQ(constraintName)} CHECK (${condition})`;
}

export function buildMssqlAddColumnStatements(column: TableDesignerColumn, schemaName: string, tableNameSql: string): string[] {
	const tableTarget = `${mssqlQs(schemaName)}.${mssqlQs(tableNameSql)}`;
	const lines = [`ALTER TABLE ${tableTarget} ADD ${buildMssqlColumnDefinition(column)};`];
	if (column.pk) {
		lines.push(`ALTER TABLE ${tableTarget} ADD CONSTRAINT ${mssqlQs(buildMssqlConstraintName('PK', tableNameSql, column.name.trim()))} PRIMARY KEY (${mssqlQs(column.name.trim())});`);
	}
	if (column.unique && !column.pk) {
		lines.push(`ALTER TABLE ${tableTarget} ADD CONSTRAINT ${mssqlQs(buildMssqlConstraintName('UQ', tableNameSql, column.name.trim()))} UNIQUE (${mssqlQs(column.name.trim())});`);
	}
	const checkConstraint = buildMssqlCheckConstraintClause(column, tableNameSql);
	if (checkConstraint) {
		lines.push(`ALTER TABLE ${tableTarget} ADD ${checkConstraint};`);
	}
	if (column.fkEnabled && column.fkTable && column.fkField) {
		lines.push(`ALTER TABLE ${tableTarget} ADD CONSTRAINT ${mssqlQs(buildMssqlConstraintName('FK', tableNameSql, column.name.trim()))} FOREIGN KEY (${mssqlQs(column.name.trim())}) REFERENCES ${mssqlQs(column.fkTable)} (${mssqlQs(column.fkField)});`);
	}
	return lines;
}

// 🔍 SEARCH: "buildMssqlAlterColumnSql" | "mssql alter column helper"
// CRITICAL for next agent:
// 1) SQL Server ALTER COLUMN supports type/size/scale/nullability changes for an existing column.
// 2) Defaults/check/FK/PK/UNIQUE are handled elsewhere — do NOT append them here or SQL Server will reject the statement.
// 3) Keep nullability explicit so widening DECIMAL(10,2) -> DECIMAL(12,2) preserves the original NULL/NOT NULL state.
export function buildMssqlAlterColumnSql(column: TableDesignerColumn, schemaName: string, tableNameSql: string): string {
	const tableTarget = `${mssqlQs(schemaName)}.${mssqlQs(tableNameSql)}`;
	const typeInfo = findType('mssql', column.type);
	let line = `ALTER TABLE ${tableTarget} ALTER COLUMN ${mssqlQs(column.name.trim())} ${column.type}${buildMssqlTypeSuffix(column)}`;
	if (typeInfo?.supportsCollation && column.collation) line += ` COLLATE ${column.collation}`;
	line += column.notNull || column.pk ? ' NOT NULL' : ' NULL';
	return `${line};`;
}

export function buildMssqlRenameColumnSql(schemaName: string, tableNameSql: string, oldName: string, newName: string): string {
	const targetPath = `${mssqlQ(schemaName)}.${mssqlQ(tableNameSql)}.${mssqlQ(oldName)}`.replace(/'/g, "''");
	const nextName = normalizeMssqlObjectName(newName).replace(/'/g, "''");
	return `EXEC sp_rename N'${targetPath}', N'${nextName}', 'COLUMN';`;
}

export function sizePlaceholder(sqlToken: string): string {
	const rule = findType('mssql', sqlToken)?.sizeRule;
	if (!rule || rule.kind === 'none') return '';
	if (rule.kind === 'int-or-max') return 'n or MAX';
	if (rule.kind === 'precision-scale') return 'p';
	if (rule.kind === 'time-precision') return '0–7';
	return '';
}

export function normalizeMssqlFkDimension(value: string): string {
	const trimmed = value.trim();
	return trimmed.toUpperCase() === 'MAX' ? 'MAX' : trimmed;
}

export function readNumericField(value: unknown): number | null {
	if (value === null || value === undefined || value === '') return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

export function buildMssqlFkFieldOption(row: Record<string, unknown>): TableDesignerFkFieldOption {
	const type = String(row['data_type'] ?? '').trim().toUpperCase();
	const sizeRule = findType('mssql', type)?.sizeRule;
	const maxLength = readNumericField(row['max_length']);
	const precision = readNumericField(row['precision']);
	const scaleValue = readNumericField(row['scale']);
	let size = '';
	let scale = '';
	if (sizeRule?.kind === 'int-or-max') {
		if (maxLength === -1) size = 'MAX';
		else if (maxLength !== null && maxLength > 0) size = /^(NCHAR|NVARCHAR)$/.test(type) ? String(maxLength / 2) : String(maxLength);
	} else if (sizeRule?.kind === 'precision-scale') {
		if (precision !== null && precision > 0) size = String(precision);
		if (scaleValue !== null && scaleValue >= 0) scale = String(scaleValue);
	} else if (sizeRule?.kind === 'int') {
		if (precision !== null && precision > 0) size = String(precision);
	} else if (sizeRule?.kind === 'time-precision') {
		if (scaleValue !== null && scaleValue >= 0) size = String(scaleValue);
	}
	return {
		name: String(row['name'] ?? ''),
		type,
		size,
		scale,
	};
}

export function mssqlFkSignatureMatches(source: TableDesignerColumn, target: TableDesignerFkFieldOption): boolean {
	return source.type.trim().toUpperCase() === target.type.trim().toUpperCase()
		&& normalizeMssqlFkDimension(source.size) === normalizeMssqlFkDimension(target.size)
		&& normalizeMssqlFkDimension(source.scale) === normalizeMssqlFkDimension(target.scale);
}

export function isFirstColumnIdLikeName(name: string): boolean {
	const normalized = name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
	return normalized === 'id' || normalized.endsWith('id');
}
