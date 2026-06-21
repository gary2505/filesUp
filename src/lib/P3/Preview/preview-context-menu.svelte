<!--
  FILE: src/lib/P3/Preview/preview-context-menu.svelte
  PURPOSE: Right-click context menu for the preview image.
  SEARCH TAGS: "context menu", "right click", "preview menu"
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { copyToClipboard } from '$lib/shared/copyPathUtils';

	// NOTE: copy_file, copy_image_to_clipboard, print_file are Tauri commands to be added

	interface Props {
		x:          number;
		y:          number;
		imagePath:  string;
		imageUrl:   string | null;
		onClose:    () => void;
		onResize:   () => void;  // opens Resize popover
	}
	const { x, y, imagePath, imageUrl, onClose, onResize }: Props = $props();

	let menuEl: HTMLElement | null = $state(null);

	// Keep menu inside viewport
	let menuX = $derived.by(() => {
		if (!menuEl) return x;
		const w = menuEl.offsetWidth || 200;
		return x + w > window.innerWidth ? window.innerWidth - w - 8 : x;
	});
	let menuY = $derived.by(() => {
		if (!menuEl) return y;
		const h = menuEl.offsetHeight || 260;
		return y + h > window.innerHeight ? window.innerHeight - h - 8 : y;
	});

	// ── Actions ───────────────────────────────────────────────────────────
	async function saveAs() {
		onClose();
		if (!imagePath) return;
		// TODO: invoke('pick_save_path') → Tauri file-save dialog
		const dest = await invoke<string | null>('pick_save_path', {
			defaultName: imagePath.split(/[/\\]/).pop() ?? 'image.jpg',
		}).catch(() => null);
		if (!dest) return;
		await invoke('copy_file', { src: imagePath, dest }).catch(() => {});
	}

	async function print() {
		onClose();
		await invoke('print_file', { path: imagePath }).catch(() => {});
	}

	async function copyImage() {
		onClose();
		// Copy file to clipboard as image — Tauri command
		await invoke('copy_image_to_clipboard', { path: imagePath }).catch(() => {});
	}

	async function copyAsPath() {
		onClose();
		await copyToClipboard(imagePath).catch(() => {});
	}

	function openInExplorer() {
		onClose();
		invoke('reveal_in_folder', { path: imagePath }).catch(() => {});
	}

	function handleResize() {
		onClose();
		onResize();
	}

	// ── Keyboard / click-outside close ───────────────────────────────────
	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
	}
	function handlePointerDown(e: PointerEvent) {
		if (menuEl && !menuEl.contains(e.target as Node)) onClose();
	}

	onMount(() => {
		window.addEventListener('keydown', handleKeydown, true);
		window.addEventListener('pointerdown', handlePointerDown, true);
	});
	onDestroy(() => {
		window.removeEventListener('keydown', handleKeydown, true);
		window.removeEventListener('pointerdown', handlePointerDown, true);
	});
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<menu
	bind:this={menuEl}
	class="fixed z-[400] bg-base-100 border border-base-300 rounded-lg shadow-2xl py-1 min-w-[180px] text-sm"
	style="left:{menuX}px; top:{menuY}px;"
	onpointerdown={(e) => e.stopPropagation()}
	role="menu"
>
	<!-- svelte-ignore a11y_role_supports_aria_props -->
	<li class="menu-item" role="menuitem">
		<button onclick={saveAs}   class="w-full text-left flex items-center gap-2.5 px-3 py-1.5 hover:bg-base-200 rounded">
			<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
			Save as…
		</button>
	</li>
	<li class="menu-item" role="menuitem">
		<button onclick={print}    class="w-full text-left flex items-center gap-2.5 px-3 py-1.5 hover:bg-base-200 rounded">
			<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
			Print
		</button>
	</li>

	<li class="border-t border-base-200 my-0.5" role="separator"></li>

	<li class="menu-item" role="menuitem">
		<button onclick={copyImage} class="w-full text-left flex items-center gap-2.5 px-3 py-1.5 hover:bg-base-200 rounded">
			<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
			Copy
		</button>
	</li>
	<li class="menu-item" role="menuitem">
		<button onclick={copyAsPath} class="w-full text-left flex items-center gap-2.5 px-3 py-1.5 hover:bg-base-200 rounded">
			<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
			Copy as path
		</button>
	</li>

	<li class="border-t border-base-200 my-0.5" role="separator"></li>

	<li class="menu-item" role="menuitem">
		<button onclick={handleResize} class="w-full text-left flex items-center gap-2.5 px-3 py-1.5 hover:bg-base-200 rounded">
			<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
			Resize…
		</button>
	</li>
	<li class="menu-item" role="menuitem">
		<button onclick={openInExplorer} class="w-full text-left flex items-center gap-2.5 px-3 py-1.5 hover:bg-base-200 rounded">
			<svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
			Open in File Explorer
		</button>
	</li>
</menu>
