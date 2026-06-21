<!--
FILE: src/lib/db1hub/import-export/ImportExportPanel.svelte
PURPOSE: One Import / Export Center — shared 7-step workflow for all drivers.
         Opened as a P2 workspace tab (kind='import-export').
         Driver adapters gate format/mode options via DRIVER_CAPABILITIES.

STEPS: direction → source → format → mapping → preview → review → run
-->
<script lang="ts">
	// 🔍 SEARCH: "ImportExportPanel" | "import-export center" | "7-step import export"
	// CRITICAL for next agent:
	// 1) All capability gating comes from DRIVER_CAPABILITIES — never hardcode driver names in template
	// 2) Never show a format not listed in driver caps.exportFormats / caps.importFormats
	// 3) NoSQL Object mode (MongoDB/Redis/Cassandra) skips column-mapping step
	// 4) 'backup' and 'restore' directions go directly to native_dump mode — skip format selector
	// 5) 'transfer' direction requires a targetConnectionId to be set before proceeding past source step

	import { untrack } from 'svelte';
	import {
		type ImportExportState,
		type ImportExportDirection,
		type ImportExportStep,
		type ExportFormat,
		type ImportFormat,
		makeDefaultImportExportState,
		getDriverCapabilities,
	} from './import-export.types';

	import IEStepDirection from './steps/IEStepDirection.svelte';
	import IEStepSource from './steps/IEStepSource.svelte';
	import IEStepFormat from './steps/IEStepFormat.svelte';
	import IEStepMapping from './steps/IEStepMapping.svelte';
	import IEStepPreview from './steps/IEStepPreview.svelte';
	import IEStepReview from './steps/IEStepReview.svelte';
	import IEStepRun from './steps/IEStepRun.svelte';

	interface Props {
		connectionId: string;
		driver: string;
		// Optional: pre-populate objectName (opened from table/collection context menu)
		initialObjectName?: string;
		// Optional: pre-select direction (opened from context menu Export Data / Import Data)
		initialDirection?: ImportExportDirection;
	}

	let {
		connectionId,
		driver,
		initialObjectName = '',
		initialDirection = 'export',
	}: Props = $props();

	let state = $state<ImportExportState>(
		untrack(() => makeDefaultImportExportState(connectionId, driver, initialDirection))
	);

	// 🔍 SEARCH: "ie caps" — driver capabilities for this session
	let caps = $derived(getDriverCapabilities(driver));

	// ── Step order ──────────────────────────────────────────────────────
	// CRITICAL: NoSQL Object mode skips mapping step (no column table to map)
	// backup/restore directions skip format + mapping steps
	const ALL_STEPS: ImportExportStep[] = ['direction', 'source', 'format', 'mapping', 'preview', 'review', 'run'];

	let visibleSteps = $derived((() => {
		const steps: ImportExportStep[] = ['direction', 'source'];
		if (state.direction !== 'backup' && state.direction !== 'restore') {
			steps.push('format');
		}
		if (!caps.usesNoSqlObjectMode && state.direction === 'import') {
			steps.push('mapping');
		}
		steps.push('preview', 'review', 'run');
		return steps;
	})());

	let currentStepIndex = $derived(visibleSteps.indexOf(state.step));

	// ── Navigation ──────────────────────────────────────────────────────

	function goNext() {
		const nextIdx = currentStepIndex + 1;
		if (nextIdx < visibleSteps.length) {
			state = { ...state, step: visibleSteps[nextIdx] };
		}
	}

	function goBack() {
		const prevIdx = currentStepIndex - 1;
		if (prevIdx >= 0) {
			state = { ...state, step: visibleSteps[prevIdx] };
		}
	}

	function goToStep(step: ImportExportStep) {
		if (visibleSteps.includes(step)) {
			state = { ...state, step };
		}
	}

	// ── State patching (passed as callbacks to child steps) ─────────────

	function patch(partial: Partial<ImportExportState>) {
		state = { ...state, ...partial };
	}

	// ── Initialize objectName from prop ─────────────────────────────────

	$effect.pre(() => {
		untrack(() => {
			if (initialObjectName) {
				state = { ...state, objectName: initialObjectName };
			}
		});
	});

	// ── Step labels ──────────────────────────────────────────────────────

	const STEP_LABELS: Record<ImportExportStep, string> = {
		direction: 'Direction',
		source:    'Source',
		format:    'Format',
		mapping:   'Mapping',
		preview:   'Preview',
		review:    'Review',
		run:       'Run',
	};
</script>

<!-- 🔍 SEARCH: "import-export panel root" -->
<div class="flex flex-col h-full min-h-0 bg-base-100">

	<!-- Header -->
	<div class="flex items-center justify-between px-4 py-2 border-b border-base-300 shrink-0">
		<div class="flex flex-col gap-0.5">
			<span class="text-sm font-semibold">Import / Export</span>
			<span class="text-[11px] opacity-50">{caps.databaseTermSingular} · {driver}</span>
		</div>

		<!-- Step breadcrumb -->
		<nav class="flex items-center gap-1" aria-label="Import/export steps">
			{#each visibleSteps as step, i}
				{#if i > 0}
					<span class="opacity-30 text-xs">›</span>
				{/if}
				<button
					type="button"
					class="text-xs px-2 py-0.5 rounded transition-colors"
					class:bg-primary={state.step === step}
					class:text-primary-content={state.step === step}
					class:opacity-50={visibleSteps.indexOf(step) > currentStepIndex && !state.running}
					class:cursor-default={visibleSteps.indexOf(step) > currentStepIndex}
					disabled={visibleSteps.indexOf(step) > currentStepIndex || state.running}
					onclick={() => goToStep(step)}
				>
					{STEP_LABELS[step]}
				</button>
			{/each}
		</nav>
	</div>

	<!-- Step content -->
	<div class="flex-1 min-h-0 overflow-y-auto p-4">
		{#if state.step === 'direction'}
			<IEStepDirection {state} {caps} {patch} />
		{:else if state.step === 'source'}
			<IEStepSource {state} {caps} {patch} />
		{:else if state.step === 'format'}
			<IEStepFormat {state} {caps} {patch} />
		{:else if state.step === 'mapping'}
			<IEStepMapping {state} {caps} {patch} />
		{:else if state.step === 'preview'}
			<IEStepPreview {state} {caps} {patch} />
		{:else if state.step === 'review'}
			<IEStepReview {state} {caps} {patch} />
		{:else if state.step === 'run'}
			<IEStepRun {state} {caps} {patch} />
		{/if}
	</div>

	<!-- Footer nav (Back / Next / Start) -->
	{#if state.step !== 'run'}
		<div class="flex items-center justify-between px-4 py-2 border-t border-base-300 shrink-0">
			<button
				type="button"
				class="btn btn-ghost btn-sm"
				disabled={currentStepIndex === 0}
				onclick={goBack}
			>
				← Back
			</button>

			{#if state.step === 'review'}
				<!-- Last step before run — show Start button -->
				<button
					type="button"
					class="btn btn-primary btn-sm"
					onclick={goNext}
				>
					{state.direction === 'export' ? 'Start Export' :
					 state.direction === 'import' ? 'Start Import' :
					 state.direction === 'transfer' ? 'Start Transfer' :
					 state.direction === 'backup' ? 'Start Backup' : 'Start Restore'}
				</button>
			{:else}
				<button
					type="button"
					class="btn btn-primary btn-sm"
					onclick={goNext}
				>
					Next →
				</button>
			{/if}
		</div>
	{/if}
</div>
