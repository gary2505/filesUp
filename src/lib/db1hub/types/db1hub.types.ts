// 🔍 SEARCH: db1hub types - shared across all db1hub services
// CRITICAL for next agent: all panel/role/connection types live here

export type Role = 'developer' | 'admin' | 'expert';

export type PackId =
	| 'dashboard'
	| 'query-lab'
	| 'schema'
	| 'infra-monitor'
	| 'migration'
	| 'cluster'
	| 'ai-panel'
	| 'settings';

export type SplitOrientation = 'vertical' | 'horizontal';

export interface PanelState {
	p1Open: boolean;
	p3Open: boolean;
	p4Open: boolean;
	p1Width: number;   // px
	p3Width: number;   // px
	p4Width: number;   // px
	p3Orientation: SplitOrientation;
	focusMode: boolean;
	// 🔍 SEARCH: p3 pin-to-pack
	// When set, P3 shows this pack's content regardless of activePack in P2
	p3PinnedPack: PackId | null;
}

// 🔍 SEARCH: "pragma profile id" - C2 SQLite PRAGMA presets
export type PragmaProfileId = 'default' | 'wal' | 'readonly' | 'bulk_insert';

export interface PragmaProfile {
	id: PragmaProfileId;
	label: string;
	pragmas: string[];
}

// C2: PRAGMA presets applied at connect time for SQLite
export const PRAGMA_PROFILES: PragmaProfile[] = [
	{ id: 'default',     label: 'Default',           pragmas: ['PRAGMA foreign_keys = ON;'] },
	{ id: 'wal',         label: 'WAL (Recommended)', pragmas: ['PRAGMA journal_mode = WAL;', 'PRAGMA busy_timeout = 5000;', 'PRAGMA foreign_keys = ON;'] },
	{ id: 'readonly',    label: 'Read-Only',          pragmas: ['PRAGMA query_only = ON;'] },
	{ id: 'bulk_insert', label: 'Bulk Insert',        pragmas: ['PRAGMA journal_mode = OFF;', 'PRAGMA synchronous = OFF;', 'PRAGMA cache_size = -64000;'] },
];

export interface ConnectionProfile {
	id: string;
	label: string;
	driver: string;
	host: string;
	port: number;
	database: string;
	username?: string;
	password?: string;
	sslMode?: string;
	connectionMethod?: 'basic' | 'connectionString';
	connectionString?: string;
	sqliteMode?: 'open' | 'create';
	sqliteDbType?: 'sqlite3' | 'sqlcipher' | 'wxsqlite3';
	status: 'connected' | 'disconnected' | 'error';
	// C1: SQLite-specific fields
	path?: string;
	readOnly?: boolean;
	pragmaProfileId?: PragmaProfileId;
	encryptionMode?: 'none' | 'sqlcipher' | 'wxsqlite3';
	lastError?: string | null;
	// 🔍 SEARCH: "mssql auth type" - 'windows' = integrated auth (no creds); 'sql' = username+password
	mssqlAuthType?: 'windows' | 'sql';
	trustServerCertificate?: boolean;
}

// B1: DB tree node types
export type DbTreeNodeKind =
	| 'database'
	| 'tables_group' | 'table'
	| 'columns_group' | 'column'
	| 'indexes_group' | 'index'
	| 'triggers_group' | 'trigger'
	| 'programmability_group' | 'procedures_group' | 'procedure'
	| 'views_group' | 'view';

export interface DbTreeNode {
	id: string;
	kind: DbTreeNodeKind;
	label: string;
	childCount?: number;
	loading?: boolean;
	error?: string | null;
}

// Backend schema shapes (mirrors Rust SchemaObject / SchemaColumn)
export interface BackendSchemaColumn {
	name: string;
	data_type: string;
	max_length?: number | null;
	nullable: boolean;
	is_primary: boolean;
	is_identity: boolean;
}

// Phase C: index and trigger metadata returned by db_schema
export interface BackendSchemaIndex {
	name: string;
	unique: boolean;
	origin: string; // 'c' = manual, 'u' = unique constraint, 'pk' = primary key
	partial: boolean;
}

export interface BackendSchemaTrigger {
	name: string;
	event: string;  // INSERT | UPDATE | DELETE
	timing: string; // BEFORE | AFTER | INSTEAD OF
	sql: string;
}

export interface BackendSchemaObject {
	schema: string;
	// 🔍 SEARCH: "obj_schema" — SQL schema (e.g. dbo); for MSSQL multi-DB: schema=DB_name, obj_schema=TABLE_SCHEMA
	obj_schema: string;
	name: string;
	kind: string; // 'table' | 'view' | 'procedure'
	columns: BackendSchemaColumn[];
	indexes: BackendSchemaIndex[];
	triggers: BackendSchemaTrigger[];
}

// 🔍 SEARCH: "workspace tab types" — stable tab identity for P2 multi-tab workspace
// CRITICAL for next agent:
// 1) TabId is a discriminated string union — parse with tabIdToNodeId / nodeToDefaultTabId helpers
// 2) dbId is always the ConnectionProfile.id (UUID)
// 3) queryId is a UUID generated per saved-query row; unsaved queries use ephemeral ids
export type WorkspaceTabView = 'data' | 'structure' | 'indexes' | 'triggers' | 'ddl' | 'query' | 'sp' | 'test-data' | 'properties' | 'import-export';

export type WorkspaceTabId =
	| `db:${string}:properties`
	| `table:${string}:${string}:data`
	| `table:${string}:${string}:structure`
	| `table:${string}:${string}:indexes`
	| `table:${string}:${string}:triggers`
	| `table:${string}:${string}:ddl`
	| `table:${string}:${string}:query`
	| `table:${string}:${string}:sp`
	| `table:${string}:${string}:test-data`
	| `view:${string}:${string}:data`
	| `view:${string}:${string}:ddl`
	| `query:${string}:${string}`
	| `create-table:${string}`
	| `procedure-new:${string}:${string}:${string}`
	| `create-view:${string}`
	| `create-collection:${string}`
	| `edit-table:${string}:${string}`
	| `procedure:${string}:${string}:${string}:${string}`
	// 🔍 SEARCH: "import-export tab id" — format: import-export:{dbId}:{objectName}
	| `import-export:${string}:${string}`
	// 🔍 SEARCH: "help tab id" — scoped per dbId so each connection gets its own help tab
	| `help:${string}`;

export interface WorkspaceTab {
	tabId: WorkspaceTabId;
	label: string;
	// kind mirrors the first segment of tabId — used for icon selection
	kind: 'db' | 'table' | 'view' | 'query' | 'create-table' | 'create-view' | 'create-collection' | 'edit-table' | 'procedure' | 'import-export' | 'help';
	view: WorkspaceTabView;
	dbId: string;
	// object name (table/view/query). Empty string for db-level tabs.
	objectName: string;
	// 🔍 SEARCH: "objectSchema" — DB name for MSSQL multi-schema (e.g. 'fxasp')
	objectSchema?: string;
	// 🔍 SEARCH: "objectSqlSchema" — SQL schema (e.g. 'dbo'); used with objectSchema for 3-part MSSQL FROM
	objectSqlSchema?: string;
	// 🔍 SEARCH: "initialSpTemplateId" | "spInitKey" — optional SP-tab prefill metadata for table-context generator opens
	// CRITICAL for next agent:
	// 1) Used only by the table-context SP tab (`view === 'sp'`) to seed template selection from P1 actions.
	// 2) `spInitKey` changes force a clean remount/reseed even when the same table SP tab already exists.
	// 3) Leave undefined for normal table opens so the SP tab starts blank as before.
	initialSpTemplateId?: string;
	spInitKey?: string;
}

export interface WorkspaceTabCache {
	tabId: WorkspaceTabId;
	data?: unknown;
	loading: boolean;
	dirty: boolean;
	lastLoadedAt: number;
}

// 🔍 SEARCH: "workspace state" — single source of truth for P1↔P2 selection sync
export interface WorkspaceState {
	// P1 highlighted node — format: `kind:dbId:objectName` or `db:dbId`
	selectedNodeId: string | null;
	activeTabId: WorkspaceTabId | null;
	tabs: WorkspaceTab[];
	tabCache: Record<string, WorkspaceTabCache>;
}

// Default view per double-clicked node kind — spec rule
export const NODE_DEFAULT_VIEW: Record<string, WorkspaceTabView> = {
	database:       'properties',
	table:          'data',
	column:         'structure',
	index:          'indexes',
	trigger:        'ddl',
	// 🔍 SEARCH: "procedure default sp view" | "node default procedure"
	// CRITICAL for next agent:
	// 1) Stored procedure nodes should default to the SP tab vocabulary, not SQL/DDL.
	// 2) openProcedureTab still owns the concrete procedure editor routing; this keeps generic node-open helpers aligned.
	// 3) Do-not-break rule: only procedure defaults change here; tables/views/triggers keep their existing default tabs.
	procedure:      'sp',
	view:           'data',
	query:          'query',
	tables_group:   'data',
	programmability_group: 'ddl',
	procedures_group: 'ddl',
	views_group:    'data',
	columns_group:  'structure',
	indexes_group:  'indexes',
	triggers_group: 'ddl',
};

export interface RoleDashboardConfig {
	role: Role;
	widgets: WidgetConfig[];
}

export interface WidgetConfig {
	id: string;
	type: string;
	title: string;
	size: 'sm' | 'md' | 'lg';
}
