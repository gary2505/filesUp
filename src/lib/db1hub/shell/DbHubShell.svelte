<!--
FILE: src/lib/db1hub/shell/DbHubShell.svelte
PURPOSE: Main DB1Hub shell. Orchestrates P0–P4 layout + TopBar + StatusBar.
         Keyboard shortcuts: Ctrl+1-8 (pack nav), Ctrl+Shift+A (AI), Ctrl+Shift+F (focus mode)
-->
<script lang="ts">
	import TopBar from './TopBar.svelte';
	import StatusBar from './StatusBar.svelte';
	import PanelResizer from './PanelResizer.svelte';
	import P0ActivityBar from '../panels/P0-ActivityBar.svelte';
	import P1Navigator from '../panels/P1-Navigator.svelte';
	import P2Workspace from '../panels/P2-Workspace.svelte';
	import P3Preview from '../panels/P3-Preview.svelte';
	import P4AIPanel from '../panels/P4-AIPanel.svelte';

	import { panelLayout, toggleP1, toggleP3, toggleP4, toggleFocusMode, resizeP1, resizeP3, resizeP4 } from '../stores/panel-layout.store';
	import { activeRole, setRole } from '../stores/role.store';
	import { connections, activeConnection, activeLatencyMs } from '../stores/connection.store';
	import { loadConnections, startAutoPing, stopAutoPing } from '../connection-hub/connection-hub.service';
	import { get } from 'svelte/store';
	import { queryRunning } from '../stores/query-lab.store';
	import { newTab } from '../stores/query-tabs.store';
	import { db1hubSettings } from '../stores/settings.store';
	import { openCommandPalette, cmdOpen } from '../stores/command-palette.store';
	import ShortcutHelp from './ShortcutHelp.svelte';
	import CommandPalette from './CommandPalette.svelte';
	import { onMount } from 'svelte';
	import type { PackId, Role } from '../types/db1hub.types';
	import { initPromptSync } from '../ai/prompt-sync.service';
	import { initKeywords } from '../types/db-reserved-keywords';

	// Load persisted connections on mount; start auto-ping health check
	onMount(() => {
		// 🔍 SEARCH: "loadConnections guard" — only reset/load from localStorage if no live connections exist
		// CRITICAL for next agent: loadConnections() resets status → 'disconnected' for every connection.
		// If called on remount (e.g. tab switch when AppLayout still uses {#if}), it nukes live sessions
		// and forces a full 15s MSSQL TCP reconnect. Guard: skip if store already populated.
		if (get(connections).length === 0) {
			loadConnections();
		}
		startAutoPing(30_000);
		// 🔍 SEARCH: "initPromptSync startup" — load AI prompts (remote → cache → bundled)
		initPromptSync();
		// 🔍 SEARCH: "initKeywords startup" — load reserved keyword lists for identifier quoting
		initKeywords();
		// CRITICAL for next agent: listen for show-shortcuts event from CommandPalette
		const handler = () => { showShortcutHelp = true; };
		window.addEventListener('db1hub:show-shortcuts', handler);
		return () => {
			stopAutoPing();
			window.removeEventListener('db1hub:show-shortcuts', handler);
		};
	});

	// 🔍 SEARCH: DbHubShell active pack state
	let activePack: PackId = $state('dashboard');
	// 🔍 SEARCH: shortcut help overlay state
	let showShortcutHelp = $state(false);

	// Derived from stores
	let layout     = $derived($panelLayout);
	let role       = $derived($activeRole);
	let connection = $derived($activeConnection);
	let latencyMs  = $derived($activeLatencyMs);
	let compact    = $derived($db1hubSettings.compactMode);

	// 🔍 SEARCH: screen-size breakpoints auto-collapse P3
	// CRITICAL for next agent: only collapse if currently open, never force-open on resize-up
	// P1 is always visible — do NOT auto-collapse it
	let windowWidth = $state(typeof window !== 'undefined' ? window.innerWidth : 1920);

	$effect(() => {
		if (windowWidth <= 1280 && layout.p3Open) toggleP3();
	});

	function handleResize() {
		windowWidth = window.innerWidth;
	}

	function handlePackChange(pack: PackId) {
		activePack = pack;
	}

	function handleRoleChange(r: Role) {
		setRole(r);
	}

	// Keyboard shortcuts
	function handleKeydown(e: KeyboardEvent) {
		if (e.ctrlKey && !e.shiftKey && e.key === 't') {
			// 🔍 SEARCH: Ctrl+T new query tab
			// CRITICAL for next agent: keep in sync with §14 keyboard shortcut map
			e.preventDefault();
			newTab();
			activePack = 'query-lab';
			return;
		}
		if (e.ctrlKey && !e.shiftKey && e.key === 'k') {
			e.preventDefault();
			openCommandPalette(handlePackChange, () => cmdOpen.set(false));
			return;
		}
		// CRITICAL for next agent: keep keyboard shortcuts in sync with P0 pack list order
		if (e.ctrlKey && !e.shiftKey) {
			const packMap: Record<string, PackId> = {
				'1': 'dashboard', '2': 'query-lab', '3': 'schema',
				'4': 'infra-monitor', '5': 'migration', '6': 'cluster',
				'7': 'ai-panel', '8': 'settings',
			};
			if (packMap[e.key]) {
				e.preventDefault();
				activePack = packMap[e.key];
			}
		}
		if (e.ctrlKey && e.shiftKey && e.key === 'A') {
			e.preventDefault();
			toggleP4();
		}
		if (e.ctrlKey && e.shiftKey && e.key === 'F') {
			e.preventDefault();
			toggleFocusMode();
		}
		if (e.ctrlKey && e.key === '/') {
			e.preventDefault();
			showShortcutHelp = !showShortcutHelp;
		}
		if (e.key === 'Escape' && showShortcutHelp) {
			showShortcutHelp = false;
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} onresize={handleResize} />

<div class="dbhub-shell flex flex-col h-full overflow-hidden bg-base-100{compact ? ' dbhub-compact' : ''}">

	<!-- Top Bar -->
	{#if !layout.focusMode}
		<TopBar {role} {connection} onRoleChange={handleRoleChange} />
	{/if}

	<!-- Main Panel Area -->
	<div class="dbhub-main flex flex-1 overflow-hidden min-h-0">

		<!-- P0: Activity Bar (always visible) -->
		{#if !layout.focusMode}
			<P0ActivityBar {activePack} onPackChange={handlePackChange} />
		{/if}

		<!-- P1: Navigator (always visible) -->
		{#if !layout.focusMode}
			<P1Navigator {activePack} width={layout.p1Width} />
			<PanelResizer direction="vertical" onResize={resizeP1} onDoubleClick={toggleP1} />
		{/if}

		<!-- P2: Primary Workspace (always fills remaining space) -->
		<P2Workspace {activePack} activeRole={role} />

		<!-- P3: Preview Panel (collapsible, vertical split) -->
		{#if layout.p3Open && !layout.focusMode}
			<PanelResizer direction="vertical" onResize={(d) => resizeP3(-d)} onDoubleClick={toggleP3} />
			<P3Preview
				{activePack}
				orientation={layout.p3Orientation}
				width={layout.p3Width}
			/>
		{/if}

		<!-- P4: AI Panel (collapsed by default) -->
		{#if !layout.focusMode}
			{#if layout.p4Open}
				<PanelResizer direction="vertical" onResize={(d) => resizeP4(-d)} />
			{/if}
			<P4AIPanel open={layout.p4Open} onToggle={toggleP4} width={layout.p4Width} />
		{/if}

	</div>

	<!-- Status Bar -->
	{#if !layout.focusMode}
		<StatusBar {connection} {latencyMs} queryRunning={$queryRunning} />
	{/if}

	<!-- Focus mode indicator -->
	{#if layout.focusMode}
		<div class="fixed bottom-2 right-2 text-xs bg-base-300 px-2 py-1 rounded opacity-50">
			Focus Mode — Ctrl+Shift+F to restore
		</div>
	{/if}

	<!-- Keyboard shortcut help overlay -->
	{#if showShortcutHelp}
		<ShortcutHelp onClose={() => (showShortcutHelp = false)} />
	{/if}

	<!-- Command Palette (Ctrl+K) -->
	<CommandPalette />

</div>

<style>
/* 🔍 SEARCH: compact mode CSS rules — dbhub-compact reduces density */
:global(.dbhub-compact .dbhub-p1),
:global(.dbhub-compact .dbhub-p3),
:global(.dbhub-compact .dbhub-p4) {
	font-size: 0.75rem;
}

:global(.dbhub-compact .btn) {
	padding-top: 0.125rem;
	padding-bottom: 0.125rem;
	min-height: 1.5rem;
	height: 1.5rem;
}

:global(.dbhub-compact .px-3) { padding-left: 0.375rem; padding-right: 0.375rem; }
:global(.dbhub-compact .py-2) { padding-top: 0.25rem; padding-bottom: 0.25rem; }
:global(.dbhub-compact .py-1\.5) { padding-top: 0.125rem; padding-bottom: 0.125rem; }
:global(.dbhub-compact .p-2) { padding: 0.25rem; }
:global(.dbhub-compact .p-3) { padding: 0.5rem; }
:global(.dbhub-compact .gap-2) { gap: 0.25rem; }
:global(.dbhub-compact .gap-3) { gap: 0.375rem; }
:global(.dbhub-compact .text-sm) { font-size: 0.7rem; line-height: 1rem; }
:global(.dbhub-compact .text-xs) { font-size: 0.65rem; line-height: 0.9rem; }

/* Compact table rows */
:global(.dbhub-compact tr td),
:global(.dbhub-compact tr th) {
	padding-top: 0.125rem;
	padding-bottom: 0.125rem;
}
</style>
