<!--
FILE: src/lib/db1hub/schema/SchemaDiff.svelte
PURPOSE: P3 context panel for schema pack — compare current schema against a saved snapshot.
         Phase 3 skeleton: mock diff data, real interactivity.
-->
<script lang="ts">
	import { createDebugLogger } from '../system/logger';

	const log = createDebugLogger('SchemaDiff');

	// 🔍 SEARCH: SchemaDiff diff types
	type DiffOp = 'added' | 'removed' | 'modified';

	interface DiffItem {
		op: DiffOp;
		object: string;
		type: 'table' | 'column' | 'index' | 'constraint' | 'view';
		detail: string;
	}

	// 🔍 SEARCH: SchemaDiff mock snapshots + diff
	const snapshots = ['Current (live)', 'Snapshot 2026-04-10', 'Snapshot 2026-04-01', 'Baseline v1.0'];

	let baseSnapshot: string = $state('Snapshot 2026-04-10');
	let filter: DiffOp | 'all' = $state('all');

	const mockDiff: DiffItem[] = [
		{ op: 'added',    object: 'audit_log',        type: 'table',      detail: 'New table with 4 columns' },
		{ op: 'added',    object: 'users.display_name', type: 'column',    detail: 'TEXT NULL' },
		{ op: 'added',    object: 'idx_sessions_user_id', type: 'index',   detail: 'BTREE ON sessions(user_id)' },
		{ op: 'modified', object: 'users.role',        type: 'column',     detail: 'DEFAULT changed: NULL → \'viewer\'' },
		{ op: 'modified', object: 'sessions',          type: 'table',      detail: '2 columns added, 0 removed' },
		{ op: 'removed',  object: 'user_temp',         type: 'table',      detail: 'Dropped — was temporary staging table' },
		{ op: 'removed',  object: 'old_users_view',    type: 'view',       detail: 'Dropped view' },
	];

	let filtered = $derived(
		filter === 'all' ? mockDiff : mockDiff.filter((d) => d.op === filter)
	);

	const opColors: Record<DiffOp, string> = {
		added:    'text-success',
		removed:  'text-error',
		modified: 'text-warning',
	};

	const opIcons: Record<DiffOp, string> = {
		added:    '+',
		removed:  '−',
		modified: '~',
	};

	const typeIcon: Record<DiffItem['type'], string> = {
		table:      '⬡',
		column:     '▸',
		index:      'Ⅱ',
		constraint: '⚑',
		view:       '◈',
	};
</script>

<div class="schema-diff flex flex-col h-full overflow-hidden bg-base-200">

	<!-- Header -->
	<div class="flex items-center gap-2 px-3 py-1.5 border-b border-base-300 flex-shrink-0">
		<span class="text-xs font-semibold opacity-60">Schema Diff</span>
		<div class="flex-1"></div>
		<!-- Snapshot selector -->
		<select
			class="select select-xs select-bordered text-xs max-w-40"
			bind:value={baseSnapshot}
			onchange={() => log.info('ops', 'snapshot-change', 'changed')}
		>
			{#each snapshots.filter((s) => s !== 'Current (live)') as s}
				<option value={s}>{s}</option>
			{/each}
		</select>
	</div>

	<!-- Filter tabs -->
	<div class="flex items-center gap-1 px-2 py-1 border-b border-base-300 flex-shrink-0 bg-base-200">
		{#each (['all', 'added', 'modified', 'removed'] as (DiffOp | 'all')[]) as f}
			<button
				class="btn btn-xs {filter === f ? 'btn-neutral' : 'btn-ghost'}"
				onclick={() => (filter = f)}
			>
				{#if f === 'all'}
					All ({mockDiff.length})
				{:else if f === 'added'}
					<span class="text-success">+{mockDiff.filter((d) => d.op === 'added').length}</span>
				{:else if f === 'removed'}
					<span class="text-error">−{mockDiff.filter((d) => d.op === 'removed').length}</span>
				{:else}
					<span class="text-warning">~{mockDiff.filter((d) => d.op === 'modified').length}</span>
				{/if}
			</button>
		{/each}
		<div class="flex-1"></div>
		<span class="text-xs opacity-40">vs {baseSnapshot}</span>
	</div>

	<!-- Diff list -->
	<div class="flex-1 overflow-y-auto">
		{#if filtered.length === 0}
			<div class="flex h-full items-center justify-center text-xs opacity-30">No changes</div>
		{:else}
			{#each filtered as item}
				<div class="flex items-start gap-2 px-3 py-2 border-b border-base-300/50 hover:bg-base-300/30 transition-colors">
					<span class="font-mono text-sm font-bold w-4 flex-shrink-0 {opColors[item.op]}">{opIcons[item.op]}</span>
					<span class="opacity-40 text-xs w-3 flex-shrink-0">{typeIcon[item.type]}</span>
					<div class="flex flex-col gap-0.5 min-w-0">
						<span class="font-mono text-xs font-semibold truncate">{item.object}</span>
						<span class="text-xs opacity-50">{item.detail}</span>
					</div>
				</div>
			{/each}
		{/if}
	</div>

</div>
