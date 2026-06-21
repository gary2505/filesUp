<script lang="ts">
	import type { FileRef, Classified } from '$lib/shared/core-types';
	let { file, meta, onclose }: { file: FileRef; meta: Classified; onclose?: () => void; } = $props();

	function getFileIcon(group: string): string {
		const icons: Record<string, string> = {
			docs: '📄',
			pdfs: '📄',
			archives: '📦',
			spreadsheets: '📊',
			presentations: '📽️',
			ebooks: '📚',
			fonts: '🔤',
			executables: '⚙️',
			other: '📎'
		};
		return icons[group] || '📎';
	}

	function getGroupName(group: string): string {
		const names: Record<string, string> = {
			docs: 'Document',
			pdfs: 'PDF Document',
			archives: 'Archive',
			spreadsheets: 'Spreadsheet',
			presentations: 'Presentation',
			ebooks: 'E-book',
			fonts: 'Font',
			executables: 'Executable',
			other: 'File'
		};
		return names[group] || 'File';
	}
</script>

<div class="flex items-center justify-center h-full p-8">
	<div class="text-center max-w-md">
		<!-- File icon -->
		<div class="text-8xl mb-6">{getFileIcon(meta.group)}</div>

		<!-- File info -->
		<h3 class="text-xl font-semibold mb-2">{file.name}</h3>
		<p class="text-base-content/70 mb-6">{getGroupName(meta.group)}</p>

		<!-- Actions -->
		<div class="space-y-3">
			<button class="btn btn-primary btn-block" onclick={() => onclose?.()}>
				Open with default program
			</button>

			<p class="text-sm text-base-content/60">Quick preview not available for this file type</p>
		</div>

		<!-- File path -->
		<div class="mt-6 p-3 bg-base-200 rounded text-xs text-left">
			<span class="font-mono break-all">{file.path}</span>
		</div>
	</div>
</div>
