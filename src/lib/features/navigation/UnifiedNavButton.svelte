<!--
  Unified Navigation Button - Finder-style single button
  Automatically switches between Back (←) and Up (↑) based on context
  
  Based on existing button patterns from FolderTreeNavBar.svelte (lines 282-327)
  
  Rules:
  - If history.length > 0: Show Back arrow (←)
  - If history.length === 0 && has parent: Show Up arrow (↑)
  - If at root && no history: Disabled
-->
<script lang="ts">
	import type { PanelId } from '$lib/P2/NavigationHistory/ephemeral';
	import { navHistory } from '$lib/P2/NavigationHistory/ephemeral';
	import { parentOf, folderName } from '$lib/P2/NavigationHistory/pathUtils';
	let {
		panel = 'P2',
		onback,
		onup,
	}: {
		panel?: PanelId;
		onback?: () => void;
		onup?: () => void;
	} = $props();

	// Reactive state based on history
	let entry = $derived($navHistory[panel]);
	let hasBack = $derived((entry?.back?.length ?? 0) > 0);
	let curPath = $derived(entry?.current?.path ?? '');
	let parent = $derived(curPath ? parentOf(curPath) : null);
	// ✅ FIX: Get backPath directly from store (reactive) instead of using peekBack (non-reactive get())
	let backPath = $derived(entry?.back?.at(-1)?.path ?? null);

	// Button mode logic (Finder-style)
	let isBackMode = $derived(hasBack); // Back takes priority when available
	let isUpMode = $derived(!hasBack && !!parent); // Up when no history but has parent
	let isDisabled = $derived(!isBackMode && !isUpMode); // Disabled at root with no history

	// Tooltip text with folder names
	let tooltip = $derived(isBackMode
		? `Back to ${folderName(backPath || '')} (Alt+← / ↑)`
		: isUpMode
			? `Go to ${folderName(parent || '')} (Alt+↑)`
			: 'At root level');

	// Aria label for accessibility
	let ariaLabel = $derived(isBackMode ? 'Back' : isUpMode ? 'Up' : 'Navigation disabled');

	function onClick() {
		if (isBackMode) {
			onback?.();
		} else if (isUpMode) {
			onup?.();
		}
	}
</script>

<!-- Button matches existing nav-button styling from FolderTreeNavBar -->
<button
	type="button"
	class="nav-button"
	class:nav-button--disabled={isDisabled}
	disabled={isDisabled}
	onclick={onClick}
	title={tooltip}
	aria-label={ariaLabel}
	data-testid={`unified-nav-${panel}`}
>
	<!-- Navigation arrow - changes based on mode -->
	<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
		{#if isUpMode}
			<!-- Up arrow when in up mode -->
			<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 15l7-7 7 7" />
		{:else}
			<!-- Back arrow with leg (mirrors forward arrow) - shown for back mode or disabled state -->
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				stroke-width="2"
				d="M20 12H4m8 8l-8-8 8-8"
			/>
		{/if}
	</svg>
</button>

<style>
	/* Reuse existing nav-button styles from FolderTreeNavBar */
	.nav-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: 4px;
		background: transparent;
		color: currentColor;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.nav-button:hover:not(:disabled) {
		background: rgba(0, 0, 0, 0.05);
		border-color: rgba(0, 0, 0, 0.1);
	}

	.nav-button:active:not(:disabled) {
		background: rgba(0, 0, 0, 0.1);
		transform: scale(0.95);
	}

	.nav-button--disabled,
	.nav-button:disabled {
		opacity: 0.4;
		cursor: default; /* No red circle - just grey arrow */
		pointer-events: none; /* Prevent any interaction */
	}

	/* Focus visible for keyboard navigation */
	.nav-button:focus-visible {
		outline: 2px solid var(--color-primary, #3b82f6);
		outline-offset: 2px;
	}
</style>
