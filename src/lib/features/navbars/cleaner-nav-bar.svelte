<!--
====================================================================
FILE: src/lib/features/navbars/cleaner-nav-bar.svelte
LINES: 170
USED BY: NOT USED (dead/legacy)
PURPOSE: Specialized navigation bar for system cleaner functionality with scan depth controls, file inclusion settings, and cleaning operations
TRIGGER: Not currently triggered - component exists but not integrated into any layout
EVENT FLOW: UI → scan/clean handlers → local state updates → no dispatch (component not used)
FUNCTIONS: handleScanDepthChange, handleStartScan, handleStopScan, handleCleanSelected, toggleAutoClean, toggleIncludeSystemFiles, toggleIncludeHiddenFiles
CRITICAL:
- Component appears complete but not integrated into any tab layout
- Extends BaseNavBar with system cleaner specific controls and state management
- Uses i18n for all UI text labels and includes simulated scan functionality
====================================================================
-->
<script lang="ts">
	import BaseNavBar from './top-nav-bar.svelte';
	import { tFallback } from '$lib/features/languages/i18n';

	// Cleaner-specific state
	let scanDepth: 'shallow' | 'deep' | 'complete' = $state('deep');
	let includeSystemFiles = $state(false);
	let includeHiddenFiles = $state(false);
	let autoClean = $state(false);
	let isScanning = $state(false);

	function handleScanDepthChange(depth: 'shallow' | 'deep' | 'complete') {
		scanDepth = depth;
		console.log('[CleanerNavBar] Scan depth changed:', depth);
	}

	function handleStartScan() {
		isScanning = true;
		console.log('[CleanerNavBar] Starting scan with settings:', {
			scanDepth,
			includeSystemFiles,
			includeHiddenFiles,
			autoClean
		});

		// Simulate scan completion
		setTimeout(() => {
			isScanning = false;
			console.log('[CleanerNavBar] Scan completed');
		}, 3000);
	}

	function handleStopScan() {
		isScanning = false;
		console.log('[CleanerNavBar] Scan stopped');
	}

	function handleCleanSelected() {
		console.log('[CleanerNavBar] Clean selected items requested');
	}

	function toggleAutoClean() {
		autoClean = !autoClean;
		console.log('[CleanerNavBar] Auto clean:', autoClean);
	}

	function toggleIncludeSystemFiles() {
		includeSystemFiles = !includeSystemFiles;
		console.log('[CleanerNavBar] Include system files:', includeSystemFiles);
	}

	function toggleIncludeHiddenFiles() {
		includeHiddenFiles = !includeHiddenFiles;
		console.log('[CleanerNavBar] Include hidden files:', includeHiddenFiles);
	}
</script>

<BaseNavBar title={$tFallback('cleaner.title', 'System Cleaner')} extraClasses="bg-warning/5">
	<!-- Left side: Scan controls -->
	{#snippet left()}
	<div class="flex items-center gap-2 ml-4">
		{#if !isScanning}
			<button
				class="btn btn-sm btn-warning"
				onclick={handleStartScan}
				title={$tFallback('cleaner.startScan', 'Start Scan')}
			>
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
					/>
				</svg>
				{$tFallback('cleaner.scan', 'Scan')}
			</button>
		{:else}
			<button
				class="btn btn-sm btn-error"
				onclick={handleStopScan}
				title={$tFallback('cleaner.stopScan', 'Stop Scan')}
			>
				<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
					/>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M9 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z"
					/>
				</svg>
				{$tFallback('cleaner.stop', 'Stop')}
			</button>
			<span class="loading loading-spinner loading-sm"></span>
			<span class="text-sm text-warning">{$tFallback('cleaner.scanning', 'Scanning...')}</span>
		{/if}

		<button
			class="btn btn-sm btn-error"
			onclick={handleCleanSelected}
			disabled={isScanning}
			title={$tFallback('cleaner.cleanSelected', 'Clean Selected Items')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
				/>
			</svg>
			{$tFallback('cleaner.clean', 'Clean')}
		</button>
	</div>
	{/snippet}

	<!-- Center: Scan depth selector -->
	{#snippet center()}
	<div class="flex items-center gap-4">
		<div class="flex items-center gap-2">
			<span class="text-sm font-medium">{$tFallback('cleaner.scanDepth', 'Depth')}:</span>
			<div class="btn-group">
				<button
					class="btn btn-xs {scanDepth === 'shallow' ? 'btn-active btn-warning' : 'btn-ghost'}"
					onclick={() => handleScanDepthChange('shallow')}
					disabled={isScanning}
					title={$tFallback('cleaner.shallow', 'Quick scan')}
				>
					{$tFallback('cleaner.shallow', 'Quick')}
				</button>
				<button
					class="btn btn-xs {scanDepth === 'deep' ? 'btn-active btn-warning' : 'btn-ghost'}"
					onclick={() => handleScanDepthChange('deep')}
					disabled={isScanning}
					title={$tFallback('cleaner.deep', 'Deep scan')}
				>
					{$tFallback('cleaner.deep', 'Deep')}
				</button>
				<button
					class="btn btn-xs {scanDepth === 'complete' ? 'btn-active btn-warning' : 'btn-ghost'}"
					onclick={() => handleScanDepthChange('complete')}
					disabled={isScanning}
					title={$tFallback('cleaner.complete', 'Complete scan')}
				>
					{$tFallback('cleaner.complete', 'Complete')}
				</button>
			</div>
		</div>
	</div>
	{/snippet}

	<!-- Right side: Options -->
	{#snippet right()}
	<div class="flex items-center gap-3">
		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('cleaner.system', 'System')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={includeSystemFiles}
				disabled={isScanning}
				onchange={toggleIncludeSystemFiles}
			/>
		</label>

		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('cleaner.hidden', 'Hidden')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={includeHiddenFiles}
				disabled={isScanning}
				onchange={toggleIncludeHiddenFiles}
			/>
		</label>

		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('cleaner.autoClean', 'Auto')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={autoClean}
				disabled={isScanning}
				onchange={toggleAutoClean}
			/>
		</label>
	</div>
	{/snippet}
</BaseNavBar>
