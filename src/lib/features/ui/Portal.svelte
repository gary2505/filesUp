<script lang="ts">
	import { onMount, onDestroy } from 'svelte';

	let { target = document.body, className = '', style = undefined }: { target?: HTMLElement | string; className?: string; style?: string | undefined } = $props();

	let host: HTMLDivElement;
	let resolvedTarget: HTMLElement | null = null;

	onMount(() => {
		resolvedTarget =
			typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target;

		if (!resolvedTarget) {
			resolvedTarget = document.body;
		}

		if (host && resolvedTarget) {
			resolvedTarget.appendChild(host);
		}
	});

	onDestroy(() => {
		if (host && host.parentNode) {
			host.parentNode.removeChild(host);
		}
	});
</script>

<div bind:this={host} class={className} {style}>
	<!-- svelte-ignore slot_element_deprecated -->
	<slot />
</div>
