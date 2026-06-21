// 🔍 SEARCH: "compatibility score engine" | "MigrationCompatibilityReport" | "CompatibilityTier"
// CRITICAL for next agent:
// 1) Score each category independently — never compute a single aggregate only
// 2) Triggers/procedures/functions are ALWAYS 'manual' (never auto-converted)
// 3) MongoDB/Redis are 'not_portable' for index/FK/view/trigger categories
// 4) MySQL ↔ MariaDB pair is 'high' but warn on procedures/functions/events
// 5) Cassandra: partition-key design is REQUIRED before creating tables (not just a warning)

import type { Db1Type } from './import-export.types';

// ── Compatibility tiers ───────────────────────────────────────────────────

export type CompatibilityTier =
	| 'high'           // Works with no or trivial changes
	| 'medium'         // Works with moderate manual effort
	| 'low'            // Significant manual effort required
	| 'manual'         // Must be done manually — never auto-converted
	| 'not_portable';  // Cannot be ported to this target at all

// ── Categories scored in the report ─────────────────────────────────────

export type CompatibilityCategory =
	| 'data'           // Row data transfer
	| 'tables'         // Table/collection schema
	| 'types'          // Column types
	| 'indexes'        // Indexes
	| 'foreign_keys'   // Foreign key constraints
	| 'views'          // Views
	| 'triggers'       // Triggers
	| 'procedures'     // Stored procedures / functions
	| 'sequences'      // Sequences / identity columns
	| 'partitioning';  // Table partitioning

export interface CompatibilityCategoryScore {
	category: CompatibilityCategory;
	tier: CompatibilityTier;
	notes: string[];
}

// ── Full migration compatibility report ──────────────────────────────────

export interface MigrationCompatibilityReport {
	sourceDriver: string;
	targetDriver: string;
	categories: CompatibilityCategoryScore[];
	// Highest-severity tier across all categories (overall headline)
	overallTier: CompatibilityTier;
	// Drivers that are known-good pairs (e.g. mysql ↔ mariadb)
	isKnownGoodPair: boolean;
	generatedAt: string;
}

// ── Tier severity order (lower = worse) ──────────────────────────────────

const TIER_SEVERITY: Record<CompatibilityTier, number> = {
	high: 4,
	medium: 3,
	low: 2,
	manual: 1,
	not_portable: 0,
};

function worstTier(tiers: CompatibilityTier[]): CompatibilityTier {
	let worst: CompatibilityTier = 'high';
	for (const t of tiers) {
		if (TIER_SEVERITY[t] < TIER_SEVERITY[worst]) worst = t;
	}
	return worst;
}

// ── Known-good pairs ──────────────────────────────────────────────────────

const KNOWN_GOOD_PAIRS = new Set([
	'mysql:mariadb',
	'mariadb:mysql',
	'postgresql:duckdb',
	'duckdb:postgresql',
]);

// ── NoSQL drivers — not SQL-compatible ──────────────────────────────────

const NOSQL_DRIVERS = new Set(['mongodb', 'redis', 'cassandra']);

// ── Per-driver category rules ────────────────────────────────────────────

// 🔍 SEARCH: "computeCompatibilityReport" — entry point for report generation
export function computeCompatibilityReport(
	sourceDriver: string,
	targetDriver: string,
): MigrationCompatibilityReport {
	const categories = buildCategories(sourceDriver, targetDriver);
	const overallTier = worstTier(categories.map((c) => c.tier));
	const pairKey = `${sourceDriver}:${targetDriver}`;

	return {
		sourceDriver,
		targetDriver,
		categories,
		overallTier,
		isKnownGoodPair: KNOWN_GOOD_PAIRS.has(pairKey),
		generatedAt: new Date().toISOString(),
	};
}

function buildCategories(
	src: string,
	tgt: string,
): CompatibilityCategoryScore[] {
	const srcIsNoSql = NOSQL_DRIVERS.has(src);
	const tgtIsNoSql = NOSQL_DRIVERS.has(tgt);
	const crossModelMigration = srcIsNoSql !== tgtIsNoSql;

	// ── Data ────────────────────────────────────────────────────────────
	const data = scoreData(src, tgt, crossModelMigration);

	// ── Tables / collections ────────────────────────────────────────────
	const tables = scoreTables(src, tgt, crossModelMigration);

	// ── Types ────────────────────────────────────────────────────────────
	const types = scoreTypes(src, tgt);

	// ── Indexes ──────────────────────────────────────────────────────────
	const indexes = scoreIndexes(src, tgt);

	// ── Foreign keys ─────────────────────────────────────────────────────
	const fks = scoreForeignKeys(src, tgt);

	// ── Views ────────────────────────────────────────────────────────────
	const views = scoreViews(src, tgt);

	// ── Triggers ─────────────────────────────────────────────────────────
	const triggers: CompatibilityCategoryScore = {
		category: 'triggers',
		tier: 'manual',
		notes: ['Triggers are never auto-converted. They are exported as manual SQL files for review.'],
	};

	// ── Procedures ────────────────────────────────────────────────────────
	const procedures: CompatibilityCategoryScore = {
		category: 'procedures',
		tier: 'manual',
		notes: ['Stored procedures and functions are never auto-converted. They are exported as manual SQL files for review.'],
	};

	// ── Sequences ────────────────────────────────────────────────────────
	const sequences = scoreSequences(src, tgt);

	// ── Partitioning ─────────────────────────────────────────────────────
	const partitioning = scorePartitioning(src, tgt);

	return [data, tables, types, indexes, fks, views, triggers, procedures, sequences, partitioning];
}

// ── Individual category scorers ──────────────────────────────────────────

function scoreData(src: string, tgt: string, crossModel: boolean): CompatibilityCategoryScore {
	if (crossModel) {
		if (src === 'redis' || tgt === 'redis') {
			return { category: 'data', tier: 'low', notes: ['Redis key-value data requires manual mapping to relational rows or documents.'] };
		}
		if (src === 'mongodb' || tgt === 'mongodb') {
			return { category: 'data', tier: 'medium', notes: ['MongoDB documents can be flattened to rows or stored as JSON columns. Nested arrays require mapping decisions.'] };
		}
		if (src === 'cassandra' || tgt === 'cassandra') {
			return { category: 'data', tier: 'medium', notes: ['Cassandra rows map to relational rows, but partition key design must be validated for the target schema.'] };
		}
	}
	return { category: 'data', tier: 'high', notes: [] };
}

function scoreTables(src: string, tgt: string, crossModel: boolean): CompatibilityCategoryScore {
	if (crossModel) {
		return {
			category: 'tables',
			tier: 'low',
			notes: ['Schema structures differ significantly between document/key-value and relational models. Manual schema design is required.'],
		};
	}
	const pairKey = `${src}:${tgt}`;
	if (KNOWN_GOOD_PAIRS.has(pairKey)) {
		return { category: 'tables', tier: 'high', notes: [] };
	}
	// SQL ↔ SQL — generally high, specific warnings for Oracle/MSSQL specific syntax
	const notes: string[] = [];
	if (src === 'oracle' || tgt === 'oracle') notes.push('Oracle-specific table options (compression, partitioning) may not map to the target.');
	if (src === 'mssql' || tgt === 'mssql') notes.push('SQL Server-specific options (filegroups, IDENTITY) may require manual adjustment.');
	return { category: 'tables', tier: notes.length > 0 ? 'medium' : 'high', notes };
}

function scoreTypes(src: string, tgt: string): CompatibilityCategoryScore {
	if (src === tgt) return { category: 'types', tier: 'high', notes: [] };
	const notes: string[] = [];
	const problematic = new Set(['oracle', 'mssql', 'mongodb', 'redis', 'cassandra']);
	if (problematic.has(src) || problematic.has(tgt)) {
		notes.push('Some native types have no direct equivalent. Review the type mapping table before proceeding.');
	}
	if (src === 'mongodb' || tgt === 'mongodb') {
		notes.push('MongoDB Extended JSON types (ObjectId, Decimal128, Date) require explicit mapping to SQL types.');
	}
	if (src === 'redis' || tgt === 'redis') {
		notes.push('Redis values are schemaless strings/hashes. Target column types must be defined manually.');
	}
	return { category: 'types', tier: notes.length > 0 ? 'medium' : 'high', notes };
}

function scoreIndexes(src: string, tgt: string): CompatibilityCategoryScore {
	if (NOSQL_DRIVERS.has(src) || NOSQL_DRIVERS.has(tgt)) {
		return {
			category: 'indexes',
			tier: 'not_portable',
			notes: ['Index structures are not portable between document/key-value and relational models.'],
		};
	}
	const notes: string[] = [];
	if (src === 'postgresql' || tgt === 'postgresql') {
		notes.push('PostgreSQL-specific index types (GIN, GiST, BRIN, expression indexes) have no direct equivalent in other SQL databases.');
	}
	if (src === 'mssql' || tgt === 'mssql') {
		notes.push('SQL Server clustered/columnstore indexes have no direct equivalent in other SQL databases.');
	}
	return { category: 'indexes', tier: notes.length > 0 ? 'medium' : 'high', notes };
}

function scoreForeignKeys(src: string, tgt: string): CompatibilityCategoryScore {
	if (NOSQL_DRIVERS.has(src) || NOSQL_DRIVERS.has(tgt)) {
		return {
			category: 'foreign_keys',
			tier: 'not_portable',
			notes: ['Foreign key constraints do not exist in document/key-value databases.'],
		};
	}
	if (src === 'cassandra' || tgt === 'cassandra') {
		return {
			category: 'foreign_keys',
			tier: 'not_portable',
			notes: ['Cassandra does not support foreign key constraints.'],
		};
	}
	return { category: 'foreign_keys', tier: 'high', notes: [] };
}

function scoreViews(src: string, tgt: string): CompatibilityCategoryScore {
	if (NOSQL_DRIVERS.has(src) || NOSQL_DRIVERS.has(tgt)) {
		return {
			category: 'views',
			tier: 'not_portable',
			notes: ['Views are not supported in document/key-value databases.'],
		};
	}
	return {
		category: 'views',
		tier: 'manual',
		notes: ['Views contain SQL that is dialect-specific. Review and rewrite view definitions for the target database.'],
	};
}

function scoreSequences(src: string, tgt: string): CompatibilityCategoryScore {
	if (NOSQL_DRIVERS.has(src) || NOSQL_DRIVERS.has(tgt)) {
		return { category: 'sequences', tier: 'not_portable', notes: ['Sequences/identity columns do not exist in document/key-value databases.'] };
	}
	const notes: string[] = [];
	// MySQL/MariaDB use AUTO_INCREMENT; PostgreSQL uses SERIAL/SEQUENCE; MSSQL uses IDENTITY; Oracle uses SEQUENCE
	if (src !== tgt) {
		notes.push('Auto-increment/sequence syntax differs across SQL databases. Review generated DDL for the target.');
	}
	return { category: 'sequences', tier: notes.length > 0 ? 'medium' : 'high', notes };
}

function scorePartitioning(src: string, tgt: string): CompatibilityCategoryScore {
	if (NOSQL_DRIVERS.has(src) || NOSQL_DRIVERS.has(tgt)) {
		if (src === 'cassandra' || tgt === 'cassandra') {
			return {
				category: 'partitioning',
				tier: 'manual',
				notes: ['Cassandra partition key design is required before creating tables. Use the Partition Key Assistant.'],
			};
		}
		return { category: 'partitioning', tier: 'not_portable', notes: [] };
	}
	return {
		category: 'partitioning',
		tier: 'manual',
		notes: ['Table partitioning syntax varies across SQL databases. Review partitioning definitions manually.'],
	};
}

// ── Type mapping table ────────────────────────────────────────────────────

// 🔍 SEARCH: "nativeTypeToDb1Type" — maps driver-native type string to Db1Type
export function nativeTypeToDb1Type(driver: string, nativeType: string): Db1Type {
	const norm = nativeType.toLowerCase().replace(/\s*\(.*\)/, '').trim();
	const map = NATIVE_TO_DB1[driver];
	if (!map) return 'unknown';
	return map[norm] ?? 'unknown';
}

// 🔍 SEARCH: "db1TypeToNative" — maps Db1Type to best-fit native type for target driver
export function db1TypeToNative(driver: string, db1Type: Db1Type): string {
	const map = DB1_TO_NATIVE[driver];
	if (!map) return 'TEXT';
	return map[db1Type] ?? 'TEXT';
}

// ── Native → Db1Type tables ──────────────────────────────────────────────

const PG_MAP: Record<string, Db1Type> = {
	smallint: 'smallint', int2: 'smallint',
	integer: 'int', int4: 'int', int: 'int',
	bigint: 'bigint', int8: 'bigint',
	real: 'float', float4: 'float',
	'double precision': 'double', float8: 'double',
	numeric: 'decimal', decimal: 'decimal',
	boolean: 'boolean', bool: 'boolean',
	char: 'char', character: 'char',
	varchar: 'varchar', 'character varying': 'varchar',
	text: 'text',
	bytea: 'blob',
	date: 'date',
	time: 'time', 'time without time zone': 'time',
	timestamp: 'datetime', 'timestamp without time zone': 'datetime',
	'timestamp with time zone': 'timestamptz', timestamptz: 'timestamptz',
	interval: 'interval',
	uuid: 'uuid',
	json: 'json', jsonb: 'jsonb',
	geometry: 'geometry', geography: 'geography',
	array: 'array',
};

const MYSQL_MAP: Record<string, Db1Type> = {
	tinyint: 'tinyint', smallint: 'smallint', mediumint: 'int',
	int: 'int', integer: 'int', bigint: 'bigint',
	float: 'float', double: 'double', decimal: 'decimal', numeric: 'decimal',
	bit: 'smallint', boolean: 'boolean', bool: 'boolean',
	char: 'char', varchar: 'varchar',
	tinytext: 'varchar', text: 'text', mediumtext: 'text', longtext: 'text',
	binary: 'binary', varbinary: 'varbinary',
	tinyblob: 'blob', blob: 'blob', mediumblob: 'blob', longblob: 'blob',
	date: 'date', time: 'time', datetime: 'datetime',
	timestamp: 'timestamptz', year: 'smallint',
	json: 'json',
};

const MSSQL_MAP: Record<string, Db1Type> = {
	tinyint: 'tinyint', smallint: 'smallint', int: 'int', bigint: 'bigint',
	real: 'float', float: 'double', decimal: 'decimal', numeric: 'decimal',
	money: 'decimal', smallmoney: 'decimal',
	bit: 'boolean',
	char: 'char', nchar: 'char',
	varchar: 'varchar', nvarchar: 'varchar',
	text: 'text', ntext: 'text',
	binary: 'binary', varbinary: 'varbinary', image: 'blob',
	date: 'date', time: 'time', datetime: 'datetime', datetime2: 'datetime',
	smalldatetime: 'datetime', datetimeoffset: 'timestamptz',
	uniqueidentifier: 'uuid',
	xml: 'text', json: 'json',
};

const ORACLE_MAP: Record<string, Db1Type> = {
	number: 'decimal', integer: 'int', float: 'double',
	binary_float: 'float', binary_double: 'double',
	char: 'char', nchar: 'char',
	varchar2: 'varchar', nvarchar2: 'varchar',
	clob: 'clob', nclob: 'clob', long: 'text',
	raw: 'binary', 'long raw': 'blob', blob: 'blob',
	date: 'datetime', timestamp: 'timestamp', 'timestamp with time zone': 'timestamptz',
	interval: 'interval',
};

const SQLITE_MAP: Record<string, Db1Type> = {
	integer: 'int', int: 'int', tinyint: 'tinyint', smallint: 'smallint',
	mediumint: 'int', bigint: 'bigint',
	real: 'float', double: 'double', float: 'float',
	numeric: 'decimal', decimal: 'decimal',
	boolean: 'boolean',
	text: 'text', varchar: 'varchar', char: 'char', clob: 'text',
	blob: 'blob',
	date: 'date', datetime: 'datetime',
};

const DUCKDB_MAP: Record<string, Db1Type> = {
	...PG_MAP,
	hugeint: 'bigint', utinyint: 'tinyint', usmallint: 'smallint',
	uint: 'int', ubigint: 'bigint',
	float: 'float', double: 'double',
	blob: 'blob',
};

const MONGO_MAP: Record<string, Db1Type> = {
	string: 'text', int: 'int', long: 'bigint', double: 'double',
	decimal128: 'decimal', bool: 'boolean', boolean: 'boolean',
	date: 'datetime', objectid: 'uuid',
	bindata: 'blob', null: 'unknown', object: 'document',
	array: 'array', timestamp: 'timestamptz', javascript: 'text', regex: 'text',
};

const REDIS_MAP: Record<string, Db1Type> = {
	string: 'string_kv', hash: 'hash_kv', list: 'list_kv',
	set: 'set_kv', zset: 'zset_kv', stream: 'stream_kv',
};

const CASSANDRA_MAP: Record<string, Db1Type> = {
	ascii: 'varchar', bigint: 'bigint', blob: 'blob', boolean: 'boolean',
	counter: 'bigint', date: 'date', decimal: 'decimal', double: 'double',
	float: 'float', inet: 'varchar', int: 'int',
	list: 'array', map: 'json', set: 'array',
	smallint: 'smallint', text: 'text', time: 'time', timestamp: 'timestamptz',
	timeuuid: 'uuid', tinyint: 'tinyint', tuple: 'json',
	uuid: 'uuid', varchar: 'varchar', varint: 'bigint',
};

const NATIVE_TO_DB1: Record<string, Record<string, Db1Type>> = {
	postgresql: PG_MAP,
	mysql: MYSQL_MAP,
	mariadb: MYSQL_MAP,
	mssql: MSSQL_MAP,
	oracle: ORACLE_MAP,
	sqlite: SQLITE_MAP,
	duckdb: DUCKDB_MAP,
	mongodb: MONGO_MAP,
	redis: REDIS_MAP,
	cassandra: CASSANDRA_MAP,
};

// ── Db1Type → native type tables ────────────────────────────────────────

const DB1_TO_PG: Partial<Record<Db1Type, string>> = {
	tinyint: 'SMALLINT', smallint: 'SMALLINT', int: 'INTEGER', bigint: 'BIGINT',
	float: 'REAL', double: 'DOUBLE PRECISION', decimal: 'NUMERIC',
	boolean: 'BOOLEAN', char: 'CHAR', varchar: 'VARCHAR', text: 'TEXT', clob: 'TEXT',
	binary: 'BYTEA', varbinary: 'BYTEA', blob: 'BYTEA',
	date: 'DATE', time: 'TIME', datetime: 'TIMESTAMP', timestamp: 'TIMESTAMP',
	timestamptz: 'TIMESTAMPTZ', interval: 'INTERVAL', uuid: 'UUID',
	json: 'JSON', jsonb: 'JSONB', geometry: 'GEOMETRY', geography: 'GEOGRAPHY',
	array: 'TEXT[]', document: 'JSONB', unknown: 'TEXT',
};

const DB1_TO_MYSQL: Partial<Record<Db1Type, string>> = {
	tinyint: 'TINYINT', smallint: 'SMALLINT', int: 'INT', bigint: 'BIGINT',
	float: 'FLOAT', double: 'DOUBLE', decimal: 'DECIMAL',
	boolean: 'TINYINT(1)', char: 'CHAR', varchar: 'VARCHAR(255)', text: 'TEXT', clob: 'LONGTEXT',
	binary: 'BINARY', varbinary: 'VARBINARY(255)', blob: 'BLOB',
	date: 'DATE', time: 'TIME', datetime: 'DATETIME', timestamp: 'TIMESTAMP',
	timestamptz: 'TIMESTAMP', interval: 'VARCHAR(64)',
	uuid: 'CHAR(36)', json: 'JSON', jsonb: 'JSON',
	array: 'JSON', document: 'JSON', unknown: 'TEXT',
};

const DB1_TO_MSSQL: Partial<Record<Db1Type, string>> = {
	tinyint: 'TINYINT', smallint: 'SMALLINT', int: 'INT', bigint: 'BIGINT',
	float: 'REAL', double: 'FLOAT', decimal: 'DECIMAL',
	boolean: 'BIT', char: 'NCHAR', varchar: 'NVARCHAR(255)', text: 'NVARCHAR(MAX)', clob: 'NVARCHAR(MAX)',
	binary: 'BINARY', varbinary: 'VARBINARY(MAX)', blob: 'VARBINARY(MAX)',
	date: 'DATE', time: 'TIME', datetime: 'DATETIME2', timestamp: 'DATETIME2',
	timestamptz: 'DATETIMEOFFSET', interval: 'NVARCHAR(64)',
	uuid: 'UNIQUEIDENTIFIER', json: 'NVARCHAR(MAX)', jsonb: 'NVARCHAR(MAX)',
	array: 'NVARCHAR(MAX)', document: 'NVARCHAR(MAX)', unknown: 'NVARCHAR(MAX)',
};

const DB1_TO_ORACLE: Partial<Record<Db1Type, string>> = {
	tinyint: 'NUMBER(3)', smallint: 'NUMBER(5)', int: 'NUMBER(10)', bigint: 'NUMBER(19)',
	float: 'BINARY_FLOAT', double: 'BINARY_DOUBLE', decimal: 'NUMBER',
	boolean: 'NUMBER(1)', char: 'CHAR', varchar: 'VARCHAR2(255)', text: 'CLOB', clob: 'CLOB',
	binary: 'RAW', varbinary: 'RAW', blob: 'BLOB',
	date: 'DATE', time: 'VARCHAR2(20)', datetime: 'DATE', timestamp: 'TIMESTAMP',
	timestamptz: 'TIMESTAMP WITH TIME ZONE', interval: 'INTERVAL DAY TO SECOND',
	uuid: 'VARCHAR2(36)', json: 'CLOB', jsonb: 'CLOB',
	array: 'CLOB', document: 'CLOB', unknown: 'CLOB',
};

const DB1_TO_SQLITE: Partial<Record<Db1Type, string>> = {
	tinyint: 'INTEGER', smallint: 'INTEGER', int: 'INTEGER', bigint: 'INTEGER',
	float: 'REAL', double: 'REAL', decimal: 'NUMERIC',
	boolean: 'INTEGER', char: 'TEXT', varchar: 'TEXT', text: 'TEXT', clob: 'TEXT',
	binary: 'BLOB', varbinary: 'BLOB', blob: 'BLOB',
	date: 'TEXT', time: 'TEXT', datetime: 'TEXT', timestamp: 'TEXT',
	timestamptz: 'TEXT', interval: 'TEXT',
	uuid: 'TEXT', json: 'TEXT', jsonb: 'TEXT',
	array: 'TEXT', document: 'TEXT', unknown: 'TEXT',
};

const DB1_TO_DUCKDB: Partial<Record<Db1Type, string>> = {
	tinyint: 'TINYINT', smallint: 'SMALLINT', int: 'INTEGER', bigint: 'BIGINT',
	float: 'FLOAT', double: 'DOUBLE', decimal: 'DECIMAL',
	boolean: 'BOOLEAN', char: 'VARCHAR', varchar: 'VARCHAR', text: 'VARCHAR', clob: 'VARCHAR',
	binary: 'BLOB', varbinary: 'BLOB', blob: 'BLOB',
	date: 'DATE', time: 'TIME', datetime: 'TIMESTAMP', timestamp: 'TIMESTAMP',
	timestamptz: 'TIMESTAMPTZ', interval: 'INTERVAL',
	uuid: 'UUID', json: 'JSON', jsonb: 'JSON',
	array: 'VARCHAR[]', document: 'JSON', unknown: 'VARCHAR',
};

const DB1_TO_CASSANDRA: Partial<Record<Db1Type, string>> = {
	tinyint: 'TINYINT', smallint: 'SMALLINT', int: 'INT', bigint: 'BIGINT',
	float: 'FLOAT', double: 'DOUBLE', decimal: 'DECIMAL',
	boolean: 'BOOLEAN', char: 'TEXT', varchar: 'TEXT', text: 'TEXT', clob: 'TEXT',
	binary: 'BLOB', varbinary: 'BLOB', blob: 'BLOB',
	date: 'DATE', time: 'TIME', datetime: 'TIMESTAMP', timestamp: 'TIMESTAMP',
	timestamptz: 'TIMESTAMP', interval: 'TEXT',
	uuid: 'UUID', json: 'TEXT', jsonb: 'TEXT',
	array: 'LIST<TEXT>', document: 'TEXT', unknown: 'TEXT',
};

const DB1_TO_NATIVE: Record<string, Partial<Record<Db1Type, string>>> = {
	postgresql: DB1_TO_PG,
	mysql: DB1_TO_MYSQL,
	mariadb: DB1_TO_MYSQL,
	mssql: DB1_TO_MSSQL,
	oracle: DB1_TO_ORACLE,
	sqlite: DB1_TO_SQLITE,
	duckdb: DB1_TO_DUCKDB,
	cassandra: DB1_TO_CASSANDRA,
};

// ── Index portability classifier ─────────────────────────────────────────

// 🔍 SEARCH: "IndexPortabilityTier" — classifies each index kind per driver pair
export type IndexPortabilityTier = 'portable' | 'warn' | 'manual';

export interface IndexPortabilityResult {
	indexKind: string;
	tier: IndexPortabilityTier;
	note: string;
}

export function classifyIndexPortability(
	sourceDriver: string,
	indexKind: string,
): IndexPortabilityResult {
	// PostgreSQL-specific index types
	if (sourceDriver === 'postgresql') {
		if (['gin', 'gist', 'brin', 'spgist'].includes(indexKind.toLowerCase())) {
			return { indexKind, tier: 'manual', note: `PostgreSQL ${indexKind.toUpperCase()} indexes have no direct equivalent. Review manually.` };
		}
	}
	// SQL Server clustered/columnstore
	if (sourceDriver === 'mssql') {
		if (['clustered', 'columnstore', 'xml', 'spatial'].includes(indexKind.toLowerCase())) {
			return { indexKind, tier: 'manual', note: `SQL Server ${indexKind} indexes have no direct equivalent. Review manually.` };
		}
	}
	// Partial/expression indexes
	if (['partial', 'expression', 'functional'].includes(indexKind.toLowerCase())) {
		return { indexKind, tier: 'warn', note: 'Partial/expression indexes may not be supported in the target database.' };
	}
	// Standard btree/unique
	return { indexKind, tier: 'portable', note: '' };
}
