<!--
  Screen reader announcements for navigation changes
  Provides live region updates for accessibility
-->
<script lang="ts">
	let {
		text = '',
		priority = 'polite',
		atomic = true,
		relevant = 'additions text'
	}: {
		text?: string;
		priority?: 'polite' | 'assertive';
		atomic?: boolean;
		relevant?: 'additions' | 'additions text' | 'all' | 'removals' | 'text' | null;
	} = $props();

	// Clear empty announcements
	let displayText = $derived(text.trim());
</script>

{#if displayText}
	<div
		class="sr-only"
		aria-live={priority}
		aria-atomic={atomic}
		aria-relevant={relevant}
		role="status"
	>
		{displayText}
	</div>
{/if}

<style>
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
</style>
