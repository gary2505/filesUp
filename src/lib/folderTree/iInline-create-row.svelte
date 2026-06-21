<!-- 
  Inline Folder Creation Component
  
  Used by: TreeNodeView.svelte (lines 8, 218, 622-628)
  Purpose: Provides inline folder creation UI within the folder tree
  
  Trigger: Insert key on directory nodes in TreeNodeView
  Event Flow: startCreate() → shows input → Enter/Escape → dispatches createFolder event
-->
<script lang="ts">
	import type { TreeNode } from '$lib/shared/core-types';
	let { useRow = true, level = 1, parentNode, oncreateFolder }: {
		useRow?: boolean; level?: number; parentNode: TreeNode;
		oncreateFolder?: (detail: { parentNode: TreeNode; name: string }) => void;
	} = $props();

	// ✅ NEW: View mode and icon size props (external reference only)
	export const viewMode: 'list' | 'grid' | 'gallery' | 'details' = 'list';
	export const iconSize: 'small' | 'medium' | 'large' | 'xlarge' = 'medium';

	let show = $state(false);
	let name = $state('');

	function create() {
		if (!name.trim()) return;

		oncreateFolder?.({
			parentNode,
			name: name.trim()
		});

		show = false;
		name = '';
	}

	function cancel() {
		show = false;
		name = '';
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			create();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			cancel();
		}
	}

	// Expose function to show the input
	export function startCreate() {
		show = true;
		name = 'New Folder';

		// Focus input after DOM update
		setTimeout(() => {
			const input = document.querySelector('.inline-input') as HTMLInputElement;
			if (input) {
				input.focus();
				input.select();
			}
		}, 0);
	}
</script>

{#if useRow && show}
	<div class="inline-container" style="padding-left: {(level - 1) * 10 + 10}px;">
		<div class="inline-row">
			<div class="folder-icon">
				<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
					<path
						d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z"
					/>
				</svg>
			</div>
			<input
				class="inline-input"
				bind:value={name}
				onkeydown={onKeydown}
				onblur={create}
				placeholder="Folder name"
			/>
		</div>
	</div>
{/if}

<style>
	.inline-container {
		display: flex;
		align-items: center;
		padding: 2px 4px;
		margin: 2px 0;
	}

	.inline-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
	}

	.folder-icon {
		display: flex;
		align-items: center;
		color: var(--icon-folder, oklch(var(--wa, 67% 0.19 88)));
	}

	.inline-input {
		flex: 1;
		font-size: 13px;
		border: 1px solid oklch(var(--p));
		border-radius: 2px;
		padding: 1px 4px;
		background: oklch(var(--b1));
		color: oklch(var(--bc));
		outline: none;
	}

	.inline-input:focus {
		border-color: oklch(var(--p));
		box-shadow: 0 0 0 1px oklch(var(--p) / 0.2);
	}
</style>
