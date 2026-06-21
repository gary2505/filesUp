<!--
FILE: src/lib/db1hub/workspace/WorkspaceTriggersPanel.svelte
PURPOSE: P2 tab — Triggers view for a table. Shows trigger metadata from db_schema.
-->
<script lang="ts">
	// 🔍 SEARCH: "workspace triggers panel"
	import { safeInvoke } from '../system/ipc';
	import type { BackendSchemaTrigger, BackendSchemaObject, BackendSchemaColumn } from '../types/db1hub.types';
	import CreateTriggerPanel from './CreateTriggerPanel.svelte';
	import { onMount } from 'svelte';

	interface Props { dbId: string; objectName: string; }
	let { dbId, objectName }: Props = $props();

	let triggers   = $state<BackendSchemaTrigger[]>([]);
	let columns    = $state<BackendSchemaColumn[]>([]);
	let loading    = $state(false);
	let error      = $state<string | null>(null);
	let showCreate = $state(false);
	let deleting   = $state<string | null>(null);

	// 🔍 SEARCH: "create-trigger event listener" — db-tree dispatches this when user clicks Create Trigger…
	onMount(() => {
		const handler = (e: Event) => {
			const { dbId: evDb, tableName: evTable } = (e as CustomEvent<{ dbId: string; tableName: string }>).detail;
			if (evDb === dbId && evTable === objectName) showCreate = true;
		};
		window.addEventListener('db1hub:create-trigger', handler);
		return () => window.removeEventListener('db1hub:create-trigger', handler);
	});

	$effect(() => {
		const id = dbId;
		const name = objectName;
		if (!id || !name) return;
		void load(id, name);
	});

	// 🔍 SEARCH: "delete trigger" — DROP TRIGGER then reload
	async function deleteTrigger(trName: string) {
		deleting = trName;
		const SAFE_ID = /^[A-Za-z_][A-Za-z0-9_]*$/;
		const qs = (s: string) => SAFE_ID.test(s) ? s : `"${s.replace(/"/g, '""')}"`;
		await safeInvoke('db_query', { connectionId: dbId, sql: `DROP TRIGGER ${qs(trName)};` }, () => null);
		deleting = null;
		void load(dbId, objectName);
	}

	async function load(id: string, name: string) {
		loading = true;
		error = null;
		const schema = await safeInvoke<BackendSchemaObject[] | null>(
			'db_schema', { connectionId: id }, () => null
		);
		if (schema) {
			const obj = schema.find((o) => o.name === name);
			triggers = obj?.triggers ?? [];
			columns  = obj?.columns  ?? [];
			if (!obj) error = `Table "${name}" not found in schema.`;
		} else {
			error = 'Failed to load schema.';
		}
		loading = false;
	}
</script>

<div class="flex flex-col h-full overflow-hidden bg-base-100">
	<div class="flex items-center gap-2 px-3 py-1.5 border-b border-base-300 shrink-0 bg-base-200">
		<svg class="w-3.5 h-3.5 opacity-50 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/>
		</svg>
		<span class="text-sm font-medium">{objectName}</span>
		<span class="text-xs opacity-40">Triggers</span>
		<span class="ml-auto badge badge-ghost badge-xs">{triggers.length}</span>
		<button class="btn btn-ghost btn-xs" onclick={() => void load(dbId, objectName)} disabled={loading} title="Refresh" aria-label="Refresh triggers">⟳</button>
	</div>

	{#if loading}
		<div class="flex items-center gap-2 p-4 text-xs opacity-50">
			<span class="loading loading-spinner loading-xs"></span><span>Loading…</span>
		</div>
	{:else if error}
		<p class="p-4 text-xs text-error">{error}</p>
	{:else}
		<div class="flex-1 overflow-auto">
			<table class="table table-xs w-full">
				<thead class="bg-base-200 sticky top-0 z-10">
					<tr>
						<th class="w-7 text-center">#</th>
						<th>Name</th>
						<th class="w-20">Timing</th>
						<th class="w-20">Event</th>
						<th class="w-8"></th>
					</tr>
				</thead>
				<tbody>
					{#each triggers as tr, i (tr.name)}
						<tr class="hover:bg-base-200 group/trgrow">
							<td class="text-center opacity-40 select-none">{i + 1}</td>
							<td class="font-mono text-xs">{tr.name}</td>
							<td class="text-xs">{tr.timing}</td>
							<td class="text-xs">{tr.event}</td>
							<td class="text-center py-1 px-1">
								<button
									class="btn btn-ghost btn-xs px-1 opacity-0 group-hover/trgrow:opacity-50 hover:opacity-100 hover:text-error transition-opacity"
									class:loading={deleting === tr.name}
									onclick={() => deleteTrigger(tr.name)}
									title="Drop trigger"
									aria-label="Drop trigger {tr.name}"
									disabled={deleting !== null}
								>✕</button>
							</td>
						</tr>
					{/each}
					<!-- 🔍 SEARCH: "add trigger row" — + row mirrors CreateTablePanel pattern -->
					<tr
						class="text-xs cursor-pointer hover:bg-base-200 opacity-30 hover:opacity-80"
						onclick={() => (showCreate = true)}
						role="button"
					>
						<td class="text-center select-none font-bold text-base text-primary" title="Add trigger">+</td>
						<td colspan="4" class="text-xs italic opacity-50 pl-1">Add trigger</td>
					</tr>
				</tbody>
			</table>
		</div>
	{/if}
</div>

{#if showCreate}
	<CreateTriggerPanel
		{dbId}
		tableName={objectName}
		columns={columns.map((c) => c.name)}
		onClose={() => (showCreate = false)}
		onCreated={() => { showCreate = false; void load(dbId, objectName); }}
	/>
{/if}
