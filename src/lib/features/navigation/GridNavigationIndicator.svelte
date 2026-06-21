<!--
  GridNavigationIndicator Component
  Visual feedback for grid navigation state and mode
-->
<script lang="ts">
	import type { GridNavigationState } from '$lib/keyboard/grid-navigation';

	let { navigationState, position = 'bottom-right', showCoordinates = true, showMode = true, showDimensions = false, autoHide = true }: {
		navigationState: GridNavigationState;
		position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
		showCoordinates?: boolean;
		showMode?: boolean;
		showDimensions?: boolean;
		autoHide?: boolean;
	} = $props();

	let isVisible = $derived(navigationState.isActive && (!autoHide || showMode || showCoordinates));
	let currentPos = $derived(navigationState.position);
	let dimensions = $derived(navigationState.dimensions);
	let viewMode = $derived(navigationState.viewMode);

	// Position classes
	let positionClasses = $derived({
		'top-left': 'top-2 left-2',
		'top-right': 'top-2 right-2',
		'bottom-left': 'bottom-2 left-2',
		'bottom-right': 'bottom-2 right-2'
	}[position]);
</script>

{#if isVisible}
	<div
		class="grid-navigation-indicator fixed z-40 {positionClasses}"
		class:visible={isVisible}
		role="status"
		aria-live="polite"
		aria-label="Grid navigation indicator"
	>
		<div
			class="indicator-content bg-base-300 border border-base-content/20 rounded-lg shadow-lg px-3 py-2 flex items-center gap-3 min-w-[150px]"
		>
			<!-- View Mode Icon -->
			{#if showMode}
				<div class="view-mode-icon text-base-content/70" title="View mode: {viewMode}">
					{#if viewMode === 'grid'}
						<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
						>
							<rect x="3" y="3" width="7" height="7" />
							<rect x="14" y="3" width="7" height="7" />
							<rect x="3" y="14" width="7" height="7" />
							<rect x="14" y="14" width="7" height="7" />
						</svg>
					{:else}
						<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
						>
							<line x1="8" y1="6" x2="21" y2="6" />
							<line x1="8" y1="12" x2="21" y2="12" />
							<line x1="8" y1="18" x2="21" y2="18" />
							<line x1="3" y1="6" x2="3.01" y2="6" />
							<line x1="3" y1="12" x2="3.01" y2="12" />
							<line x1="3" y1="18" x2="3.01" y2="18" />
						</svg>
					{/if}
				</div>
			{/if}

			<!-- Position Coordinates -->
			{#if showCoordinates}
				<div class="coordinates text-sm font-mono text-base-content">
					<span class="row-col">
						{currentPos.row + 1},{currentPos.column + 1}
					</span>
					<span class="index text-base-content/60 ml-1">
						({currentPos.index + 1})
					</span>
				</div>
			{/if}

			<!-- Grid Dimensions -->
			{#if showDimensions}
				<div class="dimensions text-xs text-base-content/50">
					{dimensions.rows}×{dimensions.columns}
					<span class="total-items ml-1">
						({dimensions.totalItems} items)
					</span>
				</div>
			{/if}

			<!-- Navigation Mode Badge -->
			{#if navigationState.isActive}
				<div class="mode-badge">
					<div class="badge badge-primary badge-xs">NAV</div>
				</div>
			{/if}
		</div>
	</div>
{/if}

<style lang="postcss">
	.grid-navigation-indicator {
		pointer-events: none;
		transition: opacity 0.2s ease;
	}

	.indicator-content {
		backdrop-filter: blur(8px);
		@apply bg-base-300/95;
	}

	.view-mode-icon svg {
		transition: color 0.2s ease;
	}

	.coordinates {
		font-variant-numeric: tabular-nums;
	}

	.row-col {
		font-weight: 600;
	}

	.mode-badge .badge {
		font-size: 0.6rem;
		padding: 0.1rem 0.3rem;
	}

	/* High contrast mode support */
	@media (prefers-contrast: high) {
		.indicator-content {
			@apply bg-base-100 border-2 border-base-content;
		}

		.view-mode-icon svg {
			stroke-width: 3;
		}
	}

	/* Reduced motion support */
	@media (prefers-reduced-motion: reduce) {
		.grid-navigation-indicator {
			transition: none;
		}
	}
</style>
