<!--
FILE: src/lib/db1hub/shell/ShortcutHelp.svelte
PURPOSE: Keyboard shortcut help overlay — Ctrl+/ to toggle, Escape to close
-->
<script lang="ts">
	// 🔍 SEARCH: DB1Hub keyboard shortcut help overlay
	interface Props {
		onClose: () => void;
	}
	let { onClose }: Props = $props();

	const sections = [
		{
			title: 'Navigation',
			rows: [
				['Ctrl + 1–8', 'Switch pack (Dashboard → Settings)'],
				['Ctrl + K', 'Open command palette'],
				['Ctrl + /', 'Toggle this help overlay'],
			],
		},
		{
			title: 'Panels',
			rows: [
				['Ctrl + Shift + A', 'Toggle AI Panel (P4)'],
				['Ctrl + Shift + F', 'Toggle Focus Mode (P2 only)'],
				['Double-click splitter', 'Collapse adjacent panel'],
			],
		},
		{
			title: 'Query Lab',
			rows: [
				['Ctrl + Enter', 'Run query (or selected text)'],
				['Ctrl + T', 'New query tab'],
			],
		},
		{
			title: 'General',
			rows: [
				['Escape', 'Close overlay / cancel'],
			],
		},
	];
</script>

<!-- Backdrop -->
<div
	class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center"
	role="dialog"
	aria-modal="true"
	aria-label="Keyboard shortcuts"
>
	<!-- Click backdrop to close -->
	<div class="absolute inset-0" role="button" tabindex="-1" onclick={onClose} onkeydown={(e) => e.key === 'Escape' && onClose()}></div>

	<!-- Modal card -->
	<div class="relative bg-base-100 rounded-xl shadow-2xl w-[480px] max-w-[95vw] p-6 text-sm">
		<div class="flex items-center justify-between mb-4">
			<h2 class="text-base font-semibold text-base-content">Keyboard Shortcuts</h2>
			<button
				class="btn btn-ghost btn-sm"
				onclick={onClose}
				aria-label="Close"
			>✕</button>
		</div>

		{#each sections as section}
			<div class="mb-4">
				<p class="text-xs font-semibold uppercase opacity-50 mb-1">{section.title}</p>
				<table class="w-full">
					<tbody>
						{#each section.rows as [key, desc]}
							<tr class="border-b border-base-200 last:border-0">
								<td class="py-1.5 pr-4 font-mono text-xs text-primary whitespace-nowrap">{key}</td>
								<td class="py-1.5 text-base-content/80">{desc}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/each}

		<p class="text-xs opacity-30 mt-2 text-right">Ctrl+/ or Escape to close</p>
	</div>
</div>
