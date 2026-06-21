<!--
  TypeAheadSearch Component
  Visual indicator for active type-ahead search
-->
<script lang="ts">
	import type { TypeAheadSearchState } from '$lib/keyboard/type-ahead-search';

	let { searchState, position = 'top-right', showMatchCount = true, autoHide = true }: {
		searchState: TypeAheadSearchState;
		position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
		showMatchCount?: boolean;
		autoHide?: boolean;
	} = $props();

	let isVisible = $derived(searchState.isActive && searchState.query.length > 0);
	let hasMatches = $derived(searchState.matches.length > 0);
	let matchText = $derived(showMatchCount
		? `${searchState.matches.length} match${searchState.matches.length !== 1 ? 'es' : ''}`
		: '');

	// Position classes
	let positionClasses = $derived({
		'top-left': 'top-2 left-2',
		'top-right': 'top-2 right-2',
		'bottom-left': 'bottom-2 left-2',
		'bottom-right': 'bottom-2 right-2'
	}[position]);
</script>

{#if isVisible || !autoHide}
	<div
		class="type-ahead-search fixed z-50 {positionClasses}"
		class:visible={isVisible}
		class:has-matches={hasMatches}
		role="status"
		aria-live="polite"
		aria-label="Type-ahead search"
	>
		<div
			class="search-content bg-base-300 border border-base-content/20 rounded-lg shadow-lg px-3 py-2 flex items-center gap-2 min-w-[200px]"
		>
			<!-- Search Icon -->
			<div class="search-icon text-base-content/60">
				<svg
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
				>
					<circle cx="11" cy="11" r="8" />
					<path d="m21 21-4.35-4.35" />
				</svg>
			</div>

			<!-- Search Query -->
			<div class="search-query flex-1">
				<span class="text-sm font-mono text-base-content">{searchState.query}</span>
				<span class="search-cursor animate-pulse">|</span>
			</div>

			<!-- Match Count -->
			{#if showMatchCount}
				<div class="match-count text-xs text-base-content/70">
					{#if hasMatches}
						<span class="text-success">{matchText}</span>
					{:else}
						<span class="text-error">No matches</span>
					{/if}
				</div>
			{/if}
		</div>

		<!-- Help Text -->
		<div class="search-help mt-1 text-xs text-base-content/50 text-center">
			<kbd class="kbd kbd-xs">F3</kbd> next •
			<kbd class="kbd kbd-xs">Esc</kbd> clear •
			<kbd class="kbd kbd-xs">⌫</kbd> backspace
		</div>
	</div>
{/if}

<style lang="postcss">
	.type-ahead-search {
		pointer-events: none; /* Don't interfere with underlying interactions */
		opacity: 0;
		transform: translateY(-10px);
		transition: all 0.2s ease-out;
	}

	.type-ahead-search.visible {
		opacity: 1;
		transform: translateY(0);
	}

	.search-cursor {
		@apply text-primary;
	}

	.search-content {
		backdrop-filter: blur(8px);
		@apply bg-base-300/95;
	}

	.type-ahead-search.has-matches .search-content {
		@apply border-success/30 shadow-sm;
	}

	.type-ahead-search:not(.has-matches) .search-content {
		@apply border-error/30 shadow-sm;
	} /* High contrast mode support */
	@media (prefers-contrast: high) {
		.search-content {
			@apply bg-base-100 border-2;
		}

		.type-ahead-search.has-matches .search-content {
			@apply border-success;
		}

		.type-ahead-search:not(.has-matches) .search-content {
			@apply border-error;
		}
	}

	/* Reduced motion support */
	@media (prefers-reduced-motion: reduce) {
		.type-ahead-search {
			transition: none;
		}

		.search-cursor {
			animation: none;
		}
	}
</style>
