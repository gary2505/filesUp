<!--
FILE: src/lib/db1hub/workspace/CreateTablePanel.svelte
PURPOSE: Modal — Create New Table designer.
         Column grid (inline edit) + Column Properties panel + live SQL preview.
         Executes real CREATE TABLE via db_query on submit, then triggers tree refresh.
-->
<script lang="ts">
	// 🔍 SEARCH: "create table panel" | "table designer" | "new table modal"
	// CRITICAL for next agent:
	// 1) ddl is fully $derived — never set it directly
	// 2) setAutoincrement() is driver-aware — it enforces integer-capable type, and only SQLite auto-forces PK
	// 3) onCreated() fires before onClose() (see createTable()) — tree refresh happens first
	// 4) columns[selectedIdx] is only safe when hasSelection is true
	// 5) safeInvoke returns null on ANY backend error — show createError, do NOT close modal
	// 6) Type data comes from db-column-types registry — never hardcode types in this file
	import { safeInvoke } from '../system/ipc';
	import { db1hub } from '$lib/settings/registry';
	// 🔍 SEARCH: "column type registry import" — side-effect imports register driver specs
	// CRITICAL for next agent: add import for every new driver file here
	import '../types/db-column-types.sqlite';
	import '../types/db-column-types.mssql';
	import { getDriverSpec, findType } from '../types/db-column-types';
	import { isReservedKeyword, quoteIdentifier } from '../types/db-reserved-keywords';
	import TableDesignerColumns from './TableDesignerColumns.svelte';
	import {
		FK_TYPE_MISMATCH_WARNING,
		buildMssqlCheckConstraintClause,
		buildMssqlConstraintName,
		buildMssqlFkFieldOption,
		isFirstColumnIdLikeName,
		makeTableDesignerColumn,
		mssqlFkSignatureMatches,
		normalizeMssqlObjectName,
		sizePlaceholder,
		validateMssqlSize,
		type TableDesignerColumn as ColumnDef,
		type TableDesignerFkFieldOption as FkFieldOption,
	} from './table-designer.shared';

	interface FkMismatchInfo {
		colId: string;
		colName: string;
		message: string;
	}

	type CreateTableNextStepAction = 'create-another' | 'data' | 'indexes' | 'query';

	interface CreatedTableInfo {
		tableName: string;
		objectSchema?: string;
		objectSqlSchema?: string;
		nextStep?: Exclude<CreateTableNextStepAction, 'create-another'>;
	}

	interface Props {
		dbId: string;
		dbLabel?: string;
		/** ConnectionProfile.driver — determines available column types */
		driver?: string;
		/** MSSQL active database context (e.g. fxasp) — re-applied before INFORMATION_SCHEMA / CREATE TABLE work */
		databaseContext?: string;
		/** Initial SQL schema (e.g. dbo or a custom schema) injected from the tree/tab context */
		initialSchema?: string;
		onClose: () => void;
		onCreated: (info: CreatedTableInfo) => void;
	}
	let { dbId, dbLabel = 'Database', driver = 'sqlite', databaseContext = undefined, initialSchema = undefined, onClose, onCreated }: Props = $props();
	const CREATE_TABLE_NEXT_STEP_PREF_KEY = 'db1hubCreateTableNextStep';

	async function readSavedNextStepPreference(): Promise<CreateTableNextStepAction | null> {
		try {
			const file = await db1hub.loadSettings();
			const raw = (file.createTableNextStep as string) ?? '';
			if (raw === 'create-another' || raw === 'data' || raw === 'indexes' || raw === 'query') return raw;
		} catch {
			// no-op
		}
		return null;
	}

	function saveNextStepPreference(action: CreateTableNextStepAction | null): void {
		void db1hub.saveSettings({ createTableNextStep: action ?? '' });
	}

	// 🔍 SEARCH: "driver spec reactive" — reacts when driver prop changes
	let spec        = $derived(getDriverSpec(driver));
	// 🔍 SEARCH: "strict type filter" — STRICT tables only allow INT, INTEGER, REAL, TEXT, BLOB, ANY
	// CRITICAL for next agent: typeGroups is recomputed whenever strict changes
	let typeGroups  = $derived.by(() => {
		if (strict) {
			// keep only strictAllowed types
			return spec.typeGroups
				.map((g) => ({ ...g, types: g.types.filter((t) => t.strictAllowed) }))
				.filter((g) => g.types.length > 0);
		}
		// non-strict: hide strictOnly types (INT, ANY)
		return spec.typeGroups
			.map((g) => ({ ...g, types: g.types.filter((t) => !t.strictOnly) }))
			.filter((g) => g.types.length > 0);
	});
	let allTypes    = $derived(typeGroups.flatMap((g) => g.types));
	let collations  = $derived(spec.collations);
	// CRITICAL for next agent:
	// 1) MSSQL spec.schemaNames is only a starter list, not an authoritative live schema catalog.
	// 2) When a custom schema comes from the tree/tab context, prepend it here so the create panel does not snap back to dbo.
	let schemaNames = $derived.by(() => {
		const base = spec.schemaNames.length > 0 ? [...spec.schemaNames] : ['main'];
		const wanted = initialSchema?.trim();
		if (wanted && !base.includes(wanted)) base.unshift(wanted);
		return base;
	});
	// 🔍 SEARCH: "hasMultipleSchemas" | "single schema hide list"
	// CRITICAL for next agent:
	// 1) New Table should only show the schema dropdown when the driver/context has more than one schema choice.
	// 2) When only one schema exists, keep the selected value in state/DDL but hide the picker UI.
	// 3) Schema field stays before table name whenever it is visible.
	let hasMultipleSchemas = $derived(schemaNames.length > 1);
	let advancedOptionKeys = $derived(new Set(spec.advancedOptions.map((opt) => opt.key)));

	// Table-level state
	let tableName   = $state('');
	let schema      = $state('main');
	let withoutRowid = $state(false);
	let strict       = $state(false);
	let showAdvanced = $state(false);
	let showSqlPreview = $state(true);
	let didApplyInitialSchema = $state(false);
	// 🔍 SEARCH: "sql preview copy feedback" | "copy icon checkmark" — transient success state for SQL preview copy button
	// CRITICAL for next agent:
	// 1) Only show the checkmark after clipboard writeText succeeds.
	// 2) Success state must auto-reset after 2 seconds.
	// 3) Re-clicking copy should restart the 2-second timer instead of stacking timers.
	let sqlPreviewCopied = $state(false);
	let sqlPreviewCopyResetTimer: ReturnType<typeof setTimeout> | null = null;

	// 🔍 SEARCH: "autofocus table name on open" — focus table name input when panel mounts
	$effect(() => {
		setTimeout(() => {
			document.getElementById('ct-name')?.focus();
		}, 50);
	});

	// 🔍 SEARCH: "schema default reset on driver change" — reset schema when driver switches
	// CRITICAL for next agent: only resets if current schema is not valid for the new driver
	$effect(() => {
		const names = spec.schemaNames;
		if (names.length > 0 && !names.includes(schema)) {
			schema = names[0];
		}
	});

	// CRITICAL for next agent: apply tree-provided schema only once; do NOT keep resetting user edits after mount.
	$effect(() => {
		const wanted = initialSchema?.trim();
		if (!wanted || didApplyInitialSchema || !schemaNames.includes(wanted)) return;
		schema = wanted;
		didApplyInitialSchema = true;
	});

	// 🔍 SEARCH: "strict clamp column types" — when STRICT toggled on, reset any non-strict column types to TEXT
	// CRITICAL for next agent: allTypes is already filtered by strict — check sqlToken presence
	$effect(() => {
		if (!strict) return;
		const allowed = new Set(allTypes.map((t) => t.sqlToken));
		for (const col of columns) {
			if (!allowed.has(col.type)) col.type = 'TEXT';
		}
	});

	// 🔍 SEARCH: "default starter column"
	// CRITICAL for next agent:
	// 1) SQLite: first column is INTEGER PRIMARY KEY AUTOINCREMENT — common convention
	// 2) MSSQL: first column is a plain default column (NVARCHAR 50, no PK/IDENTITY hardcoded)
	//    because MSSQL tables have many valid shapes — do NOT assume INT IDENTITY is always wanted
	// 3) spec is $derived — cannot use it here; driver prop is available as a plain value
	function makeStarterCol(): ColumnDef {
		// 🔍 SEARCH: "makeStarterCol" — plain default for all drivers; no hardcoded type/PK
		// CRITICAL for next agent: do NOT hardcode INTEGER or PK here; user can set whatever they want
		return makeTableDesignerColumn(spec);
	}
	let columns = $state<ColumnDef[]>([makeStarterCol()]);

	// 🔍 SEARCH: "next column smart default"
	// CRITICAL for next agent:
	// 1) MSSQL col 0 (first) → int, no size
	// 2) MSSQL col 1 (second) → nvarchar(50)
	// 3) MSSQL col 2+ → clone type/size/scale from the previous column
	// 4) SQLite: always plain spec default (TEXT)
	function nextColDefaults(): Partial<ColumnDef> {
		if (driver !== 'mssql') return {};
		const idx = columns.length; // index of the column about to be added
		if (idx === 0) return { type: 'INT', size: '', scale: '' };
		if (idx === 1) return { type: 'NVARCHAR', size: '50', scale: '' };
		const prev = columns[columns.length - 1];
		return { type: prev.type, size: prev.size, scale: prev.scale, notNull: prev.notNull };
	}
	let selectedColId = $state<string>('');
	$effect(() => {
		if (!selectedColId && columns[0]) selectedColId = columns[0].id;
	});

	let selectedIdx  = $derived(columns.findIndex((c) => c.id === selectedColId));
	let hasSelection = $derived(selectedIdx >= 0);
	// 🔍 SEARCH: "pkCount" — number of columns with PK set (multi-column PK supported)
	// CRITICAL for next agent: AUTOINCREMENT only valid when pkCount === 1 and type is INTEGER (SQLite only; MSSQL uses IDENTITY independent of PK)
	let pkCount      = $derived(columns.filter((c) => c.pk).length);

	// Submission
	let creating     = $state(false);
	let createError  = $state<string | null>(null);
	let createdTableInfo = $state<CreatedTableInfo | null>(null);
	let showNextStepModal = $state(false);
	let rememberNextStepChoice = $state(false);
	let nextStepDragX = $state(0);
	let nextStepDragY = $state(0);
	let _nextStepDragging = false;
	let _nextStepStartX = 0;
	let _nextStepStartY = 0;
	let _nextStepSavedX = 0;
	let _nextStepSavedY = 0;

	// 🔍 SEARCH: "mssql fk type match" | "fk same type length scale" — SQL Server FK source/target signatures must match exactly
	// CRITICAL for next agent:
	// 1) MSSQL FK validation in this panel is single-column only; target fields are restricted to single-column PK/UNIQUE candidates.
	// 2) The source column and target column must have the same sqlToken + size + scale before CREATE is allowed.
	// 3) Do-not-break rule: when a user leaves a column with a mismatched FK, clear fkEnabled/fkTable/fkField so SQL preview drops the FK line.

	async function ensureMssqlDatabaseContext(): Promise<boolean> {
		if (driver !== 'mssql' || !databaseContext?.trim()) return true;
		const res = await safeInvoke<unknown>(
			'mssql_use_database',
			{ connectionId: dbId, database: databaseContext.trim() },
			() => null
		);
		return res !== null;
	}

	async function resolveMssqlDatabaseContext(): Promise<string | undefined> {
		if (driver !== 'mssql') return undefined;
		if (databaseContext?.trim()) return databaseContext.trim();
		const active = await safeInvoke<string | null>(
			'mssql_active_database',
			{ connectionId: dbId },
			() => null
		);
		return active?.trim() || undefined;
	}

	function focusTableNameSoon(): void {
		setTimeout(() => {
			document.getElementById('ct-name')?.focus();
		}, 0);
	}

	function resetCreateTableForm(): void {
		// 🔍 SEARCH: "create table reset after success" — returns the panel to blank New Table mode after close/create-another
		// CRITICAL for next agent:
		// 1) Keep the current schema selection — users often create multiple tables in the same schema.
		// 2) Reset all row/preview/error state so the next create starts clean.
		// 3) Do-not-break rule: leave the create-table tab open; only the follow-up modal closes.
		tableName = '';
		withoutRowid = false;
		strict = false;
		showAdvanced = false;
		showSqlPreview = true;
		creating = false;
		createError = null;
		createdTableInfo = null;
		showNextStepModal = false;
		rememberNextStepChoice = false;
		nextStepDragX = 0;
		nextStepDragY = 0;
		_nextStepDragging = false;
		if (sqlPreviewCopyResetTimer) {
			clearTimeout(sqlPreviewCopyResetTimer);
			sqlPreviewCopyResetTimer = null;
		}
		sqlPreviewCopied = false;
		columns = [makeStarterCol()];
		selectedColId = '';
		fkTables = [];
		fkLoading = false;
		fkFieldsByTable = {};
		showPkMore = false;
		previousSelectedColId = null;
		focusTableNameSoon();
	}

	function applyNextStepChoice(action: CreateTableNextStepAction, info: CreatedTableInfo | null = createdTableInfo, preserveSavedPreference = false): void {
		if (!info) return;
		if (rememberNextStepChoice) saveNextStepPreference(action);
		else if (!preserveSavedPreference) saveNextStepPreference(null);
		showNextStepModal = false;
		createdTableInfo = null;
		rememberNextStepChoice = false;
		nextStepDragX = 0;
		nextStepDragY = 0;
		_nextStepDragging = false;
		if (action === 'create-another') {
			resetCreateTableForm();
			return;
		}
		onCreated({ ...info, nextStep: action });
	}

	async function handleCreatedTableSuccess(info: CreatedTableInfo): Promise<void> {
		const savedAction = await readSavedNextStepPreference();
		if (savedAction) {
			applyNextStepChoice(savedAction, info, true);
			return;
		}
		createdTableInfo = info;
		rememberNextStepChoice = false;
		showNextStepModal = true;
		nextStepDragX = 0;
		nextStepDragY = 0;
		_nextStepDragging = false;
	}

	function nextStepDragStart(e: PointerEvent): void {
		// 🔍 SEARCH: "create table next-step drag guard" — skip capture when clicking the close button in the draggable success modal header
		if ((e.target as HTMLElement).closest('button')) return;
		_nextStepDragging = true;
		_nextStepStartX = e.clientX;
		_nextStepStartY = e.clientY;
		_nextStepSavedX = nextStepDragX;
		_nextStepSavedY = nextStepDragY;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function nextStepDragMove(e: PointerEvent): void {
		if (!_nextStepDragging) return;
		nextStepDragX = _nextStepSavedX + (e.clientX - _nextStepStartX);
		nextStepDragY = _nextStepSavedY + (e.clientY - _nextStepStartY);
	}

	function nextStepDragEnd(): void {
		_nextStepDragging = false;
	}

	// 🔍 SEARCH: "create table validation" — errors disable the Create button
	// CRITICAL for next agent: AUTOINCREMENT only valid on integer-affinity PK (per spec, not hardcoded)
	// CRITICAL: table name cannot start with sqlite_; max 128 chars (product rule)

	// 🔍 SEARCH: "table name quoting hint" | "nameNeedsQuoting"
	// CRITICAL for next agent:
	// 1) MSSQL identifiers with special chars/digits can still be valid, but they need [brackets]
	// 2) SQLite safe pattern: ^[A-Za-z_][A-Za-z0-9_]*$ — anything else needs "double quotes"
	// 3) This is display-only hint; actual DDL quoting is handled by the q() helper in ddl builder
	let nameNeedsQuoting = $derived.by(() => {
		const n = tableName.trim();
		if (!n) return false;
		if (driver === 'mssql') return /[^A-Za-z0-9_@$#]/.test(n) || /^[0-9]/.test(n) || isReservedKeyword('mssql', n);
		return /[^A-Za-z0-9_]/.test(n) || /^[0-9]/.test(n);
	});
	let effectiveTableName = $derived.by(() => driver === 'mssql' ? normalizeMssqlObjectName(tableName) : tableName.trim());
	let fkFieldsByTable = $state<Record<string, FkFieldOption[]>>({});
	// 🔍 SEARCH: "fk mismatch info" | "column named fk warning" — derive the exact offending column so the footer can name it and the grid can focus it
	// CRITICAL for next agent:
	// 1) This only tracks the currently selected MSSQL FK column; once the user leaves it, invalid FKs are auto-cleared by the selection effect below.
	// 2) Keep the message stable so Create button title/footer warning match exactly.
	// 3) Do-not-break rule: message must start with the column name so the user can immediately identify the bad FK row.
	let selectedFkMismatchInfo = $derived.by((): FkMismatchInfo | null => {
		if (driver !== 'mssql' || !hasSelection) return null;
		const col = columns[selectedIdx];
		if (!col.fkEnabled || !col.fkTable || !col.fkField) return null;
		const target = (fkFieldsByTable[col.fkTable] ?? []).find((field) => field.name === col.fkField);
		if (!target || mssqlFkSignatureMatches(col, target)) return null;
		const colName = col.name.trim() || 'Column';
		return {
			colId: col.id,
			colName,
			message: `${colName} ${FK_TYPE_MISMATCH_WARNING}`,
		};
	});
	let lastFocusedFkMismatchKey = $state('');

	let errors = $derived.by((): string[] => {
		const errs: string[] = [];
		const n = tableName.trim();
		const effectiveName = effectiveTableName;
		if (!n) {
			errs.push('Table name is required.');
		} else if (driver === 'mssql') {
			// 🔍 SEARCH: "mssql table name validation"
			// CRITICAL for next agent:
			// 1) MSSQL keeps the raw user object name; bracket quoting handles special chars like hyphens/spaces.
			// 2) Names starting with # are temp tables — allowed by SQL Server, but not supported in this UI.
			// 3) Max 128 chars.
			if (!effectiveName) errs.push('Table name must contain at least one letter or number.');
			else if (effectiveName.length > 128) errs.push('Table name is too long (max 128 characters).');
			else if (/^##/.test(n)) errs.push('Global temp tables (##) are not supported here.');
		} else {
			// 🔍 SEARCH: "sqlite table name validation"
			if (driver === 'sqlite' && n.toLowerCase().startsWith('sqlite_')) errs.push("Name cannot start with 'sqlite_' (reserved).");
			if (n.length > 128) errs.push('Table name is too long (max 128 characters).');
		}
		if (columns.length === 0) errs.push('At least one column is required.');
		const seen = new Set<string>();
		for (const c of columns) {
			const cn = c.name.trim();
			if (!cn) { errs.push('All columns must have a name.'); break; }
			if (seen.has(cn.toLowerCase())) { errs.push(`Duplicate column name: "${cn}".`); break; }
			seen.add(cn.toLowerCase());
		}
		// 🔍 SEARCH: "autoincrement/identity validation" — driver-aware: SQLite needs single integer PK; MSSQL needs supported type only (PK not required)
		// CRITICAL for next agent: MSSQL IDENTITY is independent of PRIMARY KEY — do NOT require c.pk for mssql
		const identityCols = columns.filter((c) => c.autoincrement);
		if (driver === 'mssql') {
			if (identityCols.length > 1) {
				errs.push('Only one IDENTITY column is allowed per table.');
			} else {
				for (const c of identityCols) {
					const t = findType(driver, c.type);
					if (!t?.supportsAutoincrement) {
						errs.push('IDENTITY is only supported on INT and BIGINT columns.');
						break;
					}
				}
			}
		} else {
			for (const c of identityCols) {
				const t = findType(driver, c.type);
				if (!t?.supportsAutoincrement || !c.pk || pkCount > 1) {
					errs.push('AUTOINCREMENT requires a single integer-type PRIMARY KEY.');
					break;
				}
			}
		}
		// 🔍 SEARCH: "mssql size errors per column" — validates col.size/col.scale per sizeRule
		if (driver === 'mssql') {
			for (const c of columns) {
				if (!c.name.trim()) continue;
				const sizeErr = validateMssqlSize(c.type, c.size, c.scale);
				if (sizeErr) { errs.push(`"${c.name.trim()}": ${sizeErr}`); break; }
			}
			if (selectedFkMismatchInfo) errs.push(selectedFkMismatchInfo.message);
		}
		return errs;
	});

	// 🔍 SEARCH: "create table ddl live" | "driver-aware ddl builder" — reactive SQL preview, always in sync
	// CRITICAL for next agent:
	// 1) isMssql=true → bracket quoting [name], IDENTITY(seed,increment), schema always prefixed, no IF NOT EXISTS
	// 2) isMssql=false → double-quote quoting, AUTOINCREMENT on INTEGER only, IF NOT EXISTS, STRICT/WITHOUT ROWID
	// 3) Never set ddl directly — it is fully $derived
	let ddl = $derived.by((): string => {
		const isMssql = driver === 'mssql';
		const tableNameSql = effectiveTableName;
		// 🔍 SEARCH: "driver quote helper" — DDL always-brackets MSSQL; quoteIdentifier for other drivers
		// CRITICAL for next agent:
		// 1) For MSSQL DDL, q() force-brackets and qs() only brackets when required.
		// 2) Use qs() for user-facing CREATE preview so safe identifiers stay clean (dbo.tab_4, id, name).
		const q = (s: string) => isMssql
			? `[${s.replace(/]/g, ']]')}]`
			: quoteIdentifier(driver, s);
		const MSSQL_SAFE_ID = /^[A-Za-z_][A-Za-z0-9_@$#]*$/;
		const qs = (s: string) => isMssql
			? ((MSSQL_SAFE_ID.test(s) && !isReservedKeyword('mssql', s)) ? s : q(s))
			: quoteIdentifier(driver, s);

		if (!tableName.trim()) return '-- Enter a table name above';
		if (columns.length === 0) return '-- Add at least one column';
		// 🔍 SEARCH: "multi-column pk ddl" | "mssql inline pk" — SQLite keeps single-column PK inline; MSSQL uses inline PK for single-column and named UQ constraints
		// CRITICAL for next agent:
		// 1) MSSQL single-column PK MUST stay inline on the column definition.
		// 2) The table-level PRIMARY KEY (...) branch below is composite-only.
		const pkCols = columns.filter((c) => c.pk && c.name.trim());
		const useInlineMssqlPk = isMssql && pkCols.length === 1;
		const colLines: string[] = [];
		for (const c of columns) {
			if (!c.name.trim()) continue;
			const typeInfo = findType(driver, c.type);
			// 🔍 SEARCH: "size/scale in ddl" — affinity-based size; MAX normalized; FLOAT + datetime precision for MSSQL
			// CRITICAL for next agent:
			// 1) normSize uppercases 'max'/'Max' → 'MAX' for NVARCHAR(MAX), VARBINARY(MAX)
			// 2) FLOAT uses 'real' affinity but accepts size; DATETIME2/TIME/DATETIMEOFFSET use 'datetime' affinity
			// 3) MSSQL size suffix now follows sizeRule instead of affinity-only logic so VARBINARY(MAX) / VECTOR(n) preview correctly.
			// 4) SQLite fallback only runs when !isMssql
			let typeSuffix = '';
			const normSize = (s: string) => s.trim().toUpperCase() === 'MAX' ? 'MAX' : s.trim();
			if (isMssql) {
				const sizeRule = typeInfo?.sizeRule;
				const normalizedSize = normSize(c.size);
				if (sizeRule && sizeRule.kind !== 'none' && normalizedSize) {
					typeSuffix = sizeRule.kind === 'precision-scale' && c.scale.trim()
						? `(${normalizedSize},${c.scale.trim()})`
						: `(${normalizedSize})`;
				}
			} else {
				const aff = typeInfo?.affinity ?? '';
				if (aff === 'text' && c.size.trim()) {
					typeSuffix = `(${normSize(c.size)})`;
				} else if ((aff === 'decimal' || aff === 'numeric') && c.size.trim()) {
					typeSuffix = c.scale.trim() ? `(${normSize(c.size)},${c.scale.trim()})` : `(${normSize(c.size)})`;
				}
				// SQLite legacy token-based fallback
				if (c.type === 'TEXT' && c.size.trim()) typeSuffix = `(${c.size.trim()})`;
				else if (c.type === 'NUMERIC' && c.size.trim()) {
					typeSuffix = c.scale.trim() ? `(${c.size.trim()},${c.scale.trim()})` : `(${c.size.trim()})`;
				}
			}

			if (isMssql) {
				// 🔍 SEARCH: "mssql identity ddl" — IDENTITY(seed,increment) placed after type, before PK
				const identSuffix = (c.autoincrement && typeInfo?.supportsAutoincrement)
					? ` IDENTITY(${c.seed},${c.increment})`
					: '';
				let line = `  ${qs(c.name.trim())} ${c.type}${typeSuffix}${identSuffix}`;
				if (typeInfo?.supportsCollation && c.collation) line += ` COLLATE ${c.collation}`;
				line += c.notNull || c.pk ? ' NOT NULL' : ' NULL';
				if (c.pk && useInlineMssqlPk) line += ' PRIMARY KEY';
				if (c.defaultValue.trim()) {
					const dv = c.defaultValue.trim();
					const bare = /^[\d.\-+]/.test(dv) || dv.toUpperCase() === 'NULL' || dv.startsWith('(');
					line += ` DEFAULT ${bare ? dv : `'${dv.replace(/'/g, "''")}'`}`;
				}
				colLines.push(line);
			} else {
				// SQLite
				let line = `  ${q(c.name.trim())} ${c.type}${typeSuffix}`;
				if (c.pk && pkCols.length === 1) {
					line += ' PRIMARY KEY';
					if (c.autoincrement && c.type === 'INTEGER') line += ' AUTOINCREMENT';
				}
				if (c.notNull && !c.pk) line += ' NOT NULL';
				if (c.unique && !c.pk) line += ' UNIQUE';
				if (c.defaultValue.trim()) {
					const dv = c.defaultValue.trim();
					const bare = /^[\d.\-+]/.test(dv) || dv.toUpperCase() === 'NULL' || dv.startsWith('(');
					line += ` DEFAULT ${bare ? dv : `'${dv.replace(/'/g, "''")}'`}`;
				}
				if (c.check.trim()) line += ` CHECK (${c.check.trim()})`;
				if (c.collation && c.collation !== '' && c.collation !== 'BINARY') line += ` COLLATE ${c.collation}`;
				colLines.push(line);
			}
		}
		if (colLines.length === 0) return '-- Add at least one named column';
		// 🔍 SEARCH: "fk constraint ddl" — table-level FOREIGN KEY + composite PK constraints
		const constraintLines: string[] = [];
		if (isMssql) {
			if (!useInlineMssqlPk && pkCols.length > 1) {
				constraintLines.push(`  PRIMARY KEY (${pkCols.map((c) => qs(c.name.trim())).join(', ')})`);
			}
			// 🔍 SEARCH: "mssql unique constraint ddl" | "named UQ constraint" — each UQ checkbox becomes table-level CONSTRAINT [UQ_table_col] UNIQUE ([col])
			// CRITICAL for next agent:
			// 1) SQL Server UNIQUE constraint auto-creates the backing unique index; do NOT also emit a separate CREATE UNIQUE INDEX here.
			// 2) Keep UNIQUE out of the column line for MSSQL so CREATE TABLE and later ALTER TABLE use the same naming model.
			for (const c of columns) {
				if (c.unique && !c.pk && c.name.trim()) {
					constraintLines.push(
						`  CONSTRAINT ${qs(buildMssqlConstraintName('UQ', tableNameSql, c.name.trim()))} UNIQUE (${qs(c.name.trim())})`
					);
				}
				const checkConstraint = buildMssqlCheckConstraintClause(c, tableNameSql);
				if (checkConstraint) constraintLines.push(`  ${checkConstraint}`);
			}
		} else if (pkCols.length > 1) {
			constraintLines.push(`  PRIMARY KEY (${pkCols.map((c) => q(c.name.trim())).join(', ')})`);
		}
		for (const c of columns) {
			if (c.fkEnabled && c.fkTable && c.fkField && c.name.trim())
				constraintLines.push(`  FOREIGN KEY (${isMssql ? qs(c.name.trim()) : q(c.name.trim())}) REFERENCES ${isMssql ? qs(c.fkTable) : q(c.fkTable)} (${isMssql ? qs(c.fkField) : q(c.fkField)})`);
		}

		if (isMssql) {
			// 🔍 SEARCH: "mssql create table ddl" — always schema-prefix, no IF NOT EXISTS
			const sPfx = `${qs(schema ?? 'dbo')}.`;
			let sql = `CREATE TABLE ${sPfx}${qs(tableNameSql)} (\n`;
			sql += [...colLines, ...constraintLines].join(',\n') + '\n);';
			return sql;
		} else {
			const pre  = spec.supportsIfNotExists ? 'IF NOT EXISTS ' : '';
			const sPfx = schema && schema !== 'main' ? `${q(schema)}.` : '';
			let sql = `CREATE TABLE ${pre}${sPfx}${q(tableName.trim())} (\n`;
			sql += [...colLines, ...constraintLines].join(',\n') + '\n)';
			const opts: string[] = [];
			if (withoutRowid) opts.push('WITHOUT ROWID');
			if (strict)       opts.push('STRICT');
			if (opts.length)  sql += '\n' + opts.join(', ');
			return sql + ';';
		}
	});

	// ── Column grid actions ───────────────────────────────────────────────

	function addColumn() {
		const col = makeTableDesignerColumn(spec, nextColDefaults());
		columns.push(col);
		selectedColId = col.id;
	}

	function duplicateCol() {
		if (!hasSelection) return;
		const src = columns[selectedIdx];
		const dup: ColumnDef = makeTableDesignerColumn(spec, { ...src, name: src.name ? src.name + '_copy' : '' });
		columns.splice(selectedIdx + 1, 0, dup);
		selectedColId = dup.id;
	}

	function deleteCol(idx: number) {
		if (columns.length <= 1) return;
		columns.splice(idx, 1);
		selectedColId = columns[Math.max(0, idx - 1)].id;
	}

	function moveUp(idx: number) {
		if (idx === 0) return;
		[columns[idx - 1], columns[idx]] = [columns[idx], columns[idx - 1]];
	}

	function moveDown(idx: number) {
		if (idx >= columns.length - 1) return;
		[columns[idx], columns[idx + 1]] = [columns[idx + 1], columns[idx]];
	}

	// 🔍 SEARCH: "set pk autoincrement rule" — AUTOINCREMENT enforcement
	function setPk(idx: number, val: boolean) {
		columns[idx].pk = val;
		if (val) {
			const otherPkCount = columns.filter((c, i) => i !== idx && c.pk).length;
			if (driver !== 'mssql' && otherPkCount === 0 && findType(driver, columns[idx].type)?.supportsAutoincrement) {
				columns[idx].autoincrement = true;
			} else if (otherPkCount > 0) {
				for (let i = 0; i < columns.length; i++) {
					if (i !== idx) columns[i].autoincrement = false;
				}
			}
		} else if (driver !== 'mssql') {
			columns[idx].autoincrement = false;
		}
	}

	function setAutoincrement(idx: number, val: boolean) {
		if (driver === 'mssql' && val && columns.some((c, i) => i !== idx && c.autoincrement)) return;
		columns[idx].autoincrement = val;
		if (val) {
			if (driver !== 'mssql') columns[idx].pk = true;
			const intType = allTypes.find((t) => t.supportsAutoincrement);
			if (intType) {
				columns[idx].type = intType.sqlToken;
				columns[idx].size = '';
				columns[idx].scale = '';
			}
			columns[idx].notNull = true;
		}
	}

	// ── Submit ────────────────────────────────────────────────────────────

	async function createTable() {
		if (errors.length > 0 || creating) return;
		creating = true;
		createError = null;
		if (!(await ensureMssqlDatabaseContext())) {
			creating = false;
			createError = 'Failed to switch to the selected SQL Server database before creating the table.';
			return;
		}
		const tn = effectiveTableName.replace(/'/g, "''");
		const sc = (schema ?? 'dbo').replace(/'/g, "''");
		const existsSql = driver === 'mssql'
			? `SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA='${sc}' AND TABLE_NAME='${tn}'`
			: `SELECT name FROM sqlite_master WHERE type='table' AND name='${tn}' LIMIT 1`;
		const existsRes = await safeInvoke<{ rows: Record<string, unknown>[] } | null>(
			'db_query',
			{ connectionId: dbId, sql: existsSql },
			() => null
		);
		if ((existsRes?.rows?.length ?? 0) > 0) {
			creating = false;
			createError = 'A table with this name already exists. Please choose a different name.';
			return;
		}
		const res = await safeInvoke<{ row_count: number } | null>(
			'db_query', { connectionId: dbId, sql: ddl }, () => null
		);
		creating = false;
		if (res !== null) {
			const createdObjectSchema = driver === 'mssql' ? await resolveMssqlDatabaseContext() : schema;
			const createdObjectSqlSchema = driver === 'mssql' ? schema : undefined;
			window.dispatchEvent(new CustomEvent('db1hub:table-created', {
				detail: {
					connectionId: dbId,
					tableName: effectiveTableName,
					objectSchema: createdObjectSchema,
					objectSqlSchema: createdObjectSqlSchema,
				},
			}));
			// 🔍 SEARCH: "create success next-step modal" — prompt for the next action after CREATE TABLE succeeds instead of always forcing Data view
			// CRITICAL for next agent:
			// 1) Tree refresh/incremental add must happen immediately, even if the user chooses to stay in New Table mode.
			// 2) Remembered actions can skip the modal; closing the modal behaves like "Create another table".
			// 3) Only non-create-another actions call onCreated() to leave this panel.
			handleCreatedTableSuccess({
				tableName: effectiveTableName,
				objectSchema: createdObjectSchema,
				objectSqlSchema: createdObjectSqlSchema,
			});
		} else {
			createError = 'Failed to create table. Check the SQL preview for syntax errors.';
		}
	}

	function addColumnAndFocus() {
		const col = makeTableDesignerColumn(spec, nextColDefaults());
		columns.push(col);
		selectedColId = col.id;
		setTimeout(() => {
			document.getElementById(`col-name-${col.id}`)?.focus();
		}, 0);
	}

	function duplicateLastCol() {
		if (columns.length === 0) return;
		const src = columns[columns.length - 1];
		const dup: ColumnDef = makeTableDesignerColumn(spec, { ...src, name: src.name ? src.name + '_copy' : '' });
		columns.push(dup);
		selectedColId = dup.id;
		setTimeout(() => {
			document.getElementById(`col-name-${dup.id}`)?.focus();
		}, 0);
	}

	// 🔍 SEARCH: "foreign key table/field loader" — loads tables then fields for FK selector
	let fkTables = $state<string[]>([]);
	let fkFields = $derived.by(() => {
		const col = hasSelection ? columns[selectedIdx] : null;
		if (!col?.fkTable) return [] as FkFieldOption[];
		return fkFieldsByTable[col.fkTable] ?? [];
	});
	let fkLoading = $state(false);
	let showPkMore = $state(false);
	let previousSelectedColId: string | null = null;

	async function loadFkTables() {
		fkLoading = true;
		if (!(await ensureMssqlDatabaseContext())) {
			fkTables = [];
			fkLoading = false;
			return;
		}
		const sql = driver === 'mssql'
			? "SELECT TABLE_NAME as name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME"
			: "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name";
		const res = await safeInvoke<{ rows: Record<string, unknown>[] } | null>('db_query', { connectionId: dbId, sql }, () => null);
		fkTables = res?.rows?.map((r) => String(r['name'])) ?? [];
		fkLoading = false;
	}

	async function loadFkFields(tbl: string) {
		if (!tbl) return;
		if (fkFieldsByTable[tbl]) return;
		if (!(await ensureMssqlDatabaseContext())) return;
		const escapedTable = tbl.replace(/'/g, "''");
		const sql = driver === 'mssql'
			? `SELECT c.name AS name, UPPER(t.name) AS data_type, c.max_length AS max_length, c.precision AS precision, c.scale AS scale
			   FROM sys.tables st
			   JOIN sys.columns c ON c.object_id = st.object_id
			   JOIN sys.types t ON t.user_type_id = c.user_type_id
			   WHERE st.name = '${escapedTable}'
			     AND EXISTS (
				   SELECT 1
				   FROM sys.indexes i
				   JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
				   WHERE i.object_id = c.object_id
				     AND (i.is_primary_key = 1 OR i.is_unique = 1)
				     AND ic.column_id = c.column_id
				   GROUP BY i.object_id, i.index_id
				   HAVING COUNT(*) = 1
			     )
			   ORDER BY c.column_id`
			: `PRAGMA table_info("${tbl.replace(/"/g, '""')}")`;
		const res = await safeInvoke<{ rows: Record<string, unknown>[] } | null>('db_query', { connectionId: dbId, sql }, () => null);
		const fields = driver === 'mssql'
			? (res?.rows ?? []).map((r) => buildMssqlFkFieldOption(r))
			: (res?.rows ?? []).map((r) => ({ name: String(r['name'] ?? ''), type: String(r['type'] ?? '').toUpperCase(), size: '', scale: '' }));
		fkFieldsByTable = { ...fkFieldsByTable, [tbl]: fields };
	}

	$effect(() => {
		selectedIdx;
		showPkMore = false;
	});

	function clearForeignKey(col: ColumnDef) {
		col.fkEnabled = false;
		col.fkTable = '';
		col.fkField = '';
	}

	function clearInvalidForeignKeyIfNeeded(col: ColumnDef) {
		if (driver !== 'mssql' || !col.fkEnabled || !col.fkTable || !col.fkField) return;
		const target = (fkFieldsByTable[col.fkTable] ?? []).find((field) => field.name === col.fkField);
		if (target && mssqlFkSignatureMatches(col, target)) return;
		clearForeignKey(col);
	}

	$effect(() => {
		if (columns.length > 0 && isFirstColumnIdLikeName(columns[0].name) && !columns[0].autoincrement) {
			setAutoincrement(0, true);
			if (driver === 'mssql') setPk(0, true);
		}
	});

	$effect(() => {
		const currentId = selectedColId || null;
		if (previousSelectedColId && previousSelectedColId !== currentId) {
			const prev = columns.find((c) => c.id === previousSelectedColId);
			if (prev) clearInvalidForeignKeyIfNeeded(prev);
		}
		previousSelectedColId = currentId;
	});

	$effect(() => {
		const col = hasSelection ? columns[selectedIdx] : null;
		if (!col?.fkEnabled) return;
		if (fkTables.length === 0) void loadFkTables();
		if (col.fkTable) void loadFkFields(col.fkTable);
	});

	$effect(() => {
		const info = selectedFkMismatchInfo;
		lastFocusedFkMismatchKey = info ? `${info.colId}:${info.message}` : '';
	});

	async function copySqlPreview() {
		try {
			await navigator.clipboard.writeText(ddl);
			sqlPreviewCopied = true;
			if (sqlPreviewCopyResetTimer) clearTimeout(sqlPreviewCopyResetTimer);
			sqlPreviewCopyResetTimer = setTimeout(() => {
				sqlPreviewCopied = false;
				sqlPreviewCopyResetTimer = null;
			}, 2000);
		} catch {
			// no-op
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			if (showNextStepModal) applyNextStepChoice('create-another');
			else onClose();
			return;
		}
		if (showNextStepModal) return;
		if (e.ctrlKey && e.key === 'Enter') void createTable();
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="flex flex-col h-full overflow-hidden bg-base-100">
	<div class="flex flex-wrap items-end gap-3 px-5 py-2.5 border-b border-base-300 shrink-0">
		<div class="flex flex-col gap-0.5 min-w-[5rem]">
			<label class="text-xs opacity-60 font-medium" for="ct-schema">Schema</label>
			{#if hasMultipleSchemas}
				<select id="ct-schema" class="select select-sm select-bordered font-mono" bind:value={schema}>
					{#each schemaNames as schemaName}<option value={schemaName}>{schemaName}</option>{/each}
				</select>
			{:else}
				<span id="ct-schema" class="input input-sm input-bordered font-mono bg-base-200 cursor-default select-all flex items-center px-3">{schema}</span>
			{/if}
		</div>
		<div class="flex flex-col gap-0.5 {driver === 'mssql' ? 'min-w-[16rem] flex-1' : 'min-w-[10rem]'}">
			<label class="text-xs opacity-60 font-medium" for="ct-name">Table name</label>
			<input id="ct-name" type="text" class="input input-sm input-bordered font-mono w-full" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" bind:value={tableName} />
		</div>
		{#if advancedOptionKeys.has('withoutRowid')}
			<label class="flex items-center gap-2 cursor-pointer text-sm self-end pb-1.5">
				<input type="checkbox" class="checkbox checkbox-xs" bind:checked={withoutRowid} />
				<span>WITHOUT ROWID</span>
			</label>
		{/if}
		{#if advancedOptionKeys.has('strict')}
			<label class="flex items-center gap-2 cursor-pointer text-sm self-end pb-1.5">
				<input type="checkbox" class="checkbox checkbox-xs" bind:checked={strict} />
				<span>STRICT</span>
			</label>
		{/if}
		<div class="flex items-center gap-1 ml-auto self-end">
			<button class="btn btn-primary btn-sm" onclick={() => void createTable()} disabled={errors.length > 0 || creating}>
				{#if creating}<span class="loading loading-spinner loading-xs mr-1"></span>{/if}
				Create table
			</button>
			<button class="btn btn-ghost btn-sm px-2" onclick={onClose} title="Cancel" aria-label="Cancel">
				<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
			</button>
		</div>
	</div>

	{#if nameNeedsQuoting}
		<div class="flex items-center gap-4 px-5 py-1.5 border-b border-base-300 bg-base-200/40 shrink-0">
			<span class="text-xs opacity-60">Identifier will be quoted in SQL preview.</span>
		</div>
	{/if}

	<TableDesignerColumns
		driver={driver}
		bind:columns
		bind:selectedColId
		strict={strict}
		typeGroups={typeGroups}
		collations={collations}
		fkTables={fkTables}
		fkFields={fkFields}
		fkLoading={fkLoading}
		bind:showPkMore
		panelWidthClass="w-[225px]"
		rowNamePrefix="col"
		highlightNewColumns={false}
		lockMssqlPrimaryKey={driver === 'mssql'}
		onAddColumn={addColumnAndFocus}
		onDuplicateLastCol={duplicateLastCol}
		onDeleteCol={deleteCol}
		onMoveUp={moveUp}
		onMoveDown={moveDown}
		onSetPk={setPk}
		onSetAutoincrement={setAutoincrement}
		onLoadFkTables={loadFkTables}
		onLoadFkFields={loadFkFields}
	/>

	<div class="shrink-0 border-t border-base-300">
		<div class="flex items-center bg-base-200">
			<button
				class="flex-1 flex items-center gap-2 px-4 py-1.5 hover:bg-base-300 text-left text-xs"
				onclick={() => (showSqlPreview = !showSqlPreview)}
			>
				<svg class="w-3 h-3 opacity-50 transition-transform {showSqlPreview ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
				<span class="font-medium">SQL Preview</span>
				<span class="ml-auto opacity-40 font-normal">read-only</span>
			</button>
			<button
				class="btn btn-ghost btn-xs mr-2"
				onclick={(e) => { e.stopPropagation(); void copySqlPreview(); }}
				title={sqlPreviewCopied ? 'Copied' : 'Copy SQL preview'}
				aria-label={sqlPreviewCopied ? 'SQL preview copied' : 'Copy SQL preview'}
			>
				{#if sqlPreviewCopied}
					<svg class="w-3.5 h-3.5 text-success" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>
				{:else}
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
				{/if}
			</button>
		</div>
		{#if showSqlPreview}
			<div class="bg-base-200/50 px-5 py-2 max-h-32 overflow-auto">
				<pre class="font-mono text-xs text-base-content/80 whitespace-pre-wrap leading-relaxed">{ddl}</pre>
			</div>
		{/if}
	</div>

	<div class="flex items-center gap-3 px-5 py-3 border-t border-base-300 bg-base-200 shrink-0">
		<div class="flex-1 min-w-0">
			{#if createError}
				<p class="text-xs text-error">{createError}</p>
			{:else if errors.length > 0}
				<p class="text-xs text-warning">{errors[0]}</p>
			{/if}
		</div>
	</div>
</div>

{#if showNextStepModal && createdTableInfo}
	<!-- 🔍 SEARCH: "create table next-step modal" — draggable post-create chooser with remember-choice support -->
	<!-- CRITICAL for next agent:
	1) Closing via Esc/X/backdrop must behave like "Create another table".
	2) Remembered choices are stored in localStorage and can skip this modal entirely on future creates.
	3) Create Index routes through the normal Indexes tab + create-index custom event in P2. -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
		onclick={(e) => { if (e.target === e.currentTarget) applyNextStepChoice('create-another'); }}
	>
		<div
			class="relative bg-base-100 border border-base-300 rounded-xl shadow-2xl w-full max-w-md flex flex-col overflow-hidden"
			style="transform:translate({nextStepDragX}px,{nextStepDragY}px)"
			onclick={(e) => e.stopPropagation()}
			role="dialog"
			aria-modal="true"
			aria-label="Table created successfully"
		>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-base-300 shrink-0 cursor-move select-none"
				onpointerdown={nextStepDragStart}
				onpointermove={nextStepDragMove}
				onpointerup={nextStepDragEnd}
			>
				<h2 class="text-sm font-semibold leading-5">Table “{createdTableInfo.tableName}” created successfully</h2>
				<button class="btn btn-ghost btn-xs px-1 shrink-0" type="button" onclick={() => applyNextStepChoice('create-another')} aria-label="Close">
					<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
				</button>
			</div>

			<div class="px-5 py-4 space-y-4">
				<p class="text-sm text-base-content/80">What would you like to do next?</p>

				<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
					<button class="btn btn-outline btn-sm justify-start" type="button" onclick={() => applyNextStepChoice('create-another')}>Create another table</button>
					<button class="btn btn-outline btn-sm justify-start" type="button" onclick={() => applyNextStepChoice('data')}>Add data</button>
					<button class="btn btn-outline btn-sm justify-start" type="button" onclick={() => applyNextStepChoice('indexes')}>Create index</button>
					<button class="btn btn-outline btn-sm justify-start" type="button" onclick={() => applyNextStepChoice('query')}>Open queries</button>
				</div>

				<label class="flex items-start gap-2 text-xs cursor-pointer select-none">
					<input type="checkbox" class="checkbox checkbox-xs mt-0.5" bind:checked={rememberNextStepChoice} />
					<span>Remember my choice and don’t show this again.</span>
				</label>
			</div>
		</div>
	</div>
{/if}
