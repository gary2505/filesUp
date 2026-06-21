<!-- IconForFileSVG.svelte - SVG-based icon component -->
<!-- For components that use SVG paths instead of emojis -->

<script lang="ts">
	import { iconService, type IconResult } from '$lib/services/IconService';
	import { getSVGIconPath } from '$lib/services/IconService/svgIcons';
	import type { FileItem as MainFileItem } from '$lib/shared/core-types';
	import type { FileItem as ViewFileItem } from '$lib/folderViews/view.types';

	// Support both FileItem types
	let {
		item = null,
		path = '',
		isFolder = false,
		size = 16,
		preferThumbnail = true,
		useCustomIcons = true,
		useOSIcons = false,
		className = '',
		folderColor = 'text-yellow-500',
		fileColor = 'text-base-content/60'
	}: {
		item?: MainFileItem | ViewFileItem | null;
		path?: string;
		isFolder?: boolean;
		size?: number;
		preferThumbnail?: boolean;
		useCustomIcons?: boolean;
		useOSIcons?: boolean;
		className?: string;
		folderColor?: string;
		fileColor?: string;
	} = $props();

	let iconResult: IconResult | null = $state(null);
	let loading = $state(true);
	let error = $state(false);

	// Reactive statement to load icon when props change
	$effect(() => { loadIcon(); });

	async function loadIcon() {
		if (!item && !path) return;

		loading = true;
		error = false;

		try {
			if (item) {
				iconResult = await iconService.getIcon(item, {
					size,
					preferThumbnail,
					useCustomIcons,
					useOSIcons
				});
			} else if (path) {
				iconResult = await iconService.getIconFromPath(path, isFolder, {
					size,
					preferThumbnail,
					useCustomIcons,
					useOSIcons
				});
			}
		} catch (err) {
			console.error('Failed to load icon:', err);
			error = true;

			// Fallback to SVG icon
			iconResult = {
				url: getSVGIconPath({ is_directory: isFolder }),
				type: 'builtin',
				cached: false
			};
		} finally {
			loading = false;
		}
	}

	// Get CSS classes based on icon type
	function getIconClasses(): string {
		const baseClasses = className || '';
		const typeClasses = iconResult?.type === 'thumbnail' ? 'rounded' : '';
		return `${baseClasses} ${typeClasses}`.trim();
	}

	// Get color class based on file type
	function getColorClass(): string {
		if (item) {
			return item.kind === 'folder' || (item as MainFileItem).is_directory
				? folderColor
				: fileColor;
		}
		return isFolder ? folderColor : fileColor;
	}
</script>

{#if loading}
	<!-- Loading placeholder -->
	<div class="animate-pulse bg-gray-200 rounded" style="width: {size}px; height: {size}px;"></div>
{:else if error}
	<!-- Error fallback -->
	<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" class={getColorClass()}>
		<path d={getSVGIconPath({ is_directory: isFolder })} />
	</svg>
{:else if iconResult}
	{#if iconResult.type === 'thumbnail'}
		<!-- Thumbnail image -->
		<img
			src={iconResult.url}
			alt="File thumbnail"
			class={getIconClasses()}
			style="width: {size}px; height: {size}px; object-fit: cover;"
			loading="lazy"
		/>
	{:else}
		<!-- SVG icon -->
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="currentColor"
			class="{getIconClasses()} {getColorClass()}"
		>
			<path d={iconResult.url} />
		</svg>
	{/if}
{/if}

<!-- Debug info (only in development) -->
{#if import.meta.env.DEV && iconResult}
	<div class="text-xs text-gray-500 opacity-0 hover:opacity-100 transition-opacity">
		{iconResult.type}
		{iconResult.cached ? '(cached)' : ''}
	</div>
{/if}
