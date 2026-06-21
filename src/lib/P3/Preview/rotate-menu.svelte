<!--
  FILE: src/lib/P3/Preview/rotate-menu.svelte
  USED BY: preview-toolbar.svelte
  PURPOSE: Trigger button only — opens the global floating rotate/flip toolbar via store.
  TRIGGER: Hover/click on the rotate icon in the preview action bar.
  CRITICAL:
   - The floating toolbar is NOT rendered here (Dialog Pattern Rules).
   - It is mounted globally in Tab1Layout via global-rotate-menu.svelte.
   - This component just manages the trigger icon + calls openRotateMenu / closeRotateMenu.
  ====================================================================
-->
<script lang="ts">
	import { openRotateMenu, closeRotateMenu, rotateMenuStore } from './rotate-menu.store';

	interface Props {
		onRotateRight: () => void;
		onRotateLeft: () => void;
		onRotate180: () => void;
		onFlipH: () => void;
		onFlipV: () => void;
		onStraighten: () => void;
		onRevert: () => void;
		hasUndo: boolean;
		boundsEl?: HTMLElement | null;
		/** Called to deactivate crop mode before opening rotate (must set cropMode=false at source). */
		onCloseCrop?: () => void;
	}

	let {
		onRotateRight, onRotateLeft, onRotate180,
		onFlipH, onFlipV, onStraighten, onRevert,
		hasUndo, boundsEl, onCloseCrop,
	}: Props = $props();

	let triggerEl: HTMLButtonElement | null = null;
	let isOpen = $state(false);

	const unsub = rotateMenuStore.subscribe((s) => {
		isOpen = s.visible;
	});
	import { onDestroy } from 'svelte';
	onDestroy(unsub);

	// Keep hasUndo in sync while open
	$effect(() => {
		if (isOpen) {
			import('./rotate-menu.store').then((m) => m.updateRotateMenuUndo(hasUndo));
		}
	});

	function toggle() {
		if (isOpen) {
			closeRotateMenu();
		} else if (triggerEl) {
			// Mutual exclusion: deactivate crop mode at source (sets cropMode=false → $effect closes toolbar)
			onCloseCrop?.();
			const rect = triggerEl.getBoundingClientRect();
			openRotateMenu({
				hasUndo,
				callbacks: { onRotateRight, onRotateLeft, onRotate180, onFlipH, onFlipV, onStraighten, onRevert },
				triggerRect: rect,
				boundsEl: boundsEl ?? null,
			});
		}
	}

</script>

<!-- Trigger icon in the preview navbar -->
<div
	class="relative"
	role="group"
>
	<button
		bind:this={triggerEl}
		class="btn btn-ghost btn-xs rounded-sm px-1.5"
		title="Rotate to any angle or flip."
		aria-label="Rotate / Flip"
		onclick={toggle}
	>
		<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
			<path stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 1 1-9-9 9 9 0 0 1 6.364 2.636" />
			<path stroke-linecap="round" stroke-linejoin="round" d="M21 3v6h-6" />
		</svg>
	</button>
</div>
