<!--
  Visual focus indicator component for keyboard navigation
  Provides consistent focus states across all themes and accessibility modes
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	const log = createDebugLogger('FocusIndicator');
	const SCOPE = 'ui' as const;

	let {
		active = false,
		selected = false,
		focused = false,
		disabled = false,
		element = 'div',
		role = undefined,
		tabindex = undefined,
		onclick = undefined,
		ondblclick = undefined,
		onkeydown = undefined,
		onkeyup = undefined,
		onfocus = undefined,
		onblur = undefined,
		onmouseenter = undefined,
		onmouseleave = undefined,
		children
	}: {
		active?: boolean;
		selected?: boolean;
		focused?: boolean;
		disabled?: boolean;
		element?: 'div' | 'li' | 'tr' | 'button';
		role?: string | undefined;
		tabindex?: number | undefined;
		onclick?: ((e: MouseEvent) => void) | undefined;
		ondblclick?: ((e: MouseEvent) => void) | undefined;
		onkeydown?: ((e: KeyboardEvent) => void) | undefined;
		onkeyup?: ((e: KeyboardEvent) => void) | undefined;
		onfocus?: ((e: FocusEvent) => void) | undefined;
		onblur?: ((e: FocusEvent) => void) | undefined;
		onmouseenter?: ((e: MouseEvent) => void) | undefined;
		onmouseleave?: ((e: MouseEvent) => void) | undefined;
		children?: Snippet;
	} = $props();

	// Debug flag
	const DEBUG = true;

	// Calculate combined state
	let isActive = $derived(active && !disabled);
	let isSelected = $derived(selected && !disabled);
	let isFocused = $derived(focused && !disabled);

	// Debug logging for P1 panel focus indicator
	$effect(() => {
		if (DEBUG && (isActive || isSelected || isFocused)) {
			log.debug(SCOPE, 'state', 'State change', {
				active: isActive,
				selected: isSelected,
				focused: isFocused,
				disabled,
				role,
				element
			});
		}
	});

	let focusIndicatorElement: HTMLElement;

	// Debug CSS variables when element is available
	onMount(() => {
		if (DEBUG && focusIndicatorElement) {
			const computedStyle = getComputedStyle(focusIndicatorElement);
			log.debug(SCOPE, 'css', 'CSS Debug', {
				element: focusIndicatorElement,
				backgroundColor: computedStyle.backgroundColor,
				rowBgToken: computedStyle.getPropertyValue('--row-bg'),
				rowHoverToken: computedStyle.getPropertyValue('--row-hover-bg'),
				rowSelectedToken: computedStyle.getPropertyValue('--row-selected-bg'),
				classes: focusIndicatorElement.className
			});
		}
	});

	// Accessibility attributes
	let ariaSelected = $derived(selected ? true : undefined);
	let ariaDisabled = $derived(disabled ? true : undefined);
</script>

<svelte:element
	this={element}
	bind:this={focusIndicatorElement}
	class="focus-indicator"
	class:active={isActive}
	class:selected={isSelected}
	class:focused={isFocused}
	class:disabled
	data-active={isActive}
	data-selected={isSelected}
	data-focused={isFocused}
	{role}
	{tabindex}
	aria-selected={ariaSelected}
	aria-disabled={ariaDisabled}
	{onclick}
	{ondblclick}
	{onkeydown}
	{onkeyup}
	{onfocus}
	{onblur}
	{onmouseenter}
	{onmouseleave}
>
	{@render children?.()}
</svelte:element>

<style>
	/* Animation for focus dash effect - kept local since it's component-specific */
	@keyframes dash {
		to {
			stroke-dashoffset: -8;
		}
	}
</style>
