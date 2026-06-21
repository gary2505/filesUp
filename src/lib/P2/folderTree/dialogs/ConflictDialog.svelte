<script module lang="ts">
	export interface ConflictItem {
		src: string;
		default_dest: string;
		exists: boolean;
		suggested_rename?: string;
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';

	type Action = 'replace' | 'skip' | 'keep-both';

	let { open = $bindable(false), conflicts = [], onresolve, oncancel }: {
		open?: boolean; conflicts?: ConflictItem[];
		onresolve?: (detail: { decisions: Array<{ src: string; dest: string; action: Action }> }) => void;
		oncancel?: (detail: {}) => void;
	} = $props();

	// Row state
	let rows = $state<Array<{ src: string; dest: string; action: Action }>>([]); 
	$effect(() => {
		rows = conflicts.map((c) => ({
			src: c.src,
			dest: c.exists && c.suggested_rename ? c.suggested_rename : c.default_dest,
			action: c.exists ? ('keep-both' as Action) : ('replace' as Action)
		}));
	});

	// Apply-to-all helpers
	let applyAll: Action | '' = '';

	function setAll(a: Action) {
		rows = rows.map((r) => ({
			...r,
			action: a,
			dest:
				a === 'keep-both'
					? conflicts.find((c) => c.src === r.src)?.suggested_rename || r.dest
					: r.dest
		}));
	}

	function updateDestination(index: number, newDest: string) {
		rows[index] = { ...rows[index], dest: newDest };
	}

	function confirm() {
		onresolve?.({ decisions: rows });
		open = false;
	}

	function cancel() {
		oncancel?.({});
		open = false;
	}

	// Focus management
	let dialogElement = $state<HTMLDivElement>(undefined as any);

	onMount(() => {
		if (open && dialogElement) {
			dialogElement.focus();
		}
	});
</script>

{#if open}
	<div
		class="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
		bind:this={dialogElement}
		onkeydown={(e) => e.key === 'Escape' && cancel()}
		tabindex="0"
		role="dialog"
		aria-labelledby="conflict-dialog-title"
		aria-modal="true"
	>
		<div class="bg-base-100 rounded-xl shadow-xl w-[720px] max-h-[80vh] overflow-auto p-4">
			<h2 id="conflict-dialog-title" class="text-lg font-semibold mb-3">Conflicts detected</h2>

			<p class="text-sm opacity-70 mb-4">
				{conflicts.length} file{conflicts.length !== 1 ? 's' : ''} would overwrite existing files. Choose
				how to handle each conflict:
			</p>

			<div class="flex items-center gap-3 mb-4">
				<span class="text-sm opacity-70">Apply to all:</span>
				<button class="btn btn-xs btn-warning" onclick={() => setAll('replace')}>
					Replace all
				</button>
				<button class="btn btn-xs btn-info" onclick={() => setAll('keep-both')}>
					Keep both (rename)
				</button>
				<button class="btn btn-xs btn-ghost" onclick={() => setAll('skip')}> Skip all </button>
			</div>

			<div class="overflow-auto border rounded max-h-[400px]">
				<table class="table table-zebra text-sm">
					<thead>
						<tr>
							<th class="w-48">Source File</th>
							<th>Destination</th>
							<th class="w-40">Action</th>
						</tr>
					</thead>
					<tbody>
						{#each conflicts as c, i}
							<tr class="hover:bg-base-200">
								<td class="truncate font-mono text-xs" title={c.src}>
									{c.src.split(/[/\\]/).pop()}
									<div class="text-xs opacity-50 truncate">
										{c.src.split(/[/\\]/).slice(0, -1).join('/')}
									</div>
								</td>
								<td>
									<input
										class="input input-sm w-full font-mono text-xs"
										class:input-disabled={rows[i].action !== 'keep-both'}
										bind:value={rows[i].dest}
										oninput={(e) => updateDestination(i, e.currentTarget.value)}
										disabled={rows[i].action !== 'keep-both'}
										title={rows[i].dest}
									/>
								</td>
								<td>
									<select class="select select-sm w-full" bind:value={rows[i].action}>
										<option value="replace">Replace</option>
										<option value="keep-both">Keep both (rename)</option>
										<option value="skip">Skip</option>
									</select>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

			<div class="mt-4 flex justify-between items-center">
				<div class="text-sm opacity-70">
					{rows.filter((r) => r.action === 'replace').length} replace,
					{rows.filter((r) => r.action === 'keep-both').length} rename,
					{rows.filter((r) => r.action === 'skip').length} skip
				</div>
				<div class="flex gap-2">
					<button class="btn btn-ghost btn-sm" onclick={cancel}> Cancel </button>
					<button class="btn btn-primary btn-sm" onclick={confirm}>
						Continue ({rows.filter((r) => r.action !== 'skip').length} files)
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.input-disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
