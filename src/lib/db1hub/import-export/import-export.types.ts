// 🔍 SEARCH: "import-export types" | "Db1Type" | "SqlDialect" | "Db1DriverCapabilities"
// CRITICAL for next agent:
// 1) Db1Type is the canonical cross-DB type — ALL type mapping goes through here
// 2) SqlDialect covers SQL drivers only; MongoDB/Redis/Cassandra use their own adapters
// 3) Db1DriverCapabilities is the single-source of truth for what each driver supports in the UI
// 4) Never show a format option the driver capability map does not include
// 5) 'transfer' direction = DB-to-DB move (requires sourceConnectionId + targetConnectionId)

// ── Canonical cross-DB type system ──────────────────────────────────────

export type Db1Type =
	// Integers
	| 'tinyint'
	| 'smallint'
	| 'int'
	| 'bigint'
	// Floats
	| 'float'
	| 'double'
	| 'decimal'
	// Text
	| 'char'
	| 'varchar'
	| 'text'
	| 'clob'
	// Binary
	| 'binary'
	| 'varbinary'
	| 'blob'
	// Date / time
	| 'date'
	| 'time'
	| 'datetime'
	| 'timestamp'
	| 'timestamptz'
	| 'interval'
	// Boolean
	| 'boolean'
	// UUID
	| 'uuid'
	// JSON
	| 'json'
	| 'jsonb'
	// Geometry
	| 'geometry'
	| 'geography'
	// Array (PostgreSQL, Cassandra)
	| 'array'
	// Document (MongoDB)
	| 'document'
	// Key-value (Redis)
	| 'string_kv'
	| 'hash_kv'
	| 'list_kv'
	| 'set_kv'
	| 'zset_kv'
	| 'stream_kv'
	// Unknown / unmapped
	| 'unknown';

// ── SQL dialect registry ─────────────────────────────────────────────────

// 🔍 SEARCH: "SqlDialect" — used to generate SQL for export/import review steps
// MongoDB and Redis are NOT SQL dialects — they use operation-summary rendering instead
export type SqlDialect =
	| 'postgresql'
	| 'mysql'
	| 'mariadb'
	| 'mssql'
	| 'oracle'
	| 'duckdb'
	| 'cassandra-cql';

export const SQL_DIALECT_DRIVERS: readonly string[] = [
	'postgresql', 'mysql', 'mariadb', 'mssql', 'oracle', 'duckdb',
];

export function isSqlDialect(driver: string): driver is SqlDialect {
	return SQL_DIALECT_DRIVERS.includes(driver);
}

// ── Export / import formats ──────────────────────────────────────────────

export type ExportFormat =
	| 'csv'
	| 'json'
	| 'jsonl'            // newline-delimited JSON
	| 'extended_json'    // MongoDB Extended JSON
	| 'sql_insert'       // INSERT INTO statements
	| 'parquet'
	| 'xlsx'
	| 'native_dump'      // pg_dump / mysqldump / bcp / expdp / EXPORT DATABASE
	| 'redis_json'       // Redis key-dump as JSON
	| 'cassandra_csv';   // Cassandra COPY TO/FROM CSV

export type ImportFormat =
	| 'csv'
	| 'json'
	| 'jsonl'
	| 'extended_json'
	| 'sql_insert'
	| 'parquet'
	| 'xlsx'
	| 'native_dump'
	| 'redis_json'
	| 'cassandra_csv';

// ── Driver capability groups ─────────────────────────────────────────────

export type DriverAdapterGroup =
	| 'relational'   // postgresql, mysql, mariadb, mssql, oracle
	| 'duckdb'       // DuckDB — relational + file/analytics superpowers
	| 'mongodb'      // Document store
	| 'redis'        // Key-value store
	| 'cassandra';   // Wide-column store

// ── Operation direction ──────────────────────────────────────────────────

export type ImportExportDirection =
	| 'export'
	| 'import'
	| 'transfer'       // table/collection → another connection
	| 'backup'         // database-level backup (native_dump)
	| 'restore';       // database-level restore (native_dump)

// ── Row source for export ────────────────────────────────────────────────

export type ExportRowSource =
	| 'all_rows'
	| 'current_filter'
	| 'custom_query';

// ── Import conflict handling ─────────────────────────────────────────────

export type ImportConflictMode =
	| 'append'
	| 'replace_table'
	| 'skip_bad_rows'
	| 'upsert';

// ── Driver capabilities record ───────────────────────────────────────────

// 🔍 SEARCH: "Db1DriverCapabilities" — single source of truth for format/mode gating in UI
export interface Db1DriverCapabilities {
	driver: string;
	adapterGroup: DriverAdapterGroup;

	// Object vocabulary — how the driver calls its objects
	objectTermSingular: string;   // e.g. 'table', 'collection', 'keyspace'
	objectTermPlural: string;
	databaseTermSingular: string; // e.g. 'database', 'keyspace', 'database'
	supportsSchemas: boolean;

	// Supported directions
	supportedDirections: ImportExportDirection[];

	// File-level data formats (File Data mode)
	exportFormats: ExportFormat[];
	importFormats: ImportFormat[];

	// Whether native dump (SQL/Native Dump mode) is available
	supportsNativeDump: boolean;
	nativeDumpLabel?: string;  // e.g. 'pg_dump / pg_restore', 'mysqldump', 'EXPORT DATABASE'

	// Whether NoSQL Object mode is used instead of table-row mode
	usesNoSqlObjectMode: boolean;

	// Source row selection options available for this driver
	exportRowSources: ExportRowSource[];

	// Import conflict modes supported
	importConflictModes: ImportConflictMode[];

	// Column/field mapping
	supportsColumnSelection: boolean;

	// Preview
	previewRowCount: number;

	// Warnings shown in the UI
	warnings: string[];
}

// ── Canonical driver capabilities map ───────────────────────────────────

// 🔍 SEARCH: "DRIVER_CAPABILITIES" — imported by format selector, adapter factories, UI steps
// CRITICAL for next agent: add new drivers here; never hardcode driver checks in UI components
export const DRIVER_CAPABILITIES: Record<string, Db1DriverCapabilities> = {
	postgresql: {
		driver: 'postgresql',
		adapterGroup: 'relational',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'database',
		supportsSchemas: true,
		supportedDirections: ['export', 'import', 'transfer', 'backup', 'restore'],
		exportFormats: ['csv', 'json', 'sql_insert', 'parquet', 'xlsx'],
		importFormats: ['csv', 'json', 'sql_insert', 'parquet', 'xlsx'],
		supportsNativeDump: true,
		nativeDumpLabel: 'pg_dump / pg_restore',
		usesNoSqlObjectMode: false,
		exportRowSources: ['all_rows', 'current_filter', 'custom_query'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows', 'upsert'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [],
	},
	mysql: {
		driver: 'mysql',
		adapterGroup: 'relational',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'database',
		supportsSchemas: false,
		supportedDirections: ['export', 'import', 'transfer', 'backup', 'restore'],
		exportFormats: ['csv', 'json', 'sql_insert', 'xlsx'],
		importFormats: ['csv', 'json', 'sql_insert', 'xlsx'],
		supportsNativeDump: true,
		nativeDumpLabel: 'mysqldump',
		usesNoSqlObjectMode: false,
		exportRowSources: ['all_rows', 'current_filter', 'custom_query'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows', 'upsert'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [],
	},
	mariadb: {
		driver: 'mariadb',
		adapterGroup: 'relational',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'database',
		supportsSchemas: false,
		supportedDirections: ['export', 'import', 'transfer', 'backup', 'restore'],
		exportFormats: ['csv', 'json', 'sql_insert', 'xlsx'],
		importFormats: ['csv', 'json', 'sql_insert', 'xlsx'],
		supportsNativeDump: true,
		nativeDumpLabel: 'mysqldump (MariaDB)',
		usesNoSqlObjectMode: false,
		exportRowSources: ['all_rows', 'current_filter', 'custom_query'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows', 'upsert'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: ['Triggers, stored procedures, and events are not exported. They are saved as manual SQL files.'],
	},
	mssql: {
		driver: 'mssql',
		adapterGroup: 'relational',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'database',
		supportsSchemas: true,
		supportedDirections: ['export', 'import', 'transfer', 'backup', 'restore'],
		exportFormats: ['csv', 'json', 'sql_insert', 'xlsx'],
		importFormats: ['csv', 'json', 'sql_insert', 'xlsx'],
		supportsNativeDump: true,
		nativeDumpLabel: 'SQL Server Import/Export / bcp',
		usesNoSqlObjectMode: false,
		exportRowSources: ['all_rows', 'current_filter', 'custom_query'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [],
	},
	oracle: {
		driver: 'oracle',
		adapterGroup: 'relational',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'database',
		supportsSchemas: true,
		supportedDirections: ['export', 'import', 'transfer', 'backup', 'restore'],
		exportFormats: ['csv', 'json', 'sql_insert'],
		importFormats: ['csv', 'json', 'sql_insert'],
		supportsNativeDump: true,
		nativeDumpLabel: 'Data Pump (expdp / impdp)',
		usesNoSqlObjectMode: false,
		exportRowSources: ['all_rows', 'current_filter', 'custom_query'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [],
	},
	sqlite: {
		driver: 'sqlite',
		adapterGroup: 'relational',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'database',
		supportsSchemas: false,
		supportedDirections: ['export', 'import', 'transfer'],
		exportFormats: ['csv', 'json', 'sql_insert'],
		importFormats: ['csv', 'json', 'sql_insert'],
		supportsNativeDump: false,
		usesNoSqlObjectMode: false,
		exportRowSources: ['all_rows', 'current_filter', 'custom_query'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [],
	},
	duckdb: {
		driver: 'duckdb',
		adapterGroup: 'duckdb',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'database',
		supportsSchemas: true,
		supportedDirections: ['export', 'import', 'transfer', 'backup', 'restore'],
		exportFormats: ['csv', 'json', 'jsonl', 'parquet', 'native_dump'],
		importFormats: ['csv', 'json', 'jsonl', 'parquet', 'native_dump'],
		supportsNativeDump: true,
		nativeDumpLabel: 'EXPORT DATABASE / IMPORT DATABASE',
		usesNoSqlObjectMode: false,
		exportRowSources: ['all_rows', 'current_filter', 'custom_query'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [],
	},
	mongodb: {
		driver: 'mongodb',
		adapterGroup: 'mongodb',
		objectTermSingular: 'collection',
		objectTermPlural: 'collections',
		databaseTermSingular: 'database',
		supportsSchemas: false,
		supportedDirections: ['export', 'import', 'transfer'],
		exportFormats: ['json', 'extended_json', 'csv'],
		importFormats: ['json', 'jsonl', 'extended_json', 'csv'],
		supportsNativeDump: false,
		usesNoSqlObjectMode: true,
		exportRowSources: ['all_rows', 'current_filter'],
		importConflictModes: ['append', 'replace_table', 'skip_bad_rows'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [
			'CSV export may lose type information and is not suitable for backups. Use JSON or Extended JSON for backups.',
		],
	},
	redis: {
		driver: 'redis',
		adapterGroup: 'redis',
		objectTermSingular: 'key',
		objectTermPlural: 'keys',
		databaseTermSingular: 'database',
		supportsSchemas: false,
		supportedDirections: ['export', 'import'],
		exportFormats: ['redis_json'],
		importFormats: ['redis_json'],
		supportsNativeDump: false,
		usesNoSqlObjectMode: true,
		exportRowSources: ['all_rows'],
		importConflictModes: ['append', 'skip_bad_rows'],
		supportsColumnSelection: false,
		previewRowCount: 50,
		warnings: [
			'Import is scoped to selected keys only. Redis import can be destructive — review conflict mode carefully.',
			'This is not a full Redis backup/restore. Do not use for production disaster recovery.',
		],
	},
	cassandra: {
		driver: 'cassandra',
		adapterGroup: 'cassandra',
		objectTermSingular: 'table',
		objectTermPlural: 'tables',
		databaseTermSingular: 'keyspace',
		supportsSchemas: false,
		supportedDirections: ['export', 'import', 'transfer'],
		exportFormats: ['cassandra_csv'],
		importFormats: ['cassandra_csv'],
		supportsNativeDump: false,
		usesNoSqlObjectMode: true,
		exportRowSources: ['all_rows', 'custom_query'],
		importConflictModes: ['append'],
		supportsColumnSelection: true,
		previewRowCount: 100,
		warnings: [
			'Import requires primary-key values in all rows.',
			'For very large datasets, use a bulk loader instead of CSV import.',
		],
	},
};

// 🔍 SEARCH: "getDriverCapabilities fallback" — returns sqlite fallback if driver unknown
export function getDriverCapabilities(driver: string): Db1DriverCapabilities {
	return DRIVER_CAPABILITIES[driver] ?? DRIVER_CAPABILITIES['sqlite'];
}

// ── Db1ExportPackage — canonical export payload ──────────────────────────

// 🔍 SEARCH: "Db1ExportPackage" — canonical model for export/transfer operations
export interface Db1ExportColumn {
	name: string;
	db1Type: Db1Type;
	nativeType: string;
	selected: boolean;
}

export interface Db1ExportTable {
	schema: string | null;
	name: string;
	columns: Db1ExportColumn[];
	estimatedRowCount: number;
}

export interface Db1ExportCollection {
	name: string;
	estimatedDocumentCount: number;
	fieldSample: string[];  // sampled field names from first N documents
}

export interface Db1ExportRedisKeyPattern {
	pattern: string;       // e.g. 'user:*'
	dataTypes: string[];   // 'string' | 'hash' | 'list' | 'set' | 'zset' | 'stream'
	estimatedKeyCount: number;
	includeTtl: boolean;
}

export interface Db1UnsupportedObject {
	kind: 'trigger' | 'procedure' | 'function' | 'event' | 'sequence' | 'materialized_view';
	schema: string | null;
	name: string;
	sql: string;
	reason: string;
}

export interface Db1ExportPackage {
	sourceDriver: string;
	sourceConnectionId: string;
	sourceDatabase: string;

	// Populated based on driver group
	tables: Db1ExportTable[];
	collections: Db1ExportCollection[];
	redisKeyPatterns: Db1ExportRedisKeyPattern[];

	// Objects that cannot be migrated automatically
	unsupportedObjects: Db1UnsupportedObject[];
	warnings: string[];

	createdAt: string;   // ISO timestamp
}

// ── Column mapping for import ────────────────────────────────────────────

export type MappingAction = 'import' | 'skip' | 'convert';

export interface Db1ColumnMapping {
	sourceColumn: string;
	targetColumn: string;
	sourceType: string;
	targetType: string;
	db1Type: Db1Type;
	action: MappingAction;
	parseWarning?: string;  // e.g. 'Date format ambiguous'
}

// ── ImportExport operation state (drives the 7-step UI) ─────────────────

// 🔍 SEARCH: "ImportExportStep" — 7-step pipeline state machine
export type ImportExportStep =
	| 'direction'
	| 'source'
	| 'format'
	| 'mapping'
	| 'preview'
	| 'review'
	| 'run';

export type ImportExportMode =
	| 'file_data'       // CSV/JSON/Parquet/XLSX — end-user default
	| 'native_dump'     // pg_dump/mysqldump/bcp/expdp/EXPORT DATABASE
	| 'nosql_object';   // MongoDB collection / Redis keys / Cassandra COPY

export interface ImportExportState {
	step: ImportExportStep;
	direction: ImportExportDirection;
	mode: ImportExportMode;

	// Source
	connectionId: string;
	driver: string;
	schema: string | null;
	objectName: string;        // table / collection / key pattern
	rowSource: ExportRowSource;
	customQuery: string;

	// Format
	format: ExportFormat | ImportFormat | null;
	csvOptions: {
		includeHeaders: boolean;
		delimiter: string;
		encoding: string;
		nullValue: string;
	};
	jsonOptions: {
		pretty: boolean;
		extendedJson: boolean;
	};
	parquetOptions: {
		compression: 'none' | 'snappy' | 'gzip' | 'zstd';
	};

	// Column mapping (import)
	columnMappings: Db1ColumnMapping[];

	// Import target
	targetSchema: string | null;
	targetTable: string;
	conflictMode: ImportConflictMode;

	// Redis-specific
	redisKeyPattern: string;
	redisDataTypes: string[];
	redisIncludeTtl: boolean;
	redisConflictMode: 'overwrite' | 'skip' | 'rename';

	// Transfer target (direction === 'transfer')
	targetConnectionId: string | null;

	// Run state
	running: boolean;
	progress: number;       // 0–100
	rowsProcessed: number;
	errorCount: number;
	cancelRequested: boolean;
	completedAt: string | null;
	runError: string | null;
}

export function makeDefaultImportExportState(
	connectionId: string,
	driver: string,
	direction: ImportExportDirection = 'export',
): ImportExportState {
	const caps = getDriverCapabilities(driver);
	const mode: ImportExportMode = caps.usesNoSqlObjectMode
		? 'nosql_object'
		: 'file_data';
	const format = direction === 'export'
		? (caps.exportFormats[0] ?? null)
		: (caps.importFormats[0] ?? null);

	return {
		step: 'direction',
		direction,
		mode,
		connectionId,
		driver,
		schema: null,
		objectName: '',
		rowSource: 'all_rows',
		customQuery: '',
		format,
		csvOptions: { includeHeaders: true, delimiter: ',', encoding: 'UTF-8', nullValue: '' },
		jsonOptions: { pretty: false, extendedJson: false },
		parquetOptions: { compression: 'snappy' },
		columnMappings: [],
		targetSchema: null,
		targetTable: '',
		conflictMode: 'append',
		redisKeyPattern: '*',
		redisDataTypes: ['string', 'hash', 'list', 'set', 'zset', 'stream'],
		redisIncludeTtl: true,
		redisConflictMode: 'skip',
		targetConnectionId: null,
		running: false,
		progress: 0,
		rowsProcessed: 0,
		errorCount: 0,
		cancelRequested: false,
		completedAt: null,
		runError: null,
	};
}
