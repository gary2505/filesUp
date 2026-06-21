<!--
FILE: src/lib/db1hub/import-export/steps/IEStepDirection.svelte
PURPOSE: Step 1 — Direction selector (export/import/transfer/backup/restore)
         Shows only directions supported by the driver capabilities.
-->
<script lang="ts">
	import type { ImportExportState, ImportExportDirection, Db1DriverCapabilities } from '../import-export.types';

	interface Props {
		state: ImportExportState;
		caps: Db1DriverCapabilities;
		patch: (p: Partial<ImportExportState>) => void;
	}
	let { state, caps, patch }: Props = $props();

	const directionMeta = $derived<Record<ImportExportDirection, { label: string; desc: string; icon: string }>>(({
		export:   { label: 'Export data',              icon: '↑', desc: `Export ${caps.objectTermPlural} to a file` },
		import:   { label: 'Import data',              icon: '↓', desc: `Import a file into ${caps.databaseTermSingular}` },
		transfer: { label: 'Transfer to connection',   icon: '⇄', desc: `Copy ${caps.objectTermSingular} to another connection` },
		backup:   { label: 'Backup / export database', icon: '💾', desc: `Full ${caps.databaseTermSingular} backup (native dump)` },
		restore:  { label: 'Restore / import dump',    icon: '♻', desc: `Restore from a native dump file` },
	}));

	function select(d: ImportExportDirection) {
		patch({ direction: d });
	}
</script>

<div class="space-y-3 max-w-lg">
	<p class="text-sm font-medium">What do you want to do?</p>

	<div class="flex flex-col gap-2">
		{#each caps.supportedDirections as dir}
			{@const meta = directionMeta[dir]}
			<button
				type="button"
				class="flex items-center gap-3 px-4 py-3 rounded-lg border text-left transition-colors"
				class:border-primary={state.direction === dir}
				class:bg-primary={state.direction === dir}
				class:text-primary-content={state.direction === dir}
				class:border-base-300={state.direction !== dir}
				class:hover:bg-base-200={state.direction !== dir}
				onclick={() => select(dir)}
			>
				<span class="text-xl w-7 shrink-0 text-center">{meta.icon}</span>
				<div>
					<div class="text-sm font-medium">{meta.label}</div>
					<div class="text-xs opacity-70">{meta.desc}</div>
				</div>
			</button>
		{/each}
	</div>

	<!-- Driver warnings (always visible) -->
	{#if caps.warnings.length > 0}
		<div class="flex flex-col gap-1 mt-2">
			{#each caps.warnings as w}
				<div class="alert alert-warning py-2 text-xs">{w}</div>
			{/each}
		</div>
	{/if}
</div>
