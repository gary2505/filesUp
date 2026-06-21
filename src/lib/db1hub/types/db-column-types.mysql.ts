// 🔍 SEARCH: "mysql column type spec" | "mysql type registry"
// CRITICAL for next agent:
// 1) MySQL types are strict — server enforces type on INSERT/UPDATE unlike SQLite affinity
// 2) AUTO_INCREMENT is a column attribute, not a type — supportsAutoincrement marks INT family
// 3) MySQL has charset+collation per column — collations list covers common utf8mb4 options
// 4) MySQL schemas ≡ databases — schemaNames is empty (user creates schemas via CREATE DATABASE)
// 5) IF NOT EXISTS is supported on CREATE TABLE
// 6) This file self-registers — import it once at startup or in CreateTablePanel
import { registerDriver, type DbDriverColumnSpec } from './db-column-types';

const MYSQL_SPEC: DbDriverColumnSpec = {
	driver: 'mysql',
	label: 'MySQL / MariaDB',
	defaultType: 'VARCHAR(255)',

	// Common utf8mb4 collations — covers both MySQL 8 and MariaDB
	collations: [
		'utf8mb4_unicode_ci',
		'utf8mb4_general_ci',
		'utf8mb4_bin',
		'utf8mb4_0900_ai_ci',
		'latin1_swedish_ci',
		'ascii_general_ci',
	],

	supportsIfNotExists: true,
	supportsSchemas: false,
	schemaNames: [], // MySQL: schema = database, managed separately

	advancedOptions: [
		{
			key: 'temporary',
			label: 'TEMPORARY',
			description: 'Session-scoped table dropped automatically on disconnect.',
		},
		{
			key: 'engine_innodb',
			label: 'ENGINE=InnoDB',
			description: 'Use InnoDB storage engine (default, supports transactions + FK).',
		},
		{
			key: 'engine_myisam',
			label: 'ENGINE=MyISAM',
			description: 'Use MyISAM — no transactions, no foreign keys. Legacy.',
		},
	],

	typeGroups: [
		// ── Integer types ────────────────────────────────────────────────
		{
			groupLabel: 'Integer',
			types: [
				{
					label: 'TINYINT',
					sqlToken: 'TINYINT',
					description: '1-byte signed: −128 to 127. Or unsigned: 0 to 255.',
					affinity: 'tinyint',
					supportsAutoincrement: true,
				},
				{
					label: 'SMALLINT',
					sqlToken: 'SMALLINT',
					description: '2-byte signed: −32,768 to 32,767.',
					affinity: 'smallint',
					supportsAutoincrement: true,
				},
				{
					label: 'MEDIUMINT',
					sqlToken: 'MEDIUMINT',
					description: '3-byte signed: −8.4M to 8.4M.',
					affinity: 'mediumint',
					supportsAutoincrement: true,
				},
				{
					label: 'INT',
					sqlToken: 'INT',
					description: '4-byte signed: −2.1B to 2.1B. Most common integer type.',
					affinity: 'int',
					supportsAutoincrement: true,
				},
				{
					label: 'BIGINT',
					sqlToken: 'BIGINT',
					description: '8-byte signed: −9.2×10¹⁸ to 9.2×10¹⁸.',
					affinity: 'bigint',
					supportsAutoincrement: true,
				},
				{
					label: 'TINYINT(1)',
					sqlToken: 'TINYINT(1)',
					description: 'Convention for BOOLEAN (0=false, 1=true). Display width only — does not restrict values.',
					affinity: 'tinyint',
				},
			],
		},

		// ── Floating-point / Decimal ─────────────────────────────────────
		{
			groupLabel: 'Floating-point',
			types: [
				{
					label: 'FLOAT',
					sqlToken: 'FLOAT',
					description: '4-byte IEEE 754 single-precision float.',
					affinity: 'float',
				},
				{
					label: 'DOUBLE',
					sqlToken: 'DOUBLE',
					description: '8-byte IEEE 754 double-precision float.',
					affinity: 'double',
				},
				{
					label: 'DECIMAL(p,s)',
					sqlToken: 'DECIMAL(10,2)',
					description: 'Exact fixed-point decimal. Preferred for currency.',
					affinity: 'decimal',
				},
				{
					label: 'NUMERIC(p,s)',
					sqlToken: 'NUMERIC(10,2)',
					description: 'Alias for DECIMAL in MySQL.',
					affinity: 'decimal',
				},
			],
		},

		// ── Text / Character ─────────────────────────────────────────────
		{
			groupLabel: 'Text',
			types: [
				{
					label: 'VARCHAR(n)',
					sqlToken: 'VARCHAR(255)',
					description: 'Variable-length string up to n bytes (max 65,535 per row). Most common text type.',
					affinity: 'varchar',
					supportsCollation: true,
				},
				{
					label: 'CHAR(n)',
					sqlToken: 'CHAR(36)',
					description: 'Fixed-length, right-padded string. Good for UUIDs.',
					affinity: 'char',
					supportsCollation: true,
				},
				{
					label: 'TINYTEXT',
					sqlToken: 'TINYTEXT',
					description: 'Up to 255 bytes of text.',
					affinity: 'tinytext',
					supportsCollation: true,
				},
				{
					label: 'TEXT',
					sqlToken: 'TEXT',
					description: 'Up to 65,535 bytes. Cannot have a DEFAULT value.',
					affinity: 'text',
					supportsCollation: true,
				},
				{
					label: 'MEDIUMTEXT',
					sqlToken: 'MEDIUMTEXT',
					description: 'Up to 16 MB of text.',
					affinity: 'mediumtext',
					supportsCollation: true,
				},
				{
					label: 'LONGTEXT',
					sqlToken: 'LONGTEXT',
					description: 'Up to 4 GB of text.',
					affinity: 'longtext',
					supportsCollation: true,
				},
				{
					label: 'ENUM',
					sqlToken: "ENUM('val1','val2')",
					description: "Enumeration of string values. Stored as integer. Edit values in DDL.",
					affinity: 'enum',
				},
				{
					label: 'SET',
					sqlToken: "SET('a','b','c')",
					description: 'String set — column holds 0 or more values from the defined list.',
					affinity: 'set',
				},
			],
		},

		// ── Binary ───────────────────────────────────────────────────────
		{
			groupLabel: 'Binary',
			types: [
				{
					label: 'BINARY(n)',
					sqlToken: 'BINARY(16)',
					description: 'Fixed-length binary string. Good for UUID stored as bytes.',
					affinity: 'binary',
				},
				{
					label: 'VARBINARY(n)',
					sqlToken: 'VARBINARY(255)',
					description: 'Variable-length binary string.',
					affinity: 'varbinary',
				},
				{
					label: 'TINYBLOB',
					sqlToken: 'TINYBLOB',
					description: 'Up to 255 bytes of binary data.',
					affinity: 'tinyblob',
				},
				{
					label: 'BLOB',
					sqlToken: 'BLOB',
					description: 'Up to 65,535 bytes of binary data.',
					affinity: 'blob',
				},
				{
					label: 'MEDIUMBLOB',
					sqlToken: 'MEDIUMBLOB',
					description: 'Up to 16 MB of binary data.',
					affinity: 'mediumblob',
				},
				{
					label: 'LONGBLOB',
					sqlToken: 'LONGBLOB',
					description: 'Up to 4 GB of binary data.',
					affinity: 'longblob',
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
					description: 'Alias for TINYINT(1). 0=false, non-zero=true.',
					affinity: 'tinyint',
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
					description: 'Date: YYYY-MM-DD. No time or timezone.',
					affinity: 'date',
				},
				{
					label: 'TIME',
					sqlToken: 'TIME',
					description: 'Time: HHH:MM:SS. Can be negative. No timezone.',
					affinity: 'time',
				},
				{
					label: 'DATETIME',
					sqlToken: 'DATETIME',
					description: 'Date + time, no timezone. Range: 1000-01-01 to 9999-12-31.',
					affinity: 'datetime',
				},
				{
					label: 'TIMESTAMP',
					sqlToken: 'TIMESTAMP',
					description: 'Date + time, stored as UTC. Range: 1970-01-01 to 2038-01-19.',
					affinity: 'timestamp',
				},
				{
					label: 'YEAR',
					sqlToken: 'YEAR',
					description: '4-digit year (1901–2155). Stored in 1 byte.',
					affinity: 'year',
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
					description: 'Native JSON document type (MySQL 5.7.8+). Validates on insert. Indexable via virtual columns.',
					affinity: 'json',
				},
			],
		},
	],

	identifierQuoteOpen:  '`',
	identifierQuoteClose: '`',
};

// Self-registers on import
registerDriver(MYSQL_SPEC);
