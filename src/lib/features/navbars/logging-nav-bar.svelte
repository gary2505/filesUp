<!--
====================================================================
FILE: src/lib/features/navbars/logging-nav-bar.svelte
LINES: 192
USED BY: NOT USED (dead/legacy)
PURPOSE: Specialized navigation bar for system logging functionality with log level filtering, refresh controls, and log management operations
TRIGGER: Not currently triggered - component exists but not integrated into any layout
EVENT FLOW: UI → log control handlers → local state updates → no dispatch (component not used)
FUNCTIONS: handleLogLevelChange, handleClearLogs, handleExportLogs, handleRefreshLogs, toggleAutoRefresh, toggleRealTime, handleSearchLogs
CRITICAL:
- Component appears complete but not integrated into any tab layout
- Extends BaseNavBar with system logging specific controls and real-time features
- Uses i18n for all UI text labels and unified logging system for internal operations
====================================================================
-->
<script lang="ts">
	import BaseNavBar from './top-nav-bar.svelte';
	import { tFallback } from '$lib/features/languages/i18n';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	const log = createDebugLogger('LoggingNavBar');
	const SCOPE = 'ui' as const;

	// Logging-specific state
	let logLevel: 'all' | 'error' | 'warn' | 'info' | 'debug' = $state('all');
	let autoRefresh = $state(true);
	let refreshInterval = $state(5000); // 5 seconds
	let maxLogEntries = $state(1000);
	let isRealTime = $state(true);

	function handleLogLevelChange(level: 'all' | 'error' | 'warn' | 'info' | 'debug') {
		logLevel = level;
		log.debug(SCOPE, 'level.change', 'Log level changed', { level });
	}

	function handleClearLogs() {
		log.debug(SCOPE, 'logs.clear', 'Clear logs requested');
	}

	function handleExportLogs() {
		log.debug(SCOPE, 'logs.export', 'Export logs requested');
	}

	function handleRefreshLogs() {
		log.debug(SCOPE, 'logs.refresh', 'Manual refresh requested');
	}

	function toggleAutoRefresh() {
		autoRefresh = !autoRefresh;
		log.debug(SCOPE, 'refresh.auto', 'Auto refresh toggled', { autoRefresh });
	}

	function toggleRealTime() {
		isRealTime = !isRealTime;
		log.debug(SCOPE, 'realtime.toggle', 'Real-time mode toggled', { isRealTime });
	}

	function handleSearchLogs() {
		console.log('[LoggingNavBar] Search logs requested');
	}
</script>

<BaseNavBar title={$tFallback('logging.title', 'System Logs')} extraClasses="bg-info/5">
	<!-- Left side: Log controls -->
	{#snippet left()}
	<div class="flex items-center gap-2 ml-4">
		<button
			class="btn btn-sm btn-ghost"
			onclick={handleRefreshLogs}
			title={$tFallback('logging.refresh', 'Refresh Logs')}
			aria-label={$tFallback('logging.refresh', 'Refresh Logs')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
				/>
			</svg>
		</button>

		<button
			class="btn btn-sm btn-warning"
			onclick={handleClearLogs}
			title={$tFallback('logging.clear', 'Clear Logs')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
				/>
			</svg>
			{$tFallback('logging.clear', 'Clear')}
		</button>

		<button
			class="btn btn-sm btn-info"
			onclick={handleExportLogs}
			title={$tFallback('logging.export', 'Export Logs')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z"
				/>
			</svg>
			{$tFallback('logging.export', 'Export')}
		</button>

		<div class="divider divider-horizontal"></div>

		<button
			class="btn btn-sm btn-ghost"
			onclick={handleSearchLogs}
			title={$tFallback('logging.search', 'Search Logs')}
			aria-label={$tFallback('logging.search', 'Search Logs')}
		>
			<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
				/>
			</svg>
		</button>
	</div>
	{/snippet}

	<!-- Center: Log level filter -->
	{#snippet center()}
	<div class="flex items-center gap-4">
		<div class="flex items-center gap-2">
			<span class="text-sm font-medium">{$tFallback('logging.level', 'Level')}:</span>
			<div class="btn-group">
				<button
					class="btn btn-xs {logLevel === 'all' ? 'btn-active btn-info' : 'btn-ghost'}"
					onclick={() => handleLogLevelChange('all')}
					title={$tFallback('logging.showAll', 'Show All Logs')}
				>
					{$tFallback('logging.all', 'All')}
				</button>
				<button
					class="btn btn-xs {logLevel === 'error' ? 'btn-active btn-error' : 'btn-ghost'}"
					onclick={() => handleLogLevelChange('error')}
					title={$tFallback('logging.showErrors', 'Show Errors Only')}
				>
					{$tFallback('logging.error', 'Error')}
				</button>
				<button
					class="btn btn-xs {logLevel === 'warn' ? 'btn-active btn-warning' : 'btn-ghost'}"
					onclick={() => handleLogLevelChange('warn')}
					title={$tFallback('logging.showWarnings', 'Show Warnings')}
				>
					{$tFallback('logging.warn', 'Warn')}
				</button>
				<button
					class="btn btn-xs {logLevel === 'info' ? 'btn-active btn-info' : 'btn-ghost'}"
					onclick={() => handleLogLevelChange('info')}
					title={$tFallback('logging.showInfo', 'Show Info')}
				>
					{$tFallback('logging.info', 'Info')}
				</button>
				<button
					class="btn btn-xs {logLevel === 'debug' ? 'btn-active btn-neutral' : 'btn-ghost'}"
					onclick={() => handleLogLevelChange('debug')}
					title={$tFallback('logging.showDebug', 'Show Debug')}
				>
					{$tFallback('logging.debug', 'Debug')}
				</button>
			</div>
		</div>

		<!-- Max entries input -->
		<div class="flex items-center gap-2">
			<span class="text-sm font-medium">{$tFallback('logging.maxEntries', 'Max')}:</span>
			<input
				type="number"
				class="input input-xs w-16"
				bind:value={maxLogEntries}
				min="100"
				max="10000"
				step="100"
			/>
		</div>
	</div>
	{/snippet}

	<!-- Right side: Options -->
	{#snippet right()}
	<div class="flex items-center gap-3">
		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('logging.realTime', 'Live')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={isRealTime}
				onchange={toggleRealTime}
			/>
		</label>

		<label class="label cursor-pointer gap-2">
			<span class="label-text text-xs">{$tFallback('logging.autoRefresh', 'Auto')}</span>
			<input
				type="checkbox"
				class="checkbox checkbox-xs"
				checked={autoRefresh}
				onchange={toggleAutoRefresh}
			/>
		</label>

		{#if autoRefresh}
			<div class="flex items-center gap-1">
				<input
					type="range"
					class="range range-xs w-16"
					bind:value={refreshInterval}
					min="1000"
					max="30000"
					step="1000"
				/>
				<span class="text-xs text-base-content/70">{refreshInterval / 1000}s</span>
			</div>
		{/if}
	</div>
	{/snippet}
</BaseNavBar>
