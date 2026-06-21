// 🔍 SEARCH: "postgres column type spec" | "postgresql type registry"
// CRITICAL for next agent:
// 1) PostgreSQL has no type affinity — types are strict and enforced by the server
// 2) SERIAL / BIGSERIAL are legacy shorthand for sequences — supportsAutoincrement marks them
// 3) IDENTITY columns (GENERATED ALWAYS AS IDENTITY) is the modern replacement — use supportsAutoincrement too
// 4) Collation in PostgreSQL is per-column COLLATE "locale" — collations list provides common options
// 5) PostgreSQL supports IF NOT EXISTS on CREATE TABLE and schemas (search_path)
// 6) This file self-registers — import it once at startup or in CreateTablePanel
import { registerDriver, type DbDriverColumnSpec } from './db-column-types';

const POSTGRES_SPEC: DbDriverColumnSpec = {
	driver: 'postgres',
	label: 'PostgreSQL',
	defaultType: 'TEXT',

	collations: ['default', 'C', 'POSIX', 'en-US-x-icu', 'en-US-u-ks-level2'],

	supportsIfNotExists: true,
	supportsSchemas: true,
	schemaNames: ['public', 'pg_catalog', 'information_schema'],

	advancedOptions: [
		{
			key: 'unlogged',
			label: 'UNLOGGED',
			description: 'Table is not crash-safe (no WAL). Faster writes; data lost on crash.',
		},
		{
			key: 'temporary',
			label: 'TEMPORARY',
			description: 'Session-scoped temporary table — dropped automatically on disconnect.',
		},
	],

	typeGroups: [
		// ── Integer types ────────────────────────────────────────────────
		{
			groupLabel: 'Integer',
			types: [
				{
					label: 'SMALLINT',
					sqlToken: 'SMALLINT',
					description: '2-byte signed integer. Range: −32,768 to 32,767.',
					affinity: 'smallint',
				},
				{
					label: 'INTEGER',
					sqlToken: 'INTEGER',
					description: '4-byte signed integer. Range: −2.1B to 2.1B.',
					affinity: 'integer',
				},
				{
					label: 'BIGINT',
					sqlToken: 'BIGINT',
					description: '8-byte signed integer. Range: −9.2×10¹⁸ to 9.2×10¹⁸.',
					affinity: 'bigint',
				},
				{
					label: 'SERIAL',
					sqlToken: 'SERIAL',
					description: '4-byte auto-incrementing integer (creates a sequence). Legacy — prefer IDENTITY.',
					affinity: 'integer',
					supportsAutoincrement: true,
				},
				{
					label: 'BIGSERIAL',
					sqlToken: 'BIGSERIAL',
					description: '8-byte auto-incrementing integer (creates a sequence). Legacy — prefer IDENTITY.',
					affinity: 'bigint',
					supportsAutoincrement: true,
				},
				{
					label: 'SMALLSERIAL',
					sqlToken: 'SMALLSERIAL',
					description: '2-byte auto-incrementing integer (creates a sequence).',
					affinity: 'smallint',
					supportsAutoincrement: true,
				},
			],
		},

		// ── Floating-point ───────────────────────────────────────────────
		{
			groupLabel: 'Floating-point',
			types: [
				{
					label: 'REAL',
					sqlToken: 'REAL',
					description: '4-byte IEEE 754 single-precision float.',
					affinity: 'real',
				},
				{
					label: 'DOUBLE PRECISION',
					sqlToken: 'DOUBLE PRECISION',
					description: '8-byte IEEE 754 double-precision float.',
					affinity: 'double precision',
				},
				{
					label: 'NUMERIC(p,s)',
					sqlToken: 'NUMERIC(10,2)',
					description: 'Exact decimal with user-specified precision and scale.',
					affinity: 'numeric',
				},
				{
					label: 'DECIMAL(p,s)',
					sqlToken: 'DECIMAL(10,2)',
					description: 'Alias for NUMERIC — exact decimal.',
					affinity: 'numeric',
				},
				{
					label: 'MONEY',
					sqlToken: 'MONEY',
					description: '8-byte monetary amount. Locale-aware. Avoid in portable schemas.',
					affinity: 'money',
				},
			],
		},

		// ── Text / character ─────────────────────────────────────────────
		{
			groupLabel: 'Text',
			types: [
				{
					label: 'TEXT',
					sqlToken: 'TEXT',
					description: 'Variable-length string with no length limit. Preferred text type.',
					affinity: 'text',
					supportsCollation: true,
				},
				{
					label: 'VARCHAR(n)',
					sqlToken: 'VARCHAR(255)',
					description: 'Variable-length string with length limit.',
					affinity: 'text',
					supportsCollation: true,
				},
				{
					label: 'CHAR(n)',
					sqlToken: 'CHAR(1)',
					description: 'Fixed-length, blank-padded string.',
					affinity: 'text',
					supportsCollation: true,
				},
				{
					label: '"CHAR"',
					sqlToken: '"char"',
					description: 'Single byte (internal catalog type). Rarely used in user tables.',
					affinity: 'text',
				},
			],
		},

		// ── Binary ───────────────────────────────────────────────────────
		{
			groupLabel: 'Binary',
			types: [
				{
					label: 'BYTEA',
					sqlToken: 'BYTEA',
					description: 'Variable-length binary string. Hex-escaped in queries.',
					affinity: 'bytea',
				},
			],
		},

		// ── Boolean ──────────────────────────────────────────────────────
		{
			groupLabel: 'Boolean',
			types: [
				{
					label: 'BOOLEAN',
					sqlToken: 'BOOLEAN',
					description: 'True/false. Accepts TRUE/FALSE, t/f, yes/no, 1/0.',
					affinity: 'boolean',
				},
			],
		},

		// ── Date & time ──────────────────────────────────────────────────
		{
			groupLabel: 'Date & time',
			types: [
				{
					label: 'DATE',
					sqlToken: 'DATE',
					description: 'Calendar date (year, month, day). No time zone.',
					affinity: 'date',
				},
				{
					label: 'TIME',
					sqlToken: 'TIME',
					description: 'Time of day without time zone.',
					affinity: 'time',
				},
				{
					label: 'TIMETZ',
					sqlToken: 'TIMETZ',
					description: 'Time of day with time zone.',
					affinity: 'timetz',
				},
				{
					label: 'TIMESTAMP',
					sqlToken: 'TIMESTAMP',
					description: 'Date and time without time zone.',
					affinity: 'timestamp',
				},
				{
					label: 'TIMESTAMPTZ',
					sqlToken: 'TIMESTAMPTZ',
					description: 'Date and time with time zone (recommended for most apps).',
					affinity: 'timestamptz',
				},
				{
					label: 'INTERVAL',
					sqlToken: 'INTERVAL',
					description: 'Time span (e.g., \'1 year 2 months\').',
					affinity: 'interval',
				},
			],
		},

		// ── JSON ─────────────────────────────────────────────────────────
		{
			groupLabel: 'JSON',
			types: [
				{
					label: 'JSON',
					sqlToken: 'JSON',
					description: 'Stores JSON text. Validates on insert. No indexing.',
					affinity: 'json',
				},
				{
					label: 'JSONB',
					sqlToken: 'JSONB',
					description: 'Binary JSON. Indexable (GIN). Preferred over JSON for queries.',
					affinity: 'jsonb',
				},
			],
		},

		// ── UUID ─────────────────────────────────────────────────────────
		{
			groupLabel: 'UUID',
			types: [
				{
					label: 'UUID',
					sqlToken: 'UUID',
					description: '128-bit universally unique identifier. Use gen_random_uuid() for default.',
					affinity: 'uuid',
				},
			],
		},

		// ── Network / special ────────────────────────────────────────────
		{
			groupLabel: 'Network / Special',
			types: [
				{
					label: 'INET',
					sqlToken: 'INET',
					description: 'IPv4 or IPv6 address (with optional CIDR).',
					affinity: 'inet',
				},
				{
					label: 'CIDR',
					sqlToken: 'CIDR',
					description: 'IPv4 or IPv6 network address.',
					affinity: 'cidr',
				},
				{
					label: 'MACADDR',
					sqlToken: 'MACADDR',
					description: 'MAC address (6 bytes).',
					affinity: 'macaddr',
				},
				{
					label: 'POINT',
					sqlToken: 'POINT',
					description: 'Geometric point (x, y).',
					affinity: 'point',
				},
				{
					label: 'TSVECTOR',
					sqlToken: 'TSVECTOR',
					description: 'Full-text search document vector.',
					affinity: 'tsvector',
				},
				{
					label: 'TSQUERY',
					sqlToken: 'TSQUERY',
					description: 'Full-text search query.',
					affinity: 'tsquery',
				},
			],
		},

		// ── Arrays ───────────────────────────────────────────────────────
		{
			groupLabel: 'Arrays',
			types: [
				{
					label: 'TEXT[]',
					sqlToken: 'TEXT[]',
					description: 'Array of TEXT values.',
					affinity: 'text[]',
				},
				{
					label: 'INTEGER[]',
					sqlToken: 'INTEGER[]',
					description: 'Array of INTEGER values.',
					affinity: 'integer[]',
				},
				{
					label: 'JSONB[]',
					sqlToken: 'JSONB[]',
					description: 'Array of JSONB values.',
					affinity: 'jsonb[]',
				},
			],
		},
	],

	identifierQuoteOpen:  '"',
	identifierQuoteClose: '"',
};

// Self-registers on import
registerDriver(POSTGRES_SPEC);
