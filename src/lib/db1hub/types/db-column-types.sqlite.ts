// 🔍 SEARCH: "sqlite column type spec" | "sqlite type affinity"
// CRITICAL for next agent:
// 1) Two groups: "Normal" (5 base affinities) and "STRICT" (6 strict types)
// 2) Filter logic in CreateTablePanel uses strictAllowed + strictOnly per-type flags:
//    - non-strict mode: hide types where strictOnly=true  → shows "Normal" group only
//    - strict mode:     hide types where !strictAllowed   → shows "STRICT" group only
// 3) AUTOINCREMENT is only valid on INTEGER PRIMARY KEY — enforced by supportsAutoincrement
// 4) This file self-registers — just import it once at app startup or in CreateTablePanel
import { registerDriver, type DbDriverColumnSpec } from './db-column-types';

const SQLITE_SPEC: DbDriverColumnSpec = {
	driver: 'sqlite',
	label: 'SQLite',
	defaultType: 'TEXT',

	collations: ['BINARY', 'NOCASE', 'RTRIM'],

	supportsSchemas: true,
	schemaNames: ['main', 'temp'],

	advancedOptions: [
		{ key: 'withoutRowid', label: 'WITHOUT ROWID', description: 'No hidden SQLite rowid. The primary key is used instead.' },
		{ key: 'strict',       label: 'STRICT',        description: 'Use STRICT for stronger type checking and more predictable SQL behavior.' },
	],

	typeGroups: [
		// 🔍 SEARCH: "sqlite normal types" — shown only when STRICT is OFF
		{
			groupLabel: 'Normal',
			types: [
				{
					label: 'INTEGER',
					sqlToken: 'INTEGER',
					description: 'Signed integer up to 8 bytes. Supports AUTOINCREMENT on PRIMARY KEY.',
					affinity: 'integer',
					supportsAutoincrement: true,
					supportsCollation: false,
				},
				{
					label: 'TEXT',
					sqlToken: 'TEXT',
					description: 'UTF-8 / UTF-16 text string.',
					affinity: 'text',
					supportsAutoincrement: false,
					supportsCollation: true,
				},
				{
					label: 'BLOB',
					sqlToken: 'BLOB',
					description: 'Raw binary data, stored exactly as-is.',
					affinity: 'blob',
					supportsAutoincrement: false,
					supportsCollation: false,
				},
				{
					label: 'REAL',
					sqlToken: 'REAL',
					description: 'IEEE 754 8-byte floating point.',
					affinity: 'real',
					supportsAutoincrement: false,
					supportsCollation: false,
				},
				{
					label: 'NUMERIC',
					sqlToken: 'NUMERIC',
					description: 'Stores as INTEGER or REAL if lossless, otherwise TEXT. Not allowed in STRICT tables.',
					affinity: 'numeric',
					supportsAutoincrement: false,
					supportsCollation: false,
				},
			],
		},

		// 🔍 SEARCH: "sqlite strict types" — shown only when STRICT is ON
		// All 6 types allowed in STRICT tables (SQLite ≥ 3.37)
		{
			groupLabel: 'STRICT',
			types: [
				{
					label: 'INT',
					sqlToken: 'INT',
					description: 'Signed integer. STRICT-only alias (distinct from INTEGER affinity rules).',
					affinity: 'integer',
					supportsAutoincrement: true,
					supportsCollation: false,
					strictAllowed: true,
					strictOnly: true,
				},
				{
					label: 'INTEGER',
					sqlToken: 'INTEGER',
					description: 'Signed integer up to 8 bytes. Supports AUTOINCREMENT on PRIMARY KEY.',
					affinity: 'integer',
					supportsAutoincrement: true,
					supportsCollation: false,
					strictAllowed: true,
					strictOnly: true,
				},
				{
					label: 'REAL',
					sqlToken: 'REAL',
					description: 'IEEE 754 8-byte floating point.',
					affinity: 'real',
					supportsAutoincrement: false,
					supportsCollation: false,
					strictAllowed: true,
					strictOnly: true,
				},
				{
					label: 'TEXT',
					sqlToken: 'TEXT',
					description: 'UTF-8 / UTF-16 text string.',
					affinity: 'text',
					supportsAutoincrement: false,
					supportsCollation: true,
					strictAllowed: true,
					strictOnly: true,
				},
				{
					label: 'BLOB',
					sqlToken: 'BLOB',
					description: 'Raw binary data, stored exactly as-is.',
					affinity: 'blob',
					supportsAutoincrement: false,
					supportsCollation: false,
					strictAllowed: true,
					strictOnly: true,
				},
				{
					label: 'ANY',
					sqlToken: 'ANY',
					description: 'STRICT-only: accepts any value without coercion. Preserves the inserted type exactly.',
					affinity: 'blob',
					supportsAutoincrement: false,
					supportsCollation: false,
					strictAllowed: true,
					strictOnly: true,
				},
			],
		},
	],

	identifierQuoteOpen:  '"',
	identifierQuoteClose: '"',
};

registerDriver(SQLITE_SPEC);

export { SQLITE_SPEC };
