<!-- src/lib/components/panels/PreviewSettings.svelte -->
<script lang="ts">
	import { previewSettings } from '$lib/features/settings/settings-preview';

	let s: any = $state(undefined);
	const unsub = previewSettings.subscribe((v) => (s = structuredClone(v)));

	// persist on blur/change
	function save() {
		previewSettings.set(s);
	}
</script>

<div class="space-y-4">
	<div class="form-control">
		<label class="label" for="text-limit">
			<span class="label-text">Preview Size Limits (MB)</span>
		</label>
		<div class="grid grid-cols-2 gap-4">
			<div>
				<label class="label" for="text-limit">
					<span class="label-text-alt">Text files</span>
				</label>
				<input
					id="text-limit"
					type="number"
					min="1"
					max="100"
					bind:value={s.limitsMB.text}
					onchange={save}
					class="input input-sm input-bordered w-full"
				/>
			</div>
			<div>
				<label class="label" for="image-limit">
					<span class="label-text-alt">Images</span>
				</label>
				<input
					id="image-limit"
					type="number"
					min="1"
					max="500"
					bind:value={s.limitsMB.image}
					onchange={save}
					class="input input-sm input-bordered w-full"
				/>
			</div>
			<div>
				<label class="label" for="video-limit">
					<span class="label-text-alt">Videos</span>
				</label>
				<input
					id="video-limit"
					type="number"
					min="1"
					max="1000"
					bind:value={s.limitsMB.video}
					onchange={save}
					class="input input-sm input-bordered w-full"
				/>
			</div>
			<div>
				<label class="label" for="audio-limit">
					<span class="label-text-alt">Audio</span>
				</label>
				<input
					id="audio-limit"
					type="number"
					min="1"
					max="1000"
					bind:value={s.limitsMB.audio}
					onchange={save}
					class="input input-sm input-bordered w-full"
				/>
			</div>
		</div>
	</div>

	<div class="form-control">
		<label class="label" for="external-limit">
			<span class="label-text">Auto-offer external for files larger than (MB, 0 = disabled)</span>
		</label>
		<input
			id="external-limit"
			type="number"
			min="0"
			max="5000"
			bind:value={s.openExternallyIfBiggerMB}
			onchange={save}
			class="input input-sm input-bordered w-32"
		/>
	</div>

	<div class="form-control">
		<div class="cursor-pointer label">
			<span class="label-text">PDF Preview Options</span>
		</div>
		<div class="flex items-center gap-2">
			<input
				id="pdf-iframe"
				type="checkbox"
				bind:checked={s.pdf.openInIframe}
				onchange={save}
				class="checkbox checkbox-sm"
			/>
			<label for="pdf-iframe" class="text-sm cursor-pointer"
				>Open PDFs inside preview panel (iframe)</label
			>
		</div>
	</div>

	<div class="form-control">
		<div class="cursor-pointer label">
			<span class="label-text">Code Editor Options</span>
		</div>
		<div class="flex items-center gap-2">
			<input
				id="monaco-editor"
				type="checkbox"
				bind:checked={s.code.useMonaco}
				onchange={save}
				class="checkbox checkbox-sm"
			/>
			<label for="monaco-editor" class="text-sm cursor-pointer"
				>Use Monaco editor for syntax highlighting</label
			>
		</div>
	</div>

	<div class="form-control">
		<div class="cursor-pointer label">
			<span class="label-text">Markdown Options</span>
		</div>
		<div class="flex items-center gap-2">
			<input
				id="markdown-worker"
				type="checkbox"
				bind:checked={s.markdown.renderInWorker}
				onchange={save}
				class="checkbox checkbox-sm"
			/>
			<label for="markdown-worker" class="text-sm cursor-pointer"
				>Render large markdown files in background worker</label
			>
		</div>
	</div>

	<div class="text-xs opacity-60 pt-2">
		<div>Current settings:</div>
		<pre class="text-xs">{JSON.stringify(s, null, 2)}</pre>
	</div>
</div>
