// 🔍 SEARCH: "mssql filtered index templates" | "filtered index WHERE template system"
// CRITICAL for next agent:
// 1) All templates produce MSSQL-safe predicates only (no LIKE, BETWEEN, OR, functions on columns).
// 2) getMssqlFilteredIndexColumnCategory normalizes the raw MSSQL type token (strips size/precision).
// 3) isMssqlFilteredIndexTemplateCompatible enforces strict type gating — wrong-type templates never shown.
// 4) Column-name recommended templates also check type compatibility before appearing.

import type { BackendSchemaColumn } from '../types/db1hub.types';

export type MssqlFilteredIndexColumnCategory = 'bit' | 'number' | 'date' | 'text' | 'other';
export type MssqlFilteredIndexTemplateGroup = 'recommended' | 'common' | 'status' | 'dates' | 'numbers';

export interface MssqlFilteredIndexTemplate {
	id: string;
	label: string;
	description: string;
	group: MssqlFilteredIndexTemplateGroup;
	columnTypeCategories: Array<MssqlFilteredIndexColumnCategory | 'nullable' | 'any'>;
	isRecommended?: boolean;
	requiresValue?: boolean;
	requiresValueList?: boolean;
	buildWhere: (ctx: {
		columnName: string;
		value?: string | number | boolean;
		values?: Array<string | number>;
	}) => string;
}

// 🔍 SEARCH: "quoteMssqlIdentifier" — brackets + escape ] → ]]
export function quoteMssqlIdentifier(name: string): string {
	return `[${name.replace(/]/g, ']]')}]`;
}

// 🔍 SEARCH: "normalizeMssqlType" — strips size/precision: nvarchar(50) → nvarchar, datetime2(7) → datetime2
function normalizeMssqlType(rawType: string): string {
	return rawType.replace(/\(.*\)$/, '').trim().toLowerCase();
}

const NUMBER_TYPES = new Set([
	'int', 'bigint', 'smallint', 'tinyint',
	'decimal', 'numeric', 'float', 'real',
	'money', 'smallmoney',
]);

const DATE_TYPES = new Set([
	'date', 'datetime', 'datetime2', 'smalldatetime',
	'datetimeoffset', 'time',
]);

const TEXT_TYPES = new Set([
	'varchar', 'nvarchar', 'char', 'nchar',
	'text', 'ntext', 'uniqueidentifier', 'xml',
]);

// 🔍 SEARCH: "getMssqlFilteredIndexColumnCategory" — maps raw MSSQL type to category for strict template gating
export function getMssqlFilteredIndexColumnCategory(
	column: BackendSchemaColumn,
): MssqlFilteredIndexColumnCategory {
	const norm = normalizeMssqlType(column.data_type);
	if (norm === 'bit') return 'bit';
	if (NUMBER_TYPES.has(norm)) return 'number';
	if (DATE_TYPES.has(norm)) return 'date';
	if (TEXT_TYPES.has(norm)) return 'text';
	return 'other';
}

// 🔍 SEARCH: "MSSQL_FILTERED_INDEX_TEMPLATES" — all standard filtered index templates
export const MSSQL_FILTERED_INDEX_TEMPLATES: MssqlFilteredIndexTemplate[] = [
	// ── Common / nullable ──
	{
		id: 'common-not-null',
		label: 'Has a value',
		description: 'Only rows where column is not NULL',
		group: 'common',
		columnTypeCategories: ['nullable', 'any'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} IS NOT NULL`,
	},
	{
		id: 'common-is-null',
		label: 'Is empty (NULL)',
		description: 'Only rows where column is NULL',
		group: 'common',
		columnTypeCategories: ['nullable', 'any'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} IS NULL`,
	},

	// ── Boolean / bit ──
	{
		id: 'bit-true',
		label: 'Is true',
		description: 'Only rows where flag = 1',
		group: 'status',
		columnTypeCategories: ['bit'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} = 1`,
	},
	{
		id: 'bit-false',
		label: 'Is false',
		description: 'Only rows where flag = 0',
		group: 'status',
		columnTypeCategories: ['bit'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} = 0`,
	},

	// ── Text / status ──
	{
		id: 'text-equals',
		label: 'Equals value',
		description: "Only rows matching a specific text value (default: 'Active')",
		group: 'status',
		columnTypeCategories: ['text'],
		requiresValue: true,
		buildWhere: ({ columnName, value }) =>
			`${quoteMssqlIdentifier(columnName)} = N'${String(value ?? 'Active').replace(/'/g, "''")}'`,
	},
	{
		id: 'text-in-list',
		label: 'Is one of',
		description: "Only rows where value is in a set (default: 'New','Pending','Open')",
		group: 'status',
		columnTypeCategories: ['text'],
		requiresValueList: true,
		buildWhere: ({ columnName, values }) => {
			const list = (values && values.length > 0 ? values : ['New', 'Pending', 'Open'])
				.map((v) => `N'${String(v).replace(/'/g, "''")}'`)
				.join(', ');
			return `${quoteMssqlIdentifier(columnName)} IN (${list})`;
		},
	},
	{
		id: 'text-not',
		label: 'Is not',
		description: "Exclude a specific text value (default: 'Deleted')",
		group: 'status',
		columnTypeCategories: ['text'],
		requiresValue: true,
		buildWhere: ({ columnName, value }) =>
			`${quoteMssqlIdentifier(columnName)} <> N'${String(value ?? 'Deleted').replace(/'/g, "''")}'`,
	},

	// ── Dates ──
	{
		id: 'date-on-or-after',
		label: 'On or after date',
		description: 'Only rows on or after a given date (default: 2026-01-01)',
		group: 'dates',
		columnTypeCategories: ['date'],
		requiresValue: true,
		buildWhere: ({ columnName, value }) =>
			`${quoteMssqlIdentifier(columnName)} >= '${String(value ?? '2026-01-01')}'`,
	},
	{
		id: 'date-before',
		label: 'Before date',
		description: 'Only rows before a given date (default: 2026-01-01)',
		group: 'dates',
		columnTypeCategories: ['date'],
		requiresValue: true,
		buildWhere: ({ columnName, value }) =>
			`${quoteMssqlIdentifier(columnName)} < '${String(value ?? '2026-01-01')}'`,
	},

	// ── Numbers ──
	{
		id: 'num-gt-zero',
		label: 'Greater than zero',
		description: 'Only rows where value > 0',
		group: 'numbers',
		columnTypeCategories: ['number'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} > 0`,
	},
	{
		id: 'num-gte-zero',
		label: 'At least zero',
		description: 'Only rows where value >= 0',
		group: 'numbers',
		columnTypeCategories: ['number'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} >= 0`,
	},
	{
		id: 'num-high-priority',
		label: 'High priority',
		description: 'Only rows where value >= 80',
		group: 'numbers',
		columnTypeCategories: ['number'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} >= 80`,
	},
];

// 🔍 SEARCH: "RECOMMENDED_SPECS" — column-name-driven recommended templates with type checks
interface RecommendedSpec {
	columnNameLower: string;
	id: string;
	label: string;
	description: string;
	requiredCategories: MssqlFilteredIndexColumnCategory[];
	buildWhere: (ctx: { columnName: string; allColumns: BackendSchemaColumn[] }) => string | null;
}

const RECOMMENDED_SPECS: RecommendedSpec[] = [
	{
		columnNameLower: 'deletedat',
		id: 'rec-deletedat-not-deleted',
		label: 'Not deleted rows',
		description: 'Excludes soft-deleted rows — [DeletedAt] IS NULL',
		requiredCategories: ['date', 'other'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} IS NULL`,
	},
	{
		columnNameLower: 'deletedat',
		id: 'rec-deletedat-deleted-only',
		label: 'Soft-deleted rows only',
		description: 'Only rows that have been soft-deleted — [DeletedAt] IS NOT NULL',
		requiredCategories: ['date', 'other'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} IS NOT NULL`,
	},
	{
		columnNameLower: 'isdeleted',
		id: 'rec-isdeleted-not-deleted',
		label: 'Not deleted rows',
		description: '[IsDeleted] = 0',
		requiredCategories: ['bit', 'number'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} = 0`,
	},
	{
		columnNameLower: 'isactive',
		id: 'rec-isactive-active-only',
		label: 'Active rows only',
		description: '[IsActive] = 1',
		requiredCategories: ['bit', 'number'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} = 1`,
	},
	{
		columnNameLower: 'processedat',
		id: 'rec-processedat-unprocessed',
		label: 'Unprocessed queue items',
		description: '[ProcessedAt] IS NULL',
		requiredCategories: ['date', 'other'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} IS NULL`,
	},
	{
		columnNameLower: 'status',
		id: 'rec-status-failed',
		label: 'Failed jobs only',
		description: "[Status] = N'Failed'",
		requiredCategories: ['text'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} = N'Failed'`,
	},
	{
		columnNameLower: 'status',
		id: 'rec-status-open',
		label: 'Open work items',
		description: "[Status] IN (N'Open', N'Pending', N'InProgress')",
		requiredCategories: ['text'],
		buildWhere: ({ columnName }) =>
			`${quoteMssqlIdentifier(columnName)} IN (N'Open', N'Pending', N'InProgress')`,
	},
	{
		columnNameLower: 'email',
		id: 'rec-email-valid',
		label: 'Valid email rows',
		description: '[Email] IS NOT NULL',
		requiredCategories: ['text'],
		buildWhere: ({ columnName }) => `${quoteMssqlIdentifier(columnName)} IS NOT NULL`,
	},
	{
		columnNameLower: 'publishedat',
		id: 'rec-published-content',
		label: 'Published content',
		description: '[PublishedAt] IS NOT NULL (and [DeletedAt] IS NULL when available)',
		requiredCategories: ['date', 'other'],
		buildWhere: ({ columnName, allColumns }) => {
			const deletedAt = allColumns.find((c) => c.name.toLowerCase() === 'deletedat');
			if (deletedAt) {
				return `${quoteMssqlIdentifier(columnName)} IS NOT NULL AND ${quoteMssqlIdentifier(deletedAt.name)} IS NULL`;
			}
			return `${quoteMssqlIdentifier(columnName)} IS NOT NULL`;
		},
	},
];

// 🔍 SEARCH: "isMssqlFilteredIndexTemplateCompatible" — strict type-gate: returns false if template is wrong for column type
export function isMssqlFilteredIndexTemplateCompatible(
	template: MssqlFilteredIndexTemplate,
	column: BackendSchemaColumn,
): boolean {
	const cat = getMssqlFilteredIndexColumnCategory(column);
	for (const allowed of template.columnTypeCategories) {
		if (allowed === 'any') return true;
		if (allowed === 'nullable') return column.nullable !== false;
		if (allowed === cat) return true;
	}
	return false;
}

// 🔍 SEARCH: "getMssqlFilteredIndexTemplatesForColumn" — returns type-gated + recommended templates for a filter column
// CRITICAL for next agent:
// 1) Recommended templates come first, then standard templates filtered by column type.
// 2) Column-name recommended templates also check actual column type compatibility.
// 3) Standard common/nullable templates only show when column.nullable !== false.
export function getMssqlFilteredIndexTemplatesForColumn(
	column: BackendSchemaColumn,
	allColumns: BackendSchemaColumn[],
): MssqlFilteredIndexTemplate[] {
	const cat = getMssqlFilteredIndexColumnCategory(column);
	const colNameLower = column.name.toLowerCase();

	// Recommended templates based on column name + type
	const recommended: MssqlFilteredIndexTemplate[] = [];
	for (const spec of RECOMMENDED_SPECS) {
		if (spec.columnNameLower !== colNameLower) continue;
		if (!spec.requiredCategories.includes(cat)) continue;
		const built = spec.buildWhere({ columnName: column.name, allColumns });
		if (!built) continue;
		const capturedSql = built;
		recommended.push({
			id: spec.id,
			label: spec.label,
			description: spec.description,
			group: 'recommended',
			columnTypeCategories: ['any'],
			isRecommended: true,
			buildWhere: () => capturedSql,
		});
	}

	// Standard templates — strict type gate
	const standard = MSSQL_FILTERED_INDEX_TEMPLATES.filter((t) =>
		isMssqlFilteredIndexTemplateCompatible(t, column),
	);

	return [...recommended, ...standard];
}

// 🔍 SEARCH: "buildMssqlFilteredIndexWhere" — thin wrapper for calling a template's buildWhere
export function buildMssqlFilteredIndexWhere(
	template: MssqlFilteredIndexTemplate,
	ctx: { columnName: string; value?: string | number | boolean; values?: Array<string | number> },
): string {
	return template.buildWhere(ctx);
}

// 🔍 SEARCH: "validateMssqlFilteredIndexWhere" — conservative WHERE predicate validator
// Returns error string if invalid, null if ok.
export function validateMssqlFilteredIndexWhere(whereExpr: string): string | null {
	const expr = whereExpr.trim();
	if (!expr) return 'WHERE condition cannot be empty for a filtered index.';
	if (/;/.test(expr)) return 'Semicolons are not allowed in a filtered index predicate.';
	if (/--/.test(expr) || /\/\*/.test(expr)) return 'Comments are not allowed in a filtered index predicate.';
	const forbidden: Array<{ pattern: RegExp; label: string }> = [
		{ pattern: /\bLEFT\s*\(/i, label: 'LEFT(...)' },
		{ pattern: /\bLIKE\b/i, label: 'LIKE' },
		{ pattern: /\bYEAR\s*\(/i, label: 'YEAR(...)' },
		{ pattern: /\bBETWEEN\b/i, label: 'BETWEEN' },
		{ pattern: /\bOR\b/i, label: 'OR' },
	];
	for (const { pattern, label } of forbidden) {
		if (pattern.test(expr)) {
			return `Unsupported predicate: ${label}. Filtered indexes only support simple comparisons (IS NULL, IS NOT NULL, =, <>, >, >=, <, <=, IN, AND).`;
		}
	}
	return null;
}
