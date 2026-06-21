<!--
FILE: src/lib/db1hub/panels/P3-Preview.svelte
PURPOSE: Context-aware preview panel. Auto-binds to P2 active content.
         Supports vertical (side) and horizontal (bottom) split.
-->
<script lang="ts">
	// 🔍 SEARCH: P3 context binding rules — content follows P2 active pack
	import type { PackId, SplitOrientation } from '../types/db1hub.types';
	import ResultGrid from '../query-lab/ResultGrid.svelte';
	import ExplainPlan from '../query-lab/ExplainPlan.svelte';
	import SchemaDiff from '../schema/SchemaDiff.svelte';
	import MigrationPreview from '../migration/MigrationPreview.svelte';
	import ClusterPreview from '../cluster/ClusterPreview.svelte';
	import InfraLogTail from '../infra/InfraLogTail.svelte';
	import AlertEngine from '../infra/AlertEngine.svelte';
	import { panelLayout, pinP3, toggleP3 } from '../stores/panel-layout.store';

	interface Props {
		activePack?: PackId;
		orientation?: SplitOrientation;
		width?: number;
	}

	let { activePack = 'dashboard', orientation = 'vertical', width = 300 }: Props = $props();

	// 🔍 SEARCH: P3 pin-to-pack override
	// CRITICAL for next agent: pinnedPack overrides activePack for P3 content
	let pinnedPack = $derived($panelLayout.p3PinnedPack);
	let displayPack = $derived(pinnedPack ?? activePack);
	let isPinned = $derived(pinnedPack !== null);

	function togglePin() {
		pinP3(isPinned ? null : activePack);
	}

	// 🔍 SEARCH: P3 context binding rules — content follows P2 active pack
	const contextLabel: Record<string, string> = {
		'query-lab':    'Result Grid / Explain Plan',
		'schema':       'Schema Diff / Dependencies',
		'migration':    'Visual Mapping / Dry-run',
		'cluster':      'Node Detail / Replication Lag',
		'infra-monitor':'Live Log Tail / Alert Detail',
		'dashboard':    'Details',
	};

	// 🔍 SEARCH: P3 query-lab tab switcher
	type QueryTab = 'results' | 'explain';
	let queryTab: QueryTab = $state('results');

	// 🔍 SEARCH: P3 infra-monitor tab switcher
	type InfraTab = 'logs' | 'alerts';
	let infraTab: InfraTab = $state('logs');
</script>

<aside
	class="dbhub-p3 flex flex-col h-full bg-base-200 border-l border-base-300 overflow-hidden"
	style="{orientation === 'vertical' ? `width:${width}px; min-width:${width}px;` : 'height:200px; width:100%;'}"
>
	<div class="flex items-center justify-between px-3 py-1 border-b border-base-300 text-xs font-semibold opacity-60">
		<span>{contextLabel[displayPack] ?? 'Preview'}</span>
		<div class="flex items-center gap-1">
			<!-- Pin toggle -->
			<button
				class="btn btn-ghost btn-xs px-1 {isPinned ? 'text-warning' : 'opacity-40 hover:opacity-80'}"
				onclick={togglePin}
				title={isPinned ? `Unpin (pinned to ${pinnedPack})` : `Pin to ${activePack}`}
				aria-label="Pin P3 to current pack"
			>📌</button>
			{#if displayPack === 'query-lab'}
				<div class="tabs tabs-boxed tabs-xs bg-transparent gap-0.5">
					<button class="tab tab-xs {queryTab === 'results' ? 'tab-active' : ''}" onclick={() => (queryTab = 'results')}>Results</button>
					<button class="tab tab-xs {queryTab === 'explain' ? 'tab-active' : ''}" onclick={() => (queryTab = 'explain')}>Explain</button>
				</div>
			{/if}
			{#if displayPack === 'infra-monitor'}
				<div class="tabs tabs-boxed tabs-xs bg-transparent gap-0.5">
					<button class="tab tab-xs {infraTab === 'logs' ? 'tab-active' : ''}" onclick={() => (infraTab = 'logs')}>Logs</button>
					<button class="tab tab-xs {infraTab === 'alerts' ? 'tab-active' : ''}" onclick={() => (infraTab = 'alerts')}>Alerts</button>
				</div>
			{/if}
			<!-- Close P3 panel -->
			<button
				class="btn btn-ghost btn-xs px-1 opacity-50 hover:opacity-100"
				onclick={toggleP3}
				title="Close preview panel"
				aria-label="Close preview panel"
			>
				<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
			</button>
		</div>
	</div>
	<div class="flex-1 overflow-hidden">
		{#if displayPack === 'query-lab'}
			{#if queryTab === 'results'}
				<ResultGrid />
			{:else}
				<ExplainPlan />
			{/if}
		{:else if displayPack === 'schema'}
			<SchemaDiff />
		{:else if displayPack === 'migration'}
			<MigrationPreview />
		{:else if displayPack === 'cluster'}
			<ClusterPreview />
		{:else if displayPack === 'infra-monitor'}
			{#if infraTab === 'logs'}
				<InfraLogTail />
			{:else}
				<AlertEngine />
			{/if}
		{:else}
			<div class="flex h-full items-center justify-center text-base-content/30 text-xs">
				Preview binds to {displayPack}
			</div>
		{/if}
	</div>
</aside>
