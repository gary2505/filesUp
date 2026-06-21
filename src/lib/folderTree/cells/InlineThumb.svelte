<script lang="ts">
	import { useThumbnail } from '$lib/folderTree/thumbnail/use-thumbnail';
	import { isImageExt, isVideoExt, type GridSize } from '$lib/folderTree/thumbnail/thumbnail.types';
	import { onMount, onDestroy } from 'svelte';
	import { getFileIconFromPath } from '$lib/services/IconService/consolidatedIcons';
	import { iconService } from '$lib/services/IconService';

	type ThumbChipSize = 'xs' | 'sm' | 'md' | 'lg'; // 16 / 24 / 32 / 40

	let {
		path,
		isDir = false,
		size = 'sm',
		rounded = 'rounded-md',
		placeholderSrc = '',
		fallbackSrc = '',
		title = ''
	}: {
		path: string;
		isDir?: boolean;
		size?: ThumbChipSize;
		rounded?: string;
		placeholderSrc?: string;
		fallbackSrc?: string;
		title?: string;
	} = $props();

	// Derive extension
	function extOf(p: string) {
		const clean = p.split('?')[0].split('#')[0];
		const i = clean.lastIndexOf('.');
		return i >= 0 ? clean.slice(i + 1).toLowerCase() : '';
	}
	let ext = $derived(extOf(path));

	// Should we try thumbnails? Only for medium/large sizes, not small
	let shouldThumb = $derived(!isDir && (isImageExt(ext) || isVideoExt(ext)) && size !== 'xs');

	// Map chip size → thumbnail maxSide and CSS box size
	const CHIP = {
		xs: { side: '1rem', maxSide: 16, skeleton: 'w-4 h-4', iconSize: 'text-base' }, // 16px
		sm: { side: '1.5rem', maxSide: 24, skeleton: 'w-6 h-6', iconSize: 'text-2xl' }, // 24px
		md: { side: '2rem', maxSide: 32, skeleton: 'w-8 h-8', iconSize: 'text-3xl' }, // 32px
		lg: { side: '2.5rem', maxSide: 40, skeleton: 'w-10 h-10', iconSize: 'text-4xl' } // 40px
	} as const;
	let cfg = $derived(CHIP[size]);

	let isVideo = $state(false);
	let thumbEl: HTMLDivElement = $state(undefined as any);
	let cleanupListener: (() => void) | null = null;

	// OS Icon support
	let osIconUrl: string | null = $state(null);
	let loadingOSIcon = $state(false);

	// Load OS icon for non-thumbnail files
	$effect(() => {
		if (!shouldThumb && !isDir) {
			loadOSIcon();
		}
	});

	async function loadOSIcon() {
		loadingOSIcon = true;
		try {
			const result = await iconService.getIconFromPath(path, false, {
				size: cfg.maxSide,
				preferThumbnail: false,
				useOSIcons: true // Enable OS icons
			});
			if (result.type === 'os') {
				osIconUrl = result.url;
			}
		} catch (error) {
			// Fallback to emoji icon (silent)
			osIconUrl = null;
		} finally {
			loadingOSIcon = false;
		}
	}

	function onThumbLoad(e: CustomEvent<{ is_video: boolean }>) {
		isVideo = !!e.detail?.is_video;
	}

	// Set up event listener when component mounts and thumb element is available
	onMount(() => {
		if (thumbEl && shouldThumb) {
			const handleThumbLoad = (e: Event) => onThumbLoad(e as CustomEvent<{ is_video: boolean }>);
			thumbEl.addEventListener('thumbload', handleThumbLoad);
			cleanupListener = () => thumbEl?.removeEventListener('thumbload', handleThumbLoad);
		}
	});

	onDestroy(() => {
		cleanupListener?.();
	});

	// Update listener when shouldThumb changes
	$effect(() => {
		if (thumbEl) {
			cleanupListener?.();
			if (shouldThumb) {
				const handleThumbLoad = (e: Event) => onThumbLoad(e as CustomEvent<{ is_video: boolean }>);
				thumbEl.addEventListener('thumbload', handleThumbLoad);
				cleanupListener = () => thumbEl?.removeEventListener('thumbload', handleThumbLoad);
			}
		}
	});
</script>

<!-- container keeps a constant square footprint -->
<div
	class={`relative shrink-0 ${rounded} bg-base-200 overflow-hidden`}
	style={`width:${cfg.side};height:${cfg.side};`}
	{title}
>
	{#if shouldThumb}
		<!-- Background mode: div node, handled by action -->
		<div
			bind:this={thumbEl}
			class="w-full h-full bg-center bg-cover"
			use:useThumbnail={{
				path,
				size: 'S' as GridSize, // use small grid variant; maxSide below drives quality
				maxSide: cfg.maxSide,
				placeholderSrc,
				fallbackSrc,
				lazy: true,
				ttlMs: 5 * 60000
			}}
			data-kind-video={isVideo ? 'true' : undefined}
		></div>
		{#if isVideo}
			<!-- tiny play indicator -->
			<div class="pointer-events-none absolute inset-0 grid place-items-center">
				<div class="w-4 h-4 rounded-full bg-black/45">
					<div
						class="ml-1 mt-1 border-l-[6px] border-l-white border-y-[4px] border-y-transparent"
					></div>
				</div>
			</div>
		{/if}
	{:else}
		<!-- Fallback icon (folder/file) - Use OS icons if available, then emoji -->
		<div class="w-full h-full grid place-items-center text-base-content/70">
			{#if isDir}
				<!-- folder icon -->
				<span class={cfg.iconSize} role="img" aria-label="folder">📁</span>
			{:else if osIconUrl}
				<!-- OS native icon (PNG) -->
				<img src={osIconUrl} alt="File icon" class="w-full h-full object-contain" />
			{:else if loadingOSIcon}
				<!-- Loading placeholder -->
				<div class="w-4 h-4 animate-pulse bg-base-content/20 rounded"></div>
			{:else}
				<!-- Emoji fallback icon based on extension -->
				<span class={cfg.iconSize} role="img" aria-label="file"
					>{getFileIconFromPath(path, false)}</span
				>
			{/if}
		</div>
	{/if}
</div>
