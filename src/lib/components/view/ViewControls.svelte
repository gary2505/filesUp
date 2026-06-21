<script lang="ts">
	import ViewModeSwitcher from './ViewModeSwitcher.svelte';
	import IconSizeSwitcher from './IconSizeSwitcher.svelte';
		import type { ViewMode, IconSize } from '$lib/P2/store/view.store';

	let {
		viewMode = 'grid',
		iconSize = 'medium',
		disabled = false,
		onchangeViewMode,
		onchangeIconSize,
	}: {
		viewMode?: ViewMode;
		iconSize?: IconSize;
		disabled?: boolean;
		onchangeViewMode?: (detail: ViewMode) => void;
		onchangeIconSize?: (detail: IconSize) => void;
	} = $props();
</script>

<div class="flex flex-col items-start gap-2">
	<!-- View Type Row -->
	<div class="flex items-center gap-2">
		<span class="text-sm font-medium text-base-content/70 min-w-16">View:</span>
		<ViewModeSwitcher
			{disabled}
			mode={viewMode}
			onchange={(m) => onchangeViewMode?.(m)}
		/>
	</div>

	<!-- Size Row -->
	<div class="flex items-center gap-2">
		<span class="text-sm font-medium text-base-content/70 min-w-16">Size:</span>
		<IconSizeSwitcher
			{disabled}
			size={iconSize}
			onchange={(s) => onchangeIconSize?.(s)}
		/>
	</div>
</div>
