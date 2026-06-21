<!--
FILE: src/lib/db1hub/panels/P2-Workspace.svelte
PURPOSE: Primary work area — tab bar at top, content panel below.
         When no tabs are open shows the role dashboard.
         Tab identity follows WorkspaceTabId (workspace.store.ts).
-->
<script lang="ts">
	// 🔍 SEARCH: "P2 workspace tab bar"
	// CRITICAL for next agent:
	// 1) All tab state lives in workspace.store — do NOT duplicate in local state
	// 2) activateTab() is the ONLY way to change active tab — never set activeTabId directly
	// 3) closeTab() handles active-tab shift automatically in the store
	import type { PackId, Role } from '../types/db1hub.types';
	import type { WorkspaceTab } from '../types/db1hub.types';
	import RoleDashboard from '../dashboard/RoleDashboard.svelte';
	import QueryLab from '../query-lab/QueryLab.svelte';
	import WorkspaceQueryPanel from '../workspace/WorkspaceQueryPanel.svelte';
	import WorkspaceSpPanel from '../workspace/WorkspaceSpPanel.svelte';
	import SchemaInspector from '../schema/SchemaInspector.svelte';
	import SettingsPanel from '../settings/SettingsPanel.svelte';
	import MigrationStudio from '../migration/MigrationStudio.svelte';
	import ClusterManager from '../cluster/ClusterManager.svelte';
	import InfraMonitor from '../infra/InfraMonitor.svelte';
	import AIWorkspace from '../ai/AIWorkspace.svelte';
	import WorkspaceDataPanel from '../workspace/WorkspaceDataPanel.svelte';
	import WorkspaceStructurePanel from '../workspace/WorkspaceStructurePanel.svelte';
	import WorkspaceIndexesPanel from '../workspace/WorkspaceIndexesPanel.svelte';
	import WorkspaceTriggersPanel from '../workspace/WorkspaceTriggersPanel.svelte';
	import WorkspaceDDLPanel from '../workspace/WorkspaceDDLPanel.svelte';
	import WorkspaceTestDataPanel from '../workspace/WorkspaceTestDataPanel.svelte';
	import WorkspacePropertiesPanel from '../workspace/WorkspacePropertiesPanel.svelte';
	import WorkspaceHelpPanel from '../workspace/WorkspaceHelpPanel.svelte';
	import CreateTablePanel from '../workspace/CreateTablePanel.svelte';
	import CreateViewPanel from '../workspace/CreateViewPanel.svelte';
	import CreateCollectionPanel from '../workspace/CreateCollectionPanel.svelte';
	import EditTablePanel from '../workspace/EditTablePanel.svelte';
	import ImportExportPanel from '../import-export/ImportExportPanel.svelte';
	import { connections } from '../stores/connection.store';
	import { quoteIdentifier, isReservedKeyword } from '../types/db-reserved-keywords';

	// 🔍 SEARCH: "buildInitialSql" — driver-aware row-limit: MSSQL=TOP(200), others=LIMIT 200
	// CRITICAL for next agent:
	// MSSQL: emits full 3-part name [database].[sqlSchema].[table] using quoteIdentifier
	//        quoteIdentifier only brackets reserved keywords → Company stays unquoted, ORDER becomes [ORDER]
	// Others: plain LIMIT 200 query
	function buildInitialSql(driver: string, name: string, schema?: string, sqlSchema?: string): string {
		if (driver === 'mssql') {
			const q = (s: string) => quoteIdentifier('mssql', s);
			if (schema && sqlSchema) {
				// Full 3-part: [fxasp].[dbo].[Company] — only brackets if reserved keyword
				return `SELECT TOP (200) * FROM ${q(schema)}.${q(sqlSchema)}.${q(name)};`;
			}
			if (schema) {
				// 2-part with double-dot (uses default schema): [fxasp]..[Company]
				return `SELECT TOP (200) * FROM ${q(schema)}..${q(name)};`;
			}
			return `SELECT TOP (200) * FROM ${q(name)};`;
		}
		const simple = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
		const ident = (simple && !isReservedKeyword(driver, name)) ? name : quoteIdentifier(driver, name);
		return `SELECT * FROM ${ident} LIMIT 200;`;
	}
	import {
		activeTabs,
		activeTabId,
		activateTab,
		closeTab,
		setSelectedNode,
		openTableContext,
		openTab,
		openCreateSpTab,
	} from '../stores/workspace.store';
	import type { WorkspaceTabId } from '../types/db1hub.types';

	// 🔍 SEARCH: "open help tab" — opens a db-scoped Help tab; deduped by tabId `help:{dbId}`
	export function openHelpTab(dbId: string) {
		openTab({ tabId: `help:${dbId}` as import('../types/db1hub.types').WorkspaceTabId, kind: 'help', view: 'data', dbId, objectName: '' });
	}

	interface Props {
		activePack?: PackId;
		activeRole?: Role;
	}

	let { activePack = 'dashboard', activeRole = 'developer' }: Props = $props();

	// 🔍 SEARCH: "P2 active tab object"
	let activeTab = $derived(
		$activeTabs.find((t) => t.tabId === $activeTabId) ?? null
	);

	// 🔍 SEARCH: "P2 prev active tab" — tracks the last non-create tab for "cancel = go back" behaviour
	// CRITICAL for next agent: only updated when a non-create-view/create-table tab becomes active
	let prevActiveTabId = $state<WorkspaceTabId | null>(null);
	$effect(() => {
		const curr = $activeTabId;
		if (!curr) return;
		const tab = $activeTabs.find((t) => t.tabId === curr);
		if (tab && tab.kind !== 'create-view' && tab.kind !== 'create-table') {
			prevActiveTabId = curr;
		}
	});

	function closePanelAndReturn(tabId: WorkspaceTabId) {
		const returnTo = prevActiveTabId;
		closeTab(tabId);
		if (returnTo && returnTo !== tabId && $activeTabs.some((t) => t.tabId === returnTo)) {
			activateTab(returnTo);
		}
	}

	// 🔍 SEARCH: "P2 tab activate with P1 sync"
	// CRITICAL for next agent: activating a tab also updates selectedNodeId in P1
	function onTabClick(tabId: WorkspaceTabId, tab: WorkspaceTab) {
		activateTab(tabId);
		// sync P1 selection to match the activated tab
		if (tab.kind === 'db') {
			setSelectedNode(`db:${tab.dbId}`);
		} else {
			setSelectedNode(`${tab.kind}:${tab.dbId}:${tab.objectName}`);
		}
	}

	// 🔍 SEARCH: "P2 table context detection" — true when all tabs belong to the same table
	let tableCtxName = $derived(
		$activeTabs.length > 0 &&
		$activeTabs.every((t) => t.kind === 'table' && t.objectName === $activeTabs[0].objectName && t.dbId === $activeTabs[0].dbId)
			? $activeTabs[0].objectName
			: null
	);
	// 🔍 SEARCH: "P2 schema-qualified table label" | "tableCtxDisplayName" — display-only MSSQL schema.name header
	// CRITICAL for next agent:
	// 1) Display label only — tab ids and objectName stay bare for identity/query logic.
	// 2) Prefix only when objectSqlSchema exists (e.g. dbo.Company).
	// 3) Do-not-break rule: non-MSSQL/unschemed tabs must keep the old plain object name.
	let tableCtxDisplayName = $derived.by(() => {
		if (!tableCtxName || !activeTab?.objectSqlSchema) return tableCtxName;
		return `${activeTab.objectSqlSchema}.${tableCtxName}`;
	});
	let tableCtxDriver = $derived(activeTab ? ($connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite') : 'sqlite');

	// View label for tab
	const VIEW_LABEL: Record<string, string> = {
		data: 'Data', structure: 'Structure', indexes: 'Indexes',
		triggers: 'Triggers', ddl: 'SQL', query: 'Queries', sp: 'SP', 'test-data': 'Test Data', properties: 'Properties',
	};

	// 🔍 SEARCH: "P2 tab visibility" — local UI state, does NOT affect the store
	// CRITICAL for next agent: hiddenViews resets on tableCtxName change; visibleTabs drives the tab bar loop
	const TABLE_CTX_VIEWS: { view: string; label: string }[] = [
		{ view: 'structure', label: 'Structure' },
		{ view: 'data',      label: 'Data'      },
		{ view: 'indexes',   label: 'Indexes'   },
		{ view: 'triggers',  label: 'Triggers'  },
		{ view: 'ddl',       label: 'SQL'       },
		{ view: 'query',     label: 'Queries'   },
		{ view: 'sp',        label: 'SP'        },
		{ view: 'test-data', label: 'Test Data' },
	];
	// 🔍 SEARCH: "P2 sqlite hide sp view" | "visible table context views"
	// CRITICAL for next agent:
	// 1) This only affects the P2 table-context view picker UI; actual tab creation is gated in workspace.store.ts.
	// 2) SQLite must not show the SP view in the chevron menu; MSSQL keeps it.
	// 3) Do-not-break rule: use the filtered list everywhere hiddenViews is bulk-updated so 'sp' is never reintroduced locally.
	let visibleTableCtxViews = $derived.by(() => tableCtxDriver === 'sqlite'
		? TABLE_CTX_VIEWS.filter((v) => v.view !== 'sp')
		: TABLE_CTX_VIEWS);

	let hiddenViews = $state<Set<string>>(new Set());
	let showTabMenu  = $state(false);
	// 🔍 SEARCH: "P2 tab menu fixed pos" — fixed dropdown needs explicit coords to escape overflow-x-auto trap
	let tabMenuRect  = $state<{ left: number; top: number }>({ left: 0, top: 0 });

	function openTabMenu(e: MouseEvent) {
		e.stopPropagation();
		if (showTabMenu) { showTabMenu = false; return; }
		const btn = (e.currentTarget as HTMLElement).getBoundingClientRect();
		tabMenuRect = { left: btn.left, top: btn.bottom + 2 };
		showTabMenu = true;
	}

	// Reset hidden views when table context changes (different table or no context)
	$effect(() => {
		const _ = tableCtxName;
		if (_) {
			hiddenViews = new Set();
			showTabMenu  = false;
		}
	});

	// Auto-jump: if the active tab becomes hidden, activate the first visible tab
	$effect(() => {
		if (!tableCtxName || !activeTab) return;
		if (hiddenViews.has(activeTab.view)) {
			const first = $activeTabs.find((t) => !hiddenViews.has(t.view));
			if (first) activateTab(first.tabId);
		}
	});

	// 🔍 SEARCH: "P2 visibleTabs" — filtered tab list for the bar
	let visibleTabs = $derived(
		tableCtxName
			? $activeTabs.filter((t) => !hiddenViews.has(t.view))
			: $activeTabs
	);

	function toggleViewVisibility(view: string) {
		const next = new Set(hiddenViews);
		if (next.has(view)) next.delete(view);
		else next.add(view);
		hiddenViews = next;
	}

	// 🔍 SEARCH: "P2 tab right-click context menu"
	let showTabCtxMenu = $state(false);
	let tabCtxMenuRect = $state<{ left: number; top: number }>({ left: 0, top: 0 });
	let tabCtxView     = $state('');

	function openTabCtxMenu(e: MouseEvent, view: string) {
		e.preventDefault();
		e.stopPropagation();
		tabCtxView     = view;
		tabCtxMenuRect = { left: e.clientX, top: e.clientY };
		showTabCtxMenu = true;
		showTabMenu    = false; // close chevron menu if open
	}

	function tabCtxClose() {
		toggleViewVisibility(tabCtxView);
		showTabCtxMenu = false;
	}

	function tabCtxCloseOthers() {
		// CRITICAL for next agent: keep the right-clicked view, hide all others
		hiddenViews    = new Set(visibleTableCtxViews.map((v) => v.view).filter((v) => v !== tabCtxView));
		showTabCtxMenu = false;
	}

	function tabCtxCloseAll() {
		// Hide every view — leaves only the table name + chevron
		hiddenViews    = new Set(visibleTableCtxViews.map((v) => v.view));
		showTabCtxMenu = false;
	}

	// 🔍 SEARCH: "P2 query stmt count" | "run tab drop" — chevron dropdown in query tab strip
	// CRITICAL for next agent:
	// 1) queryStmtCount updated via db1hub:query-stmt-count custom event from WorkspaceQueryPanel
	// 2) showRunTabDrop chevron only visible when queryStmtCount > 1
	// 3) All run actions dispatched as custom events consumed by WorkspaceQueryPanel
	let queryStmtCount = $state(0);
	let showRunTabDrop  = $state(false);
	let runTabDropRect  = $state<{ left: number; top: number }>({ left: 0, top: 0 });

	function openRunTabDrop(e: MouseEvent) {
		e.stopPropagation();
		if (showRunTabDrop) { showRunTabDrop = false; return; }
		const btn = (e.currentTarget as HTMLElement).getBoundingClientRect();
		runTabDropRect = { left: btn.left, top: btn.bottom + 2 };
		showRunTabDrop = true;
	}

	import { onMount, tick } from 'svelte';
	onMount(() => {
		const h = (e: Event) => { queryStmtCount = (e as CustomEvent<number>).detail ?? 0; };
		window.addEventListener('db1hub:query-stmt-count', h);
		return () => {
			window.removeEventListener('db1hub:query-stmt-count', h);
		};
	});
</script>

<svelte:window
	onclick={(e) => {
		if (showTabMenu    && !(e.target as Element).closest('[data-tab-menu]'))     showTabMenu    = false;
		if (showTabCtxMenu && !(e.target as Element).closest('[data-tab-ctx-menu]')) showTabCtxMenu = false;
		if (showRunTabDrop && !(e.target as Element).closest('[data-run-tab-drop]')) showRunTabDrop = false;
	}}
	onkeydown={(e) => { if (e.key === 'Escape') { showTabMenu = false; showTabCtxMenu = false; showRunTabDrop = false; } }}
/>

<main class="dbhub-p2 flex-1 flex flex-col h-full overflow-hidden bg-base-100 min-w-0">

	<!-- ── Tab bar (only when workspace tabs are open) ─────────────────── -->
	{#if $activeTabs.length > 0}
		<div class="flex items-end border-b border-base-300 bg-base-200 overflow-x-auto shrink-0 px-1 pt-1 gap-0.5 min-h-[32px]">
			<!-- 🔍 SEARCH: "P2 table context header" — table name + chevron dropdown left of tabs -->
			{#if tableCtxName}
				<div class="group/tblhdr relative flex items-center gap-0 pr-0.5 mr-1 border-r border-base-300 self-center shrink-0" data-tab-menu>
					<div class="flex items-center gap-1 px-2 py-1 text-xs opacity-60">
						<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/></svg>
						<span class="font-mono font-semibold">{tableCtxDisplayName}</span>
					</div>
					<!-- 🔍 SEARCH: "P2 tab menu chevron" — visible on hover, toggles visibility dropdown -->
					<button
						class="btn btn-ghost btn-xs px-0.5 opacity-0 group-hover/tblhdr:opacity-60 hover:!opacity-100 transition-opacity"
						onclick={openTabMenu}
						title="Show/hide tabs"
						aria-label="Toggle tab visibility"
					>
						<svg class="w-3.5 h-3.5 transition-transform {showTabMenu ? 'rotate-180' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
					</button>
					{#if showTabMenu}
						<!-- 🔍 SEARCH: "P2 tab menu dropdown" — position:fixed z-[55] escapes overflow-x-auto stacking trap (rule 7) -->
						<div
							class="fixed z-[55] bg-base-100 border border-base-300 rounded-lg shadow-lg py-1 min-w-36"
							style="left:{tabMenuRect.left}px;top:{tabMenuRect.top}px"
							data-tab-menu
						>
						<!-- 🔍 SEARCH: "P2 chevron menu list" -->
						<div class="flex items-center justify-between px-3 py-1.5 border-b border-base-300 mb-0.5">
							<span class="text-xs font-medium opacity-50">Views</span>
							<button
								class="btn btn-ghost btn-xs px-1 opacity-30 hover:opacity-100"
								onclick={() => (showTabMenu = false)}
								aria-label="Close menu"
							>
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
							</button>
						</div>
						{#each visibleTableCtxViews as v}
							<label class="flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-base-200 cursor-pointer select-none {hiddenViews.has(v.view) ? 'opacity-40' : ''}">
								<input
									type="checkbox"
									class="checkbox checkbox-xs"
									checked={!hiddenViews.has(v.view)}
									onchange={() => toggleViewVisibility(v.view)}
								/>
								{v.label}
							</label>
						{/each}
					</div>
				{/if}
				</div>
			{/if}
			{#each visibleTabs as tab (tab.tabId)}
				{@const isActive = tab.tabId === $activeTabId}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<!-- svelte-ignore a11y_interactive_supports_focus -->
				<div
					class="group/tab flex items-center rounded-t border border-b-0 shrink-0 max-w-48 transition-colors
						{isActive
							? 'bg-base-100 border-base-300 text-base-content'
							: 'bg-base-200 border-transparent text-base-content/50 hover:bg-base-300 hover:text-base-content'}"
					role="tab"
					aria-selected={isActive}
					oncontextmenu={tableCtxName ? (e) => openTabCtxMenu(e, tab.view) : undefined}
					data-tab-ctx-menu
				>
					<button
						class="flex items-center gap-1 px-2 py-1 text-xs min-w-0 flex-1"
						onclick={() => onTabClick(tab.tabId, tab)}
						title="{tab.label}"
					>
						{#if !tableCtxName}
							{#if tab.kind === 'table'}
								<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/></svg>
							{:else if tab.kind === 'view'}
								<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
							{:else if tab.kind === 'db'}
								<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>
							{:else if tab.kind === 'create-table'}
								<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/><path d="M15 13v4M13 15h4" stroke-width="2.5"/></svg>
							{:else if tab.kind === 'create-collection'}
								<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z"/><path d="M15 13v4M13 15h4" stroke-width="2.5"/></svg>
							{:else if tab.kind === 'import-export'}
								<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
							{:else}
								<svg class="w-3 h-3 shrink-0 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
							{/if}
						{/if}
						<!-- 🔍 SEARCH: "P2 tab label" — tab.label = view name for table context, full label otherwise -->
						<span class="truncate max-w-32 text-xs">{tab.label}</span>
					</button>
				<!-- 🔍 SEARCH: "P2 query tab run button" | "run tab drop" — ▶ + chevron visible only on active query tab -->
				{#if isActive && tab.view === 'query'}
					<!-- ▶ Run current -->
					<button
						class="shrink-0 px-1 opacity-50 hover:opacity-100 hover:text-primary"
						onclick={() => window.dispatchEvent(new CustomEvent('db1hub:run-query-current'))}
						aria-label="Run query"
						title="Ctrl+Enter · Ctrl+⇧+Enter for all"
					>
						<svg class="w-3 h-3" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="5,3 19,12 5,21"/></svg>
					</button>
					<!-- Chevron dropdown — only when >1 statements -->
					{#if queryStmtCount > 1}
						<div class="relative shrink-0" data-run-tab-drop>
							<button
								class="px-0.5 opacity-50 hover:opacity-100 hover:text-primary leading-none"
								onclick={openRunTabDrop}
								aria-label="More run options"
								title="More run options"
							>
								<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>
							</button>
						</div>
					{/if}
					{/if}
					<!-- 🔍 SEARCH: "P2 tab X button" — hides view (table ctx) or closes tab (normal) on hover -->
					<button
						class="shrink-0 pr-1.5 opacity-0 group-hover/tab:opacity-50 hover:!opacity-100 rounded"
						onclick={() => tableCtxName ? toggleViewVisibility(tab.view) : closeTab(tab.tabId)}
						aria-label="{tableCtxName ? 'Hide' : 'Close'} {tab.label}"
					>
						<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
					</button>
				</div>
				<!-- 🔍 SEARCH: "P2 SP new button" — + after SP tab; opens a fresh SP creator for this DB -->
				{#if tableCtxName && tab.view === 'sp'}
					<button
						class="flex items-center justify-center w-5 h-5 self-center ml-0 shrink-0 rounded opacity-40 hover:opacity-100 hover:bg-base-300 text-base-content transition-opacity"
						title="New SP"
						onclick={() => openCreateSpTab(activeTab!.dbId, activeTab!.objectSchema, activeTab!.objectSqlSchema)}
					>
						<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
					</button>
				{/if}
			{/each}
			<!-- 🔍 SEARCH: "P2 help tab button" — appears after tab loop; opens db-scoped help tab -->
			{#if activeTab?.dbId}
				{@const helpTabId = `help:${activeTab.dbId}`}
				{@const isHelpActive = $activeTabId === helpTabId}
				<button
					class="flex items-center gap-1 px-2 py-1 ml-auto shrink-0 rounded-t border border-b-0 text-xs transition-colors
						{isHelpActive
							? 'bg-base-100 border-base-300 text-base-content'
							: 'bg-base-200 border-transparent text-base-content/40 hover:bg-base-300 hover:text-base-content'}"
					onclick={() => openHelpTab(activeTab.dbId)}
					title="Help for this database"
				>
					<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/></svg>
					Help
				</button>
			{/if}
		</div>
	{/if}

	<!-- ── Content area ────────────────────────────────────────────────── -->
	<div class="flex-1 overflow-hidden">
		{#if activeTab}
			<!-- DB workspace tabs are active — render the matching panel -->
		{#if activeTab.kind === 'edit-table'}
			<!-- 🔍 SEARCH: "P2 edit-table render guard" — must be before view branches -->
			{@const editTableTabId = activeTab.tabId}
			<EditTablePanel
				tableName={activeTab.objectName}
				dbId={activeTab.dbId}
				driver={$connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite'}
				closeOnApplied={true}
				onClose={() => closeTab(editTableTabId)}
				onApplied={() => {
					window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: activeTab.dbId }));
				}}
			/>
		{:else if activeTab.kind === 'procedure'}
			<!-- 🔍 SEARCH: "P2 procedure tab unified SP panel" | "route existing procedure to WorkspaceSpPanel" -->
			<!-- CRITICAL for next agent:
			1) Existing procedure double-clicks from P1 must open the same WorkspaceSpPanel UX as SP tabs.
			2) Keep objectName populated so the panel seeds procedure naming/context for edits.
			3) Do-not-break rule: preserve activeTab.tabId identity; only swap rendered component. -->
			{#key `${activeTab.tabId}:${activeTab.spInitKey ?? ''}`}
			<WorkspaceSpPanel
				dbId={activeTab.dbId}
				objectName={activeTab.objectName}
				databaseContext={activeTab.objectSchema}
				objectSqlSchema={activeTab.objectSqlSchema}
				initialTemplateId={activeTab.initialSpTemplateId}
				existingSp={true}
			/>
			{/key}
		{:else if activeTab.kind === 'create-table'}
				<!-- 🔍 SEARCH: "P2 create-table render guard" | "kind before view"
				CRITICAL for next agent:
				1) create-table tabs use view='data' for tab identity compatibility
				2) MUST match kind==='create-table' before view branches or Data panel will render
				3) keep this branch above data/structure/indexes/ddl/properties/query checks
				4) MSSQL create-table tabs must carry both objectSchema(database) and objectSqlSchema(schema) forward or the new table opens without DB context
				5) "create-table captured close" must close the original create-table tab id, never the newly opened table tab -->
				{@const conn = $connections.find((c) => c.id === activeTab.dbId)}
				{@const createTableTabId = activeTab.tabId}
				{@const createTableDbId = activeTab.dbId}
				{@const createTableDatabaseContext = activeTab.objectSchema}
				{@const createTableSqlSchema = activeTab.objectSqlSchema}
				<CreateTablePanel
					dbId={createTableDbId}
					dbLabel={conn?.label ?? 'Database'}
					driver={conn?.driver ?? 'sqlite'}
					databaseContext={createTableDatabaseContext}
					initialSchema={createTableSqlSchema}
					onClose={() => {
						closeTab(createTableTabId);
					}}
					onCreated={({ tableName: newTableName, objectSchema, objectSqlSchema, nextStep = 'data' }) => {
						// 🔍 SEARCH: "open chosen table context after create" — route the success modal choice into the standard P2 table context
						// CRITICAL for next agent:
						// 1) db1hub:table-created now fires from CreateTablePanel immediately after CREATE succeeds.
						// 2) nextStep maps modal buttons to the normal table-context views.
						// 3) Create Index must dispatch after the Indexes tab mounts so its listener can open the editor.
						const targetView = nextStep === 'indexes' ? 'indexes' : nextStep === 'query' ? 'query' : 'data';
						openTableContext(createTableDbId, newTableName, targetView, objectSchema, objectSqlSchema);
						if (nextStep === 'indexes') {
							void tick().then(() => {
								window.dispatchEvent(new CustomEvent('db1hub:create-index', {
									detail: { dbId: createTableDbId, tableName: newTableName },
								}));
							});
						}
					}}
				/>
			{:else if activeTab.kind === 'create-collection'}
				<!-- 🔍 SEARCH: "P2 create-collection render guard" | MongoDB Create Collection tab -->
				<!-- CRITICAL for next agent:
				     1) Only valid for MongoDB connections (driver === 'mongodb')
				     2) onCreated dispatches schema-refresh then opens collection Data tab -->
				{@const ccConn = $connections.find((c) => c.id === activeTab.dbId)}
				<CreateCollectionPanel
					dbId={activeTab.dbId}
					dbLabel={ccConn?.label ?? 'MongoDB'}
					onClose={() => closeTab(activeTab.tabId)}
					onCreated={(newCollName: string) => {
						window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: activeTab.dbId }));
						const dbId = activeTab.dbId;
						const ccTabId = activeTab.tabId;
						const tabId = `table:${dbId}:${newCollName}:data` as WorkspaceTabId;
						openTab({ tabId, kind: 'table', view: 'data', dbId, objectName: newCollName });
						closeTab(ccTabId);
					}}
				/>
			{:else if activeTab.kind === 'import-export'}
				<!-- 🔍 SEARCH: "P2 import-export render guard" -->
				{@const ieConn = $connections.find((c) => c.id === activeTab.dbId)}
				<ImportExportPanel
					connectionId={activeTab.dbId}
					driver={ieConn?.driver ?? 'sqlite'}
					initialObjectName={activeTab.objectName || undefined}
				/>
			{:else if activeTab.kind === 'create-view'}
				<!-- 🔍 SEARCH: "P2 create-view render guard"
				CRITICAL for next agent:
				1) create-view tabs use view='data' for tab identity — MUST be matched by kind before view branches
				2) onCreated fires before onClose (opens view data tab then closes this tab)
				3) onClose uses closePanelAndReturn — restores the tab that was active before create-view opened
				4) "create-view captured close" must close the original create-view tab id, never the freshly opened view tab -->
				{@const cvConn = $connections.find((c) => c.id === activeTab.dbId)}
				{@const createViewTabId = activeTab.tabId}
				<CreateViewPanel
					dbId={activeTab.dbId}
					dbLabel={cvConn?.label ?? 'Database'}
					driver={cvConn?.driver ?? 'sqlite'}
					onClose={() => closePanelAndReturn(createViewTabId)}
					onCreated={(newViewName: string) => {
						window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: activeTab.dbId }));
						const dbId = activeTab.dbId;
						const cvTabId = createViewTabId;
						// Open view Data + DDL tabs, activate Data
						for (const view of ['ddl', 'data'] as const) {
							const tabId = `view:${dbId}:${newViewName}:${view}` as WorkspaceTabId;
							openTab({ tabId, kind: 'view', view, dbId, objectName: newViewName });
						}
						closeTab(cvTabId);
					}}
				/>
			{:else if activeTab.kind === 'help'}
			<!-- 🔍 SEARCH: "P2 help tab" — db-scoped help panel, driver-aware -->
			<!-- CRITICAL for next agent: MUST be before view branches — help tab uses view='data' for identity -->
			{@const helpDriver = $connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite'}
			<WorkspaceHelpPanel driver={helpDriver} />
			{:else if activeTab.view === 'test-data'}
				<WorkspaceTestDataPanel
					dbId={activeTab.dbId}
					objectName={activeTab.objectName}
					driver={$connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite'}
					databaseContext={activeTab.objectSchema}
					objectSqlSchema={activeTab.objectSqlSchema}
				/>
		{:else if activeTab.view === 'data'}
				<!-- 🔍 SEARCH: "P2 data panel sql schema" | "mssql data tab props" - pass both DB name and SQL schema so the shared Data panel can target MSSQL objects exactly -->
				<!-- CRITICAL for next agent:
				1) objectSchema = MSSQL database name; objectSqlSchema = TABLE_SCHEMA (for example dbo).
				2) WorkspaceDataPanel needs both values to load PK metadata and generate schema-qualified SQL.
				3) do-not-break rule: other drivers still ignore these props and use the shared panel unchanged. -->
				<WorkspaceDataPanel dbId={activeTab.dbId} objectName={activeTab.objectName} objectKind={activeTab.kind === 'view' ? 'view' : 'table'} driver={$connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite'} databaseContext={activeTab.objectSchema} objectSqlSchema={activeTab.objectSqlSchema} />
			<!-- 🔍 SEARCH: "P2 structure branch" — table+structure renders EditTablePanel (full edit), others use WorkspaceStructurePanel -->
			{:else if activeTab.view === 'structure'}
				{#if activeTab.kind === 'table'}
					{@const structureTabId = activeTab.tabId}
					<EditTablePanel
						tableName={activeTab.objectName}
						dbId={activeTab.dbId}
						driver={$connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite'}
						databaseContext={activeTab.objectSchema}
						objectSqlSchema={activeTab.objectSqlSchema}
						closeOnApplied={false}
						onClose={() => closeTab(structureTabId)}
						onApplied={() => {
							window.dispatchEvent(new CustomEvent('db1hub:schema-refresh', { detail: activeTab.dbId }));
						}}
					/>
				{:else}
					<WorkspaceStructurePanel dbId={activeTab.dbId} objectName={activeTab.objectName} />
				{/if}
			{:else if activeTab.view === 'indexes'}
			<WorkspaceIndexesPanel dbId={activeTab.dbId} objectName={activeTab.objectName} driver={$connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite'} databaseContext={activeTab.objectSchema} objectSqlSchema={activeTab.objectSqlSchema} />
			{:else if activeTab.view === 'triggers'}
				<WorkspaceTriggersPanel dbId={activeTab.dbId} objectName={activeTab.objectName} />
			{:else if activeTab.view === 'ddl'}
			<WorkspaceDDLPanel dbId={activeTab.dbId} objectName={activeTab.objectName} objectKind={activeTab.kind} driver={$connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite'} databaseContext={activeTab.objectSchema} sqlSchema={activeTab.objectSqlSchema} onClose={() => closeTab(activeTab.tabId)} />
			{:else if activeTab.view === 'properties'}
				<WorkspacePropertiesPanel dbId={activeTab.dbId} />
			{:else if activeTab.view === 'query'}
				<!-- 🔍 SEARCH: "P2 query tab dbId" — WorkspaceQueryPanel: inline editor + multi-result panel -->
				<!-- {#key} forces remount when switching between different table query tabs so initialSql is re-applied -->
				{#key activeTab.tabId}
				<WorkspaceQueryPanel dbId={activeTab.dbId} initialSql={activeTab.objectName
					? buildInitialSql($connections.find((c) => c.id === activeTab.dbId)?.driver ?? 'sqlite', activeTab.objectName, activeTab.objectSchema, activeTab.objectSqlSchema)
					: ''} databaseContext={activeTab.objectSchema} />
				{/key}
			{:else if activeTab.view === 'sp'}
				{#key `${activeTab.tabId}:${activeTab.spInitKey ?? ''}`}
				<WorkspaceSpPanel
					dbId={activeTab.dbId}
					objectName={activeTab.objectName}
					databaseContext={activeTab.objectSchema}
					objectSqlSchema={activeTab.objectSqlSchema}
					initialTemplateId={activeTab.initialSpTemplateId}
				/>
				{/key}
			{/if}
		{:else}
			<!-- No workspace tab open — fall through to pack-based content -->
			{@render packContent()}
		{/if}
	</div>

	<!-- 🔍 SEARCH: "P2 tab right-click menu" — fixed positioned, closes on click-outside / Esc -->
	{#if showTabCtxMenu && tableCtxName}
		<div
			class="fixed z-[60] bg-base-100 border border-base-300 rounded-lg shadow-xl py-1 min-w-40"
			style="left:{tabCtxMenuRect.left}px;top:{tabCtxMenuRect.top}px"
			data-tab-ctx-menu
			role="menu"
		>
			<button
				class="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-base-200 text-left"
				onclick={tabCtxClose}
				role="menuitem"
			>
				<svg class="w-3.5 h-3.5 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
				Close
			</button>
			<button
				class="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-base-200 text-left"
				onclick={tabCtxCloseOthers}
				role="menuitem"
			>
				<svg class="w-3.5 h-3.5 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h10M3 18h6"/></svg>
				Close Others
			</button>
			<div class="border-t border-base-300 my-1"></div>
			<button
				class="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-base-200 text-left text-error/70 hover:text-error"
				onclick={tabCtxCloseAll}
				role="menuitem"
			>
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
				Close All
			</button>
		</div>
	{/if}

	<!-- 🔍 SEARCH: "P2 run tab dropdown" — fixed portal for query tab chevron, z-[60] escapes overflow -->
	{#if showRunTabDrop}
		<div
			class="fixed z-[60] bg-base-100 border border-base-300 rounded-lg shadow-xl py-1 min-w-44 text-xs"
			style="left:{runTabDropRect.left}px;top:{runTabDropRect.top}px"
			data-run-tab-drop
			role="menu"
		>
			<button class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" role="menuitem"
				onclick={() => { showRunTabDrop = false; window.dispatchEvent(new CustomEvent('db1hub:run-query-current')); }}>
				<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="5,3 19,12 5,21"/></svg>
				Run Current
			</button>
			<button class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" role="menuitem"
				onclick={() => { showRunTabDrop = false; window.dispatchEvent(new CustomEvent('db1hub:run-query-selection')); }}>
				<svg class="w-3 h-3 shrink-0 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h10"/></svg>
				Run Selection
			</button>
			<button class="w-full text-left px-3 py-1.5 hover:bg-base-200 flex items-center gap-2" role="menuitem"
				onclick={() => { showRunTabDrop = false; window.dispatchEvent(new CustomEvent('db1hub:run-query-all')); }}>
				<svg class="w-3 h-3 shrink-0 opacity-60" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
				Run All
			</button>
			<div class="border-t border-base-300 my-1"></div>
			<button class="w-full text-left px-3 py-1.5 hover:bg-base-200 opacity-60 hover:opacity-100 flex items-center gap-2" role="menuitem"
				onclick={() => { showRunTabDrop = false; window.dispatchEvent(new CustomEvent('db1hub:clear-query-results')); }}>
				<svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>
				Clear Results
			</button>
		</div>
	{/if}
</main>

{#snippet packContent()}
	{#if activePack === 'dashboard'}
		<RoleDashboard role={activeRole} />
	{:else if activePack === 'query-lab'}
		<QueryLab />
	{:else if activePack === 'schema'}
		<SchemaInspector />
	{:else if activePack === 'infra-monitor'}
		<InfraMonitor />
	{:else if activePack === 'migration'}
		<MigrationStudio />
	{:else if activePack === 'cluster'}
		<ClusterManager />
	{:else if activePack === 'ai-panel'}
		<AIWorkspace />
	{:else if activePack === 'settings'}
		<SettingsPanel />
	{:else}
		<div class="flex-1 flex flex-col items-center justify-center gap-2 text-base-content/30">
			<span class="text-2xl opacity-20">⬡</span>
			<span class="text-sm font-medium">{activePack}</span>
			<span class="text-xs opacity-50">not yet implemented</span>
		</div>
	{/if}
{/snippet}

