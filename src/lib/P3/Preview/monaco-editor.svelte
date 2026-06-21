<!-- src/lib/P3/MonacoEditor.svelte -->
<script lang="ts">
	import { getMonacoLanguage } from './filetypes';
	import { onMount, onDestroy } from 'svelte';
	import { notifyHint } from '$lib/shared/ui/notify';

	let { content = '', readOnly = true, fileExtension = '' }: { content?: string; readOnly?: boolean; fileExtension?: string } = $props();

	let editorContainer: HTMLDivElement;
	let editor: any = null;
	let monaco: any = null;

	onMount(async () => {
		try {
			// Dynamic import to avoid SSR issues - temporarily disabled
			// monaco = await import('monaco-editor');

			if (!editorContainer) return;

			// Simple fallback editor using textarea
			const textarea = document.createElement('textarea');
			textarea.value = content;
			textarea.readOnly = readOnly;
			textarea.className =
				'w-full h-full bg-base-200 text-base-content font-mono text-sm p-4 border-none outline-none resize-none';
			editorContainer.appendChild(textarea);

			editor = {
				getValue: () => textarea.value,
				setValue: (value: string) => {
					textarea.value = value;
				},
				dispose: () => {
					textarea.remove();
				}
			};

			// const language = getMonacoLanguage(fileExtension);

			// editor = monaco.editor.create(editorContainer, {
			//   value: content,
			//   language,
			//   readOnly,
			//   automaticLayout: true,
			//   minimap: { enabled: false },
			//   lineNumbers: 'on',
			//   scrollBeyondLastLine: false,
			//   wordWrap: 'on',
			//   theme: 'vs-dark', // Could be made configurable
			//   fontSize: 14,
			//   fontFamily: '"Fira Code", "JetBrains Mono", "SF Mono", Consolas, monospace',
			//   renderWhitespace: 'selection',
			//   rulers: [80, 120],
			//   bracketPairColorization: { enabled: true },
			//   guides: {
			//     bracketPairs: true,
			//     indentation: true
			//   }
			// });

			// Handle content updates outside reactive declaration
			if (content !== editor.getValue()) {
				editor.setValue(content);
			}

			// Handle language changes outside reactive declaration
			// if (monaco) {
			//   const newLanguage = getMonacoLanguage(fileExtension);
			//   const model = editor.getModel();
			//   if (model) {
			//     monaco.editor.setModelLanguage(model, newLanguage);
			//   }
			// }
		} catch (error) {
			console.warn('Failed to load Monaco editor:', error);
			const { showWarningPreviewEditorFailed } = await import('$lib/features/ui/warning-modals');
			showWarningPreviewEditorFailed(error);
			// Fallback could be implemented here
		}
	});

	onDestroy(() => {
		if (editor) {
			editor.dispose();
			editor = null;
		}
	});
</script>

<div bind:this={editorContainer} class="w-full h-full min-h-[200px]" style="height: 100%;"></div>

{#if !monaco}
	<!-- Loading fallback -->
	<div class="w-full h-full flex items-center justify-center bg-base-200">
		<div class="flex items-center gap-2">
			<span class="loading loading-spinner loading-sm"></span>
			<span class="text-sm">Loading code editor...</span>
		</div>
	</div>
{/if}
