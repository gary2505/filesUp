<!--
FILE: src/lib/db1hub/workspace/EditTablePanel.svelte
PURPOSE: Edit Table Structure panel — identical UI to CreateTablePanel (column grid + right properties panel).
         Pre-populated from PRAGMA table_info. Supports rename column, add column, full rebuild for type/constraint changes.
-->
<script lang="ts">
	// 🔍 SEARCH: "edit table panel" | "edit structure" | "alter table rebuild"
	// CRITICAL for next agent:
	// 1) ColumnDef has isExisting + originalName — used to categorize changes
	// 2) Type / constraint / delete changes → full table rebuild (6-step SQL)
	// 3) Rename + add only → simple ALTER TABLE statements, no rebuild
	// 4) ddlPreview is fully $derived — never set directly
	// 5) setPk / setAutoincrement — always use these helper functions, never mutate col directly
	// 6) originalColumns is set ONCE on load — used to detect deleted existing cols
	import { safeInvoke } from '../system/ipc';
	// 🔍 SEARCH: "column type registry import" — side-effect import registers sqlite spec
	import '../types/db-column-types.sqlite';
	import '../types/db-column-types.mssql';
	import { getDriverSpec, findType } from '../types/db-column-types';
	import TableDesignerColumns from './TableDesignerColumns.svelte';
	import {
		buildMssqlAddColumnStatements,
		buildMssqlAlterColumnSql,
		buildMssqlRenameColumnSql,
		buildMssqlConstraintName,
		buildMssqlColumnDefinition,
		buildMssqlTypeSuffix,
		formatSqlLiteral,
		makeTableDesignerColumn,
		normalizeMssqlObjectName,
		validateMssqlSize,
		type TableDesignerColumn as ColumnDef,
		type TableDesignerFkFieldOption,
	} from './table-designer.shared';

	interface Props {
		dbId: string;
		tableName: string;
		driver?: string;
		databaseContext?: string;
		objectSqlSchema?: string;
		closeOnApplied?: boolean;
		onClose: () => void;
		onApplied: () => void;
	}
	let { dbId, tableName, driver = 'sqlite', databaseContext = '', objectSqlSchema = '', closeOnApplied = false, onClose, onApplied }: Props = $props();

	// 🔍 SEARCH: "driver spec reactive" — reacts when driver prop changes
	let spec       = $derived(getDriverSpec(driver));
	// 🔍 SEARCH: "strict type filter" — EditTablePanel has no STRICT toggle; always non-strict
	let typeGroups = $derived(
		spec.typeGroups
			.map((g) => ({ ...g, types: g.types.filter((t) => !t.strictOnly) }))
			.filter((g) => g.types.length > 0),
	);
	let allTypes   = $derived(typeGroups.flatMap((g) => g.types));
	let collations = $derived(spec.collations);
	// strict = false — EditTablePanel does not expose STRICT toggle (table-level, cannot be altered)
	const strict = false;

	let loading         = $state(true);
	let loadError       = $state<string | null>(null);
	// 🔍 SEARCH: "edit columns state" — unified ColumnDef[] for both existing and new cols
	let columns         = $state<ColumnDef[]>([]);
	let originalColumns = $state<ColumnDef[]>([]);  // snapshot on load — for deleted-col detection
	let selectedColId   = $state<string>('');
	let applying        = $state(false);
	let applyError      = $state<string | null>(null);
	let showSqlPreview  = $state(true);
	let showPkMore      = $state(false);

	// 🔍 SEARCH: "ensure MSSQL edit-table context" — Structure tab metadata queries must run inside the correct MSSQL database
	// CRITICAL for next agent:
	// 1) objectSqlSchema is SQL schema (e.g. dbo); databaseContext is DB name.
	// 2) The tree can surface same table names from multiple DBs/schemas, so both values matter.
	// 3) Safe no-op for SQLite and other drivers.
	async function ensureMssqlDatabaseContext(): Promise<boolean> {
		if (driver !== 'mssql' || !databaseContext.trim()) return true;
		const res = await safeInvoke<unknown>('mssql_use_database', { connectionId: dbId, database: databaseContext.trim() }, () => null);
		return res !== null;
	}

	// 🔍 SEARCH: "load existing columns" — PRAGMA table_info → ColumnDef[]
	$effect(() => { void loadColumns(); });

	async function loadColumns() {
		loading = true;
		loadError = null;
		const safeTable = tableName.replace(/"/g, '""');
		const escapedTable = tableName.replace(/'/g, "''");
		const sqlSchema = objectSqlSchema.trim() || 'dbo';
		const escapedSchema = sqlSchema.replace(/'/g, "''");
		if (!(await ensureMssqlDatabaseContext())) {
			loading = false;
			loadError = 'Failed to load table structure.';
			return;
		}
		const sql = driver === 'mssql'
			? `SELECT
				c.name AS name,
				UPPER(t.name) AS type,
				CASE
					WHEN t.name IN ('nvarchar','nchar') AND c.max_length = -1 THEN 'MAX'
					WHEN t.name IN ('nvarchar','nchar') THEN CAST(c.max_length / 2 AS NVARCHAR(10))
					WHEN t.name IN ('varchar','char','varbinary','binary') AND c.max_length = -1 THEN 'MAX'
					WHEN t.name IN ('varchar','char','varbinary','binary') THEN CAST(c.max_length AS NVARCHAR(10))
					WHEN t.name IN ('decimal','numeric') THEN CAST(c.precision AS NVARCHAR(10))
					WHEN t.name IN ('datetime2','datetimeoffset','time') THEN CAST(c.scale AS NVARCHAR(10))
					ELSE ''
				END AS size,
				CASE WHEN t.name IN ('decimal','numeric') THEN CAST(c.scale AS NVARCHAR(10)) ELSE '' END AS scale,
				CASE WHEN c.is_nullable = 1 THEN 0 ELSE 1 END AS notnull,
				dc.definition AS dflt_value,
				CASE WHEN EXISTS (
					SELECT 1
					FROM sys.indexes i
					JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
					WHERE i.object_id = st.object_id AND i.is_primary_key = 1 AND ic.column_id = c.column_id
				) THEN 1 ELSE 0 END AS pk,
				CASE WHEN EXISTS (
					SELECT 1
					FROM sys.indexes i
					JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
					WHERE i.object_id = st.object_id AND i.is_unique = 1 AND i.is_primary_key = 0 AND ic.column_id = c.column_id
					GROUP BY i.object_id, i.index_id
					HAVING COUNT(*) = 1
				) THEN 1 ELSE 0 END AS is_unique,
				CASE WHEN c.is_identity = 1 THEN 1 ELSE 0 END AS is_identity
			FROM sys.tables st
			JOIN sys.schemas s ON s.schema_id = st.schema_id
			JOIN sys.columns c ON c.object_id = st.object_id
			JOIN sys.types t ON t.user_type_id = c.user_type_id
			LEFT JOIN sys.default_constraints dc ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
			WHERE st.name = N'${escapedTable}' AND s.name = N'${escapedSchema}'
			ORDER BY c.column_id`
			: `PRAGMA table_info("${safeTable}")`;
		const res = await safeInvoke<{ rows: Record<string, unknown>[] } | null>('db_query', { connectionId: dbId, sql }, () => null);
		loading = false;
		if (!res) { loadError = 'Failed to load table structure.'; return; }
		const loaded: ColumnDef[] = res.rows.map((r) => {
			const dflt    = r['dflt_value'] != null ? String(r['dflt_value']) : '';
			const colType = String(r['type'] ?? 'TEXT').toUpperCase();
			const isPk    = Number(r['pk'] ?? 0) > 0;
			const isNN    = Number(r['notnull'] ?? 0) === 1;
			return makeTableDesignerColumn(spec, {
				name: String(r['name'] ?? ''), originalName: String(r['name'] ?? ''),
				isExisting: true,
				type: colType, originalType: colType,
				size: String(r['size'] ?? ''), scale: String(r['scale'] ?? ''),
				pk: isPk, notNull: isNN, originalNotNull: isNN,
				autoincrement: Number(r['is_identity'] ?? 0) === 1,
				unique: Number(r['is_unique'] ?? 0) === 1,
				defaultValue: dflt, originalDefault: dflt,
			});
		});
		if (loaded.length === 0) { loadError = 'Failed to load table structure.'; return; }
		columns = loaded;
		originalColumns = loaded.map((c) => ({ ...c }));
		selectedColId = loaded[0]?.id ?? '';
	}

	// ── Derived ────────────────────────────────────────────────────
	let selectedIdx  = $derived(columns.findIndex((c) => c.id === selectedColId));
	let hasSelection = $derived(selectedIdx >= 0);
	// 🔍 SEARCH: "pkCount" — AUTOINCREMENT only valid when pkCount === 1 and type is INTEGER
	let pkCount      = $derived(columns.filter((c) => c.pk).length);

	// CRITICAL: reset showPkMore when selected column changes
	$effect(() => { selectedIdx; showPkMore = false; });

	// 🔍 SEARCH: "edit table validation"
	let errors = $derived.by((): string[] => {
		const errs: string[] = [];
		if (columns.length === 0) { errs.push('At least one column is required.'); return errs; }
		const seen = new Set<string>();
		for (const c of columns) {
			const cn = c.name.trim();
			if (!cn) { errs.push('All columns must have a name.'); break; }
			if (seen.has(cn.toLowerCase())) { errs.push(`Duplicate column name: "${cn}".`); break; }
			seen.add(cn.toLowerCase());
		}
		const identityCols = columns.filter((c) => c.autoincrement);
		if (driver === 'mssql') {
			if (identityCols.length > 1) errs.push('Only one IDENTITY column is allowed per table.');
			for (const c of identityCols) {
				const t = findType(driver, c.type);
				if (!t?.supportsAutoincrement) {
					errs.push('IDENTITY is only supported on INT and BIGINT columns.');
					break;
				}
			}
			if (errs.length === 0) {
				for (const c of columns) {
					if (!c.name.trim()) continue;
					const sizeErr = validateMssqlSize(c.type, c.size, c.scale);
					if (sizeErr) { errs.push(`"${c.name.trim()}": ${sizeErr}`); break; }
				}
			}
		} else {
			for (const c of identityCols) {
				const t = findType(driver, c.type);
				if (!t?.supportsAutoincrement || !c.pk || pkCount > 1) {
					errs.push('AUTOINCREMENT requires a single integer-type PRIMARY KEY.'); break;
				}
			}
		}
		return errs;
	});

		function normalizedDesignerDimension(value: string): string {
			const trimmed = value.trim();
			return trimmed.toUpperCase() === 'MAX' ? 'MAX' : trimmed;
		}

		function designerTypeSignature(column: ColumnDef): string {
			return `${column.type.trim().toUpperCase()}${buildMssqlTypeSuffix(column)}`;
		}

	// 🔍 SEARCH: "change analysis" — determines apply strategy: simple ALTER vs full rebuild
	// CRITICAL for next agent:
		// - MSSQL simple path now supports rename + add + ALTER COLUMN for type/size/scale/nullability edits.
		// - needsRebuild still includes deleted existing cols and unsupported constraint/default edits.
		// - rebuild path handles renames too (uses originalName in SELECT)
	let changeAnalysis = $derived.by(() => {
		const renames:      Array<{ col: ColumnDef }> = [];
		const adds:         ColumnDef[]               = [];
			const alters:       ColumnDef[]               = [];
		const needsRebuild: ColumnDef[]               = [];
			const originalByName = new Map(originalColumns.map((c) => [c.originalName, c]));
		const currentExistingNames = new Set(
			columns.filter((c) => c.isExisting).map((c) => c.originalName),
		);
		for (const orig of originalColumns) {
			if (!currentExistingNames.has(orig.originalName)) needsRebuild.push(orig); // deleted
		}
		for (const c of columns) {
			if (!c.isExisting) { adds.push(c); continue; }
				const orig = originalByName.get(c.originalName);
				if (!orig) { needsRebuild.push(c); continue; }
				const nameChanged = c.name.trim() !== c.originalName;
				const typeChanged = driver === 'mssql'
					? designerTypeSignature(c) !== designerTypeSignature(orig)
					: c.type !== orig.type || normalizedDesignerDimension(c.size) !== normalizedDesignerDimension(orig.size) || c.scale.trim() !== orig.scale.trim();
				const nullChanged = c.notNull !== orig.notNull;
				const defaultChanged = c.defaultValue.trim() !== orig.defaultValue.trim();
				const unsupportedMssqlChange = driver === 'mssql' && (
					c.pk !== orig.pk ||
					c.unique !== orig.unique ||
					c.autoincrement !== orig.autoincrement ||
					defaultChanged ||
					c.check.trim() !== orig.check.trim() ||
					c.collation !== orig.collation ||
					c.fkEnabled !== orig.fkEnabled ||
					c.fkTable !== orig.fkTable ||
					c.fkField !== orig.fkField
				);
				const sqliteRebuildChange = driver !== 'mssql' && (typeChanged || nullChanged || defaultChanged);
				if (unsupportedMssqlChange || sqliteRebuildChange) { needsRebuild.push(c); continue; }
				if (nameChanged) renames.push({ col: c });
				if (driver === 'mssql' && (typeChanged || nullChanged)) alters.push(c);
		}
			return { renames, adds, alters, needsRebuild, hasChanges: renames.length > 0 || adds.length > 0 || alters.length > 0 || needsRebuild.length > 0 };
	});
	// 🔍 SEARCH: "edit structure apply support" | "mssql structure apply disabled" - MSSQL structure tab now loads like SQLite, but ALTER/rebuild apply flow below is still SQLite-only
	// CRITICAL for next agent:
	// 1) MSSQL supports simple add/rename changes here; rebuild-required edits stay disabled.
	// 2) SQLite keeps the existing full rebuild path.
	// 3) do-not-break rule: for MSSQL, only simple non-rebuild changes enable Apply.
	let canApplyStructureChanges = $derived(changeAnalysis.hasChanges && (driver !== 'mssql' || changeAnalysis.needsRebuild.length === 0));
	let applyDisabledReason = $derived.by(() => {
		if (errors.length > 0) return errors[0];
		if (driver === 'mssql' && changeAnalysis.needsRebuild.length > 0) return 'MSSQL rebuild-required edits are not supported yet.';
		if (!changeAnalysis.hasChanges) return 'No changes to apply';
		return 'Apply changes (Ctrl+Enter)';
	});

	// 🔍 SEARCH: "edit ddl preview" — reactive SQL preview: ALTER TABLE list or full rebuild SQL
	let ddlPreview = $derived.by((): string => {
		if (!changeAnalysis.hasChanges) return '-- No changes to apply';
		const { renames, adds, alters, needsRebuild } = changeAnalysis;
		if (driver === 'mssql') {
			const schemaName = normalizeMssqlObjectName(objectSqlSchema) || 'dbo';
			const tableNameSql = normalizeMssqlObjectName(tableName);
			const lines: string[] = [];
			if (needsRebuild.length > 0) {
				lines.push('-- ⚠ Rebuild required (type / constraint / delete changes)');
				lines.push('-- MSSQL rebuild-required edits are not supported in Structure tab yet.');
				return lines.join('\n');
			}
			for (const { col } of renames) lines.push(buildMssqlRenameColumnSql(schemaName, tableNameSql, col.originalName, col.name.trim()));
			for (const c of alters) {
				if (!c.name.trim()) continue;
				lines.push(buildMssqlAlterColumnSql(c, schemaName, tableNameSql));
			}
			for (const c of adds) {
				if (!c.name.trim()) continue;
				lines.push(...buildMssqlAddColumnStatements(c, schemaName, tableNameSql));
			}
			return lines.join('\n');
		}
		const qt    = `"${tableName.replace(/"/g, '""')}"`;
		const lines: string[] = [];
		if (needsRebuild.length > 0) {
			const tmp        = `__edit_${tableName.replace(/[^A-Za-z0-9_]/g, '_')}`;
			const activeCols = columns.filter((c) => c.name.trim());
			const colLines   = activeCols.map((c) => {
				let line = `  "${c.name.trim().replace(/"/g, '""')}" ${c.type}`;
				if (c.pk && pkCount === 1) { line += ' PRIMARY KEY'; if (c.autoincrement && c.type === 'INTEGER') line += ' AUTOINCREMENT'; }
				if (c.notNull && !c.pk) line += ' NOT NULL';
				if (c.unique && !c.pk)  line += ' UNIQUE';
				if (c.defaultValue.trim()) {
					const dv = c.defaultValue.trim();
					const bare = /^[\d.\-+]/.test(dv) || dv.toUpperCase() === 'NULL' || dv.startsWith('(');
					line += ` DEFAULT ${bare ? dv : `'${dv.replace(/'/g, "''")}'`}`;
				}
				if (c.check.trim()) line += ` CHECK (${c.check.trim()})`;
				return line;
			});
			const pkCols = activeCols.filter((c) => c.pk);
			if (pkCols.length > 1) colLines.push(`  PRIMARY KEY (${pkCols.map((c) => `"${c.name.trim()}"`).join(', ')})`);
			const newNames = activeCols.map((c) => `"${c.name.trim().replace(/"/g, '""')}"`);
			const selExprs = activeCols.map((c) => {
				if (c.isExisting) return `"${c.originalName.replace(/"/g, '""')}"`;
				const dv = c.defaultValue.trim(); return dv || 'NULL';
			});
			lines.push('-- ⚠ Rebuild required (type / constraint / delete changes)');
			lines.push('PRAGMA foreign_keys=OFF;');
			lines.push(`CREATE TABLE "${tmp}" (\n${colLines.join(',\n')}\n);`);
			lines.push(`INSERT INTO "${tmp}" (${newNames.join(', ')})\n  SELECT ${selExprs.join(', ')} FROM ${qt};`);
			lines.push(`DROP TABLE ${qt};`);
			lines.push(`ALTER TABLE "${tmp}" RENAME TO ${qt};`);
			lines.push('PRAGMA foreign_keys=ON;');
		} else {
			for (const { col } of renames)
				lines.push(`ALTER TABLE ${qt} RENAME COLUMN "${col.originalName.replace(/"/g, '""')}" TO "${col.name.trim().replace(/"/g, '""')}";`);
			for (const c of adds) {
				if (!c.name.trim()) continue;
				let sql = `ALTER TABLE ${qt} ADD COLUMN "${c.name.trim().replace(/"/g, '""')}" ${c.type}`;
				if (c.notNull) sql += ' NOT NULL';
				if (c.defaultValue.trim()) {
					const dv = c.defaultValue.trim();
					const bare = /^[\d.\-+]/.test(dv) || dv.toUpperCase() === 'NULL' || dv.startsWith('(');
					sql += ` DEFAULT ${bare ? dv : `'${dv.replace(/'/g, "''")}'`}`;
				}
				if (c.check.trim()) sql += ` CHECK (${c.check.trim()})`;
				lines.push(sql + ';');
			}
		}
		return lines.join('\n');
	});

	// ── Column grid actions ───────────────────────────────────────────────

	function addColumnAndFocus() {
		const col = makeTableDesignerColumn(spec);
		columns.push(col);
		selectedColId = col.id;
		setTimeout(() => { document.getElementById(`ec-name-${col.id}`)?.focus(); }, 0);
	}

	function duplicateLastCol() {
		if (columns.length === 0) return;
		const src = columns[columns.length - 1];
		const dup: ColumnDef = makeTableDesignerColumn(spec, { ...src, name: src.name ? src.name + '_copy' : '', originalName: '', isExisting: false });
		columns.push(dup);
		selectedColId = dup.id;
		setTimeout(() => { document.getElementById(`ec-name-${dup.id}`)?.focus(); }, 0);
	}

	function duplicateCol() {
		if (!hasSelection) return;
		const src = columns[selectedIdx];
		const dup: ColumnDef = makeTableDesignerColumn(spec, { ...src, name: src.name ? src.name + '_copy' : '', originalName: '', isExisting: false });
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
				for (let i = 0; i < columns.length; i++) { if (i !== idx) columns[i].autoincrement = false; }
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
			// 🔍 SEARCH: "autoincrement force integer type"
			const intType = allTypes.find((t) => t.supportsAutoincrement);
			if (intType) {
				columns[idx].type = intType.sqlToken;
				columns[idx].size = '';
				columns[idx].scale = '';
			}
			columns[idx].notNull = true;
		}
	}

	// 🔍 SEARCH: "foreign key table/field loader"
	let fkTables  = $state<string[]>([]);
	let fkFields  = $state<TableDesignerFkFieldOption[]>([]);
	let fkLoading = $state(false);

	async function loadFkTables() {
		fkLoading = true;
		if (!(await ensureMssqlDatabaseContext())) {
			fkTables = [];
			fkLoading = false;
			return;
		}
		const res = await safeInvoke<{ rows: Record<string, unknown>[] } | null>(
			'db_query',
			{ connectionId: dbId, sql: driver === 'mssql'
				? "SELECT TABLE_NAME as name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME"
				: "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name" },
			() => null,
		);
		fkTables = res?.rows?.map((r) => String(r['name'])) ?? [];
		fkLoading = false;
	}

	async function loadFkFields(tbl: string) {
		if (!tbl) { fkFields = []; return; }
		if (!(await ensureMssqlDatabaseContext())) {
			fkFields = [];
			return;
		}
		const escapedTable = tbl.replace(/'/g, "''");
		const res = await safeInvoke<{ rows: Record<string, unknown>[] } | null>(
			'db_query',
			{ connectionId: dbId, sql: driver === 'mssql'
				? `SELECT c.name AS name
				   FROM sys.tables st
				   JOIN sys.columns c ON c.object_id = st.object_id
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
				: `PRAGMA table_info("${tbl}")` },
			() => null,
		);
		fkFields = (res?.rows ?? []).map((r) => ({ name: String(r['name'] ?? ''), type: '', size: '', scale: '' }));
	}

	// CRITICAL: reload fkFields whenever selected column's fkTable changes
	$effect(() => {
		const col = hasSelection ? columns[selectedIdx] : null;
		if (col?.fkEnabled && col.fkTable) void loadFkFields(col.fkTable);
		else fkFields = [];
	});

	// 🔍 SEARCH: "apply changes" | "alter table" | "rebuild flow"
	// CRITICAL for next agent:
	// 1) Rebuild: 6-step SQL — PRAGMA FK off → CREATE temp → INSERT SELECT → DROP old → RENAME temp → PRAGMA FK on
	// 2) Each step is a separate safeInvoke — if any fails, attempt rollback rename then set applyError
	// 3) Simple path: renames then adds, sequential safeInvoke calls
	// 4) closeOnApplied=false keeps the Structure tab open after apply and reloads fresh metadata in-place.
	async function applyChanges() {
		if (errors.length > 0 || applying || !changeAnalysis.hasChanges) return;
		applying = true;
		applyError = null;
		const { renames, adds, alters, needsRebuild } = changeAnalysis;
		if (!(await ensureMssqlDatabaseContext())) {
			applying = false;
			applyError = 'Failed to switch to the selected SQL Server database before applying changes.';
			return;
		}
		if (driver === 'mssql') {
			if (needsRebuild.length > 0) {
				applying = false;
				applyError = 'MSSQL structure rebuild changes are not supported yet.';
				return;
			}
			const schemaName = normalizeMssqlObjectName(objectSqlSchema) || 'dbo';
			const tableNameSql = normalizeMssqlObjectName(tableName);
			for (const { col } of renames) {
				const sql = buildMssqlRenameColumnSql(schemaName, tableNameSql, col.originalName, col.name.trim());
				const res = await safeInvoke<{ row_count: number } | null>('db_query', { connectionId: dbId, sql }, () => null);
				if (res === null) { applying = false; applyError = `Failed to rename column "${col.originalName}".`; return; }
			}
			for (const c of alters) {
				if (!c.name.trim()) continue;
				const sql = buildMssqlAlterColumnSql(c, schemaName, tableNameSql);
				const res = await safeInvoke<{ row_count: number } | null>('db_query', { connectionId: dbId, sql }, () => null);
				if (res === null) { applying = false; applyError = `Failed to alter column "${c.name}".`; return; }
			}
			for (const c of adds) {
				if (!c.name.trim()) continue;
				for (const sql of buildMssqlAddColumnStatements(c, schemaName, tableNameSql)) {
					const res = await safeInvoke<{ row_count: number } | null>('db_query', { connectionId: dbId, sql }, () => null);
					if (res === null) { applying = false; applyError = `Failed to add column "${c.name}".`; return; }
				}
			}
			applying = false;
			onApplied();
			if (closeOnApplied) {
				onClose();
				return;
			}
			await loadColumns();
			return;
		}
		const safeT = tableName.replace(/"/g, '""');
		const tmp   = `__edit_${tableName.replace(/[^A-Za-z0-9_]/g, '_')}`;
		if (needsRebuild.length > 0) {
			const activeCols = columns.filter((c) => c.name.trim());
			const colLines   = activeCols.map((c) => {
				let line = `  "${c.name.trim().replace(/"/g, '""')}" ${c.type}`;
				if (c.pk && pkCount === 1) { line += ' PRIMARY KEY'; if (c.autoincrement && c.type === 'INTEGER') line += ' AUTOINCREMENT'; }
				if (c.notNull && !c.pk) line += ' NOT NULL';
				if (c.unique && !c.pk)  line += ' UNIQUE';
				if (c.defaultValue.trim()) {
					const dv = c.defaultValue.trim();
					const bare = /^[\d.\-+]/.test(dv) || dv.toUpperCase() === 'NULL' || dv.startsWith('(');
					line += ` DEFAULT ${bare ? dv : `'${dv.replace(/'/g, "''")}'`}`;
				}
				if (c.check.trim()) line += ` CHECK (${c.check.trim()})`;
				return line;
			});
			const pkCols = activeCols.filter((c) => c.pk);
			if (pkCols.length > 1) colLines.push(`  PRIMARY KEY (${pkCols.map((c) => `"${c.name.trim()}"`).join(', ')})`);
			const newNames = activeCols.map((c) => `"${c.name.trim().replace(/"/g, '""')}"`);
			const selExprs = activeCols.map((c) => {
				if (c.isExisting) return `"${c.originalName.replace(/"/g, '""')}"`;
				const dv = c.defaultValue.trim(); return dv || 'NULL';
			});
			const steps = [
				`PRAGMA foreign_keys=OFF`,
				`CREATE TABLE "${tmp}" (\n${colLines.join(',\n')}\n)`,
				`INSERT INTO "${tmp}" (${newNames.join(', ')}) SELECT ${selExprs.join(', ')} FROM "${safeT}"`,
				`DROP TABLE "${safeT}"`,
				`ALTER TABLE "${tmp}" RENAME TO "${safeT}"`,
				`PRAGMA foreign_keys=ON`,
			];
			for (const sql of steps) {
				const res = await safeInvoke<{ row_count: number } | null>('db_query', { connectionId: dbId, sql }, () => null);
				if (res === null) {
					await safeInvoke('db_query', { connectionId: dbId, sql: `ALTER TABLE "${tmp}" RENAME TO "${safeT}"` }, () => null);
					applying = false;
					applyError = 'Rebuild failed. Attempted rollback. Check the SQL preview for details.';
					return;
				}
			}
		} else {
			for (const { col } of renames) {
				const sql = `ALTER TABLE "${safeT}" RENAME COLUMN "${col.originalName.replace(/"/g, '""')}" TO "${col.name.trim().replace(/"/g, '""')}"`;
				const res = await safeInvoke<{ row_count: number } | null>('db_query', { connectionId: dbId, sql }, () => null);
				if (res === null) { applying = false; applyError = `Failed to rename column "${col.originalName}".`; return; }
			}
			for (const c of adds) {
				if (!c.name.trim()) continue;
				let sql = `ALTER TABLE "${safeT}" ADD COLUMN "${c.name.trim().replace(/"/g, '""')}" ${c.type}`;
				if (c.notNull) sql += ' NOT NULL';
				if (c.defaultValue.trim()) {
					const dv = c.defaultValue.trim();
					const bare = /^[\d.\-+]/.test(dv) || dv.toUpperCase() === 'NULL' || dv.startsWith('(');
					sql += ` DEFAULT ${bare ? dv : `'${dv.replace(/'/g, "''")}'`}`;
				}
				if (c.check.trim()) sql += ` CHECK (${c.check.trim()})`;
				const res = await safeInvoke<{ row_count: number } | null>('db_query', { connectionId: dbId, sql }, () => null);
				if (res === null) { applying = false; applyError = `Failed to add column "${c.name}".`; return; }
			}
		}
		applying = false;
		onApplied();
		if (closeOnApplied) {
			onClose();
			return;
		}
		await loadColumns();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
		if (e.ctrlKey && e.key === 'Enter') void applyChanges();
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<!-- 🔍 SEARCH: "edit table panel template" — identical layout to CreateTablePanel: grid left + properties right -->
<div class="flex flex-col h-full overflow-hidden bg-base-100">

	<!-- ── Table info bar ───────────────────────────────────────────── -->
	<div class="flex flex-wrap items-end gap-3 px-5 py-2.5 border-b border-base-300 shrink-0">
		<div class="flex flex-col gap-0.5">
			<span class="text-xs opacity-60 font-medium">Table</span>
			<span class="input input-sm input-bordered font-mono bg-base-200 cursor-default select-all flex items-center px-2">{tableName}</span>
		</div>
		{#if changeAnalysis.needsRebuild.length > 0}
			<span class="self-end text-xs text-warning opacity-80" title="Type or constraint changes require a full table rebuild. Data will be preserved.">⚠ Rebuild required</span>
		{/if}
		<div class="ml-auto self-end">
			<button
				class="btn btn-primary btn-sm"
				onclick={() => void applyChanges()}
				disabled={errors.length > 0 || applying || !canApplyStructureChanges}
				tabindex={errors.length > 0 || applying || !canApplyStructureChanges ? -1 : 0}
				title={applyDisabledReason}
			>
				{#if applying}<span class="loading loading-spinner loading-xs mr-1"></span>{/if}
				Apply Changes
			</button>
		</div>
	</div>

	{#if loading}
		<div class="flex-1 flex items-center justify-center opacity-40">
			<span class="loading loading-spinner loading-sm mr-2"></span> Loading…
		</div>
	{:else if loadError}
		<div class="flex-1 p-4 text-sm text-error">{loadError}</div>
	{:else}

		<!-- ── Main: shared column grid + properties panel ─────────────────── -->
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
			panelWidthClass="w-[300px]"
			rowNamePrefix="ec"
			highlightNewColumns={true}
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

		<!-- ── SQL Preview ───────────────────────────────────────────── -->
		<div class="shrink-0 border-t border-base-300">
			<button
				class="w-full flex items-center gap-2 px-4 py-1.5 bg-base-200 hover:bg-base-300 text-left text-xs"
				onclick={() => (showSqlPreview = !showSqlPreview)}
			>
				<svg class="w-3 h-3 opacity-50 transition-transform {showSqlPreview ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
				<span class="font-medium">SQL Preview</span>
				<span class="ml-auto opacity-40 font-normal">read-only</span>
			</button>
			{#if showSqlPreview}
				<div class="bg-base-200/50 px-5 py-2 max-h-32 overflow-auto">
					<pre class="font-mono text-xs text-base-content/80 whitespace-pre-wrap leading-relaxed">{ddlPreview}</pre>
				</div>
			{/if}
		</div>

		<!-- ── Footer ────────────────────────────────────────────────── -->
		<div class="flex items-center gap-3 px-5 py-3 border-t border-base-300 bg-base-200 shrink-0">
			<div class="flex-1 min-w-0">
				{#if applyError}
					<p class="text-xs text-error">{applyError}</p>
				{:else if driver === 'mssql' && changeAnalysis.needsRebuild.length > 0}
					<p class="text-xs text-info">MSSQL rename/add/alter-column changes are supported. Rebuild-required edits are not supported yet.</p>
				{:else if errors.length > 0}
					<p class="text-xs text-warning">{errors[0]}</p>
				{/if}
			</div>
		</div>

	{/if}

</div>
