<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/registryMonitor/SnapshotReport.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  Comparison report view showing detailed changes between two snapshots.
  Displays changes organized by bucket (Startup, Services, COM, etc.)
  with safety levels and cleanup options.

USED BY:
  - src/lib/registryMonitor/SysWatchPanel.svelte (when currentView = 'report')

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import type { ComparisonState, ChangeEntry, ChangeSet } from './registry.types';

	// Props
	let { comparison, onBack }: { comparison: ComparisonState; onBack: () => void } = $props();

	// ============================================================================
	// State
	// ============================================================================

	type TabId = 'summary' | 'startup' | 'services' | 'com' | 'uninstall' | 'raw';
	let activeTab: TabId = $state('summary');

	let selectedChanges: Set<string> = $state(new Set());
	let cleanupMode = $state(false);

	// ============================================================================
	// Computed
	// ============================================================================

	let changeSet = $derived(comparison.changeSet);
	let changes = $derived(changeSet?.changes ?? []);

	// Group changes by bucket
	let startupChanges = $derived(changes.filter(
		(c) => c.path.toLowerCase().includes('\\run') || c.path.toLowerCase().includes('\\runonce')
	));

	let serviceChanges = $derived(changes.filter((c) => c.path.toLowerCase().includes('\\services\\')));

	let comChanges = $derived(changes.filter(
		(c) =>
			c.path.toLowerCase().includes('clsid') || c.path.toLowerCase().includes('shell extensions')
	));

	let uninstallChanges = $derived(changes.filter((c) => c.path.toLowerCase().includes('\\uninstall\\')));

	let otherChanges = $derived(changes.filter(
		(c) =>
			!startupChanges.includes(c) &&
			!serviceChanges.includes(c) &&
			!comChanges.includes(c) &&
			!uninstallChanges.includes(c)
	));

	// Safety buckets
	let safeChanges = $derived(changes.filter((c) => c.safety === 'SAFE'));
	let reviewChanges = $derived(changes.filter((c) => c.safety === 'AGGRESSIVE'));
	let nuclearChanges = $derived(changes.filter((c) => c.safety === 'NUCLEAR'));

	// ============================================================================
	// Helpers
	// ============================================================================

	function getChangeIcon(kind: string): string {
		if (kind.includes('Added')) return '➕';
		if (kind.includes('Removed')) return '➖';
		if (kind.includes('Modified')) return '✏️';
		return '•';
	}

	function getChangeColor(kind: string): string {
		if (kind.includes('Added')) return 'text-success';
		if (kind.includes('Removed')) return 'text-error';
		if (kind.includes('Modified')) return 'text-warning';
		return '';
	}

	function getSafetyBadge(safety: string): { class: string; label: string } {
		switch (safety) {
			case 'SAFE':
				return { class: 'badge-success', label: '✅ Safe' };
			case 'AGGRESSIVE':
				return { class: 'badge-warning', label: '⚠️ Review' };
			case 'NUCLEAR':
				return { class: 'badge-error', label: '🧨 Nuclear' };
			default:
				return { class: 'badge-ghost', label: safety };
		}
	}

	function toggleSelection(changeId: string) {
		if (selectedChanges.has(changeId)) {
			selectedChanges.delete(changeId);
		} else {
			selectedChanges.add(changeId);
		}
		selectedChanges = selectedChanges; // trigger reactivity
	}

	function selectAllInBucket(bucket: ChangeEntry[]) {
		bucket.forEach((c) => selectedChanges.add(c.path));
		selectedChanges = selectedChanges;
	}

	function clearSelection() {
		selectedChanges.clear();
		selectedChanges = selectedChanges;
	}

	function getTabChanges(tab: TabId): ChangeEntry[] {
		switch (tab) {
			case 'startup':
				return startupChanges;
			case 'services':
				return serviceChanges;
			case 'com':
				return comChanges;
			case 'uninstall':
				return uninstallChanges;
			case 'raw':
				return changes;
			default:
				return [];
		}
	}

	function formatPath(path: string): string {
		// Shorten common prefixes
		return path
			.replace('HKEY_CURRENT_USER\\', 'HKCU\\')
			.replace('HKEY_LOCAL_MACHINE\\', 'HKLM\\')
			.replace('HKEY_CLASSES_ROOT\\', 'HKCR\\');
	}
</script>

<div class="flex flex-col h-full">
	<!-- Header with breadcrumb -->
	<div class="flex items-center justify-between p-3 border-b border-base-300 bg-base-200">
		<div class="flex items-center gap-2">
			<button class="btn btn-ghost btn-sm" onclick={onBack}> ← Back </button>
			<span class="text-base-content/50">/</span>
			<span class="font-semibold">
				{comparison.newSnapshot.label} vs {comparison.oldSnapshot.label}
			</span>
		</div>

		{#if !cleanupMode}
			<button class="btn btn-sm btn-outline" onclick={() => (cleanupMode = true)}>
				🧹 Cleanup Mode
			</button>
		{:else}
			<div class="flex gap-2">
				<span class="text-sm text-base-content/70">
					{selectedChanges.size} selected
				</span>
				<button
					class="btn btn-sm btn-ghost"
					onclick={() => {
						cleanupMode = false;
						clearSelection();
					}}
				>
					Cancel
				</button>
				<button
					class="btn btn-sm btn-error"
					disabled={selectedChanges.size === 0}
					onclick={() => alert('Cleanup not yet implemented')}
				>
					Remove Selected
				</button>
			</div>
		{/if}
	</div>

	{#if comparison.loading}
		<!-- Loading state -->
		<div class="flex-1 flex items-center justify-center">
			<div class="text-center">
				<span class="loading loading-spinner loading-lg"></span>
				<p class="mt-4 text-base-content/70">Computing differences...</p>
			</div>
		</div>
	{:else if changeSet}
		<!-- Summary cards -->
		<div class="grid grid-cols-3 gap-3 p-3 border-b border-base-300">
			<div class="stat bg-success/10 rounded-lg p-3">
				<div class="stat-title text-success">Added</div>
				<div class="stat-value text-success text-2xl">+{changeSet.summary.added}</div>
			</div>
			<div class="stat bg-warning/10 rounded-lg p-3">
				<div class="stat-title text-warning">Modified</div>
				<div class="stat-value text-warning text-2xl">~{changeSet.summary.modified}</div>
			</div>
			<div class="stat bg-error/10 rounded-lg p-3">
				<div class="stat-title text-error">Removed</div>
				<div class="stat-value text-error text-2xl">-{changeSet.summary.removed}</div>
			</div>
		</div>

		<!-- Safety summary -->
		<div class="flex gap-2 px-3 py-2 border-b border-base-300 bg-base-200/50">
			<span class="badge badge-success gap-1">✅ {safeChanges.length} Safe</span>
			<span class="badge badge-warning gap-1">⚠️ {reviewChanges.length} Review</span>
			<span class="badge badge-error gap-1">🧨 {nuclearChanges.length} Nuclear</span>
		</div>

		<!-- Tabs -->
		<div class="tabs tabs-boxed bg-base-200 p-1 mx-3 mt-3">
			<button
				class="tab"
				class:tab-active={activeTab === 'summary'}
				onclick={() => (activeTab = 'summary')}
			>
				Summary
			</button>
			<button
				class="tab"
				class:tab-active={activeTab === 'startup'}
				onclick={() => (activeTab = 'startup')}
			>
				Startup ({startupChanges.length})
			</button>
			<button
				class="tab"
				class:tab-active={activeTab === 'services'}
				onclick={() => (activeTab = 'services')}
			>
				Services ({serviceChanges.length})
			</button>
			<button
				class="tab"
				class:tab-active={activeTab === 'com'}
				onclick={() => (activeTab = 'com')}
			>
				COM ({comChanges.length})
			</button>
			<button
				class="tab"
				class:tab-active={activeTab === 'uninstall'}
				onclick={() => (activeTab = 'uninstall')}
			>
				Uninstall ({uninstallChanges.length})
			</button>
			<button
				class="tab"
				class:tab-active={activeTab === 'raw'}
				onclick={() => (activeTab = 'raw')}
			>
				Raw ({changes.length})
			</button>
		</div>

		<!-- Tab content -->
		<div class="flex-1 overflow-auto p-3">
			{#if activeTab === 'summary'}
				<!-- Summary view with buckets -->
				<div class="space-y-4">
					{#if startupChanges.length > 0}
						<div class="card bg-base-200">
							<div class="card-body p-3">
								<h3 class="font-semibold flex items-center gap-2">
									🚀 Startup Programs
									<span class="badge badge-sm">{startupChanges.length}</span>
								</h3>
								<ul class="text-sm space-y-1 mt-2">
									{#each startupChanges.slice(0, 5) as change}
										<li class="flex items-center gap-2">
											<span class={getChangeColor(change.kind)}>{getChangeIcon(change.kind)}</span>
											<span class="truncate">{formatPath(change.path)}</span>
										</li>
									{/each}
									{#if startupChanges.length > 5}
										<li class="text-base-content/50">...and {startupChanges.length - 5} more</li>
									{/if}
								</ul>
							</div>
						</div>
					{/if}

					{#if serviceChanges.length > 0}
						<div class="card bg-base-200">
							<div class="card-body p-3">
								<h3 class="font-semibold flex items-center gap-2">
									⚙️ Services
									<span class="badge badge-sm">{serviceChanges.length}</span>
								</h3>
								<ul class="text-sm space-y-1 mt-2">
									{#each serviceChanges.slice(0, 5) as change}
										<li class="flex items-center gap-2">
											<span class={getChangeColor(change.kind)}>{getChangeIcon(change.kind)}</span>
											<span class="truncate">{formatPath(change.path)}</span>
										</li>
									{/each}
									{#if serviceChanges.length > 5}
										<li class="text-base-content/50">...and {serviceChanges.length - 5} more</li>
									{/if}
								</ul>
							</div>
						</div>
					{/if}

					{#if uninstallChanges.length > 0}
						<div class="card bg-base-200">
							<div class="card-body p-3">
								<h3 class="font-semibold flex items-center gap-2">
									📦 Uninstall Registry
									<span class="badge badge-sm">{uninstallChanges.length}</span>
								</h3>
								<ul class="text-sm space-y-1 mt-2">
									{#each uninstallChanges.slice(0, 5) as change}
										<li class="flex items-center gap-2">
											<span class={getChangeColor(change.kind)}>{getChangeIcon(change.kind)}</span>
											<span class="truncate">{formatPath(change.path)}</span>
										</li>
									{/each}
									{#if uninstallChanges.length > 5}
										<li class="text-base-content/50">...and {uninstallChanges.length - 5} more</li>
									{/if}
								</ul>
							</div>
						</div>
					{/if}

					{#if comChanges.length > 0}
						<div class="card bg-base-200">
							<div class="card-body p-3">
								<h3 class="font-semibold flex items-center gap-2">
									🔌 COM/Shell Extensions
									<span class="badge badge-sm">{comChanges.length}</span>
								</h3>
								<ul class="text-sm space-y-1 mt-2">
									{#each comChanges.slice(0, 5) as change}
										<li class="flex items-center gap-2">
											<span class={getChangeColor(change.kind)}>{getChangeIcon(change.kind)}</span>
											<span class="truncate">{formatPath(change.path)}</span>
										</li>
									{/each}
									{#if comChanges.length > 5}
										<li class="text-base-content/50">...and {comChanges.length - 5} more</li>
									{/if}
								</ul>
							</div>
						</div>
					{/if}

					{#if changes.length === 0}
						<div class="text-center py-8 text-base-content/50">
							<span class="text-4xl mb-2">✨</span>
							<p>No changes detected between these snapshots.</p>
						</div>
					{/if}
				</div>
			{:else}
				<!-- Detailed list view for specific tab -->
				{@const tabChanges = getTabChanges(activeTab)}

				{#if tabChanges.length === 0}
					<div class="text-center py-8 text-base-content/50">
						<p>No changes in this category.</p>
					</div>
				{:else}
					<div class="space-y-1">
						{#each tabChanges as change}
							<div
								class="flex items-center gap-2 p-2 rounded hover:bg-base-200 text-sm {selectedChanges.has(
									change.path
								)
									? 'bg-primary/10'
									: ''}"
							>
								{#if cleanupMode}
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										checked={selectedChanges.has(change.path)}
										onchange={() => toggleSelection(change.path)}
									/>
								{/if}

								<span class="w-6 {getChangeColor(change.kind)}">
									{getChangeIcon(change.kind)}
								</span>

								<span class="flex-1 font-mono text-xs truncate" title={change.path}>
									{formatPath(change.path)}
								</span>

								{#if change.value_name}
									<span class="badge badge-xs badge-ghost">{change.value_name}</span>
								{/if}

								<span class="badge badge-xs {getSafetyBadge(change.safety).class}">
									{getSafetyBadge(change.safety).label}
								</span>
							</div>
						{/each}
					</div>
				{/if}
			{/if}
		</div>
	{/if}
</div>
