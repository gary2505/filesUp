<!-- IconForFile.svelte - Unified icon component -->
<!-- Replaces all getFileIcon() functions across components -->

<script lang="ts">
	import { iconService, type IconResult } from '$lib/services/IconService';
	import type { FileItem as MainFileItem } from '$lib/shared/core-types';
	import type { FileItem as ViewFileItem } from '$lib/folderViews/view.types';

	// Support both FileItem types
	let {
		item = null,
		path = '',
		isFolder = false,
		size = 32,
		preferThumbnail = true,
		useCustomIcons = true,
		useOSIcons = false,
		className = ''
	}: {
		item?: MainFileItem | ViewFileItem | null;
		path?: string;
		isFolder?: boolean;
		size?: number;
		preferThumbnail?: boolean;
		useCustomIcons?: boolean;
		useOSIcons?: boolean;
		className?: string;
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
				if (typeof window !== 'undefined' && (window as any).llog && iconResult?.type === 'thumbnail') {
					(window as any).llog('IconForFile', 'THUMB_LOADED', `path=${item.path?.split(/[\\/]/).pop()} size=${size} preferThumbnail=${preferThumbnail}`);
				}
			} else if (path) {
				iconResult = await iconService.getIconFromPath(path, isFolder, {
					size,
					preferThumbnail,
					useCustomIcons,
					useOSIcons
				});
				if (typeof window !== 'undefined' && (window as any).llog && iconResult?.type === 'thumbnail') {
					(window as any).llog('IconForFile', 'THUMB_LOADED', `path=${path.split(/[\\/]/).pop()} size=${size} preferThumbnail=${preferThumbnail}`);
				}
			}
		} catch (err) {
			console.error('Failed to load icon:', err);
			error = true;

			// Fallback to builtin icon
			iconResult = {
				url: isFolder ? '📁' : '📄',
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
</script>

{#if loading}
	<!-- Loading placeholder -->
	<div class="animate-pulse bg-gray-200 rounded" style="width: {size}px; height: {size}px;"></div>
{:else if error}
	<!-- Error fallback -->
	<div class="text-gray-400" style="font-size: {size}px;">📄</div>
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
		<!-- Emoji or custom icon -->
		<div
			class={getIconClasses()}
			style="font-size: {size}px; line-height: 1; display: flex; align-items: center; justify-content: center;"
		>
			{iconResult.url}
		</div>
	{/if}
{/if}

<!-- Debug info (only in development) -->
{#if import.meta.env.DEV && iconResult}
	<div class="text-xs text-gray-500 opacity-0 hover:opacity-100 transition-opacity">
		{iconResult.type}
		{iconResult.cached ? '(cached)' : ''}
	</div>
{/if}
