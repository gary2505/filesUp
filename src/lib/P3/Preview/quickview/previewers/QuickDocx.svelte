<!--
════════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/Preview/quickview/previewers/QuickDocx.svelte
USED BY: P3Preview.svelte
PURPOSE: Renders .docx/.docm files inline using docx-preview library.
TRIGGER: Mounted when kind === 'docx'; re-runs on path change.
FUNCTIONS: renderDoc (reads base64 bytes via Tauri, renders into container div)
CRITICAL:
  - docx-preview renders into a DOM node directly (not HTML string)
  - Must revoke no URLs; uses ArrayBuffer not object URLs
  - Large .docx files may be slow; no size guard here (parent already checked)
════════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';

	let { path }: { path: string } = $props();

	let container: HTMLDivElement | null = $state(null);
	let loading = $state(true);
	let error: string | null = $state(null);

	/** Decode base64 string → ArrayBuffer */
	function base64ToArrayBuffer(b64: string): ArrayBuffer {
		const binary = atob(b64);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		return bytes.buffer;
	}

	// 🔍 SEARCH: "docx render" - reads bytes from Tauri, passes ArrayBuffer to docx-preview
	async function renderDoc(p: string) {
		if (!container) return;
		loading = true;
		error = null;
		container.innerHTML = '';
		try {
			const b64 = await invoke<string>('read_file_bytes_base64', { path: p });
			const buf = base64ToArrayBuffer(b64);
			const { renderAsync } = await import('docx-preview');
			await renderAsync(buf, container, undefined, {
				className: 'docx-preview',
				inWrapper: true,
				ignoreWidth: false,
				ignoreHeight: false,
				ignoreFonts: false,
				breakPages: true,
				renderHeaders: true,
				renderFooters: true,
				renderFootnotes: true,
				renderEndnotes: true,
				useBase64URL: true
			});
		} catch (e) {
			error = String(e);
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		if (path && container) {
			renderDoc(path);
		}
	});

	onMount(() => {
		if (path) renderDoc(path);
	});
</script>

<div class="w-full h-full overflow-auto bg-white relative">
	{#if loading}
		<div class="absolute inset-0 flex items-center justify-center bg-base-100/80 z-10">
			<span class="loading loading-spinner loading-md"></span>
		</div>
	{/if}
	{#if error}
		<div class="p-4 text-error text-sm">{error}</div>
	{/if}
	<div bind:this={container} class="docx-container p-2"></div>
</div>

<style>
	.docx-container :global(.docx-preview) {
		font-family: inherit;
	}
	.docx-container :global(section.docx) {
		box-shadow: 0 0 8px rgba(0, 0, 0, 0.15);
		margin: 8px auto;
	}
</style>
