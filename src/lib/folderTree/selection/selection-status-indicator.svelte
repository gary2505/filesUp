<!--
  Selection Status Indicator
  Shows current selection state and statistics
-->
<script lang="ts">
	import type { createSelection } from '$lib/P2/store/selection.store';

	interface Props {
		selection: ReturnType<typeof createSelection>;
		totalItems: number;
		showDetailed?: boolean;
	}

	let { selection, totalItems, showDetailed = false }: Props = $props();

	// Reactive state from selection store
	let selectionState = $derived($selection);
	let hasSelectionValue = $derived(selectionState.selected.size > 0);

	// Get stats reactively
	let stats = $derived(selection.getSelectionStats(totalItems));

	// Format selection mode for display
	let modeDisplay = $derived((() => {
		switch (selectionState.mode) {
			case 'single':
				return 'Single';
			case 'multi':
				return 'Multi';
			case 'range':
				return 'Range';
			default:
				return 'None';
		}
	})());

	// Selection summary text
	let summaryText = $derived((() => {
		if (!hasSelectionValue) return 'No selection';

		const { selected, total, percentage } = stats;
		if (selected === total) return `All ${total} selected`;
		if (selected === 1) return '1 item selected';
		return `${selected} of ${total} selected (${percentage}%)`;
	})());

	// CSS classes based on selection state
	let statusClasses = $derived((() => {
		const base = 'selection-status transition-all duration-200';
		if (!hasSelectionValue) return `${base} no-selection`;
		if (stats.selected === stats.total) return `${base} all-selected`;
		return `${base} has-selection`;
	})());
</script>

<div class={statusClasses} role="status" aria-live="polite">
	<div class="status-content">
		<!-- Selection count and percentage -->
		<div class="selection-summary">
			<span class="summary-text">{summaryText}</span>
			{#if hasSelectionValue && showDetailed}
				<span class="selection-mode badge badge-sm badge-ghost">
					{modeDisplay}
				</span>
			{/if}
		</div>

		{#if showDetailed && hasSelectionValue}
			<!-- Detailed selection info -->
			<div class="selection-details">
				<div class="progress-container">
					<progress
						class="progress progress-primary w-20 h-2"
						value={stats.selected}
						max={stats.total}
						aria-label="Selection progress"
					></progress>
					<span class="progress-text text-xs opacity-70">
						{stats.percentage}%
					</span>
				</div>
			</div>
		{/if}
	</div>
</div>

<style lang="postcss">
	.selection-status {
		@apply flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm;
		@apply border border-base-300 bg-base-100;
		min-width: 120px;
	}

	.selection-status.no-selection {
		@apply text-base-content/60 border-base-200;
	}

	.selection-status.has-selection {
		@apply text-primary border-primary/30 bg-primary/5;
	}

	.selection-status.all-selected {
		@apply text-success border-success/30 bg-success/5;
	}

	.status-content {
		@apply flex items-center gap-2 w-full;
	}

	.selection-summary {
		@apply flex items-center gap-2 flex-grow;
	}

	.summary-text {
		@apply font-medium;
	}

	.selection-details {
		@apply flex items-center gap-2;
	}

	.progress-container {
		@apply flex items-center gap-1;
	}

	.progress-text {
		@apply tabular-nums;
	}

	/* High contrast mode support */
	@media (prefers-contrast: high) {
		.selection-status {
			@apply border-2;
		}

		.selection-status.has-selection {
			@apply border-primary;
		}

		.selection-status.all-selected {
			@apply border-success;
		}
	}

	/* Reduced motion support */
	@media (prefers-reduced-motion: reduce) {
		.selection-status {
			transition: none;
		}
	}
</style>
