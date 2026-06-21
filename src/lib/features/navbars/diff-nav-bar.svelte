<!--
====================================================================
FILE: src/lib/features/navbars/diff-nav-bar.svelte
LINES: 155
USED BY: NOT USED (dead/legacy)
PURPOSE: Specialized navigation bar for file diff functionality with view mode controls, difference navigation, and export operations
TRIGGER: Not currently triggered - component exists but not integrated into any layout
EVENT FLOW: UI → diff/navigation handlers → local state updates → no dispatch (component not used)
FUNCTIONS: handleDiffModeChange, toggleIgnoreWhitespace, toggleIgnoreCaseChanges, toggleShowLineNumbers, handleExportDiff, handleNavigateNext, handleNavigatePrev
CRITICAL:
- Component appears complete but not integrated into Tab3Layout (fileDiff mode)
- Extends BaseNavBar with file diff specific controls and view options
- Uses i18n for all UI text labels and includes diff view state management
====================================================================
-->
<script lang="ts">
	import BaseNavBar from './top-nav-bar.svelte';
	import { tFallback } from '$lib/features/languages/i18n';

	// Diff-specific state
	let diffMode: 'side-by-side' | 'unified' | 'context' = $state('side-by-side');
	let ignoreWhitespace = $state(false);
	let ignoreCaseChanges = $state(false);
	let showLineNumbers = $state(true);

	function handleDiffModeChange(mode: 'side-by-side' | 'unified' | 'context') {
		diffMode = mode;
		console.log('[DiffNavBar] Diff mode changed:', mode);
	}

	function toggleIgnoreWhitespace() {
		ignoreWhitespace = !ignoreWhitespace;
		console.log('[DiffNavBar] Ignore whitespace:', ignoreWhitespace);
	}

	function toggleIgnoreCaseChanges() {
		ignoreCaseChanges = !ignoreCaseChanges;
		console.log('[DiffNavBar] Ignore case changes:', ignoreCaseChanges);
	}

	function toggleShowLineNumbers() {
		showLineNumbers = !showLineNumbers;
		console.log('[DiffNavBar] Show line numbers:', showLineNumbers);
	}

	function handleExportDiff() {
		console.log('[DiffNavBar] Export diff requested');
	}

	function handleNavigateNext() {
		console.log('[DiffNavBar] Navigate to next difference');
	}

	function handleNavigatePrev() {
		console.log('[DiffNavBar] Navigate to previous difference');
	}
</script>

<BaseNavBar title={$tFallback('diff.title', 'File Diff')} extraClasses="bg-accent/5">
	<!-- Left side: Navigation -->
	{#snippet left()}
	<div class="flex items-center gap-2 ml-4">
		<button
			class="btn btn-sm btn-ghost"
			onclick={handleNavigatePrev}
			title={$tFallback('diff.previousDiff', 'Previous Difference')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
			</svg>
			{$tFallback('diff.previous', 'Prev')}
		</button>

		<button
			class="btn btn-sm btn-ghost"
			onclick={handleNavigateNext}
			title={$tFallback('diff.nextDiff', 'Next Difference')}
		>
			{$tFallback('diff.next', 'Next')}
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
			</svg>
		</button>

		<div class="divider divider-horizontal"></div>

		<button
			class="btn btn-sm btn-accent"
			onclick={handleExportDiff}
			title={$tFallback('diff.export', 'Export Diff')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z"
				/>
			</svg>
			{$tFallback('diff.export', 'Export')}
		</button>
	</div>
	{/snippet}

	<!-- Center: Diff view mode -->
	{#snippet center()}
	<div class="flex items-center gap-4">
		<div class="flex items-center gap-2">
			<span class="text-sm font-medium">{$tFallback('diff.viewMode', 'View')}:</span>
			<div class="btn-group">
				<button
					class="btn btn-xs {diffMode === 'side-by-side' ? 'btn-active btn-accent' : 'btn-ghost'}"
					onclick={() => handleDiffModeChange('side-by-side')}
					title={$tFallback('diff.sideBySide', 'Side by Side')}
				>
					<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7m0 10a2 2 0 002 2h2a2 2 0 002-2V7a2 2 0 00-2-2h-2a2 2 0 00-2 2"
						/>
					</svg>
					{$tFallback('diff.sideBySide', 'Side')}
				</button>
				<button
					class="btn btn-xs {diffMode === 'unified' ? 'btn-active btn-accent' : 'btn-ghost'}"
					onclick={() => handleDiffModeChange('unified')}
					title={$tFallback('diff.unified', 'Unified')}
				>
					<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M4 6h16M4 10h16M4 14h16M4 18h16"
						/>
					</svg>
					{$tFallback('diff.unified', 'Unified')}
				</button>
				<button
					class="btn btn-xs {diffMode === 'context' ? 'btn-active btn-accent' : 'btn-ghost'}"
					onclick={() => handleDiffModeChange('context')}
					title={$tFallback('diff.context', 'Context')}
				>
					<svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
						/>
					</svg>
					{$tFallback('diff.context', 'Context')}
				</button>
			</div>
		</div>
	</div>
	{/snippet}

	<!-- Right side: Options -->
	{#snippet right()}
	<div class="flex items-center gap-3">
		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('diff.ignoreWhitespace', 'Whitespace')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={ignoreWhitespace}
				onchange={toggleIgnoreWhitespace}
			/>
		</label>

		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('diff.ignoreCase', 'Case')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={ignoreCaseChanges}
				onchange={toggleIgnoreCaseChanges}
			/>
		</label>

		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('diff.lineNumbers', 'Lines')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={showLineNumbers}
				onchange={toggleShowLineNumbers}
			/>
		</label>
	</div>
	{/snippet}
</BaseNavBar>
