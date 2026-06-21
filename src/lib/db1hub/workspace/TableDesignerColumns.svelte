<!--
FILE: src/lib/db1hub/workspace/TableDesignerColumns.svelte
PURPOSE: Shared create/edit table designer UI — column grid + properties panel.
-->
<script lang="ts">
	// 🔍 SEARCH: "table designer columns" | "shared create/edit column editor"
	// CRITICAL for next agent:
	// 1) This component is intentionally mode-agnostic — create/edit parents own submit/load/diff logic.
	// 2) Columns + selectedColId + showPkMore are bindable so parent state stays the single source of truth.
	// 3) MSSQL UI parity (type picker, size, PK/IDENTITY rules) lives here to prevent create/edit drift.
	import { untrack } from 'svelte';
	import MssqlTypePicker from './MssqlTypePicker.svelte';
	import { findType, type DbColumnTypeGroup } from '../types/db-column-types';
	import {
		buildValueRuleExpression,
		buildValueRuleSqlPreview,
		getColumnValueRuleTemplates,
		getRecommendedValueRuleTemplate,
		validateMssqlSize,
		type TableDesignerColumn,
		type TableDesignerFkFieldOption,
		type TableDesignerValueRuleTemplate,
	} from './table-designer.shared';

	interface Props {
		driver?: string;
		columns: TableDesignerColumn[];
		selectedColId?: string;
		strict?: boolean;
		typeGroups: DbColumnTypeGroup[];
		collations: string[];
		fkTables: string[];
		fkFields: TableDesignerFkFieldOption[];
		fkLoading?: boolean;
		showPkMore?: boolean;
		panelWidthClass?: string; // kept for API compat; actual width is controlled by local drag state
		rowNamePrefix?: string;
		highlightNewColumns?: boolean;
		lockMssqlPrimaryKey?: boolean;
		onAddColumn: () => void;
		onDuplicateLastCol: () => void;
		onDeleteCol: (idx: number) => void;
		onMoveUp: (idx: number) => void;
		onMoveDown: (idx: number) => void;
		onSetPk: (idx: number, val: boolean) => void;
		onSetAutoincrement: (idx: number, val: boolean) => void;
		onLoadFkTables: () => void | Promise<void>;
		onLoadFkFields: (table: string) => void | Promise<void>;
	}

	let {
		driver = 'sqlite',
		columns = $bindable(),
		selectedColId = $bindable(''),
		strict = false,
		typeGroups,
		collations,
		fkTables,
		fkFields,
		fkLoading = false,
		showPkMore = $bindable(false),
		panelWidthClass = 'w-[450px]',
		rowNamePrefix = 'col',
		highlightNewColumns = false,
		lockMssqlPrimaryKey = true,
		onAddColumn,
		onDuplicateLastCol,
		onDeleteCol,
		onMoveUp,
		onMoveDown,
		onSetPk,
		onSetAutoincrement,
		onLoadFkTables,
		onLoadFkFields,
	}: Props = $props();

	let selectedIdx = $derived(columns.findIndex((c) => c.id === selectedColId));
	let hasSelection = $derived(selectedIdx >= 0);
	let addRowColspan = $derived(driver === 'mssql' ? 8 : 7);
	const CUSTOM_VALUE_RULE_ID = '__custom__';
	let propertiesPanelEl: HTMLDivElement | null = $state(null);
	let advancedSectionEl: HTMLDivElement | null = $state(null);
	let lastValidSizeByColumnId = $state<Record<string, string>>({});
	let lastValidScaleByColumnId = $state<Record<string, string>>({});
	// 🔍 SEARCH: "dimension warning" — transient error shown when user types an invalid size/scale value
	let dimensionWarning = $state('');
	let dimensionWarningTimer: ReturnType<typeof setTimeout> | null = null;
	// 🔍 SEARCH: "advanced block toggle" — collapses Default/Check/Collation; hidden when column is PK
	let showAdvanced = $state(false);
	let valueRuleTemplates = $derived.by(() => hasSelection ? getColumnValueRuleTemplates(driver, columns[selectedIdx]) : [] as TableDesignerValueRuleTemplate[]);
	let recommendedValueRule = $derived.by(() => hasSelection ? getRecommendedValueRuleTemplate(driver, columns[selectedIdx]) : null);
	let effectiveSelectedValueRuleId = $derived.by(() => {
		if (!hasSelection) return '';
		const column = columns[selectedIdx];
		return column.valueRuleTemplateId || (column.check.trim() ? CUSTOM_VALUE_RULE_ID : '');
	});
	let selectedValueRuleTemplate = $derived.by(() => {
		if (!hasSelection) return null;
		return valueRuleTemplates.find((template) => template.id === effectiveSelectedValueRuleId) ?? null;
	});
	let selectedCollationOptions = $derived.by(() => {
		const base = [...collations];
		if (!hasSelection) return base;
		const current = columns[selectedIdx].collation.trim();
		return current && !base.includes(current) ? [...base, current] : base;
	});
	let effectiveSelectedCollation = $derived.by(() => {
		if (!hasSelection) return collations[0] ?? '';
		return columns[selectedIdx].collation.trim() || collations[0] || '';
	});
	let selectedCollationCaseSensitive = $derived.by(() => isCaseSensitiveCollation(effectiveSelectedCollation));
	let selectedCollationLanguageSpecific = $derived.by(() => isLanguageSpecificCollation(effectiveSelectedCollation));

	// 🔍 SEARCH: "mssql non-pk types" — these cannot be index key columns and therefore cannot be PK
	// CRITICAL for next agent: TEXT/NTEXT/IMAGE/XML/JSON/VECTOR are always banned; VARCHAR/NVARCHAR/VARBINARY only when size is MAX
	const MSSQL_NON_PK_TOKENS = new Set(['TEXT', 'NTEXT', 'IMAGE', 'XML', 'JSON', 'VECTOR']);
	function isMssqlNonPkType(token: string, sz: string): boolean {
		if (!token) return false;
		const t = token.toUpperCase();
		if (MSSQL_NON_PK_TOKENS.has(t)) return true;
		return (t === 'VARCHAR' || t === 'NVARCHAR' || t === 'VARBINARY') && sz.trim().toUpperCase() === 'MAX';
	}

	let pkTypeWarning = $state('');
	let pkTypeWarningTimer: ReturnType<typeof setTimeout> | null = null;
	function showPkTypeErr(): void {
		pkTypeWarning = 'This type cannot be a primary key column. Type changed to INT.';
		if (pkTypeWarningTimer) clearTimeout(pkTypeWarningTimer);
		pkTypeWarningTimer = setTimeout(() => { pkTypeWarning = ''; }, 5000);
	}
	// Resets column to INT; call before/after onSetPk when incompatible type detected
	function resetToInt(col: TableDesignerColumn): void {
		col.type = 'INT';
		col.size = '';
		col.scale = '';
	}

	// 🔍 SEARCH: "properties panel resize" | "drag handle width"
	// CRITICAL for next agent:
	// 1) panelWidth is local state — the passed panelWidthClass prop is ignored at render time.
	// 2) Min 200 / max 700 to prevent panel collapsing or overflowing container.
	// 3) drag state is module-level so mousemove/mouseup can be removed from document safely.
	let panelWidth = $state(360);
	let _dragStartX = 0;
	let _dragStartWidth = 0;

	function onResizeHandleMousedown(e: MouseEvent): void {
		e.preventDefault();
		_dragStartX = e.clientX;
		_dragStartWidth = panelWidth;
		function onMove(ev: MouseEvent) { panelWidth = Math.min(700, Math.max(200, _dragStartWidth - (ev.clientX - _dragStartX))); }
		function onUp() { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); }
		document.addEventListener('mousemove', onMove);
		document.addEventListener('mouseup', onUp);
	}

	// 🔍 SEARCH: "advanced expand scroll" | "scroll advanced into view"
	// CRITICAL for next agent:
	// 1) Expanding Advanced should scroll the local properties panel so the section sits near the top.
	// 2) Scroll only the right-side panel container, not the whole workspace page.
	// 3) Delay until after expansion so the measured section offset is stable.
	function scrollAdvancedIntoView(): void {
		setTimeout(() => {
			if (!propertiesPanelEl || !advancedSectionEl) return;
			const panelRect = propertiesPanelEl.getBoundingClientRect();
			const sectionRect = advancedSectionEl.getBoundingClientRect();
			const nextTop = Math.max(0, propertiesPanelEl.scrollTop + (sectionRect.top - panelRect.top) - 8);
			propertiesPanelEl.scrollTo({ top: nextTop, behavior: 'smooth' });
		}, 0);
	}

	function toggleAdvanced(): void {
		showAdvanced = !showAdvanced;
		if (showAdvanced) scrollAdvancedIntoView();
	}

	function showDimensionWarning(msg: string): void {
		dimensionWarning = msg;
		if (dimensionWarningTimer) clearTimeout(dimensionWarningTimer);
		dimensionWarningTimer = setTimeout(() => { dimensionWarning = ''; }, 4000);
	}

	function showInlineMssqlSize(col: TableDesignerColumn): boolean {
		return driver === 'mssql' && (findType('mssql', col.type)?.sizeRule?.kind !== 'none');
	}

	function showPropertySize(col: TableDesignerColumn): boolean {
		if (driver === 'mssql') return findType('mssql', col.type)?.sizeRule?.kind !== 'none';
		const affinity = findType(driver, col.type)?.affinity ?? '';
		return affinity === 'text' || affinity === 'decimal' || affinity === 'numeric';
	}

	function showPropertyScale(col: TableDesignerColumn): boolean {
		if (driver === 'mssql') return findType('mssql', col.type)?.sizeRule?.kind === 'precision-scale';
		const affinity = findType(driver, col.type)?.affinity ?? '';
		return affinity === 'decimal' || affinity === 'numeric';
	}

	function hasLockedMssqlPk(idx: number): boolean {
		return driver === 'mssql' && lockMssqlPrimaryKey && !columns[idx].pk && columns.some((c) => c.pk && c.id !== columns[idx].id);
	}

	// 🔍 SEARCH: "table designer size revert" | "restore previous size scale"
	// CRITICAL for next agent:
	// 1) Size/scale inputs must stay visually blank when empty — no placeholder hints like "p" or "scale".
	// 2) For MSSQL numeric dimension fields, invalid text restores the last valid value immediately so labels never linger as TIME(e)/VECTOR(3e).
	// 3) `MAX` remains allowed only for int-or-max types (for example NVARCHAR/MAX-capable fields); scale always stays numeric-or-empty.
	function rememberDimensionValue(column: TableDesignerColumn, kind: 'size' | 'scale'): void {
		const value = kind === 'size' ? column.size : column.scale;
		if (kind === 'size') lastValidSizeByColumnId = { ...lastValidSizeByColumnId, [column.id]: value };
		else lastValidScaleByColumnId = { ...lastValidScaleByColumnId, [column.id]: value };
	}

	function isIntermediateMaxPrefix(column: TableDesignerColumn, kind: 'size' | 'scale', value: string): boolean {
		if (driver !== 'mssql' || kind !== 'size') return false;
		const sizeRule = findType('mssql', column.type)?.sizeRule;
		if (sizeRule?.kind !== 'int-or-max') return false;
		const trimmed = value.trim().toUpperCase();
		return trimmed.length > 0 && 'MAX'.startsWith(trimmed);
	}

	function isDimensionValueValid(column: TableDesignerColumn, kind: 'size' | 'scale', value: string): boolean {
		if (driver !== 'mssql') return true;
		const candidateSize = kind === 'size' ? value : column.size;
		const candidateScale = kind === 'scale' ? value : column.scale;
		return validateMssqlSize(column.type, candidateSize, candidateScale) === null;
	}

	// 🔍 SEARCH: "live dimension revert" | "TIME(e) revert immediately"
	// CRITICAL for next agent:
	// 1) Invalid MSSQL size/scale edits must snap back immediately — both reactive state AND the DOM input value.
	// 2) Setting only col.size = fallback is not enough; Svelte does not flush the DOM synchronously inside oninput.
	// 3) We MUST also set inputEl.value = fallback so the visible input reverts in the same event handler tick.
	// 4) Keep partial MAX prefixes (M / MA / MAX) while typing so MAX-capable types stay editable without paste-only UX.
	function handleDimensionInput(column: TableDesignerColumn, kind: 'size' | 'scale', rawValue: string, inputEl: HTMLInputElement): void {
		if (driver !== 'mssql') {
			if (kind === 'size') column.size = rawValue;
			else column.scale = rawValue;
			return;
		}
		// CRITICAL: read fallback BEFORE mutating column.size/scale.
		// Mutating reactive state can trigger the $effect synchronously, wiping the entry for this column
		// from lastValidSizeByColumnId before we get a chance to read it → fallback becomes '' → time() empty.
		const fallback = kind === 'size' ? (lastValidSizeByColumnId[column.id] ?? '') : (lastValidScaleByColumnId[column.id] ?? '');
		if (kind === 'size') column.size = rawValue;
		else column.scale = rawValue;
		if (isDimensionValueValid(column, kind, rawValue) || isIntermediateMaxPrefix(column, kind, rawValue)) {
			dimensionWarning = '';
			return;
		}
		// Show why the input was rejected before reverting state
		const candidateSize  = kind === 'size'  ? rawValue : column.size;
		const candidateScale = kind === 'scale' ? rawValue : column.scale;
		const errMsg = validateMssqlSize(column.type, candidateSize, candidateScale);
		if (errMsg) showDimensionWarning(errMsg);
		if (kind === 'size') column.size = fallback;
		else column.scale = fallback;
		// Force DOM revert immediately — Svelte won't flush col.size change to DOM within the same input event
		inputEl.value = fallback;
	}

	function normalizeDimensionValue(column: TableDesignerColumn, kind: 'size' | 'scale'): void {
		const rawValue = kind === 'size' ? column.size : column.scale;
		const trimmed = rawValue.trim();
		const fallback = kind === 'size' ? (lastValidSizeByColumnId[column.id] ?? '') : (lastValidScaleByColumnId[column.id] ?? '');
		if (!isDimensionValueValid(column, kind, rawValue)) {
			if (kind === 'size') column.size = fallback;
			else column.scale = fallback;
			return;
		}
		const normalized = kind === 'size' && trimmed.toUpperCase() === 'MAX' ? 'MAX' : trimmed;
		if (kind === 'size') {
			column.size = normalized;
			lastValidSizeByColumnId = { ...lastValidSizeByColumnId, [column.id]: normalized };
		} else {
			column.scale = normalized;
			lastValidScaleByColumnId = { ...lastValidScaleByColumnId, [column.id]: normalized };
		}
	}

	$effect(() => {
		// 🔍 SEARCH: "sync last-valid dimension maps"
		// CRITICAL for next agent:
		// 1) Use untrack() to read the previous maps — prevents them from becoming tracked dependencies (no infinite loop).
		// 2) Spread the previous entries so columns with a CURRENTLY INVALID size keep their last-known-good value.
		//    Without the spread, a temporary invalid value (e.g. the instant before revert) drops the entry → fallback = '' → time() empty.
		const prevSize  = untrack(() => lastValidSizeByColumnId);
		const prevScale = untrack(() => lastValidScaleByColumnId);
		const nextValidSize:  Record<string, string> = { ...prevSize };
		const nextValidScale: Record<string, string> = { ...prevScale };
		for (const column of columns) {
			if (isDimensionValueValid(column, 'size',  column.size))  nextValidSize[column.id]  = column.size.trim().toUpperCase() === 'MAX' ? 'MAX' : column.size.trim();
			if (isDimensionValueValid(column, 'scale', column.scale)) nextValidScale[column.id] = column.scale.trim();
		}
		lastValidSizeByColumnId  = nextValidSize;
		lastValidScaleByColumnId = nextValidScale;
	});

	function syncValueRuleTemplate(column: TableDesignerColumn): void {
		const templateId = column.valueRuleTemplateId.trim();
		if (!templateId) return;
		const nextCheck = buildValueRuleExpression(driver, column, templateId, column.valueRuleValues ?? {});
		if (column.check !== nextCheck) column.check = nextCheck;
	}

	function setValueRuleTemplate(column: TableDesignerColumn, templateId: string): void {
		if (!templateId) {
			column.valueRuleTemplateId = '';
			column.valueRuleValues = {};
			column.check = '';
			return;
		}
		if (templateId === CUSTOM_VALUE_RULE_ID) {
			column.valueRuleTemplateId = '';
			column.valueRuleValues = { ...(column.valueRuleValues ?? {}) };
			return;
		}
		column.valueRuleTemplateId = templateId;
		column.valueRuleValues = { ...(column.valueRuleValues ?? {}) };
		syncValueRuleTemplate(column);
	}

	function setValueRuleField(column: TableDesignerColumn, fieldKey: string, value: string): void {
		column.valueRuleValues = { ...(column.valueRuleValues ?? {}), [fieldKey]: value };
		syncValueRuleTemplate(column);
	}

	function valueRuleSqlPreview(column: TableDesignerColumn): string {
		return buildValueRuleSqlPreview(column.check);
	}

	function supportsCollation(column: TableDesignerColumn): boolean {
		return !!findType(driver, column.type)?.supportsCollation && collations.length > 0;
	}

	function isCaseSensitiveCollation(value: string): boolean {
		const upper = value.trim().toUpperCase();
		return upper.includes('_CS_') || upper.endsWith('_BIN');
	}

	function isLanguageSpecificCollation(value: string): boolean {
		const upper = value.trim().toUpperCase();
		if (!upper || upper.endsWith('_BIN')) return false;
		return !upper.startsWith('SQL_');
	}

	function pickCollationOption(caseSensitive: boolean, languageSpecific: boolean): string {
		const exactMatches = collations.filter((item) =>
			isCaseSensitiveCollation(item) === caseSensitive && isLanguageSpecificCollation(item) === languageSpecific
		);
		const preferred = exactMatches.find((item) => !item.toUpperCase().endsWith('_BIN')) ?? exactMatches[0] ?? collations[0] ?? '';
		return !caseSensitive && !languageSpecific && preferred === (collations[0] ?? '') ? '' : preferred;
	}

	// 🔍 SEARCH: "collation toggle sync" | "case language collation mapping"
	// CRITICAL for next agent:
	// 1) The two user-facing checkboxes must always map back to a real dropdown collation choice.
	// 2) Empty string still means "use default collation" and represents the base non-CS/non-language-specific option.
	// 3) Manual dropdown changes still drive the checkbox states through the derived helpers above.
	function updateCollationPreference(column: TableDesignerColumn, next: { caseSensitive?: boolean; languageSpecific?: boolean }): void {
		const caseSensitive = next.caseSensitive ?? isCaseSensitiveCollation(column.collation || collations[0] || '');
		const languageSpecific = next.languageSpecific ?? isLanguageSpecificCollation(column.collation || collations[0] || '');
		column.collation = pickCollationOption(caseSensitive, languageSpecific);
	}

	$effect(() => {
		// 🔍 SEARCH: "value rule sync" | "generated rule condition refresh"
		// CRITICAL for next agent:
		// 1) Template-backed rules own `column.check`; custom rules keep `valueRuleTemplateId=''` and are never overwritten here.
		// 2) If a type change makes the selected template invalid, clear the generated rule instead of leaving stale SQL behind.
		// 3) Column-name edits must immediately refresh generated expressions because templates always target the live column name.
		for (const column of columns) {
			const templateId = column.valueRuleTemplateId.trim();
			if (!templateId) continue;
			const templates = getColumnValueRuleTemplates(driver, column);
			if (!templates.some((template) => template.id === templateId)) {
				column.valueRuleTemplateId = '';
				column.valueRuleValues = {};
				column.check = '';
				continue;
			}
			syncValueRuleTemplate(column);
		}
	});

	$effect(() => {
		// 🔍 SEARCH: "clear stale collation" | "unsupported type collation reset"
		// CRITICAL for next agent:
		// 1) If the user changes a column from text to a non-collatable type, drop the old collation immediately.
		// 2) This keeps the new toggle/dropdown UI honest and prevents hidden stale state from lingering.
		// 3) DDL already ignores unsupported collations; this effect keeps editor state aligned with that rule.
		for (const column of columns) {
			if (!supportsCollation(column) && column.collation) column.collation = '';
		}
	});
</script>

<!-- 🔍 SEARCH: "shared designer main" — grid left + properties right reused by create/edit -->
<!-- 🔍 SEARCH: "disable saved info popup" | "webview autofill off" -->
<!-- CRITICAL for next agent:
1) WebView2/Edge can show "Saved info" suggestions for plain text inputs in the table designer.
2) Keep autocomplete/history disabled on these schema-edit fields so typing precision/size/default values never triggers browser autofill UI.
3) If new text/number inputs are added here later, give them the same opt-out attributes. -->
<div class="flex flex-1 overflow-hidden min-h-0">
	<div class="flex flex-col flex-1 min-w-0 overflow-hidden border-r border-base-300">
		<div class="flex-1 overflow-auto">
			<table class="table table-xs w-full">
				<thead class="bg-base-200 sticky top-0 z-10">
					<tr>
						<th class="w-8 text-center opacity-50">#</th>
						<th class="w-[11rem]">Name</th>
						<th class="w-28">Type</th>
						{#if driver === 'mssql'}<th class="w-10">Size</th>{/if}
						<th class="w-10 text-center" title="Primary Key">PK</th>
						<th class="w-10 text-center" title="Not Null">NN</th>
						<th class="w-10 text-center" title="Unique">UQ</th>
						<th>Default</th>
						<th class="w-16"></th>
					</tr>
				</thead>
				<tbody>
					{#each columns as col, i (col.id)}
						{@const isActive = col.id === selectedColId}
						{@const isNew = highlightNewColumns && col.isExisting === false}
						<tr class="text-xs {isActive ? 'bg-primary/10' : isNew ? 'bg-success/5 hover:bg-success/10' : 'hover:bg-base-200'}">
							<td class="text-center opacity-40 select-none cursor-pointer" onclick={() => (selectedColId = col.id)} role="cell">{i + 1}</td>
							<td>
								<input
									id="{rowNamePrefix}-name-{col.id}"
									type="text"
									class="input input-xs input-ghost w-full min-w-[11rem] font-mono {!col.name.trim() ? 'border border-warning/50' : ''}"
									placeholder=""
									autocomplete="off"
									autocorrect="off"
									autocapitalize="off"
									spellcheck="false"
									data-lpignore="true"
									bind:value={col.name}
									onfocus={() => (selectedColId = col.id)}
								/>
							</td>
							<td>
								{#if driver === 'mssql'}
									<MssqlTypePicker
										triggerId={`${rowNamePrefix}-type-${col.id}`}
										value={col.type}
										size={col.size}
										scale={col.scale}
										disabled={col.pk}
										onSelect={(e) => { selectedColId = col.id; col.type = e.sqlToken; col.size = e.size; col.scale = e.scale; }}
									/>
								{:else}
									<select class="select select-xs select-ghost font-mono w-full" bind:value={col.type} onfocus={() => (selectedColId = col.id)}>
										{#each typeGroups as grp}
											<optgroup label={grp.groupLabel}>
												{#each grp.types as t}<option value={t.sqlToken}>{t.label}</option>{/each}
											</optgroup>
										{/each}
									</select>
								{/if}
							</td>
							{#if driver === 'mssql'}
								<td class="w-10 p-0 align-middle">
									{#if showInlineMssqlSize(col)}
										<input
											type="text"
											class="input input-xs input-ghost font-mono w-full max-w-10 px-1"
											placeholder=""
											autocomplete="off"
											autocorrect="off"
											autocapitalize="off"
											spellcheck="false"
											data-lpignore="true"
											bind:value={col.size}
											onfocus={(e) => { selectedColId = col.id; rememberDimensionValue(col, 'size'); (e.target as HTMLInputElement).select(); }}
									oninput={(e) => handleDimensionInput(col, 'size', (e.target as HTMLInputElement).value, e.target as HTMLInputElement)}
											onblur={() => normalizeDimensionValue(col, 'size')}
										/>
									{:else}
										<span class="text-xs opacity-25 select-none pl-2">—</span>
									{/if}
								</td>
							{/if}
							<td class="text-center">
								<input
									type="checkbox"
									class="checkbox checkbox-xs {col.pk ? 'checkbox-warning' : ''} {hasLockedMssqlPk(i) ? 'opacity-20 cursor-not-allowed' : ''}"
									checked={col.pk}
									disabled={hasLockedMssqlPk(i)}
									onchange={(e) => { selectedColId = col.id; const v = (e.target as HTMLInputElement).checked; if (v && driver === 'mssql' && isMssqlNonPkType(col.type, col.size)) { resetToInt(col); showPkTypeErr(); } onSetPk(i, v); if (v && findType(driver, col.type)?.supportsAutoincrement) onSetAutoincrement(i, true); }}
								/>
							</td>
							<td class="text-center">
								<input type="checkbox" class="checkbox checkbox-xs" bind:checked={col.notNull} onfocus={() => (selectedColId = col.id)} />
							</td>
							<td class="text-center">
								<input
									type="checkbox"
									class="checkbox checkbox-xs {col.unique ? 'checkbox-accent' : ''}"
									checked={col.unique}
									onchange={(e) => { selectedColId = col.id; col.unique = (e.target as HTMLInputElement).checked; }}
									disabled={col.pk}
								/>
							</td>
							<td>
								<input type="text" class="input input-xs input-ghost w-full font-mono" placeholder="" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" bind:value={col.defaultValue} onfocus={() => (selectedColId = col.id)} />
							</td>
							<td>
								<div class="flex items-center gap-0.5">
									<button class="btn btn-ghost btn-xs px-0.5 opacity-40 hover:opacity-100" onclick={() => onMoveUp(i)} disabled={i === 0 || columns.length <= 1} title="Move up" aria-label="Move column up">▲</button>
									<button class="btn btn-ghost btn-xs px-0.5 opacity-40 hover:opacity-100" onclick={() => onMoveDown(i)} disabled={i >= columns.length - 1 || columns.length <= 1} title="Move down" aria-label="Move column down">▼</button>
									<button class="btn btn-ghost btn-xs px-0.5 opacity-40 hover:text-error hover:opacity-100" onclick={() => onDeleteCol(i)} disabled={columns.length <= 1} title="Delete column" aria-label="Delete column {col.name || String(i + 1)}">✕</button>
								</div>
							</td>
						</tr>
					{/each}
					<tr class="text-xs cursor-pointer hover:bg-base-200 opacity-30 hover:opacity-80" onclick={onAddColumn} ondblclick={onDuplicateLastCol} role="button">
						<td class="text-center select-none font-bold text-base text-primary" title="Add column">+</td>
						<td colspan={addRowColspan} class="text-xs italic opacity-50 pl-1">Add column · dbl-click to duplicate last</td>
					</tr>
				</tbody>
			</table>
		</div>
	</div>

	<!-- 🔍 SEARCH: "properties panel drag handle" -->
	<div
		class="shrink-0 relative flex flex-col overflow-y-auto p-3 gap-3"
		bind:this={propertiesPanelEl}
		style="width: {panelWidth}px; min-width: 200px; max-width: 700px;"
	>
		<!-- resize grip on left edge -->
		<div
			class="absolute left-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-primary/30 active:bg-primary/50 z-10"
			onmousedown={onResizeHandleMousedown}
			title="Drag to resize"
			role="separator"
			aria-label="Resize column properties panel"
		></div>
		{#if hasSelection}
			{@const ci = selectedIdx}
			<span class="text-xs font-semibold opacity-50 uppercase tracking-wide">Column Properties</span>

			<div class="flex items-center gap-2">
				<label class="text-xs opacity-60 w-12 shrink-0" for="cp-name">Name</label>
				<input id="cp-name" type="text" class="input input-sm input-bordered font-mono flex-1 min-w-0" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" bind:value={columns[ci].name} />
			</div>

			<div class="flex items-center gap-2">
				<label class="text-xs opacity-60 w-12 shrink-0" for="cp-type">Type</label>
				{#if driver === 'mssql'}
					<div class="flex-1 min-w-0">
						<!-- 🔍 SEARCH: "pk type lock" — PK column type is fixed INT; picker disabled -->
						<MssqlTypePicker
							triggerId={`cp-type-${rowNamePrefix}-${columns[ci].id}`}
							value={columns[ci].type}
							size={columns[ci].size}
							scale={columns[ci].scale}
							disabled={columns[ci].pk}
							onSelect={(e) => { columns[ci].type = e.sqlToken; columns[ci].size = e.size; columns[ci].scale = e.scale; }}
						/>
					</div>
				{:else}
					<select id="cp-type" class="select select-sm select-bordered font-mono flex-1 min-w-0" bind:value={columns[ci].type} disabled={columns[ci].pk}>
						{#each typeGroups as grp}
							<optgroup label={grp.groupLabel}>
								{#each grp.types as t}<option value={t.sqlToken}>{t.label}</option>{/each}
							</optgroup>
						{/each}
					</select>
				{/if}
			</div>
			{#if pkTypeWarning}
				<p class="text-xs text-warning pl-14 leading-snug -mt-1">{pkTypeWarning}</p>
			{/if}

			{#if !strict && showPropertySize(columns[ci])}
				<div class="flex flex-col gap-1">
					<div class="flex items-center gap-2">
						<label class="text-xs opacity-60 w-12 shrink-0" for="cp-size">Size</label>
						<input id="cp-size" type="text" class="input input-xs input-bordered font-mono w-20 {dimensionWarning ? 'input-error' : ''}" placeholder="" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" bind:value={columns[ci].size} onfocus={(e) => { dimensionWarning = ''; rememberDimensionValue(columns[ci], 'size'); (e.target as HTMLInputElement).select(); }} oninput={(e) => handleDimensionInput(columns[ci], 'size', (e.target as HTMLInputElement).value, e.target as HTMLInputElement)} onblur={() => { normalizeDimensionValue(columns[ci], 'size'); dimensionWarning = ''; }} />
						{#if showPropertyScale(columns[ci])}
							<span class="text-xs opacity-50 select-none">,</span>
							<input id="cp-scale" type="text" class="input input-xs input-bordered font-mono w-20 {dimensionWarning ? 'input-error' : ''}" placeholder="" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" bind:value={columns[ci].scale} onfocus={(e) => { dimensionWarning = ''; rememberDimensionValue(columns[ci], 'scale'); (e.target as HTMLInputElement).select(); }} oninput={(e) => handleDimensionInput(columns[ci], 'scale', (e.target as HTMLInputElement).value, e.target as HTMLInputElement)} onblur={() => { normalizeDimensionValue(columns[ci], 'scale'); dimensionWarning = ''; }} />
						{/if}
					</div>
					{#if dimensionWarning}
						<p class="text-xs text-error pl-14 leading-snug">{dimensionWarning}</p>
					{/if}
				</div>
			{/if}

			<div class="flex flex-col gap-2 border-t border-base-300 pt-2">
				{#if !columns[ci].fkEnabled && !(driver === 'mssql' && hasLockedMssqlPk(ci))}
					<!-- 🔍 SEARCH: "PK auto-increment default" | "PK checkbox handler" -->
					<!-- CRITICAL for next agent: when PK is checked, auto-check autoincrement if type supports it -->
					<label class="flex items-center gap-2 text-xs cursor-pointer" title="SQL Server: max 32 columns in an index key; clustered index max key size 900 bytes.">
						<input type="checkbox" class="checkbox checkbox-xs checkbox-warning" checked={columns[ci].pk} onchange={(e) => { const v = (e.target as HTMLInputElement).checked; if (v && driver === 'mssql' && isMssqlNonPkType(columns[ci].type, columns[ci].size)) { resetToInt(columns[ci]); showPkTypeErr(); } onSetPk(ci, v); if (v && findType(driver, columns[ci].type)?.supportsAutoincrement) onSetAutoincrement(ci, true); }} />
						Primary key
					</label>
					{#if driver !== 'mssql' && columns[ci].pk}
						<div class="flex flex-col gap-2 pl-4 border-l-2 border-warning/30">
							<label class="flex items-center gap-2 text-xs cursor-pointer {!findType(driver, columns[ci].type)?.supportsAutoincrement ? 'opacity-40' : ''}">
								<input type="checkbox" class="checkbox checkbox-xs" checked={columns[ci].autoincrement} onchange={(e) => onSetAutoincrement(ci, (e.target as HTMLInputElement).checked)} disabled={!findType(driver, columns[ci].type)?.supportsAutoincrement} />
								Auto increment
							</label>
							{#if columns[ci].autoincrement}
								<div class="flex items-center gap-2">
									<label class="text-xs opacity-60 w-16 shrink-0" for="cp-increment">Increment</label>
									<input id="cp-increment" type="number" min="1" class="input input-xs input-bordered w-16 font-mono" autocomplete="off" data-lpignore="true" bind:value={columns[ci].increment} />
								</div>
								<div class="flex items-center gap-2">
									<label class="text-xs opacity-60 w-16 shrink-0" for="cp-seed">Seed</label>
									<input id="cp-seed" type="number" min="1" class="input input-xs input-bordered w-16 font-mono" autocomplete="off" data-lpignore="true" bind:value={columns[ci].seed} />
								</div>
							{/if}
						</div>
					{/if}
				{/if}

				<!-- 🔍 SEARCH: "mssql identity hide" | "PK owned by other column" -->
				<!-- CRITICAL for next agent: hide Identity entirely when any OTHER column owns PK; previously only disabled -->
			{#if driver === 'mssql' && !columns[ci].fkEnabled && !columns.some((c, i) => i !== ci && c.pk)}
					<label class="flex items-center gap-2 text-xs cursor-pointer {!findType(driver, columns[ci].type)?.supportsAutoincrement || (!columns[ci].autoincrement && columns.some((c, i) => i !== ci && c.autoincrement)) ? 'opacity-40' : ''}">
						<input
							type="checkbox"
							class="checkbox checkbox-xs"
							checked={columns[ci].autoincrement}
							onchange={(e) => onSetAutoincrement(ci, (e.target as HTMLInputElement).checked)}
							disabled={!findType(driver, columns[ci].type)?.supportsAutoincrement || (!columns[ci].autoincrement && columns.some((c, i) => i !== ci && c.autoincrement))}
						/>
						Identity
					</label>
					{#if columns[ci].autoincrement}
						<div class="flex flex-col gap-2 pl-4 border-l-2 border-warning/30">
							<div class="flex items-center gap-2">
								<label class="text-xs opacity-60 w-16 shrink-0" for="cp-increment">Increment</label>
								<input id="cp-increment" type="number" min="1" class="input input-xs input-bordered w-16 font-mono" autocomplete="off" data-lpignore="true" bind:value={columns[ci].increment} />
							</div>
							<div class="flex items-center gap-2">
								<label class="text-xs opacity-60 w-16 shrink-0" for="cp-seed">Seed</label>
								<input id="cp-seed" type="number" min="1" class="input input-xs input-bordered w-16 font-mono" autocomplete="off" data-lpignore="true" bind:value={columns[ci].seed} />
							</div>
						</div>
					{/if}
				{/if}

				<!-- 🔍 SEARCH: "not null PK force" | "unique hide PK" -->
				<!-- CRITICAL for next agent: PK forces Not Null checked+disabled; Unique hidden when PK -->
					<label class="flex items-center gap-2 text-xs cursor-pointer {columns[ci].pk ? 'opacity-60' : ''}">
					<input type="checkbox" class="checkbox checkbox-xs" checked={columns[ci].pk || columns[ci].notNull} onchange={(e) => { if (!columns[ci].pk) columns[ci].notNull = (e.target as HTMLInputElement).checked; }} disabled={columns[ci].pk} />
					Not null
				</label>
				{#if !columns[ci].pk}
					<label class="flex items-center gap-2 text-xs cursor-pointer">
						<input type="checkbox" class="checkbox checkbox-xs checkbox-accent" bind:checked={columns[ci].unique} />
						Unique
					</label>
				{/if}
				{#if !columns[ci].pk}
					<label class="flex items-center gap-2 text-xs cursor-pointer">
						<input
							type="checkbox"
							class="checkbox checkbox-xs"
							checked={columns[ci].fkEnabled}
							onchange={(e) => {
								const enabled = (e.target as HTMLInputElement).checked;
								columns[ci].fkEnabled = enabled;
								if (enabled) void onLoadFkTables();
								else { columns[ci].fkTable = ''; columns[ci].fkField = ''; }
							}}
						/>
						Foreign key
					</label>
					{#if columns[ci].fkEnabled}
						<div class="flex flex-col gap-2 pl-4 border-l-2 border-base-300">
							{#if fkLoading}
								<span class="text-xs opacity-40 italic">Loading tables…</span>
							{:else}
								<select class="select select-xs select-bordered font-mono w-full" value={columns[ci].fkTable} onchange={(e) => {
									const table = (e.target as HTMLSelectElement).value;
									columns[ci].fkTable = table;
									columns[ci].fkField = '';
									void onLoadFkFields(table);
								}}>
									<option value="">— select table —</option>
									{#each fkTables as table}<option value={table}>{table}</option>{/each}
								</select>
								{#if columns[ci].fkTable}
									<select class="select select-xs select-bordered font-mono w-full" bind:value={columns[ci].fkField}>
										<option value="">— select field —</option>
										{#each fkFields as field}<option value={field.name}>{field.name}</option>{/each}
									</select>
								{/if}
							{/if}
						</div>
					{/if}
				{/if}
			</div>

			<!-- 🔍 SEARCH: "default value standalone block" | "default between foreign key and advanced" -->
			<!-- CRITICAL for next agent: Default value must stay OUTSIDE Advanced and render as its own block directly above the Advanced toggle. -->
			<div class="flex flex-col gap-1">
				<label class="text-xs opacity-60" for="cp-default" title="Used when no value is provided during insert.">Default value</label>
				<input id="cp-default" type="text" class="input input-sm input-bordered font-mono w-full" placeholder="" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" bind:value={columns[ci].defaultValue} />
			</div>

			<!-- 🔍 SEARCH: "advanced block" | "default value check collation" -->
			<!-- CRITICAL for next agent: Advanced block is hidden when column is PK; showAdvanced is local panel state -->
			{#if !columns[ci].pk}
				<div class="border-t border-base-300 pt-2" bind:this={advancedSectionEl}>
					<button type="button" class="flex items-center gap-1 text-xs w-full text-left opacity-60 hover:opacity-100" onclick={toggleAdvanced}>
						<span class="font-semibold uppercase tracking-wide">Advanced</span>
						<span class="ml-auto">{showAdvanced ? '▲' : '▼'}</span>
					</button>
					{#if showAdvanced}
						<div class="flex flex-col gap-3 mt-2">
							<div class="rounded-lg border border-base-300 p-3 flex flex-col gap-2">
							<div class="flex flex-col gap-1">
								<label class="text-xs opacity-60" for="cp-value-rule" title="Generate a CHECK condition from a template or write a custom SQL rule.">Value rule</label>
								<select id="cp-value-rule" class="select select-xs select-bordered font-mono flex-1 min-w-0 text-xs opacity-80" value={effectiveSelectedValueRuleId} onchange={(e) => setValueRuleTemplate(columns[ci], (e.target as HTMLSelectElement).value)}>
									<option value="">— none —</option>
									{#each valueRuleTemplates as template (template.id)}
										<option value={template.id}>{template.label}</option>
									{/each}
									<option value={CUSTOM_VALUE_RULE_ID}>Custom SQL rule</option>
								</select>

							</div>
							{#if selectedValueRuleTemplate}
								<!-- 🔍 SEARCH: "value rule parameter inputs" | "generated check template fields" -->
								<!-- CRITICAL for next agent: template fields write into valueRuleValues and regenerate column.check live on every keystroke -->
								<div class="grid grid-cols-1 gap-2">
									{#each selectedValueRuleTemplate.fields as field (field.key)}
										<div class="flex flex-col gap-1">
											<label class="text-xs opacity-60" for={`cp-value-rule-${field.key}`}>{field.label}</label>
											<input
												id={`cp-value-rule-${field.key}`}
												type={field.inputType ?? 'text'}
												class="input input-sm input-bordered font-mono w-full"
												placeholder={field.placeholder ?? ''}
												autocomplete="off"
												autocorrect="off"
												autocapitalize="off"
												spellcheck="false"
												data-lpignore="true"
												value={columns[ci].valueRuleValues?.[field.key] ?? ''}
												oninput={(e) => setValueRuleField(columns[ci], field.key, (e.target as HTMLInputElement).value)}
											/>
										</div>
									{/each}
								</div>
							{:else if effectiveSelectedValueRuleId === CUSTOM_VALUE_RULE_ID}
								<div class="flex flex-col gap-1">
									<label class="text-xs opacity-60" for="cp-check" title="Write only the condition; DB1Hub wraps it in CHECK (...)."></label>
									<textarea id="cp-check" class="textarea textarea-sm textarea-bordered font-mono w-full min-h-20" placeholder={"[{columnName}] BETWEEN 18 AND 65"} autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" bind:value={columns[ci].check}></textarea>
								</div>
							{/if}
							<div class="flex flex-col gap-1">
								<label class="text-xs opacity-60" for="cp-check-preview">Generated SQL</label>
								<div id="cp-check-preview" class="rounded-lg border border-base-300 bg-base-200/60 px-3 py-2 min-h-11 font-mono text-xs whitespace-pre-wrap break-all">{valueRuleSqlPreview(columns[ci]) || '—'}</div>
							</div>
							</div>
							<div class="rounded-lg border border-base-300 p-3">
							<div class="flex flex-col gap-1">
								<label class="text-xs opacity-60" for="cp-collation" title="Text comparison & sorting">Collation: Text comparison & sorting</label>
								{#if supportsCollation(columns[ci]) && driver === 'mssql'}
									<div class="flex flex-col gap-1 rounded-lg border border-base-300 bg-base-200/40 px-3 py-1.5">
										<label class="flex items-center gap-2 text-xs cursor-pointer" title="ABC and abc are treated as different values.">
											<input
												type="checkbox"
												class="checkbox checkbox-xs"
												checked={selectedCollationCaseSensitive}
												onchange={(e) => updateCollationPreference(columns[ci], { caseSensitive: (e.target as HTMLInputElement).checked })}
											/>
											<span class="opacity-75">Case-sensitive</span>
										</label>
										<label class="flex items-center gap-2 text-xs cursor-pointer" title="Uses language rules for letters like Ä, Å, Ñ, and É.">
											<input
												type="checkbox"
												class="checkbox checkbox-xs"
												checked={selectedCollationLanguageSpecific}
												onchange={(e) => updateCollationPreference(columns[ci], { languageSpecific: (e.target as HTMLInputElement).checked })}
											/>
											<span class="opacity-75">Language-specific sorting, such as Ä, Å, Ñ, É</span>
										</label>
									</div>
								{/if}
								<select id="cp-collation" class="select select-xs select-bordered font-mono flex-1 min-w-0 text-xs opacity-80" bind:value={columns[ci].collation} disabled={!supportsCollation(columns[ci])}>
									<option value="">{collations[0] ?? 'Default'} (default)</option>
									{#each selectedCollationOptions.slice(1) as c (c)}<option value={c}>{c}</option>{/each}
								</select>
								{#if !supportsCollation(columns[ci])}
									<p class="text-[11px] opacity-45">Available for text columns only.</p>
								{/if}
							</div>
							</div>
						</div>
					{/if}
				</div>
			{/if}
		{:else}
			<p class="text-xs opacity-30 italic mt-2">Select a column to edit its properties.</p>
		{/if}
	</div>
</div>
