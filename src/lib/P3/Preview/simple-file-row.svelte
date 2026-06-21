<!-- src/lib/P3/SimpleFileRow.svelte -->
<script lang="ts">
	let {
		item,
		onfolderClick,
		onfilePreview,
	}: {
		item: {
			name: string;
			path: string;
			is_directory: boolean;
			size?: number;
		};
		onfolderClick?: (detail: { path: string; item: any }) => void;
		onfilePreview?: (detail: { path: string; item: any }) => void;
	} = $props();

	function handleClick() {
		if (item.is_directory) {
			// Keep existing folder behavior - navigate/expand
			onfolderClick?.({ path: item.path, item });
		} else {
			// Files: single click shows preview in P3
			onfilePreview?.({ path: item.path, item });
		}
	}

	function formatSize(bytes: number | undefined): string {
		if (!bytes) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
		if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
		return `${Math.round(bytes / 1024 / 1024 / 1024)} GB`;
	}

	let icon = $derived(item.is_directory ? '📁' : '📄');
	let sizeText = $derived(formatSize(item.size));
</script>

<div
	class="flex items-center px-3 hover:bg-base-200 cursor-pointer border-b border-base-300/50"
	style="height: 48px; min-height: 48px; max-height: 48px;"
	onclick={handleClick}
	role="button"
	tabindex="0"
	onkeydown={(e) => e.key === 'Enter' && handleClick()}
>
	<span class="mr-2 text-lg flex-shrink-0">{icon}</span>
	<div class="flex-1 min-w-0 overflow-hidden">
		<div class="font-medium truncate">{item.name}</div>
		<div class="text-xs opacity-60 truncate">
			{item.is_directory ? 'Folder' : sizeText || 'File'}
		</div>
	</div>
</div>
