<!--
FILE: src/lib/db1hub/panels/P1-Navigator.svelte
PURPOSE: Navigator panel — connections tree + pack-specific content. Always visible.
-->
<script lang="ts">
	// 🔍 SEARCH: P1 Navigator connections tree
	import { onMount } from 'svelte';
	import type { ConnectionProfile, PackId } from '../types/db1hub.types';
	import { connections, activeConnection } from '../stores/connection.store';
	import { setActiveConnection, removeConnection, pingConnection, recentProfiles, removeRecentProfile, reconnectRecentProfile, connectionDedupKey, ensureConnectionOpen } from '../connection-hub/connection-hub.service';
	import AddConnectionModal from '../connection-hub/AddConnectionModal.svelte';
	import { openCreateTableTab } from '../stores/workspace.store';
	import { queryHistory, clearHistory } from '../stores/query-lab.store';
	import DbTree from './db-tree.svelte';
	import DbConnectionTreeRow from './db-connection-tree-row.svelte';

	interface Props {
		activePack?: PackId;
		width?: number;
	}

	let { activePack = 'dashboard', width = 220 }: Props = $props();

	let showAddModal = $state(false);
	// 🔍 SEARCH: "db1hub connection tree state" | "expanded connection id"
	// CRITICAL for next agent:
	// 1) expandedConnectionId is the ONLY source of truth for nested schema visibility
	// 2) expanding a connection must preserve the exact conn.id passed by the chevron row
	// 3) schema tree stays nested under the row; do NOT move it back to a separate lower panel block
	let expandedConnectionId: string | null = $state(null);
	// 🔍 SEARCH: "navigator connect icon" | "showAddModal"
	// CRITICAL for next agent:
	// 1) Navigator opens shared main Connect modal only
	// 2) Provider selection (SQLite/Postgres/etc.) happens inside modal

	// 🔍 SEARCH: "navigator tree search" - per-expanded-tree table filter
	// CRITICAL for next agent:
	// 1) search is scoped to the ONE currently expanded tree — reset when expanded id changes
	// 2) pass treeSearch as searchQuery prop to DbTree; empty string = no filter
	let treeSearch = $state('');

	// 🔍 SEARCH: "P1 navigator schema pack" - DbTree handles real schema (A5)
	// CRITICAL for next agent: schema tree rendered by db-tree.svelte; this file only passes props
	let lastSyncedActiveConnectionId: string | null = null;
	let bookmarkReveal = $state<{ connectionId: string; databaseName?: string; stamp: number } | null>(null);

	// 🔍 SEARCH: "db1hub bookmark reveal navigator"
	// CRITICAL for next agent:
	// 1) TopBar bookmark clicks drive P1 through this event so the correct connection expands before/while P2 opens.
	// 2) stamp forces DbTree effects to re-run even when the same DB is revealed twice in a row.
	// 3) Keep ensureConnectionOpen() here so bookmarked targets survive cold/disconnected connections.
	onMount(() => {
		const handler = (event: Event) => {
			const detail = (event as CustomEvent<{ connectionId: string; databaseName?: string }>).detail;
			if (!detail?.connectionId) return;
			const profile = $connections.find((conn) => conn.id === detail.connectionId);
			if (!profile) return;
			setActiveConnection(detail.connectionId);
			expandedConnectionId = detail.connectionId;
			bookmarkReveal = {
				connectionId: detail.connectionId,
				databaseName: detail.databaseName?.trim() || undefined,
				stamp: Date.now()
			};
			void ensureConnectionOpen(profile);
		};

		window.addEventListener('db1hub:bookmark-reveal', handler);
		return () => window.removeEventListener('db1hub:bookmark-reveal', handler);
	});

	$effect(() => {
		// Reset search when the expanded tree changes
		const _id = expandedConnectionId;
		treeSearch = '';
	});

	$effect(() => {
		const id = $activeConnection?.id ?? null;
		if (!id) {
			lastSyncedActiveConnectionId = null;
			return;
		}
		if (id === lastSyncedActiveConnectionId) return;
		lastSyncedActiveConnectionId = id;
		// 🔍 SEARCH: "navigator auto-expand guard"
		// CRITICAL for next agent:
		// 1) Only auto-expand when NOTHING is currently expanded (expandedConnectionId === null)
		// 2) Do NOT force-expand if the user manually collapsed the tree — that would override intent
		// 3) If user has any tree open, they manage expand state via chevron/label clicks themselves
		if (expandedConnectionId === null) {
			expandedConnectionId = id;
		}
	});

	$effect(() => {
		if (!expandedConnectionId) return;
		if ($connections.some((conn) => conn.id === expandedConnectionId)) return;
		expandedConnectionId = null;
	});

	function navigatorConnectionLabelKey(profile: Pick<ConnectionProfile, 'driver' | 'label'>): string {
		return `${profile.driver}::${profile.label.trim().toLowerCase()}`;
	}

	// 🔍 SEARCH: "db1hub navigator recent section" | "db1hub recent navigator"
	// CRITICAL for next agent:
	// 1) recentNavigatorConnections must exclude anything already present in the live connections tree
	// 2) Exclude by id, dedup key (host+port), AND label+driver for ALL live connections.
	// 3) use connectionDedupKey() so modal + navigator recent logic stay consistent.
	// 4) recent section is separate from the live tree and should never render nested schema directly
	let recentNavigatorConnections: ConnectionProfile[] = $derived.by(() => {
		const liveIds = new Set($connections.map((conn) => conn.id));
		const liveKeys = new Set($connections.map((conn) => connectionDedupKey(conn)));
		// 🔍 SEARCH: "recent exclude live labels" - exclude by label+driver across ALL live connections
		// Intent: single openLabelKey only covered the expanded/active conn; now all live conns are checked
		const liveLabelKeys = new Set($connections.map((conn) => navigatorConnectionLabelKey(conn)));
		const seen = new Set<string>();
		const result: ConnectionProfile[] = [];
		for (const profile of [...$recentProfiles].reverse()) {
			const key = connectionDedupKey(profile);
			const labelKey = navigatorConnectionLabelKey(profile);
			if (liveIds.has(profile.id) || liveKeys.has(key) || liveLabelKeys.has(labelKey) || seen.has(key)) continue;
			seen.add(key);
			result.push(profile);
			if (result.length >= 4) break;
		}
		return result;
	});

	function selectConnection(connectionId: string) {
		// 🔍 SEARCH: "navigator select connection" | "label click expand"
		// CRITICAL for next agent:
		// 1) label click must ALSO expand the tree if not already open
		// 2) do NOT collapse on label click — chevron-only action toggles; label always opens
		// 3) ensureConnectionOpen is called so schema load starts even before user manually expands
		setActiveConnection(connectionId);
		if (expandedConnectionId !== connectionId) {
			expandedConnectionId = connectionId;
		}
		const profile = $connections.find((conn) => conn.id === connectionId);
		if (profile) {
			void ensureConnectionOpen(profile);
		}
	}

	function toggleConnection(connectionId: string) {
		expandedConnectionId = expandedConnectionId === connectionId ? null : connectionId;
		if (expandedConnectionId === connectionId) {
			setActiveConnection(connectionId);
			const profile = $connections.find((conn) => conn.id === connectionId);
			if (profile) {
				// 🔍 SEARCH: "navigator expand ensure open" - chevron expand must open backend session before schema load
				// CRITICAL for next agent: expanding a saved row must not trust persisted connected badges; always ensure pool exists
				void ensureConnectionOpen(profile);
			}
		}
	}

	function connectRecent(connectionId: string) {
		const profile = recentNavigatorConnections.find((item) => item.id === connectionId);
		if (!profile) return;
		expandedConnectionId = profile.id;
		void reconnectRecentProfile(profile);
	}
</script>

<aside
	class="dbhub-p1 flex flex-col h-full bg-base-200 border-r border-base-300 overflow-hidden"
	style="width:{width}px; min-width:{width}px;"
>
	<!-- Connections tree (always visible) -->
	<div class="flex-1 overflow-hidden flex flex-col pb-1">
		<div class="flex items-center justify-between px-2 pt-2 pb-1">
			<span class="text-xs font-semibold opacity-50">Databases</span>
			<div class="flex items-center gap-1">
				<!-- New Table button — enabled only when a connection is expanded/active -->
				<button
					class="btn btn-ghost btn-xs"
						onclick={() => { const id = expandedConnectionId ?? $activeConnection?.id ?? null; if (id) openCreateTableTab(id); }}
					disabled={!expandedConnectionId && !$activeConnection}
					title="New Table"
					aria-label="Create new table"
				>
					<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18M12 6v6m-3-3h6"/></svg>
				</button>
				<button
					class="btn btn-ghost btn-xs"
					onclick={() => (showAddModal = true)}
					title="Connect"
					aria-label="Open connect dialog"
				>🗄️+</button>
			</div>
		</div>

		<!-- 🔍 SEARCH: "navigator connections scroll" - flex-1 so tree fills all available height -->
		<div class="flex-1 overflow-y-auto">
		{#each $connections as conn (conn.id)}
			<div class="px-1">
				<DbConnectionTreeRow
					conn={conn}
					active={$activeConnection?.id === conn.id}
					expanded={expandedConnectionId === conn.id}
					showChevron={true}
					showPingAction={true}
					onToggle={toggleConnection}
					onSelect={selectConnection}
					onPing={pingConnection}
					onRemove={removeConnection}
				/>

				{#if expandedConnectionId === conn.id}
					<div class="pl-2 pr-1 pb-1 pt-0.5">
						<!-- 🔍 SEARCH: "navigator tree search input" - inline filter for the expanded connection's schema -->
						<!-- CRITICAL for next agent: input resets via $effect when expandedConnectionId changes -->
						<div class="px-1 pb-1">
							<input
								type="text"
								placeholder="Filter tables…"
								class="input input-xs input-ghost w-full border border-base-300 text-[11px] h-6 px-2 rounded focus:outline-none focus:border-primary/40"
								bind:value={treeSearch}
							/>
						</div>
						<DbTree connectionId={conn.id} connectionLabel={conn.label} connectionDriver={conn.driver} connectionStatus={conn.status} connectionError={conn.lastError ?? null} searchQuery={treeSearch} hideRoot={true} {bookmarkReveal} />
					</div>
				{/if}
			</div>
		{/each}
		</div>

		{#if recentNavigatorConnections.length > 0}
			<div class="mt-1 border-t border-base-300/70 pt-1">
				<div class="px-2 pb-1 text-[10px] font-semibold uppercase opacity-40">Recent</div>
				{#each recentNavigatorConnections as recent (recent.id)}
					<div class="px-1">
						<DbConnectionTreeRow
							conn={recent}
							showChevron={false}
							showPingAction={false}
							onSelect={connectRecent}
							onRemove={removeRecentProfile}
							removeLabel="Remove from recent"
						/>
					</div>
				{/each}
			</div>
		{/if}

		{#if $connections.length === 0 && recentNavigatorConnections.length === 0}
			<p class="px-3 py-1 text-xs opacity-40 italic">Click Connect to add DB</p>
		{/if}
	</div>

	<!-- Pack-specific navigator content — hidden for future use; tree uses 100% height -->
	<!-- {#if activePack === 'query-lab'} ... {/if} -->
</aside>

{#if showAddModal}
	<AddConnectionModal onClose={() => (showAddModal = false)} />
{/if}
