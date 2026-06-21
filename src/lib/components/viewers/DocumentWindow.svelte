<!-- src/lib/components/viewers/DocumentWindow.svelte -->
<script lang="ts">
		import { shelveDoc, closeDoc } from '$lib/stores/openDocs';
	import SimplePreview from './SimplePreview.svelte';

	// Use SimplePreview as the file viewer
	const FilePreview = SimplePreview;

	let {
		id,
		title,
		path,
		onclose,
		onminimize,
		onmaximize,
	}: {
		id: string;
		title: string;
		path: string;
		onclose?: (detail: { id: string }) => void;
		onminimize?: (detail: { id: string }) => void;
		onmaximize?: (detail: { id: string }) => void;
	} = $props();

	function onMin() {
		shelveDoc(id);
		onminimize?.({ id });
	}

	function onMax() {
		// Optional: toggle maximized state in your layout manager
		onmaximize?.({ id });
	}

	function onClose() {
		closeDoc(id);
		onclose?.({ id });
	}
</script>

<div class="card w-full h-full shadow-xl border border-base-300 bg-base-100 overflow-hidden">
	<div class="flex items-center justify-between px-3 py-1.5 border-b border-base-300 select-none">
		<div class="truncate font-medium" title={path}>{title}</div>
		<div class="flex items-center gap-1">
			<button class="btn btn-ghost btn-xs" aria-label="Minimize" onclick={onMin}>▁</button>
			<button class="btn btn-ghost btn-xs" aria-label="Maximize" onclick={onMax}>▭</button>
			<button class="btn btn-ghost btn-xs text-error" aria-label="Close" onclick={onClose}
				>✕</button
			>
		</div>
	</div>

	<!-- Body: swap viewer by mime if needed. For now, simple text/image heuristics -->
	<div class="w-full h-full p-3 overflow-auto">
		<!-- You can mount a ViewerRouter here by mime/extension -->
		<FilePreview {path} />
	</div>
</div>
