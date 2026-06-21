<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/registryMonitor/SysWatchPanel.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  Main SysWatch panel - Snapshot-first registry monitoring.
  Shows in P2 when user selects SysWatch from sidebar.

USED BY:
  - src/lib/layout/tabs/Tab1Layout.svelte (P2 area when mode = SYSWATCH)

UX FLOW:
  1. User clicks "Take Snapshot" → Quick snapshot taken
  2. Snapshot appears in table with auto-computed diff badge
  3. User can compare any two snapshots
  4. Report view shows detailed changes with cleanup options

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import {
		regProgress,
		regBusy,
		snapshots,
		baselineId,
		snapshotCount,
		canCompare,
		currentView,
		comparison,
		activeToast,
		initRegistryEvents,
		cleanupRegistryEvents,
		refreshSnapshots,
		showSnapshotToast,
		hideToast,
		startComparison,
		setComparisonResult,
		backToSnapshots,
		addSnapshot,
		updateSnapshotInList,
		removeSnapshotFromList,
		getPreviousSnapshot,
		formatDiffBadge,
		hasChanges
	} from './registry.store';
	import {
		createSnapshot,
		quickSnapshot,
		fullSnapshot,
		compareSnapshots,
		updateSnapshot,
		deleteSnapshot,
		pinAsBaseline,
		unpinBaseline,
		cancelOp
	} from './registry.api';
	import type { SnapshotMeta, DiffSummary } from './registry.types';
	import SnapshotReport from './snapshot-report.svelte';

	// ============================================================================
	// State
	// ============================================================================

	let snapshotInProgress = $state(false);
	let editingLabel: string | null = $state(null);
	let editLabelValue = $state('');
	let showTypeDropdown = $state(false);

	// ============================================================================
	// Lifecycle
	// ============================================================================

	onMount(() => {
		initRegistryEvents();
	});

	onDestroy(() => {
		cleanupRegistryEvents();
	});

	// ============================================================================
	// Snapshot actions
	// ============================================================================

	async function handleTakeSnapshot(type: 'quick' | 'full' = 'quick') {
		if (snapshotInProgress) return;
		snapshotInProgress = true;
		showTypeDropdown = false;

		try {
			const result = type === 'quick' ? await quickSnapshot() : await fullSnapshot();

			// Add to list
			addSnapshot(result.snapshot);

			// Show toast notification
			showSnapshotToast(result.snapshot, result.prev_diff);

			console.log('[SysWatch] Snapshot created:', result.snapshot.label);
		} catch (err) {
			console.error('[SysWatch] Snapshot failed:', err);
		} finally {
			snapshotInProgress = false;
		}
	}

	async function handleCancel() {
		if ($regProgress?.op_id) {
			await cancelOp($regProgress.op_id);
		}
	}

	// ============================================================================
	// Comparison actions
	// ============================================================================

	async function handleCompare(snapshot: SnapshotMeta) {
		const prev = getPreviousSnapshot(snapshot.snapshot_id);
		if (!prev) return;

		startComparison(prev, snapshot);

		try {
			const changeSet = await compareSnapshots({
				old_snapshot_id: prev.snapshot_id,
				new_snapshot_id: snapshot.snapshot_id
			});
			setComparisonResult(changeSet);
		} catch (err) {
			console.error('[SysWatch] Compare failed:', err);
			backToSnapshots();
		}
	}

	async function handleCompareToBaseline(snapshot: SnapshotMeta) {
		if (!$baselineId) return;
		const baseline = $snapshots.find((s) => s.snapshot_id === $baselineId);
		if (!baseline) return;

		startComparison(baseline, snapshot);

		try {
			const changeSet = await compareSnapshots({
				old_snapshot_id: $baselineId,
				new_snapshot_id: snapshot.snapshot_id
			});
			setComparisonResult(changeSet);
		} catch (err) {
			console.error('[SysWatch] Compare to baseline failed:', err);
			backToSnapshots();
		}
	}

	// ============================================================================
	// Edit actions
	// ============================================================================

	function startEditLabel(snapshot: SnapshotMeta) {
		editingLabel = snapshot.snapshot_id;
		editLabelValue = snapshot.label;
	}

	async function saveLabel(snapshot: SnapshotMeta) {
		if (editLabelValue.trim() && editLabelValue !== snapshot.label) {
			try {
				const updated = await updateSnapshot({
					snapshot_id: snapshot.snapshot_id,
					label: editLabelValue.trim()
				});
				updateSnapshotInList(updated);
			} catch (err) {
				console.error('[SysWatch] Update label failed:', err);
			}
		}
		editingLabel = null;
	}

	function cancelEditLabel() {
		editingLabel = null;
	}

	async function handleToggleBaseline(snapshot: SnapshotMeta) {
		try {
			const updated = snapshot.is_baseline
				? await unpinBaseline(snapshot.snapshot_id)
				: await pinAsBaseline(snapshot.snapshot_id);

			// Refresh list to update all baseline flags
			await refreshSnapshots();
		} catch (err) {
			console.error('[SysWatch] Toggle baseline failed:', err);
		}
	}

	async function handleDelete(snapshot: SnapshotMeta) {
		if (!confirm(`Delete "${snapshot.label}"? This cannot be undone.`)) return;

		try {
			await deleteSnapshot(snapshot.snapshot_id);
			removeSnapshotFromList(snapshot.snapshot_id);
		} catch (err) {
			console.error('[SysWatch] Delete failed:', err);
		}
	}

	// ============================================================================
	// Toast actions
	// ============================================================================

	async function handleToastCompare() {
		if (!$activeToast) return;
		const snapshot = $activeToast.snapshot;
		hideToast();
		await handleCompare(snapshot);
	}

	// ============================================================================
	// Helpers
	// ============================================================================

	function formatDate(iso: string): string {
		const date = new Date(iso);
		return date.toLocaleString('en-US', {
			month: 'short',
			day: 'numeric',
			hour: 'numeric',
			minute: '2-digit',
			hour12: true
		});
	}

	function formatTime(iso: string): string {
		const date = new Date(iso);
		return date.toLocaleTimeString('en-US', {
			hour: 'numeric',
			minute: '2-digit',
			hour12: true
		});
	}

	function getSnapshotIndex(snapshot: SnapshotMeta): number {
		return $snapshots.findIndex((s) => s.snapshot_id === snapshot.snapshot_id) + 1;
	}
</script>

<!-- Main container -->
<div class="syswatch-panel flex flex-col h-full bg-base-100">
	{#if $currentView === 'snapshots'}
		<!-- ================================================================== -->
		<!-- SNAPSHOTS VIEW -->
		<!-- ================================================================== -->

		<!-- Header -->
		<div class="flex items-center justify-between p-3 border-b border-base-300">
			<div class="flex items-center gap-2">
				<span class="text-lg font-semibold">🛡️ SysWatch</span>
				<span class="badge badge-sm badge-ghost">{$snapshotCount} snapshots</span>
			</div>

			<div class="flex items-center gap-2">
				<!-- Take Snapshot button with dropdown -->
				<div class="dropdown dropdown-end">
					<button
						class="btn btn-primary btn-sm gap-1"
						disabled={snapshotInProgress || $regBusy}
						onclick={() => handleTakeSnapshot('quick')}
					>
						{#if snapshotInProgress}
							<span class="loading loading-spinner loading-xs"></span>
						{:else}
							<span>📸</span>
						{/if}
						Take Snapshot
					</button>

					<!-- Type selector dropdown trigger -->
					<button
						class="btn btn-primary btn-sm btn-square"
						disabled={snapshotInProgress || $regBusy}
						onclick={() => (showTypeDropdown = !showTypeDropdown)}
						aria-label="Snapshot options"
					>
						▼
					</button>

					{#if showTypeDropdown}
						<ul class="dropdown-content menu p-2 shadow bg-base-200 rounded-box w-52 z-50 mt-1">
							<li>
								<button onclick={() => handleTakeSnapshot('quick')}>
									<span>⚡</span> Quick Snapshot
									<span class="badge badge-xs">~2s</span>
								</button>
							</li>
							<li>
								<button onclick={() => handleTakeSnapshot('full')}>
									<span>🔍</span> Full Snapshot
									<span class="badge badge-xs badge-warning">slower</span>
								</button>
							</li>
						</ul>
					{/if}
				</div>

				{#if snapshotInProgress}
					<button class="btn btn-ghost btn-sm" onclick={handleCancel}> Cancel </button>
				{/if}
			</div>
		</div>

		<!-- Progress bar (when scanning) -->
		{#if $regBusy && $regProgress}
			<div class="px-3 py-2 bg-base-200 border-b border-base-300">
				<div class="flex items-center justify-between text-sm mb-1">
					<span class="text-base-content/70">{$regProgress.message}</span>
					{#if $regProgress.total}
						<span class="text-base-content/50">{$regProgress.current}/{$regProgress.total}</span>
					{/if}
				</div>
				<progress
					class="progress progress-primary w-full"
					value={$regProgress.current}
					max={$regProgress.total || 100}
				></progress>
			</div>
		{/if}

		<!-- Snapshot table -->
		<div class="flex-1 overflow-auto p-3">
			{#if $snapshots.length === 0}
				<!-- Empty state -->
				<div class="flex flex-col items-center justify-center h-full text-center">
					<span class="text-5xl mb-4">📸</span>
					<h3 class="text-lg font-semibold mb-2">No snapshots yet</h3>
					<p class="text-base-content/60 mb-4 max-w-sm">
						Take a snapshot anytime to capture your registry state. Compare snapshots to see what
						changed.
					</p>
					<button
						class="btn btn-primary"
						onclick={() => handleTakeSnapshot('quick')}
						disabled={snapshotInProgress}
					>
						📸 Take First Snapshot
					</button>
				</div>
			{:else}
				<!-- Snapshot list/table -->
				<div class="overflow-x-auto">
					<table class="table table-sm">
						<thead>
							<tr>
								<th class="w-8">#</th>
								<th>Name</th>
								<th>Date/Time</th>
								<th>Type</th>
								<th>Changes vs Prev</th>
								<th class="text-right">Actions</th>
							</tr>
						</thead>
						<tbody>
							{#each $snapshots as snapshot, idx (snapshot.snapshot_id)}
								<tr class="hover {snapshot.is_baseline ? 'bg-warning/10' : ''}">
									<td class="font-mono text-base-content/50">
										{idx + 1}
									</td>
									<td>
										<div class="flex items-center gap-2">
											{#if snapshot.is_baseline}
												<span class="text-warning" title="Baseline">⭐</span>
											{/if}

											{#if editingLabel === snapshot.snapshot_id}
												<input
													type="text"
													class="input input-xs input-bordered w-32"
													bind:value={editLabelValue}
													onkeydown={(e) => {
														if (e.key === 'Enter') saveLabel(snapshot);
														if (e.key === 'Escape') cancelEditLabel();
													}}
													onblur={() => saveLabel(snapshot)}
												/>
											{:else}
												<button
													class="text-left hover:underline"
													onclick={() => startEditLabel(snapshot)}
													title="Click to edit"
												>
													{snapshot.label}
												</button>
											{/if}

											{#if snapshot.note}
												<span class="badge badge-xs badge-ghost" title={snapshot.note}>📝</span>
											{/if}
										</div>
									</td>
									<td class="text-base-content/70">
										{formatDate(snapshot.created_at_iso)}
									</td>
									<td>
										<span
											class="badge badge-xs"
											class:badge-primary={snapshot.snapshot_type === 'quick'}
											class:badge-secondary={snapshot.snapshot_type === 'full'}
										>
											{snapshot.snapshot_type}
										</span>
									</td>
									<td>
										{#if idx === 0}
											<span class="text-base-content/40">—</span>
										{:else if snapshot.prev_diff_summary}
											<span class="font-mono text-xs">
												{#if hasChanges(snapshot.prev_diff_summary)}
													<span class="text-success">+{snapshot.prev_diff_summary.added}</span>
													<span class="text-warning mx-1"
														>~{snapshot.prev_diff_summary.modified}</span
													>
													<span class="text-error">-{snapshot.prev_diff_summary.removed}</span>
												{:else}
													<span class="text-base-content/40">No changes</span>
												{/if}
											</span>
										{:else}
											<span class="text-base-content/40">—</span>
										{/if}
									</td>
									<td>
										<div class="flex justify-end gap-1">
											{#if idx > 0}
												<button
													class="btn btn-xs btn-ghost"
													onclick={() => handleCompare(snapshot)}
													title="Compare to previous"
												>
													Compare
												</button>
											{/if}

											{#if $baselineId && snapshot.snapshot_id !== $baselineId}
												<button
													class="btn btn-xs btn-ghost"
													onclick={() => handleCompareToBaseline(snapshot)}
													title="Compare to baseline"
												>
													vs ⭐
												</button>
											{/if}

											<div class="dropdown dropdown-end">
												<button class="btn btn-xs btn-ghost btn-square" aria-label="More actions"
													>⋯</button
												>
												<ul
													class="dropdown-content menu p-1 shadow bg-base-200 rounded-box w-40 z-50"
												>
													<li>
														<button onclick={() => handleToggleBaseline(snapshot)}>
															{snapshot.is_baseline ? '⭐ Unpin Baseline' : '⭐ Pin as Baseline'}
														</button>
													</li>
													<li>
														<button onclick={() => startEditLabel(snapshot)}> ✏️ Rename </button>
													</li>
													<li>
														<button class="text-error" onclick={() => handleDelete(snapshot)}>
															🗑️ Delete
														</button>
													</li>
												</ul>
											</div>
										</div>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	{:else}
		<!-- ================================================================== -->
		<!-- REPORT VIEW -->
		<!-- ================================================================== -->

		{#if $comparison}
			<SnapshotReport comparison={$comparison} onBack={backToSnapshots} />
		{/if}
	{/if}

	<!-- ================================================================== -->
	<!-- TOAST NOTIFICATION -->
	<!-- ================================================================== -->

	{#if $activeToast?.visible}
		<div class="fixed bottom-4 right-4 z-50">
			<div class="alert shadow-lg max-w-sm">
				<div>
					<span class="text-xl">✅</span>
					<div>
						<h4 class="font-semibold">Snapshot saved</h4>
						<p class="text-sm text-base-content/70">
							{$activeToast.snapshot.label} ({formatTime($activeToast.snapshot.created_at_iso)})
						</p>
						{#if $activeToast.prevDiff && hasChanges($activeToast.prevDiff)}
							<p class="text-xs font-mono mt-1">
								<span class="text-success">+{$activeToast.prevDiff.added}</span>
								<span class="text-warning mx-1">~{$activeToast.prevDiff.modified}</span>
								<span class="text-error">-{$activeToast.prevDiff.removed}</span>
								vs previous
							</p>
						{/if}
					</div>
				</div>
				<div class="flex gap-2">
					<button class="btn btn-sm btn-ghost" onclick={hideToast}> Close </button>
					{#if $activeToast.prevDiff && hasChanges($activeToast.prevDiff)}
						<button class="btn btn-sm btn-primary" onclick={handleToastCompare}> Compare </button>
					{/if}
				</div>
			</div>
		</div>
	{/if}
</div>

<style>
	.syswatch-panel {
		min-height: 400px;
	}
</style>
