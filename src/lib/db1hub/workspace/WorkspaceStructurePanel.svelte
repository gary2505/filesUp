<!--
FILE: src/lib/db1hub/workspace/WorkspaceStructurePanel.svelte
PURPOSE: P2 tab — Structure view for a table. Shows column definitions from db_schema.
         Read-only in Phase 1; editable ALTER TABLE in next phase.
-->
<script lang="ts">
	// 🔍 SEARCH: "workspace structure panel"
	import { safeInvoke } from '../system/ipc';
	import type { BackendSchemaColumn, BackendSchemaObject } from '../types/db1hub.types';

	interface Props {
		dbId: string;
		objectName: string;
	}
	let { dbId, objectName }: Props = $props();

	let columns = $state<BackendSchemaColumn[]>([]);
	let loading = $state(false);
	let error = $state<string | null>(null);

	$effect(() => {
		const id = dbId;
		const name = objectName;
		if (!id || !name) return;
		void load(id, name);
	});

	async function load(id: string, name: string) {
		loading = true;
		error = null;
		const schema = await safeInvoke<BackendSchemaObject[] | null>(
			'db_schema', { connectionId: id }, () => null
		);
		if (schema) {
			const obj = schema.find((o) => o.name === name);
			columns = obj?.columns ?? [];
			if (!obj) error = `Table "${name}" not found in schema.`;
		} else {
			error = 'Failed to load schema.';
		}
		loading = false;
	}

	function colTypeClass(col: BackendSchemaColumn): string {
		const t = col.data_type.toUpperCase();
		if (t.includes('INT') || t.includes('REAL') || t.includes('NUMERIC') || t.includes('FLOAT') || t.includes('DOUBLE')) return 'text-warning';
		if (t.includes('TEXT') || t.includes('VARCHAR') || t.includes('CHAR') || t.includes('CLOB')) return 'text-success';
		if (t.includes('BLOB') || t.includes('BINARY')) return 'text-secondary';
		return 'text-base-content/60';
	}
</script>

<div class="flex flex-col h-full overflow-hidden bg-base-100">
	<!-- toolbar -->
	<div class="flex items-center gap-2 px-3 py-1.5 border-b border-base-300 shrink-0 bg-base-200">
		<svg class="w-3.5 h-3.5 opacity-50 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
			<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M12 3v18"/>
		</svg>
		<span class="text-sm font-medium">{objectName}</span>
		<span class="text-xs opacity-40">Structure</span>
		<button class="ml-auto btn btn-ghost btn-xs" onclick={() => void load(dbId, objectName)} disabled={loading} title="Refresh" aria-label="Refresh structure">⟳</button>
	</div>

	{#if loading}
		<div class="flex items-center gap-2 p-4 text-xs opacity-50">
			<span class="loading loading-spinner loading-xs"></span><span>Loading…</span>
		</div>
	{:else if error}
		<p class="p-4 text-xs text-error">{error}</p>
	{:else if columns.length === 0}
		<p class="p-4 text-xs opacity-40 italic">No columns found.</p>
	{:else}
		<div class="flex-1 overflow-auto">
			<table class="table table-xs table-pin-rows w-full text-xs">
				<thead>
					<tr class="bg-base-200">
						<th class="w-8"></th>
						<th>Name</th>
						<th>Type</th>
						<th class="text-center">PK</th>
						<th class="text-center">Nullable</th>
					</tr>
				</thead>
				<tbody>
					{#each columns as col, i (col.name)}
						<tr class="hover">
							<td class="text-center text-xs opacity-30 select-none">{i + 1}</td>
							<td class="font-medium">{col.name}</td>
							<td class="font-mono {colTypeClass(col)}">{col.data_type}</td>
							<td class="text-center">
								{#if col.is_primary}<span class="badge badge-warning badge-xs">PK</span>{/if}
							</td>
							<td class="text-center text-xs opacity-60">{col.nullable ? 'YES' : 'NO'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>
