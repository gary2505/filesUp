<!--
FILE: src/lib/db1hub/migration/MigrationStudio.svelte
PURPOSE: Migration Studio — plan, dry-run, execute, and track schema/data migrations.
         Phase 3 skeleton: mock data, real interactivity.
-->
<script lang="ts">
	import { createDebugLogger } from '../system/logger';

	const log = createDebugLogger('MigrationStudio');

	// 🔍 SEARCH: MigrationStudio tab state
	type Tab = 'migrations' | 'new' | 'history';
	type MigStatus = 'pending' | 'applied' | 'failed' | 'rolled_back' | 'running';
	type MigType = 'DDL' | 'DML' | 'Data' | 'Index';

	interface Migration {
		id: string;
		name: string;
		type: MigType;
		status: MigStatus;
		appliedAt?: string;
		author: string;
		sql: string;
	}

	let activeTab: Tab = $state('migrations');
	let selectedId: string | null = $state(null);
	let dryRunLog: string[] = $state([]);
	let running: boolean = $state(false);

	// 🔍 SEARCH: MigrationStudio mock data
	const migrations: Migration[] = [
		{
			id: 'm001',
			name: '001_create_users_table',
			type: 'DDL',
			status: 'applied',
			appliedAt: '2026-04-10 09:12',
			author: 'admin',
			sql: `CREATE TABLE users (\n  id SERIAL PRIMARY KEY,\n  email TEXT NOT NULL UNIQUE,\n  created_at TIMESTAMPTZ DEFAULT now()\n);`
		},
		{
			id: 'm002',
			name: '002_add_role_column',
			type: 'DDL',
			status: 'applied',
			appliedAt: '2026-04-12 14:30',
			author: 'dev1',
			sql: `ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'viewer';`
		},
		{
			id: 'm003',
			name: '003_create_sessions_index',
			type: 'Index',
			status: 'applied',
			appliedAt: '2026-04-15 11:05',
			author: 'dev1',
			sql: `CREATE INDEX CONCURRENTLY idx_sessions_user_id ON sessions(user_id);`
		},
		{
			id: 'm004',
			name: '004_backfill_display_names',
			type: 'Data',
			status: 'failed',
			author: 'admin',
			sql: `UPDATE users SET display_name = CONCAT(first_name, ' ', last_name) WHERE display_name IS NULL;`
		},
		{
			id: 'm005',
			name: '005_create_audit_log',
			type: 'DDL',
			status: 'pending',
			author: 'dev2',
			sql: `CREATE TABLE audit_log (\n  id BIGSERIAL PRIMARY KEY,\n  user_id INT REFERENCES users(id),\n  action TEXT NOT NULL,\n  ts TIMESTAMPTZ DEFAULT now()\n);`
		},
	];

	let selected = $derived(migrations.find((m) => m.id === selectedId) ?? null);

	// 🔍 SEARCH: MigrationStudio new migration form
	let newName: string = $state('');
	let newType: MigType = $state('DDL');
	let newSQL: string = $state('');

	const statusColors: Record<MigStatus, string> = {
		pending:     'badge-warning',
		applied:     'badge-success',
		failed:      'badge-error',
		rolled_back: 'badge-neutral',
		running:     'badge-info',
	};

	async function runDryRun(m: Migration) {
		if (running) return;
		running = true;
		dryRunLog = [];
		log.info('ops', 'dry-run-start', 'starting', { extra: m.id });
		dryRunLog = [`[${new Date().toISOString()}] Dry-run: ${m.name}`];
		await new Promise<void>((r) => setTimeout(r, 300));
		dryRunLog = [...dryRunLog, `  → Parsing SQL...`, `  → No syntax errors found.`, `  → Estimated rows affected: 0 (DDL)`, `  → Dry-run PASSED ✓`];
		running = false;
	}

	// CRITICAL for next agent: replace applyMigration with safeInvoke('db1_migration_apply', { id }) when Tauri backend ready
	async function applyMigration(m: Migration) {
		if (running || m.status === 'applied') return;
		running = true;
		log.info('ops', 'apply-start', 'applying', { extra: m.id });
		await new Promise<void>((r) => setTimeout(r, 600));
		running = false;
		log.info('ops', 'apply-done', 'done', { extra: m.id });
	}
</script>

<div class="migration-studio flex flex-col h-full overflow-hidden">

	<!-- Header -->
	<div class="flex items-center gap-2 px-4 py-2 border-b border-base-300 bg-base-200 flex-shrink-0">
		<span class="text-sm font-semibold opacity-70">Migration Studio</span>
		<span class="badge badge-outline badge-xs ml-1">Phase 3</span>
		<div class="flex-1"></div>
		<!-- Tabs -->
		<div class="tabs tabs-boxed tabs-xs bg-transparent gap-1">
			{#each (['migrations', 'new', 'history'] as Tab[]) as t}
				<button
					class="tab tab-sm {activeTab === t ? 'tab-active' : ''}"
					onclick={() => (activeTab = t)}
				>{t === 'migrations' ? 'Migrations' : t === 'new' ? '+ New' : 'History'}</button>
			{/each}
		</div>
	</div>

	<!-- Body -->
	{#if activeTab === 'migrations'}
		<div class="flex flex-1 overflow-hidden">

			<!-- Left: migration list -->
			<div class="flex flex-col w-64 border-r border-base-300 overflow-y-auto flex-shrink-0">
				{#each migrations as m}
					<button
						class="flex flex-col items-start gap-0.5 px-3 py-2 border-b border-base-300/50 text-left hover:bg-base-200 transition-colors
							{selectedId === m.id ? 'bg-base-200 border-l-2 border-l-primary' : ''}"
						onclick={() => (selectedId = m.id)}
					>
						<div class="flex items-center gap-1.5 w-full">
							<span class="badge badge-outline badge-xs">{m.type}</span>
							<span class="flex-1 text-xs font-mono truncate">{m.name}</span>
						</div>
						<div class="flex items-center gap-2 mt-0.5">
							<span class="badge badge-xs {statusColors[m.status]}">{m.status}</span>
							{#if m.appliedAt}
								<span class="text-xs opacity-40">{m.appliedAt}</span>
							{/if}
						</div>
					</button>
				{/each}
			</div>

			<!-- Right: detail -->
			<div class="flex-1 flex flex-col overflow-hidden">
				{#if selected}
					<!-- Migration detail header -->
					<div class="flex items-center gap-2 px-4 py-2 border-b border-base-300 bg-base-100 flex-shrink-0">
						<span class="font-mono text-sm font-semibold">{selected.name}</span>
						<span class="badge badge-xs {statusColors[selected.status]}">{selected.status}</span>
						<span class="text-xs opacity-40">by {selected.author}</span>
						<div class="flex-1"></div>
						<button
							class="btn btn-ghost btn-xs"
							onclick={() => runDryRun(selected!)}
							disabled={running}
						>Dry Run</button>
						<button
							class="btn btn-primary btn-xs"
							onclick={() => applyMigration(selected!)}
							disabled={running || selected.status === 'applied'}
						>
							{#if running}
								<span class="loading loading-spinner loading-xs"></span>
							{:else}
								Apply
							{/if}
						</button>
					</div>

					<!-- SQL preview -->
					<div class="flex-1 overflow-auto p-4">
						<pre class="text-xs font-mono bg-base-200 rounded p-3 overflow-auto whitespace-pre-wrap">{selected.sql}</pre>

						<!-- Dry run log -->
						{#if dryRunLog.length > 0}
							<div class="mt-3">
								<div class="text-xs font-semibold opacity-60 mb-1">Dry Run Output</div>
								<pre class="text-xs font-mono bg-base-300/50 rounded p-3 overflow-auto whitespace-pre-wrap text-success">{dryRunLog.join('\n')}</pre>
							</div>
						{/if}
					</div>
				{:else}
					<div class="flex-1 flex items-center justify-center text-base-content/30 text-sm">
						Select a migration to inspect
					</div>
				{/if}
			</div>
		</div>

	{:else if activeTab === 'new'}
		<div class="flex-1 overflow-y-auto p-5">
			<div class="max-w-lg flex flex-col gap-4">
				<div class="text-sm font-semibold opacity-70">New Migration</div>

				<label class="form-control w-full">
					<span class="label-text text-xs mb-1">Name</span>
					<input
						type="text"
						class="input input-sm input-bordered w-full font-mono"
						placeholder="e.g. 006_add_payments_table"
						bind:value={newName}
					/>
				</label>

				<label class="form-control w-full">
					<span class="label-text text-xs mb-1">Type</span>
					<select class="select select-sm select-bordered" bind:value={newType}>
						{#each (['DDL', 'DML', 'Data', 'Index'] as MigType[]) as t}
							<option value={t}>{t}</option>
						{/each}
					</select>
				</label>

				<label class="form-control w-full">
					<span class="label-text text-xs mb-1">SQL</span>
					<textarea
						class="textarea textarea-bordered textarea-sm font-mono text-xs h-40 resize-y"
						placeholder="-- Enter migration SQL here"
						bind:value={newSQL}
					></textarea>
				</label>

				<button
					class="btn btn-primary btn-sm self-start"
					disabled={!newName.trim() || !newSQL.trim()}
					onclick={() => { newName = ''; newSQL = ''; activeTab = 'migrations'; }}
				>Save Migration</button>
			</div>
		</div>

	{:else if activeTab === 'history'}
		<div class="flex-1 overflow-y-auto p-4">
			<div class="text-xs font-semibold opacity-50 mb-3">Applied Migrations</div>
			<table class="table table-xs w-full">
				<thead>
					<tr>
						<th>Name</th>
						<th>Type</th>
						<th>Status</th>
						<th>Applied</th>
						<th>Author</th>
					</tr>
				</thead>
				<tbody>
					{#each migrations.filter((m) => m.status !== 'pending') as m}
						<tr class="hover">
							<td class="font-mono text-xs">{m.name}</td>
							<td><span class="badge badge-outline badge-xs">{m.type}</span></td>
							<td><span class="badge badge-xs {statusColors[m.status]}">{m.status}</span></td>
							<td class="opacity-50">{m.appliedAt ?? '—'}</td>
							<td class="opacity-50">{m.author}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

</div>
