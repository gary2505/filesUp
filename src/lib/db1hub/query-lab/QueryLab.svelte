<!--
FILE: src/lib/db1hub/query-lab/QueryLab.svelte
PURPOSE: Query Lab — SQL editor + run button. Results published to query-lab.store → P3 ResultGrid.
         Ctrl+Enter runs query. Ctrl+Shift+Enter runs selected text only.
-->
<script lang="ts">
	// 🔍 SEARCH: QueryLab editor run button keyboard shortcut
	// CRITICAL for next agent:
	// 1) dbId prop overrides $activeConnection when QueryLab is rendered inside a workspace tab
	// 2) Without dbId prop, falls back to $activeConnection (standalone pack mode)
	// 3) resolvedConnectionId is the single source of truth for runQuery calls
	import { activeConnection, connections } from '../stores/connection.store';
	import { runQuery, queryRunning } from '../stores/query-lab.store';
	import { toggleP3, toggleP4 } from '../stores/panel-layout.store';
	import { panelLayout } from '../stores/panel-layout.store';
	import { sendAIMessage } from '../stores/ai-chat.store';
	import { db1hubSettings } from '../stores/settings.store';
	import { queryTabs, activeTabId, setTabSql, runActiveTab, newTab } from '../stores/query-tabs.store';
	import QueryTabs from './QueryTabs.svelte';
	import { onMount } from 'svelte';

	interface Props {
		dbId?: string;
	}
	let { dbId = '' }: Props = $props();

	// 🔍 SEARCH: per-tab sql binding
	let tabs     = $derived($queryTabs);
	let tabId    = $derived($activeTabId);
	let activeTab = $derived(tabs.find((t) => t.id === tabId));
	let sql      = $derived(activeTab?.sql ?? '');
	let textareaEl: HTMLTextAreaElement | undefined = $state();

	let running = $derived($queryRunning);
	let connection = $derived($activeConnection);
	let p3Open = $derived($panelLayout.p3Open);

	// 🔍 SEARCH: "QueryLab resolved connection" — dbId prop wins over global active connection
	let tabConnection = $derived(
		dbId ? ($connections.find((c) => c.id === dbId) ?? null) : null
	);
	let resolvedConnectionId = $derived(
		(tabConnection?.id ?? connection?.id) ?? null
	);
	let resolvedConnectionLabel = $derived(
		tabConnection?.label ?? connection?.label ?? null
	);

	// 🔍 SEARCH: load query from history event
	// 🔍 SEARCH: load-query event sets active tab sql
	onMount(() => {
		const handler = (e: Event) => {
			const detail = (e as CustomEvent<string>).detail;
			if (detail) { setTabSql($activeTabId, detail); textareaEl?.focus(); }
		};
		window.addEventListener('db1hub:load-query', handler);
		return () => window.removeEventListener('db1hub:load-query', handler);
	});

	async function execute() {
		if (running) return;
		// Auto-open P3 to show result (respects autoOpenP3OnRun setting)
		if (!p3Open && $db1hubSettings.autoOpenP3OnRun) toggleP3();
		// 🔍 SEARCH: "QueryLab execute resolved connection" — use tab-specific dbId if provided
		const sel = textareaEl ? getSelection(textareaEl) : '';
		if (sel) {
			await runQuery(sel, resolvedConnectionId);
		} else {
			await runActiveTab(resolvedConnectionId);
		}
	}

	function getSelection(el: HTMLTextAreaElement): string {
		const { selectionStart, selectionEnd, value } = el;
		if (selectionStart !== selectionEnd) return value.slice(selectionStart, selectionEnd).trim();
		return '';
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.ctrlKey && e.key === 'Enter') {
			e.preventDefault();
			execute();
		}
	}

	// 🔍 SEARCH: QueryLab send SQL to AI
	function sendToAI() {
		const toSend = (textareaEl ? getSelection(textareaEl) : '') || sql;
		if (!toSend.trim()) return;
		if (!$panelLayout.p4Open) toggleP4();
		sendAIMessage(`Explain this SQL:\n\`\`\`sql\n${toSend.trim()}\n\`\`\``);
	}

	// 🔍 SEARCH: "QueryLab no-connection warning" — show inline hint when tab dbId is set but not connected
	let connectionMissing = $derived(!!dbId && !tabConnection);
</script>

<div class="query-lab flex flex-col h-full overflow-hidden">
	<!-- Multi-tab bar -->
	<QueryTabs />

	<!-- Toolbar -->
	<div class="flex items-center gap-2 px-3 py-2 border-b border-base-300 bg-base-200 flex-shrink-0">
		<button
			class="btn btn-primary btn-sm gap-1"
			onclick={execute}
			disabled={running}
			title="Run query (Ctrl+Enter)"
		>
			{#if running}
				<span class="loading loading-spinner loading-xs"></span> Running
			{:else}
				▶ Run
			{/if}
		</button>

		<span class="text-xs opacity-40 ml-1">Ctrl+Enter · select text for partial run</span>

		<div class="flex-1"></div>

		<!-- Send to AI -->
		<button
			class="btn btn-ghost btn-xs gap-1 opacity-60 hover:opacity-100"
			onclick={sendToAI}
			title="Send SQL to AI Agent"
			aria-label="Send to AI"
		>❆ Ask AI</button>

		<!-- Connection indicator -->
		{#if connectionMissing}
			<span class="badge badge-error badge-sm">Connection lost</span>
		{:else if tabConnection}
			<span class="badge badge-success badge-sm gap-1">
				<span class="w-1.5 h-1.5 rounded-full bg-success-content"></span>
				{tabConnection.label}
			</span>
		{:else if connection}
			<span class="badge badge-success badge-sm gap-1">
				<span class="w-1.5 h-1.5 rounded-full bg-success-content"></span>
				{connection.label}
			</span>
		{:else}
			<span class="badge badge-warning badge-sm">No connection</span>
		{/if}
	</div>

	<!-- SQL Editor -->
	<div class="flex-1 overflow-hidden p-2">
		<textarea
			bind:this={textareaEl}
			value={sql}
			oninput={(e) => setTabSql($activeTabId, (e.currentTarget as HTMLTextAreaElement).value)}
			onkeydown={handleKeydown}
			class="w-full h-full resize-none bg-base-100 text-base-content font-mono text-sm p-3 rounded-lg border border-base-300 focus:outline-none focus:border-primary"
			placeholder="-- Write SQL here&#10;SELECT * FROM table LIMIT 10;"
			spellcheck="false"
			autocomplete="off"
			autocapitalize="off"
			aria-label="SQL editor"
		></textarea>
	</div>
</div>
