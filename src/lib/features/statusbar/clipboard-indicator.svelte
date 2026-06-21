<script lang="ts">
	import { onDestroy } from 'svelte';
	import { clipboardSummary } from '$lib/features/clipboard/clipboard.store';
	import type { ClipSummary } from '$lib/features/clipboard/clipboard.store';
	import { openClipboardListSnackbar, closeClipboardListSnackbar, clipboardListSnackbarStore } from './clipboard-list-snackbar.store';

	const PULSE_MS = 250;
	const IDLE_FADE_MS = 200;

	let summary: ClipSummary = $state({
		hasItems: false,
		count: 0,
		kind: null,
		primaryName: null,
		tooltip: 'Clipboard is empty',
		ts: 0
	});

	let justPulsed = $state(false);
	let lastTs = 0;
	let pulseTimeout: ReturnType<typeof setTimeout> | null = null;
	let showSnackbar = false;
	$effect(() => { showSnackbar = $clipboardListSnackbarStore.visible; });

	const unsubscribe = clipboardSummary.subscribe(($summary) => {
		summary = $summary;

		if ($summary.hasItems && $summary.ts && $summary.ts !== lastTs) {
			lastTs = $summary.ts;
			triggerPulse();
		} else if (!$summary.hasItems) {
			// Reset pulse state when clipboard is cleared
			lastTs = 0;
			showSnackbar = false; // Close snackbar when clipboard cleared
		}
	});

	function triggerPulse() {
		if (pulseTimeout) {
			clearTimeout(pulseTimeout);
			pulseTimeout = null;
		}

		justPulsed = true;

		pulseTimeout = setTimeout(() => {
			justPulsed = false;
			pulseTimeout = null;
		}, PULSE_MS + IDLE_FADE_MS);
	}

	function handleContextMenu(e: MouseEvent) {
		if (summary.hasItems) {
			e.preventDefault();
			openClipboardListSnackbar();
		}
	}

	function handleClick() {
		if (summary.hasItems) {
			if (showSnackbar) {
				closeClipboardListSnackbar();
			} else {
				openClipboardListSnackbar();
			}
		}
	}

	onDestroy(() => {
		unsubscribe();
		if (pulseTimeout) {
			clearTimeout(pulseTimeout);
			pulseTimeout = null;
		}
	});

	let isEmpty = $derived(!summary.hasItems);
	let label = $derived.by(() => {
		if (isEmpty) return 'Clipboard';
		if (summary.count === 1 && summary.primaryName) return summary.primaryName;
		return `${summary.count} items`;
	});

	let kindLabel = $derived(summary.kind === 'Cut' ? 'Cut' : summary.kind === 'Copy' ? 'Copied' : '');
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="clipboard-pill"
	class:pulsed={justPulsed && !isEmpty}
	class:empty={isEmpty}
	class:clickable={!isEmpty}
	title={isEmpty ? summary.tooltip : `${summary.tooltip} (click to view items)`}
	aria-live="polite"
	oncontextmenu={handleContextMenu}
	onclick={handleClick}
>
	<div class="indicator" class:pulsed={justPulsed && !isEmpty} class:empty={isEmpty}></div>

	{#if !isEmpty && kindLabel}
		<span class="kind">{kindLabel}</span>
	{/if}

	<span class="label">{label}</span>
</div>

<!-- ClipboardListSnackbar now mounted globally in Tab1Layout -->

<style>
	.clipboard-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.375rem 0.75rem;
		border-radius: 9999px;
		border: 1px solid oklch(var(--bc) / 0.15);
		background: oklch(var(--b2));
		font-size: 11px;
		line-height: 1;
		box-shadow: 0 1px 2px oklch(var(--bc) / 0.08);
		transition:
			transform 0.2s ease,
			background 0.2s ease,
			box-shadow 0.2s ease;
		cursor: default;
		user-select: none;
		max-width: 220px;
	}

	.clipboard-pill.pulsed {
		transform: scale(1.05);
		background: oklch(var(--wa) / 0.85);
		box-shadow: 0 4px 14px oklch(var(--wa) / 0.3);
	}

	.clipboard-pill.empty {
		opacity: 0.6;
		border-style: dashed;
		transform: none;
		background: oklch(var(--b2));
		box-shadow: none;
	}

	.clipboard-pill.clickable {
		cursor: pointer;
	}

	.clipboard-pill.clickable:hover {
		background: oklch(var(--b3));
	}

	.indicator {
		width: 6px;
		height: 6px;
		border-radius: 9999px;
		background: oklch(var(--su));
		transition:
			background 0.2s ease,
			transform 0.2s ease;
	}

	.indicator.pulsed {
		background: oklch(var(--wa));
		transform: scale(1.5);
	}

	.indicator.empty {
		background: oklch(var(--bc) / 0.3);
		transform: none;
	}

	.kind {
		font-weight: 600;
		opacity: 0.8;
		white-space: nowrap;
	}

	.label {
		opacity: 0.9;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 140px;
	}
</style>
