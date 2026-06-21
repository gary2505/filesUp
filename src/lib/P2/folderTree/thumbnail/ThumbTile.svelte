<!-- ThumbTile.svelte - multi-select + long-press -->
<script lang="ts">
	import { useThumbnail } from './useThumbnail';
	// TEMPORARILY DISABLED: Hover preview for performance
	// import { useHoverPreview } from './useHoverPreview';
	import { GRID_SIZE_CONFIG, type GridSize, DEBUG_THUMBS } from './thumbnail.types';
	import { onMount, onDestroy, tick } from 'svelte';
	import { formatItemTooltip } from '$lib/P2/utils/tooltipFormatter';
	import { getCached } from '$lib/folderTree/properties/folder-stats-cache';
	import {
		folderStatsVersion,
		requestFolderStats,
		cancelHoverScan
	} from '$lib/folderTree/properties/folder-stats-store';

	// --- Local, cheap log gates (no-ops when DEBUG_THUMBS is false) ---
	const tlog = (...args: any[]) => {
		if (DEBUG_THUMBS) console.log(...args);
	};

	// ─── Props ───────────────────────────────────────────────────────────────────
	let {
		path,
		name = '',
		size = 'M',
		selected = false,
		disabled = false,
		showExtBadge = false,
		secondaryText = null,
		placeholderSrc = '',
		fallbackSrc = '',
		rounded = 'rounded-md',
		isDirectory = false,
		isRenaming = false,
		renameToken = 0,
		fileSize = undefined,
		modified = undefined,
		created = undefined,
		fileExt = undefined,
		scrollRoot = null,
		index,
		anchorIndex = null,
		longPressMs = 350,
		focusable = true,
		onselect,
		onpath,
		onindex,
		onanchorIndex,
		onmode,
		ondesiredSelected,
		onevent,
		onopen,
		oncontextmenu,
		onanchor,
		ondragstart,
		ondrop,
		onsubmitRename,
		oncancelRename,
	}: {
		path: string;
		name: string;
		size: GridSize;
		selected: boolean;
		disabled: boolean;
		showExtBadge: boolean;
		secondaryText: string | null;
		placeholderSrc: string;
		fallbackSrc: string;
		rounded: string;
		isDirectory: boolean;
		isRenaming: boolean;
		renameToken: number;
		fileSize: number | undefined;
		modified: number | undefined;
		created: number | undefined;
		fileExt: string | undefined;
		scrollRoot: Element | null;
		index: number;
		anchorIndex: number | null;
		longPressMs: number;
		focusable: boolean;
		onselect?: (detail: any) => void;
		onpath?: (detail: string) => void;
		onindex?: (detail: number) => void;
		onanchorIndex?: (detail: number | null) => void;
		onmode?: (detail: SelectMode) => void;
		ondesiredSelected?: (detail: boolean) => void;
		onevent?: (detail: MouseEvent | KeyboardEvent | PointerEvent) => void;
		onopen?: (detail: { path: string; index: number; isDirectory: boolean; event: MouseEvent | KeyboardEvent }) => void;
		oncontextmenu?: (detail: { path: string; index: number; event: MouseEvent }) => void;
		onanchor?: (detail: { index: number }) => void;
		ondragstart?: (detail: { event: DragEvent; path: string; selected: boolean }) => void;
		ondrop?: (detail: { event: DragEvent; targetPath: string }) => void;
		onsubmitRename?: (detail: { newName: string }) => void;
		oncancelRename?: (detail: { reason: 'empty' | 'unchanged' | 'manual' }) => void;
	} = $props();

	// Log when path changes with performance tracking
	let pathLoadStartTime = 0;
	$effect(() => {
		if (path) {
			pathLoadStartTime = performance.now();
			// Silent - path received (too noisy for 149 tiles)
		}
	});

	// ─── Events ──────────────────────────────────────────────────────────────────
	type SelectMode = 'single' | 'toggle' | 'range';

	// ─── Internal ────────────────────────────────────────────────────────────────
	let isVideo = $state(false);
	let tileEl: HTMLDivElement;
	let thumbEl = $state<HTMLDivElement>(undefined as any);
	let thumbnailFailed = $state(false); // ✅ Track if thumbnail loading failed
	let osIconUrl = $state<string | null>(null); // ✅ OS icon URL from Windows/Linux

	// 🔍 SEARCH: "grid rename state" - Inline rename state for grid view
	let renameValue = $state('');
	let renameInput = $state<HTMLInputElement | null>(null);
	let editing = $state(false);
	let lastRenameToken = 0;
	let renameSubmitted = false;
	let isInitializing = false; // set reactively when rename starts
	let isDestroyed = false;

	function onThumbLoad(e: CustomEvent<{ is_video: boolean }>) {
		isVideo = !!e.detail?.is_video;
		thumbnailFailed = false; // Successfully loaded
	}

	function onThumbError() {
		thumbnailFailed = true; // Thumbnail failed, show icon fallback
		loadOSIcon(); // Try to load OS icon
	}

	// ✅ Proactively detect non-image files that won't have thumbnails
	$effect(() => {
		const imageExts = ['JPG', 'JPEG', 'PNG', 'GIF', 'WEBP', 'BMP', 'SVG', 'AVIF'];
		const videoExts = ['MP4', 'WEBM', 'OGG', 'AVI', 'MOV', 'MKV', 'FLV', 'WMV'];
		const isImageOrVideo = imageExts.includes(ext) || videoExts.includes(ext);

		if (!isDirectory && !isImageOrVideo) {
			thumbnailFailed = true;
			loadOSIcon(); // Load OS icon for non-image files
		}
	});

	// 🔍 SEARCH: "grid rename reactive" - Handle rename mode changes
	$effect(() => {
		console.log('[ThumbTile] 🔄 Rename reactive check:', {
			path,
			isRenaming,
			editing,
			renameToken,
			lastRenameToken,
			isDestroyed
		});
		if (isRenaming && (!editing || renameToken !== lastRenameToken)) {
			console.log('[ThumbTile] ✏️ Starting rename mode for:', path);
			editing = true;
			renameValue = name;
			lastRenameToken = renameToken;
			renameSubmitted = false;
			isInitializing = true;
			// Multiple ticks + rAF to ensure input is rendered before focus
			tick()
				.then(() => tick())
				.then(() => tick())
				.then(() => {
					requestAnimationFrame(() => {
						console.log('[ThumbTile] 🔍 After ticks+rAF:', {
							renameInput: !!renameInput,
							isDestroyed,
							path
						});
						if (!renameInput) {
							console.warn('[ThumbTile] ⚠️ renameInput is null after ticks!', { path, editing });
							isInitializing = false;
							return;
						}
						console.log('[ThumbTile] ✅ Focusing rename input for:', path);
						renameInput.focus();
						renameInput.select();
						setTimeout(() => {
							isInitializing = false;
						}, 2000);
					});
				});
		} else if (!isRenaming && editing) {
			console.log('[ThumbTile] 🛑 Exiting rename mode for:', path);
			editing = false;
		}
	});

	function handleRenameKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			submitRename();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			renameSubmitted = true;
			oncancelRename?.({ reason: 'manual' });
		}
	}

	function submitRename() {
		console.log('[ThumbTile] 📤 submitRename called:', {
			path,
			isDestroyed,
			isInitializing,
			renameSubmitted,
			renameValue
		});
		if (isDestroyed) {
			console.log('[ThumbTile] ⚠️ submitRename blocked: isDestroyed');
			return;
		}
		if (isInitializing) {
			console.log('[ThumbTile] ⚠️ submitRename blocked: isInitializing');
			return;
		}
		if (renameSubmitted) {
			console.log('[ThumbTile] ⚠️ submitRename blocked: already submitted');
			return;
		}
		renameSubmitted = true;

		const trimmed = renameValue.trim();
		if (!trimmed) {
			console.log('[ThumbTile] ❌ cancelRename: empty');
			oncancelRename?.({ reason: 'empty' });
			return;
		}
		if (trimmed === name) {
			console.log('[ThumbTile] ❌ cancelRename: unchanged');
			oncancelRename?.({ reason: 'unchanged' });
			return;
		}
		console.log('[ThumbTile] ✅ submitRename dispatching:', { newName: trimmed });
		editing = false;
		onsubmitRename?.({ newName: trimmed });
	}

	// ✅ Load OS icon from Windows/Linux system
	async function loadOSIcon() {
		if (isDirectory || osIconUrl) return; // Skip if already loaded or is directory

		try {
			const { iconService } = await import('$lib/services/IconService');
			const result = await iconService.getIconFromPath(path, false, {
				size: 32,
				preferThumbnail: false,
				useOSIcons: true
			});
			if (result.type === 'os' && result.url) {
				osIconUrl = result.url;
			}
		} catch (error) {
			// Fallback to SVG icon (already rendered)
			osIconUrl = null;
		}
	}

	// Set up event listeners for thumbload and thumberror
	onMount(() => {
		if (thumbEl) {
			const handleThumbLoad = (e: Event) => onThumbLoad(e as CustomEvent<{ is_video: boolean }>);
			const handleThumbError = () => onThumbError();

			thumbEl.addEventListener('thumbload', handleThumbLoad);
			thumbEl.addEventListener('thumberror', handleThumbError);

			return () => {
				thumbEl?.removeEventListener('thumbload', handleThumbLoad);
				thumbEl?.removeEventListener('thumberror', handleThumbError);
			};
		}
	});

	// Compute selection mode from modifiers
	function getModeFromEvent(e: MouseEvent | KeyboardEvent | PointerEvent): SelectMode {
		const hasShift = (e as any).shiftKey === true;
		const hasMod = (e as any).metaKey === true || (e as any).ctrlKey === true;
		if (hasShift) return 'range';
		if (hasMod) return 'toggle';
		return 'single';
	}

	// For 'single' click on already selected item, toggle it off (UX improvement)
	// For 'single' click on unselected item, select only this
	// For 'toggle', invert current; for 'range', desiredSelected = true (parent applies range)
	function desiredSelectedFor(mode: SelectMode, current: boolean) {
		if (mode === 'toggle') return !current;
		if (mode === 'single' && current) return false; // ✅ Toggle off if already selected
		return true;
	}

	// Mouse / pointer
	function onClick(e: MouseEvent) {
		if (disabled) return;
		if (e.button !== 0) return; // primary only
		const mode = getModeFromEvent(e);
		onselect?.({
			path,
			index,
			anchorIndex,
			mode,
			desiredSelected: desiredSelectedFor(mode, selected),
			event: e
		});
		onanchor?.({ index });
	}

	function onDblClick(e: MouseEvent) {
		if (disabled) return;
		// Do not open if we just long-pressed (handled by guarding flag)
		if (preventNextClickOpen) {
			preventNextClickOpen = false;
			return;
		}
		onopen?.({ path, index, isDirectory, event: e });
	}

	function onKeyDown(e: KeyboardEvent) {
		if (disabled) return;
		if (e.key === ' ' || e.key === 'Spacebar') {
			e.preventDefault();
			const mode = getModeFromEvent(e);
			onselect?.({
				path,
				index,
				anchorIndex,
				mode,
				desiredSelected: desiredSelectedFor(mode, selected),
				event: e
			});
			onanchor?.({ index });
		} else if (e.key === 'Enter') {
			e.preventDefault();
			onopen?.({ path, index, isDirectory, event: e });
		}
		// NOTE: Arrow-key range selection is best handled by the parent (needs layout order).
	}

	function onCtx(e: MouseEvent) {
		oncontextmenu?.({ path, index, event: e });
	}

	// Focus on pointer down to keep anchorIndex in sync with the item we act on
	function onPointerDown(e: PointerEvent) {
		console.log('🖱️ [ThumbTile] pointerdown START', {
			path: fileLabel,
			disabled,
			pointerType: e.pointerType,
			button: e.button,
			buttons: e.buttons,
			isPrimary: e.isPrimary,
			target: (e.target as HTMLElement)?.tagName
		});

		if (!disabled) {
			tileEl?.focus();
			console.log('🎯 [ThumbTile] Focused tile element');
		}

		// Long-press detect on touch: press selects (single) without opening
		if (longPressMs > 0 && e.pointerType === 'touch') {
			console.log('📱 [ThumbTile] Starting long press timer');
			startLongPress(e);
		}

		console.log('✅ [ThumbTile] pointerdown END - NOT calling preventDefault()');
	}

	function onPointerUp(_e: PointerEvent) {
		clearLongPress();
	}

	function onPointerCancel() {
		clearLongPress();
	}

	function onDragStart(e: DragEvent) {
		console.log('🚀🚀🚀 [ThumbTile] onDragStart EVENT FIRED!', {
			path: fileLabel,
			disabled,
			selected,
			hasDataTransfer: !!e.dataTransfer,
			effectAllowed: e.dataTransfer?.effectAllowed,
			dropEffect: e.dataTransfer?.dropEffect,
			target: (e.target as HTMLElement)?.tagName,
			currentTarget: (e.currentTarget as HTMLElement)?.tagName
		});

		if (disabled) {
			console.log('❌ [ThumbTile] PREVENTING drag - tile is disabled');
			e.preventDefault();
			return;
		}

		console.log('✅ [ThumbTile] Dispatching dragstart custom event to parent');
		ondragstart?.({ event: e, path, selected });
		console.log('✅ [ThumbTile] Dispatch complete');
	}

	function onDragEnd(e: DragEvent) {
		console.log('🏁 [ThumbTile] onDragEnd', { path, dropEffect: e.dataTransfer?.dropEffect });
	}

	function onDragEnter(e: DragEvent) {
		console.log('📥 [ThumbTile] onDragEnter', { path });
	}

	function onDragOver(e: DragEvent) {
		if (isDirectory) {
			e.preventDefault();
			e.dataTransfer!.dropEffect = e.ctrlKey ? 'copy' : 'move';
			tileEl.classList.add('drag-over');
		}
	}

	function onDragLeave() {
		tileEl.classList.remove('drag-over');
	}

	function onDrop(e: DragEvent) {
		tileEl.classList.remove('drag-over');
		if (!isDirectory) return;

		e.preventDefault();
		ondrop?.({ event: e, targetPath: path });
	}

	// ─── Long-press selection (touch) ────────────────────────────────────────────
	let longPressTimer: any = null;
	let preventNextClickOpen = false;

	function startLongPress(e: PointerEvent) {
		clearLongPress();
		longPressTimer = setTimeout(() => {
			if (disabled) return;
			const mode: SelectMode = 'single';
			onselect?.({
				path,
				index,
				anchorIndex,
				mode,
				desiredSelected: true,
				event: e
			});
			onanchor?.({ index });
			// prevent immediate double-click open right after long press
			preventNextClickOpen = true;
			clearLongPress();
		}, longPressMs);
	}

	function clearLongPress() {
		if (longPressTimer) {
			clearTimeout(longPressTimer);
			longPressTimer = null;
		}
	}

	onDestroy(() => {
		console.log('[ThumbTile] 💀 DESTROYED:', { path, editing, isRenaming });
		isDestroyed = true;
		clearLongPress();
	});

	// ─── Derived + a11y helpers ─────────────────────────────────────────────────
	let cfg = $derived(GRID_SIZE_CONFIG[size]);
	let tileSide = $derived(cfg.tileSize);

	function extOf(p: string) {
		const clean = p.split('?')[0].split('#')[0];
		const i = clean.lastIndexOf('.');
		return i >= 0 ? clean.slice(i + 1).toUpperCase() : '';
	}
	let ext = $derived(fileExt || extOf(path));
	let fileLabel = $derived(name || path.split(/[\\/]/).pop() || path);
	const captionId = `thumb-caption-${Math.random().toString(36).slice(2, 9)}`;

	// Format functions for tooltip
	function formatBytes(bytes?: number): string {
		if (!bytes || bytes === 0) return '';
		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	function formatDate(timestamp?: number): string {
		if (!timestamp) return '—';
		const date = new Date(timestamp);
		const month = date.getMonth() + 1;
		const day = date.getDate();
		const year = date.getFullYear();
		const hours = date.getHours().toString().padStart(2, '0');
		const minutes = date.getMinutes().toString().padStart(2, '0');
		return `${month}/${day}/${year} ${hours}:${minutes}`;
	}

	function getFileType(): string {
		if (isDirectory) return 'Folder';
		if (!ext) return 'File';
		return ext.toUpperCase() + ' file';
	}

	function getModifiedDate(): string {
		if (modified) {
			const ms = modified < 1e11 ? modified * 1000 : modified;
			return formatDate(ms);
		}
		return '—';
	}

	function getCreatedDate(): string {
		if (created) {
			const ms = created < 1e11 ? created * 1000 : created;
			return formatDate(ms);
		}
		return '—';
	}

	// ✅ Build detailed tooltip with folder stats if available (reactive to cache updates)
	let tooltipText = $derived((() => {
		// Subscribe to folderStatsVersion so tooltip re-renders when cache updates
		const _version = $folderStatsVersion;
		const item = {
			name: fileLabel,
			is_directory: isDirectory,
			size: fileSize,
			modified: modified,
			created: created
		};
		const folderStats = isDirectory ? getCached(path)?.stats : null;
		return formatItemTooltip(item, folderStats);
	})());

	// ✅ Hover handlers to trigger folder stats calculation
	function handleTileMouseEnter() {
		if (isDirectory) {
			requestFolderStats(path, 'hover');
		}
	}

	function handleTileMouseLeave() {
		if (isDirectory) {
			cancelHoverScan(path);
		}
	}

	// 🔍 Debug: Log draggable state
	$effect(() => {
		if (path) {
			console.log('🎯 [ThumbTile] Tile state:', {
				path: fileLabel,
				disabled,
				draggable: !disabled,
				isDirectory,
				selected,
				focusable,
				index
			});
		}
	});

	// 🔍 Debug: Log when tile element is mounted
	onMount(() => {
		console.log('✅ [ThumbTile] MOUNTED:', {
			path: fileLabel,
			draggable: tileEl?.getAttribute('draggable'),
			disabled: tileEl?.getAttribute('data-disabled'),
			classList: Array.from(tileEl?.classList || [])
		});
	});

	$effect(() => { if (tileEl) {
		const isDraggable = tileEl.getAttribute('draggable');
		console.log('🔄 [ThumbTile] Draggable attribute updated:', {
			path: fileLabel,
			draggable: isDraggable,
			disabled,
			computed: !disabled
		});
	} });
</script>

<!-- TEMPORARILY DISABLED: Hover preview for performance -->
<!-- use:useHoverPreview={{ 
  path, 
  size: 'L', 
  sidePx: 384, 
  placement: 'cursor',
  delayShowMs: 500,     // Higher delay for grid tiles to prevent accidental triggers
  delayHideMs: 150      // Faster hide for better performance
}} -->
<div
	bind:this={tileEl}
	onpointerdown={onPointerDown}
	onpointerup={onPointerUp}
	onpointercancel={onPointerCancel}
	onmouseenter={handleTileMouseEnter}
	onmouseleave={handleTileMouseLeave}
	draggable={!disabled}
	ondragstart={onDragStart}
	ondragend={onDragEnd}
	ondragenter={onDragEnter}
	ondragover={onDragOver}
	ondragleave={onDragLeave}
	ondrop={onDrop}
	onmousedown={(e) =>
		console.log('🖱️ [ThumbTile] mousedown', { path: fileLabel, button: e.button })}
	onmouseup={(e) => console.log('🖱️ [ThumbTile] mouseup', { path: fileLabel, button: e.button })}
	onclick={(e) => { e.stopPropagation(); onClick(e); }}
	ondblclick={(e) => { e.stopPropagation(); onDblClick(e); }}
	onkeydown={(e) => { e.stopPropagation(); onKeyDown(e); }}
	oncontextmenu={(e) => { e.stopPropagation(); e.preventDefault(); onCtx(e); }}
	tabindex={disabled ? -1 : focusable ? 0 : -1}
	role="option"
	aria-selected={selected ? 'true' : 'false'}
	aria-disabled={disabled ? 'true' : 'false'}
	aria-describedby={secondaryText ? captionId : undefined}
	aria-label={`${fileLabel}${isVideo ? ' (video)' : ''}`}
	title={tooltipText}
	data-kind-video={isVideo ? 'true' : undefined}
	data-size={size}
	data-ext={ext || undefined}
	data-selected={selected ? 'true' : 'false'}
	data-disabled={disabled ? 'true' : 'false'}
	class={`group relative ${rounded} shadow-sm outline-none
          ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}
          ${selected ? 'ring-2 ring-primary ring-offset-2 ring-offset-base-100' : 'ring-0'}
          focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2
          bg-base-200 transition-transform duration-150 ease-out
          hover:translate-y-[-1px] active:translate-y-[0px]`}
	style:width={tileSide}
	style:height={tileSide}
>
	<!-- ✅ CHECKBOX OVERLAY (top-left) - visible only when selected (GPU-friendly) -->
	<div
		class="absolute top-1 left-1 z-20"
		class:invisible={!selected}
		class:visible={selected}
		role="checkbox"
		aria-checked={selected}
		tabindex="-1"
		onclick={(e) => { e.stopPropagation();
			if (disabled) return;
			const mode = getModeFromEvent(e);
			const desired = desiredSelectedFor(mode, selected);
			onselect?.({ path, index, anchorIndex, mode, desiredSelected: desired, event: e });
			onanchor?.({ index });
		}}
		onkeydown={(e) => { e.stopPropagation();
			if (disabled) return;
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				const mode = getModeFromEvent(e);
				const desired = desiredSelectedFor(mode, selected);
				onselect?.({ path, index, anchorIndex, mode, desiredSelected: desired, event: e });
				onanchor?.({ index });
			}
		}}
	>
		<div
			class="w-5 h-5 rounded border-2 flex items-center justify-center transition-colors duration-150"
			class:bg-primary={selected}
			class:border-primary={selected}
			class:bg-base-100={!selected}
			class:border-base-content={!selected}
			class:opacity-80={!selected}
		>
			{#if selected}
				<svg
					width="14"
					height="14"
					viewBox="0 0 24 24"
					fill="none"
					xmlns="http://www.w3.org/2000/svg"
				>
					<path
						d="M20 6L9 17L4 12"
						stroke="white"
						stroke-width="3"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				</svg>
			{/if}
		</div>
	</div>

	<!-- Thumbnail background OR Folder icon -->
	{#if isDirectory}
		<!-- ✅ Classic yellow folder icon + folder name below -->
		{@const iconSize = size === 'S' ? 20 : size === 'XL' ? 96 : 64}
		<div
			class="absolute inset-0 flex flex-col items-center justify-center bg-base-200 rounded-inherit p-2"
		>
			<svg
				width={iconSize}
				height={iconSize}
				viewBox="0 0 48 48"
				fill="none"
				xmlns="http://www.w3.org/2000/svg"
				class="flex-shrink-0"
			>
				<!-- Classic Windows folder style -->
				<!-- Folder back -->
				<path
					d="M6 14C6 11.7909 7.79086 10 10 10H20L24 14H40C42.2091 14 44 15.7909 44 18V38C44 40.2091 42.2091 42 40 42H8C5.79086 42 4 40.2091 4 38V16C4 14.8954 4.89543 14 6 14Z"
					fill="#FDD835"
				/>
				<!-- Folder tab -->
				<path
					d="M6 8C6 6.89543 6.89543 6 8 6H18C18.5304 6 19.0391 6.21071 19.4142 6.58579L24 11.1716C24.3751 11.5467 24.8838 11.7574 25.4142 11.7574H40C42.2091 11.7574 44 13.5483 44 15.7574V18H6V8Z"
					fill="#FFEB3B"
				/>
				<!-- Folder outline -->
				<path
					d="M6 14C6 11.7909 7.79086 10 10 10H20L24 14H40C42.2091 14 44 15.7909 44 18V38C44 40.2091 42.2091 42 40 42H8C5.79086 42 4 40.2091 4 38V16C4 14.8954 4.89543 14 6 14Z"
					stroke="#F9A825"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
			<!-- ✅ Folder name below icon (all sizes) - with inline rename support -->
			{#if editing}
				<input
					class="mt-1 text-xs text-center text-base-content w-full px-1 leading-tight bg-base-100 border border-primary rounded outline-none"
					bind:this={renameInput}
					bind:value={renameValue}
					onkeydown={handleRenameKeydown}
					autocomplete="off"
					spellcheck={false}
					onmousedown={(e) => e.stopPropagation()}
					onclick={(e) => e.stopPropagation()}
				/>
			{:else}
				<span class="mt-1 text-xs text-center text-base-content truncate w-full px-1 leading-tight">
					{fileLabel}
				</span>
			{/if}
		</div>
	{:else}
		<!-- Thumbnail loading -->
		<div
			bind:this={thumbEl}
			use:useThumbnail={{
				path,
				size,
				placeholderSrc,
				fallbackSrc,
				lazy: true,
				ttlMs: 5 * 60_000,
				ioRoot: scrollRoot
			}}
			class="absolute inset-0 bg-cover bg-center rounded-inherit"
		></div>

		<!-- ✅ Fallback icon overlay when thumbnail fails (non-image files) -->
		{#if thumbnailFailed}
			<div class="absolute inset-0 flex items-center justify-center bg-base-200 rounded-inherit">
				{#if osIconUrl}
					<!-- ✅ OS Icon (Windows/Linux system icon) -->
					<img src={osIconUrl} alt={fileLabel} class="w-16 h-16 object-contain" />
				{:else}
					<!-- SVG fallback icon -->
					<svg
						width="64"
						height="64"
						viewBox="0 0 24 24"
						fill="none"
						xmlns="http://www.w3.org/2000/svg"
						class="text-base-content opacity-60"
					>
						{#if ext === 'TXT'}
							<!-- Text file icon -->
							<path
								d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<path
								d="M14 2v6h6M16 13H8M16 17H8M10 9H8"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						{:else if ext === 'PDF'}
							<!-- PDF icon -->
							<path
								d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<path
								d="M14 2v6h6"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<text x="7" y="18" font-size="6" fill="currentColor" font-weight="bold">PDF</text>
						{:else if ext === 'HTML' || ext === 'HTM'}
							<!-- HTML icon -->
							<path
								d="M4 4l3 18 5-1.5L17 22l3-18z"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<path
								d="M7 8l1 8 4-1 4 1 1-8"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						{:else if ext === 'MD' || ext === 'MARKDOWN'}
							<!-- Markdown icon -->
							<path
								d="M3 7v10l3-3 3 3V7M14 10l3 3-3 3M17 10v6"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<rect
								x="2"
								y="5"
								width="20"
								height="14"
								rx="2"
								stroke="currentColor"
								stroke-width="2"
								fill="none"
							/>
						{:else if ext === 'DOCX' || ext === 'DOC'}
							<!-- Word document icon -->
							<path
								d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<path
								d="M14 2v6h6"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<path
								d="M8 13h2l1 4 1-4h2"
								stroke="currentColor"
								stroke-width="1.5"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						{:else}
							<!-- Generic file icon -->
							<path
								d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
							<path
								d="M14 2v6h6M12 18v-6M9 15l3-3 3 3"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
							/>
						{/if}
					</svg>
				{/if}
			</div>
		{/if}
	{/if}
	<!-- Gradient overlay for readability -->
	<div
		class="pointer-events-none absolute inset-0 rounded-inherit
              bg-gradient-to-t from-black/45 via-transparent to-transparent
              opacity-0 group-hover:opacity-100 transition-opacity"
	></div>

	<!-- Extension badge (top-right) - not for folders -->
	{#if showExtBadge && ext && !isDirectory}
		<div class="absolute right-1 top-1 badge badge-neutral/80 backdrop-blur text-[0.65rem]">
			{ext}
		</div>
	{/if}

	<!-- Center play overlay for video -->
	{#if isVideo}
		<div class="pointer-events-none absolute inset-0 grid place-items-center">
			<div
				class="w-10 h-10 rounded-full bg-black/45 backdrop-blur-sm
                  grid place-items-center group-hover:scale-110 transition-transform"
			>
				<!-- Play triangle -->
				<div
					class="ml-0.5 border-l-[12px] border-l-white border-y-[8px] border-y-transparent"
				></div>
			</div>
		</div>
	{/if}

	<!-- ✅ Caption removed - all info now in tooltip on hover -->
</div>

<style>
	.rounded-inherit {
		border-radius: inherit;
	}
</style>
