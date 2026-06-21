<!-- HeaderChevronMenu.svelte - Dropdown menu for column grouping -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { fade, scale } from 'svelte/transition';
	import { clickOutside } from '$lib/shared/clickOutside';
	import { _ } from 'svelte-i18n';
	import type { GroupBucket, GroupColumn } from '$lib/P2/store/grouping.store';
	import { getColumnFilters, toggleBucketFilter } from '$lib/P2/store/grouping.store';

	let {
		column,
		buckets = [],
		folderPath,
		onmenuOpened,
		onfiltersChanged
	}: {
		column: GroupColumn;
		buckets: GroupBucket[];
		folderPath: string;
		onmenuOpened?: (detail: { column: GroupColumn; isOnlyFiles: boolean }) => void;
		onfiltersChanged?: (detail: { column: GroupColumn; activeBuckets: Set<string>; isOnlyFiles: boolean }) => void;
	} = $props();

	// Determine if this is a right-side column (Size or Type)
	let isRightColumn = $derived(column === 'size' || column === 'type');



	// Translation key mappings for bucket IDs
	const bucketTranslationMap: Record<string, string> = {
		// Date buckets
		lastHour: 'groups.date.lastHour',
		today: 'groups.date.today',
		lastWeek: 'groups.date.lastWeek',
		lastMonth: 'groups.date.lastMonth',
		lastYear: 'groups.date.lastYear',
		older: 'groups.date.older',
		// Size buckets
		empty: 'groups.size.empty',
		tiny: 'groups.size.tiny',
		small: 'groups.size.small',
		medium: 'groups.size.medium',
		large: 'groups.size.large',
		veryLarge: 'groups.size.veryLarge',
		huge: 'groups.size.huge',
		massive: 'groups.size.massive',
		unspecified: 'groups.size.unspecified',
		// Type buckets
		'(folder)': 'groups.type.folders',
		'(no extension)': 'groups.type.noExtension',
		// Name buckets
		'#': 'groups.name.numbers',
		other: 'groups.name.other'
	};

	function translateBucketLabel(bucket: GroupBucket): string {
		const key = bucketTranslationMap[bucket.id];
		if (key) {
			const translated = $_?.(key);
			// If translation fails (returns key, undefined, or contains the key path), use original label
			if (!translated || translated === key || translated.includes('groups.')) {
				return bucket.label;
			}
			return translated;
		}
		// For dynamic buckets (extensions like PNG, JPG), use original label
		return bucket.label;
	}

	let buttonRef = $state<HTMLButtonElement | null>(null);
	let menuRef = $state<HTMLDivElement | null>(null);
	let dropdownOpen = $state(false);
	let isOnlyFiles = $state(false); // Toggle for "Only Files" filter - must match grouping behavior

	// Track which buckets are checked
	let checkedBuckets = $state(new Set<string>());

	// Tri-state logic for select all checkbox
	let totalBuckets = $derived(buckets.length);
	let selectedCount = $derived(checkedBuckets.size);
	let triState = $derived((
		selectedCount === 0
			? 'unchecked'
			: selectedCount === totalBuckets && totalBuckets > 0
				? 'checked'
				: 'mixed'
	) as 'unchecked' | 'mixed' | 'checked');
	let dynamicTooltip = $derived(triState === 'checked' ? 'Unselect All' : 'Select All');

	// Load initial checked state from store
	onMount(() => {
		checkedBuckets = new Set(getColumnFilters(column));

		// ESC key handler
		const handleEscape = (e: KeyboardEvent) => {
			if (e.key === 'Escape' && dropdownOpen) {
				e.preventDefault();
				e.stopPropagation();
				closeMenu();
			}
		};
		document.addEventListener('keydown', handleEscape, true);

		return () => {
			document.removeEventListener('keydown', handleEscape, true);
		};
	});

	function toggleMenu(event: MouseEvent) {
		event.stopPropagation();
		dropdownOpen = !dropdownOpen;

		// Dispatch event when opening to load buckets
		if (dropdownOpen) {
			onmenuOpened?.({ column, isOnlyFiles });
		}
	}

	function closeMenu() {
		dropdownOpen = false;
	}

	function handleBucketToggle(bucketId: string) {
		if (checkedBuckets.has(bucketId)) {
			checkedBuckets.delete(bucketId);
		} else {
			checkedBuckets.add(bucketId);
		}

		console.log('[HeaderChevronMenu] ✅ FILTER TOGGLED:', {
			bucketId,
			nowChecked: checkedBuckets.has(bucketId),
			activeFilters: Array.from(checkedBuckets)
		});
		checkedBuckets = checkedBuckets; // Trigger reactivity

		// Update store
		toggleBucketFilter(column, bucketId);

		// Dispatch event to parent with 300ms delay
		setTimeout(() => {
			onfiltersChanged?.({
				column,
				activeBuckets: new Set(checkedBuckets),
				isOnlyFiles
			});
		}, 300);
	}

	function clearAll() {
		checkedBuckets.clear();
		checkedBuckets = checkedBuckets;

		// Clear all filters for this column
		buckets.forEach((bucket) => {
			if (getColumnFilters(column).has(bucket.id)) {
				toggleBucketFilter(column, bucket.id);
			}
		});

		setTimeout(() => {
			onfiltersChanged?.({
				column,
				activeBuckets: new Set(),
				isOnlyFiles
			});
		}, 300);
	}

	function selectAll() {
		checkedBuckets = new Set(buckets.map((b) => b.id));

		// Update store for all buckets
		buckets.forEach((bucket) => {
			if (!getColumnFilters(column).has(bucket.id)) {
				toggleBucketFilter(column, bucket.id);
			}
		});

		setTimeout(() => {
			onfiltersChanged?.({
				column,
				activeBuckets: new Set(checkedBuckets),
				isOnlyFiles
			});
		}, 300);
	}

	// Reactive: sync with store changes
	$effect(() => {
		const storeFilters = getColumnFilters(column);
		if (
			storeFilters.size !== checkedBuckets.size ||
			![...storeFilters].every((id) => checkedBuckets.has(id))
		) {
			checkedBuckets = new Set(storeFilters);
		}
	});

	// Debug logging removed for noise reduction
</script>

<!-- Chevron button in table header -->
<div class="relative inline-block">
	<button
		bind:this={buttonRef}
		class="chevron-button"
		class:has-active={checkedBuckets.size > 0 && !dropdownOpen}
		onclick={toggleMenu}
		aria-label="Group by {column}"
		title="Group by {column}"
		type="button"
	>
		<svg
			class="w-3 h-3 transition-transform {dropdownOpen ? 'rotate-180' : ''}"
			fill="none"
			stroke="currentColor"
			viewBox="0 0 24 24"
			stroke-width="3"
		>
			<path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
		</svg>
	</button>

	<!-- Dropdown Menu -->
	{#if dropdownOpen}
		<div
			id="cell-chevron-menu"
			bind:this={menuRef}
			class="menu-dropdown absolute mt-1 border-2 border-base-300 rounded-lg shadow-2xl z-50 min-w-[200px] max-h-[400px] overflow-y-auto"
			class:left-0={!isRightColumn}
			class:right-0={isRightColumn}
			style="background-color: #ffffff !important;"
			use:clickOutside={closeMenu}
		>
			<!-- Header Row: Join buttons with tri-state checkbox (left) + Only Files (center) + X close (right) -->
			<div
				id="cell-chevron-menu-header"
				class="menu-header sticky top-0 border-b border-base-300 px-3 py-2 z-10"
			>
				<div class="flex items-center justify-between gap-2">
					<!-- Left: Tri-state checkbox -->
					<button
						class="btn btn-sm btn-ghost w-6 h-6 p-0 min-h-0 hover:bg-transparent flex-shrink-0"
						title={dynamicTooltip}
						aria-label={dynamicTooltip}
						type="button"
						onclick={() => {
							if (triState === 'checked' || triState === 'mixed') {
								clearAll();
							} else {
								selectAll();
							}
						}}
					>
						<div
							class="w-4 h-4 border border-base-content/30 bg-base-100 flex items-center justify-center text-sm font-bold rounded-sm"
						>
							{#if triState === 'checked'}
								<span class="text-success">✓</span>
							{:else if triState === 'mixed'}
								<span class="text-warning">–</span>
							{:else}
								<span class="sr-only">None selected</span>
							{/if}
						</div>
					</button>

					<!-- Center: Only Files toggle button -->
					<button
						class="only-files-toggle flex-1"
						class:active={isOnlyFiles}
						title={isOnlyFiles ? 'Showing only files' : 'Showing all items'}
						aria-label="Toggle only files filter"
						type="button"
						onclick={() => {
							isOnlyFiles = !isOnlyFiles;
							setTimeout(() => {
								onfiltersChanged?.({
									column,
									activeBuckets: new Set(checkedBuckets),
									isOnlyFiles
								});
							}, 300);
						}}
					>
						<span class="text-xs font-medium">Only Files</span>
						<svg
							class="w-4 h-4 ml-1"
							fill="none"
							stroke="currentColor"
							viewBox="0 0 24 24"
							stroke-width="2"
						>
							<circle cx="12" cy="12" r="10" stroke="currentColor" />
							{#if isOnlyFiles}
								<path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4" />
							{/if}
						</svg>
					</button>

					<!-- Right: X close button -->
					<button
						class="btn btn-sm btn-ghost w-5 h-5 p-0 min-h-0 hover:bg-transparent flex-shrink-0"
						title="Close"
						aria-label="Close menu"
						type="button"
						onclick={closeMenu}
					>
						<svg
							class="w-3 h-3"
							fill="none"
							stroke="currentColor"
							viewBox="0 0 24 24"
							stroke-width="2"
						>
							<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
						</svg>
					</button>
				</div>
			</div>

			<!-- Bucket List -->
			<div class="py-1">
				{#if buckets.length === 0}
					<div class="px-3 py-2 text-sm text-base-content/50">No groups available</div>
				{:else}
					{#each buckets as bucket (bucket.id)}
						<label
							class="flex items-center gap-2 px-3 py-2 hover:bg-base-200 cursor-pointer transition-colors"
						>
							<input
								type="checkbox"
								class="checkbox checkbox-sm checkbox-primary"
								checked={checkedBuckets.has(bucket.id)}
						onchange={() => handleBucketToggle(bucket.id)}
							/>
							<span class="text-sm flex-1 text-base-content">{translateBucketLabel(bucket)}</span>
							<span class="text-xs text-base-content/70">({bucket.count})</span>
						</label>
					{/each}
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.chevron-button {
		display: flex;
		align-items: center;
		justify-content: center;

		width: 1.5rem;
		height: 1.5rem;
		border-radius: 9999px;
		border: none;
		cursor: pointer;

		/* Always solid background */
		background-color: hsl(var(--b3) / 0.9);
		color: hsl(var(--bc) / 0.9);

		transition:
			background-color 0.12s ease-out,
			color 0.12s ease-out,
			transform 0.12s ease-out;
	}

	.chevron-button:hover {
		background-color: hsl(var(--b3));
	}

	.chevron-button.has-active {
		/* Warning indicator when filters are active and menu is closed */
		background-color: rgb(251 146 60); /* orange-400 */
		color: rgb(255 255 255); /* white */
		box-shadow: 0 0 0 2px rgb(251 146 60 / 0.3); /* orange glow */
	}

	.chevron-button.has-active:hover {
		background-color: rgb(249 115 22); /* orange-500 - darker on hover */
	}

	.menu-dropdown {
		/* Force solid white background */
		background: #ffffff !important;
		background-color: #ffffff !important;
		color: #1f2937 !important;
		opacity: 1 !important;

		/* Kill glass / blur effects */
		backdrop-filter: none !important;
		-webkit-backdrop-filter: none !important;

		scrollbar-width: thin;
	}

	.menu-header {
		background: #ffffff !important;
		background-color: #ffffff !important;
	}

	/* Only Files toggle button */
	.only-files-toggle {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.25rem;
		padding: 0.25rem 0.75rem;
		border-radius: 0.5rem;
		border: 1px solid hsl(var(--bc) / 0.2);
		background-color: rgb(240 253 244); /* bg-green-50 - permanent */
		cursor: pointer;
		transition: all 0.15s ease;
		font-size: 0.75rem;
		white-space: nowrap;
	}

	.only-files-toggle:hover {
		background-color: rgb(220 252 231); /* bg-green-100 on hover */
	}

	.only-files-toggle.active {
		background-color: rgb(187 247 208); /* bg-green-200 */
		border-color: rgb(34 197 94); /* green-500 */
		color: rgb(22 101 52); /* green-900 */
	}

	.menu-dropdown::-webkit-scrollbar {
		width: 6px;
	}

	.menu-dropdown::-webkit-scrollbar-track {
		background: transparent;
	}

	.menu-dropdown::-webkit-scrollbar-thumb {
		background: hsl(var(--bc) / 0.2);
		border-radius: 3px;
	}

	.menu-dropdown::-webkit-scrollbar-thumb:hover {
		background: hsl(var(--bc) / 0.3);
	}
</style>
