<!--
====================================================================
FILE: src/lib/features/navbars/commander-nav-bar.svelte
LINES: 129
USED BY: NOT USED (dead/legacy)
PURPOSE: Specialized navigation bar for file commander functionality with transfer mode controls, directory comparison, and pane operations
TRIGGER: Not currently triggered - component exists but not integrated into any layout
EVENT FLOW: UI → transfer/compare handlers → local state updates → no dispatch (component not used)
FUNCTIONS: handleTransferModeChange, handleCompareDirectories, handleSynchronize, handleSwapPanes, handleShowProgress
CRITICAL:
- Component appears complete but not integrated into Tab2Layout (transfer/commander mode)
- Extends BaseNavBar with file commander specific controls and transfer operations
- Uses i18n for all UI text labels and includes transfer mode state management
====================================================================
-->
<script lang="ts">
	import BaseNavBar from './top-nav-bar.svelte';
	import { tFallback } from '$lib/features/languages/i18n';

	// Commander-specific state
	let transferMode: 'copy' | 'move' | 'sync' = $state('copy');
	let showProgress = $state(false);
	let currentOperation = $state('');

	function handleTransferModeChange(mode: 'copy' | 'move' | 'sync') {
		transferMode = mode;
		console.log('[CommanderNavBar] Transfer mode changed:', mode);
	}

	function handleCompareDirectories() {
		console.log('[CommanderNavBar] Compare directories requested');
	}

	function handleSynchronize() {
		console.log('[CommanderNavBar] Synchronize requested');
	}

	function handleSwapPanes() {
		console.log('[CommanderNavBar] Swap panes requested');
	}

	function handleShowProgress() {
		showProgress = !showProgress;
		console.log('[CommanderNavBar] Show progress:', showProgress);
	}
</script>

<BaseNavBar title={$tFallback('commander.title', 'File Commander')} extraClasses="bg-secondary/5">
	<!-- Left side: Transfer operations -->
	{#snippet left()}
	<div class="flex items-center gap-2 ml-4">
		<button
			class="btn btn-sm btn-secondary"
			onclick={handleCompareDirectories}
			title={$tFallback('commander.compare', 'Compare Directories')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M9 5H7a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
				/>
			</svg>
			{$tFallback('commander.compare', 'Compare')}
		</button>

		<button
			class="btn btn-sm btn-accent"
			onclick={handleSynchronize}
			title={$tFallback('commander.synchronize', 'Synchronize')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
				/>
			</svg>
			{$tFallback('commander.synchronize', 'Sync')}
		</button>

		<button
			class="btn btn-sm btn-ghost"
			onclick={handleSwapPanes}
			title={$tFallback('commander.swapPanes', 'Swap Panes')}
			aria-label={$tFallback('commander.swapPanes', 'Swap Panes')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
				/>
			</svg>
		</button>
	</div>
	{/snippet}

	<!-- Center: Transfer mode selector -->
	{#snippet center()}
	<div class="flex items-center gap-4">
		<div class="flex items-center gap-2">
			<span class="text-sm font-medium">{$tFallback('commander.transferMode', 'Mode')}:</span>
			<div class="btn-group">
				<button
					class="btn btn-xs {transferMode === 'copy' ? 'btn-active btn-secondary' : 'btn-ghost'}"
					onclick={() => handleTransferModeChange('copy')}
					title={$tFallback('commander.copy', 'Copy Files')}
				>
					<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
						/>
					</svg>
					{$tFallback('commander.copy', 'Copy')}
				</button>
				<button
					class="btn btn-xs {transferMode === 'move' ? 'btn-active btn-secondary' : 'btn-ghost'}"
					onclick={() => handleTransferModeChange('move')}
					title={$tFallback('commander.move', 'Move Files')}
				>
					<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M7 16l-4-4m0 0l4-4m-4 4h18"
						/>
					</svg>
					{$tFallback('commander.move', 'Move')}
				</button>
				<button
					class="btn btn-xs {transferMode === 'sync' ? 'btn-active btn-secondary' : 'btn-ghost'}"
					onclick={() => handleTransferModeChange('sync')}
					title={$tFallback('commander.sync', 'Synchronize')}
				>
					<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
						/>
					</svg>
					{$tFallback('commander.sync', 'Sync')}
				</button>
			</div>
		</div>

		<!-- Operation Status -->
		{#if currentOperation}
			<div class="text-sm text-base-content/70">
				{currentOperation}
			</div>
		{/if}
	</div>
	{/snippet}

	<!-- Right side: Progress and options -->
	{#snippet right()}
	<div class="flex items-center gap-2">
		<label class="label cursor-pointer gap-2">
			<span class="label-text text-sm">{$tFallback('commander.showProgress', 'Progress')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-sm"
				checked={showProgress}
				onchange={handleShowProgress}
			/>
		</label>
	</div>
	{/snippet}
</BaseNavBar>
