<!--
FILE: src/lib/db1hub/panels/db-connection-tree-row.svelte
USED BY: src/lib/db1hub/panels/P1-Navigator.svelte
PURPOSE: Reusable connection row for live and recent database items in the navigator tree.
TRIGGER: Rendered by P1-Navigator for each connection/recent profile.
FUNCTIONS: statusColor
CRITICAL:
1) Parent owns expand/select state — this component only calls callback props
2) showChevron=false keeps recent rows aligned with live tree rows
3) Hover-only actions must stay quiet by default to avoid toolbar noise
-->
<script lang="ts">
	import type { ConnectionProfile } from '../types/db1hub.types';

	interface Props {
		conn: ConnectionProfile;
		active?: boolean;
		expanded?: boolean;
		showChevron?: boolean;
		showPingAction?: boolean;
		onToggle?: (connectionId: string) => void;
		onSelect?: (connectionId: string) => void;
		onPing?: (connectionId: string) => void;
		onRemove?: (connectionId: string) => void;
		removeLabel?: string;
	}

	let {
		conn,
		active = false,
		expanded = false,
		showChevron = true,
		showPingAction = false,
		onToggle,
		onSelect,
		onPing,
		onRemove,
		removeLabel = 'Remove',
	}: Props = $props();

	// 🔍 SEARCH: "db connection row status color" | "db connection row actions"
	// CRITICAL for next agent:
	// 1) status dot color is visual-only here — source of truth stays in ConnectionProfile.status
	// 2) callbacks receive exact conn.id; do NOT infer ids from DOM state
	// 3) row actions stay callback-driven so parent can reuse this row for live/recent sections
	function statusColor(status: 'connected' | 'disconnected' | 'error') {
		if (status === 'connected') return 'bg-success';
		if (status === 'error') return 'bg-error';
		return 'bg-warning';
	}
</script>

<div class="group/conn flex items-center gap-0.5">
	{#if showChevron}
		<button
			class="btn btn-ghost btn-xs px-1 min-h-0 h-6 opacity-55 hover:opacity-100"
			onclick={() => onToggle?.(conn.id)}
			aria-label={(expanded ? 'Collapse ' : 'Expand ') + conn.label}
			title={expanded ? 'Collapse' : 'Expand'}
		>
			<!-- 🔍 SEARCH: "db1hub chevron" - matches P1 expand-button.svelte: M9 5l7 7-7 7, 12x12, rotate-90 when open -->
			<svg class="w-3 h-3 shrink-0 transition-transform duration-200 {expanded ? 'rotate-90' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
		</button>
	{:else}
		<span class="w-6 shrink-0"></span>
	{/if}

	<button
		class="flex-1 flex items-center gap-2 py-1 px-2 rounded text-left text-sm hover:bg-base-300 transition-colors min-w-0"
		class:bg-base-300={active}
		onclick={() => onSelect?.(conn.id)}
		title={`${conn.host}:${conn.port}/${conn.database}`}
	>
		<span class="w-2 h-2 rounded-full flex-shrink-0 {statusColor(conn.status)}"></span>
		<span class="truncate flex-1">{conn.label}</span>
		<span class="text-xs opacity-40 flex-shrink-0">{conn.driver}</span>
	</button>

	{#if showPingAction && onPing}
		<button
			class="btn btn-ghost btn-xs opacity-0 group-hover/conn:opacity-40 hover:!opacity-90 px-1 transition-opacity"
			onclick={() => onPing(conn.id)}
			title="Ping"
			aria-label={`Ping ${conn.label}`}
		>⟳</button>
	{/if}

	{#if onRemove}
		<button
			class="btn btn-ghost btn-xs opacity-0 group-hover/conn:opacity-40 hover:!opacity-100 px-1 transition-opacity"
			onclick={() => onRemove(conn.id)}
			title={removeLabel}
			aria-label={`${removeLabel} ${conn.label}`}
		>×</button>
	{/if}
</div>
