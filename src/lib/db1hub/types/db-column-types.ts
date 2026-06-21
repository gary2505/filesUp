// 🔍 SEARCH: "db column type registry" | "per-driver column types"
// CRITICAL for next agent:
// 1) Each driver registers its DbColumnTypeSpec via registerDriver() — never import directly in components
// 2) getDriverSpec(driver) returns a fallback (sqlite) if driver unknown — never throws
// 3) TypeCategory groups are used for the type selector dropdown (grouped <optgroup>)
// 4) storageAffinity maps display type → real SQLite/backend storage type for DDL generation
// 5) Add new drivers by adding a file `db-column-types.<driver>.ts` and calling registerDriver()

// ── Core interfaces ────────────────────────────────────────────────────

// 🔍 SEARCH: "size rule" | "mssql size validation" — per-type size/precision constraint metadata
// CRITICAL for next agent:
// 1) 'none' = no size allowed; show error if user enters a value
// 2) 'int' = optional integer in [min, max]
// 3) 'int-or-max' = integer in [min, max] OR the literal 'MAX' (normalize to uppercase)
// 4) 'precision-scale' = precision p in [min, max]; scale s in [0, p]
// 5) 'time-precision' = fractional seconds precision 0–7 (DATETIME2, TIME, DATETIMEOFFSET)
export type SizeRuleKind = 'none' | 'int' | 'int-or-max' | 'precision-scale' | 'time-precision';

export interface SizeRule {
	kind: SizeRuleKind;
	min?: number;
	max?: number;
	errorMsg: string;
}

/** A single selectable column type for the UI */
export interface DbColumnType {
	/** Display name shown in the dropdown — e.g. "VARCHAR(255)" */
	label: string;
	/** Raw SQL token written into DDL — e.g. "VARCHAR(255)" */
	sqlToken: string;
	/** Hint shown in column properties panel */
	description?: string;
	/**
	 * Canonical storage affinity — used for AUTOINCREMENT validation etc.
	 * SQLite: 'integer' | 'real' | 'text' | 'blob' | 'numeric'
	 * Other drivers: driver-specific canonical name
	 */
	affinity: string;
	/** Whether this type supports AUTOINCREMENT / SERIAL / IDENTITY */
	supportsAutoincrement?: boolean;
	/** Whether this type supports per-column COLLATE */
	supportsCollation?: boolean;
	/**
	 * SQLite STRICT table mode: only INT, INTEGER, REAL, TEXT, BLOB, ANY are allowed.
	 * Set to true on those six types; all others are excluded when strict=true.
	 */
	strictAllowed?: boolean;
	/**
	 * If true, this type is only shown when STRICT mode is active.
	 * e.g. INT and ANY are STRICT-only in the SQLite type selector.
	 */
	strictOnly?: boolean;
	/** Size/precision validation rule — used by Create/Edit Table panels */
	sizeRule?: SizeRule;
}

/** A named group of types (rendered as <optgroup> in the type selector) */
export interface DbColumnTypeGroup {
	groupLabel: string;
	types: DbColumnType[];
}

/** Full spec for one database driver */
export interface DbDriverColumnSpec {
	/** Driver key — must match ConnectionProfile.driver */
	driver: string;
	/** Human-readable name */
	label: string;
	/** Ordered list of type groups for the UI dropdown */
	typeGroups: DbColumnTypeGroup[];
	/** Available collations (empty = collation not supported by this driver) */
	collations: string[];
	/** Whether this driver supports IF NOT EXISTS on CREATE TABLE */
	supportsIfNotExists?: boolean;
	/** Whether this driver supports schemas (CREATE TABLE schema.name) */
	supportsSchemas: boolean;
	/** Available schema names — empty = no schema picker */
	schemaNames: string[];
	/** Extra table options shown in Advanced section (driver-specific) */
	advancedOptions: DbAdvancedOption[];
	/** Default type for new columns */
	defaultType: string;
	/** Default size/scale for new columns (e.g. '50' for NVARCHAR) */
	defaultSize?: string;
	defaultScale?: string;
	/** Opening quote character for identifier quoting — e.g. '"' (sqlite/pg), '`' (mysql), '[' (mssql) */
	identifierQuoteOpen: string;
	/** Closing quote character for identifier quoting — e.g. '"' (sqlite/pg), '`' (mysql), ']' (mssql) */
	identifierQuoteClose: string;
}

export interface DbAdvancedOption {
	key: string;
	label: string;
	description?: string;
}

// ── Driver registry ────────────────────────────────────────────────────

// 🔍 SEARCH: "driver spec registry map"
const registry = new Map<string, DbDriverColumnSpec>();

export function registerDriver(spec: DbDriverColumnSpec): void {
	registry.set(spec.driver, spec);
}

/**
 * Returns the spec for the given driver key.
 * Falls back to 'sqlite' if driver is unknown or not yet registered.
 */
export function getDriverSpec(driver: string): DbDriverColumnSpec {
	return registry.get(driver) ?? registry.get('sqlite')!;
}

/** Flat list of all types for a driver (flattened from typeGroups) */
export function getDriverTypes(driver: string): DbColumnType[] {
	const spec = getDriverSpec(driver);
	return spec.typeGroups.flatMap((g) => g.types);
}

/** Find a DbColumnType by sqlToken for a driver */
export function findType(driver: string, sqlToken: string): DbColumnType | undefined {
	return getDriverTypes(driver).find((t) => t.sqlToken === sqlToken);
}
