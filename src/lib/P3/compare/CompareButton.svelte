<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/compare/CompareButton.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  P2↔P3 compare button with dropdown for options.
  Shows stop button when comparison is active.

USED BY:
  - src/lib/P3/compare/P3Toolbar.svelte

PATTERN:
  - Svelte 5 with runes ($derived, $effect)
  - DaisyUI dropdown component

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { compareActive, compareLoading, comparePhase, startCompare, stopCompare } from './store';
	import { runComparison, cancelComparison } from './engine';
	import CompareDropdown from './CompareDropdown.svelte';

	// Reactive state
	let isActive = $derived($compareActive);
	let isLoading = $derived($compareLoading);
	let phase = $derived($comparePhase);

	// Dropdown state
	let dropdownOpen = $state(false);

	function toggleDropdown() {
		dropdownOpen = !dropdownOpen;
	}

	function closeDropdown() {
		dropdownOpen = false;
	}

	async function handleStartCompare() {
		closeDropdown();
		startCompare();
		await runComparison();
	}

	function handleStopCompare() {
		cancelComparison();
		stopCompare();
	}
</script>

<div class="flex flex-col items-center gap-1 w-full px-1">
	<!-- Stop Button (visible when active) -->
	{#if isActive}
		<button
			class="btn btn-xs btn-circle btn-error"
			onclick={handleStopCompare}
			title="Stop the current folder comparison"
			disabled={!isLoading}
		>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				class="h-3 w-3"
				fill="none"
				viewBox="0 0 24 24"
				stroke="currentColor"
			>
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M6 18L18 6M6 6l12 12"
				/>
			</svg>
		</button>
	{/if}

	<!-- Compare Button with Dropdown -->
	<div class="dropdown dropdown-right">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<button
			tabindex="0"
			class="btn btn-xs btn-ghost flex flex-col items-center gap-0.5 h-auto py-1"
			class:btn-primary={isActive}
			onclick={toggleDropdown}
			title="Compare folder structure between P2 and P3 with Comparison options"
		>
			<span class="text-[10px] font-medium">P2↔P3</span>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				class="h-2 w-2"
				fill="none"
				viewBox="0 0 24 24"
				stroke="currentColor"
			>
				<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
			</svg>
		</button>

		{#if dropdownOpen}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div
				tabindex="0"
				class="dropdown-content z-[63] menu p-0 shadow-xl bg-base-200 rounded-box w-80"
				style="position: fixed; left: 50px;"
			>
				<CompareDropdown onstart={handleStartCompare} onclose={closeDropdown} />
			</div>
		{/if}
	</div>

	<!-- Loading indicator -->
	{#if isLoading}
		<span class="loading loading-spinner loading-xs"></span>
	{/if}
</div>

<!-- Click outside to close -->
{#if dropdownOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="fixed inset-0 z-[67]" onclick={closeDropdown}></div>
{/if}
