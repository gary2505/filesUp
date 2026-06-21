<!--
FILE: src/lib/db1hub/migration/MigrationPreview.svelte
PURPOSE: P3 context preview for Migration Studio — shows last dry-run log + visual column mapping.
-->
<script lang="ts">
	// 🔍 SEARCH: MigrationPreview P3 context panel

	type DiffOp = 'added' | 'removed' | 'modified' | 'unchanged';
	interface ColMapping { name: string; op: DiffOp; type: string; note?: string }

	const mockMapping: ColMapping[] = [
		{ name: 'id',           op: 'unchanged', type: 'SERIAL PRIMARY KEY' },
		{ name: 'email',        op: 'unchanged', type: 'TEXT NOT NULL UNIQUE' },
		{ name: 'role',         op: 'added',     type: "TEXT DEFAULT 'viewer'",   note: 'New column' },
		{ name: 'display_name', op: 'added',     type: 'TEXT',                    note: 'Backfill pending' },
		{ name: 'created_at',   op: 'unchanged', type: 'TIMESTAMPTZ' },
		{ name: 'deleted_at',   op: 'removed',   type: 'TIMESTAMPTZ',             note: 'Dropped' },
	];

	const opColors: Record<DiffOp, string> = {
		added:     'text-success',
		removed:   'text-error line-through opacity-50',
		modified:  'text-warning',
		unchanged: 'opacity-40',
	};
	const opIcons: Record<DiffOp, string> = { added: '+', removed: '−', modified: '~', unchanged: ' ' };
</script>

<div class="migration-preview flex flex-col h-full overflow-hidden bg-base-200">
	<div class="px-3 py-1.5 border-b border-base-300 text-xs font-semibold opacity-60 flex-shrink-0">
		Visual Mapping — users
	</div>

	<div class="flex-1 overflow-y-auto p-3">
		<div class="text-xs opacity-40 mb-2">Column diff (current → target)</div>
		<table class="table table-xs w-full">
			<thead>
				<tr>
					<th class="w-4"></th>
					<th>Column</th>
					<th>Type</th>
					<th>Note</th>
				</tr>
			</thead>
			<tbody>
				{#each mockMapping as col}
					<tr class="hover">
						<td class="font-mono font-bold {opColors[col.op].split(' ')[0]}">{opIcons[col.op]}</td>
						<td class="font-mono text-xs {opColors[col.op]}">{col.name}</td>
						<td class="font-mono text-xs opacity-60">{col.type}</td>
						<td class="text-xs opacity-40">{col.note ?? ''}</td>
					</tr>
				{/each}
			</tbody>
		</table>

		<div class="mt-4 text-xs opacity-40">
			<div class="font-semibold mb-1">Last Dry-run</div>
			<pre class="bg-base-300/50 rounded p-2 text-success text-xs whitespace-pre-wrap">→ Parsing SQL...
→ No syntax errors found.
→ Estimated rows affected: 0 (DDL)
→ Dry-run PASSED ✓</pre>
		</div>
	</div>
</div>
