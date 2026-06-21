<!--
  FILE: src/lib/P3/Preview/new-file-dialog.svelte
  PURPOSE: Large dark themed "New in filesUP" dialog opened from preview toolbar File -> New.
  USED BY: P3-preview.svelte
  NOTES:
  - Visual-first implementation matching README/Screenshots/1-file-new-dialog-general.png.
  - Emits a create payload for future backend wiring; current parent can close/no-op.
-->
<script lang="ts">
	import ColorMiniPalette from './drawing/color-mini-palette.svelte';

	type NewFileTab = 'general' | 'image-photo' | 'diagram' | 'slides' | 'web-icon' | 'plan-cad';
	type NewFileTile = 'image-photo' | 'diagram' | 'slides' | 'web-icon' | 'clipboard' | 'template';
	type Orientation = 'landscape' | 'portrait';
	type Unit = 'px' | 'Inches' | 'Millimeters';
	type Background = 'White' | 'Transparent' | 'Black' | 'Gray' | 'Custom';
	const NEW_FILE_BACKGROUND_MY_COLORS_KEY = 'filesup_new_file_background_my_colors_v1';

	type CreateDetail = {
		category: NewFileTab;
		tile: NewFileTile;
		name: string;
		preset: string;
		width: number;
		height: number;
		unit: Unit;
		orientation: Orientation;
		background: Background;
		backgroundColor: string;
		colorMode: 'RGB';
		bitDepth: 8;
	};

	interface TileDef {
		id: NewFileTile;
		label: string;
		description?: string;
		accent: string;
	}

	let {
		open = false,
		onclose,
		oncreate
	}: {
		open?: boolean;
		onclose?: () => void;
		oncreate?: (detail: CreateDetail) => void;
	} = $props();

	const tabs: { id: NewFileTab; label: string }[] = [
		{ id: 'general', label: 'General' },
		{ id: 'image-photo', label: 'Image / Photo' },
		{ id: 'diagram', label: 'Diagram' },
		{ id: 'slides', label: 'Slides' },
		{ id: 'web-icon', label: 'Web / Icon' },
		{ id: 'plan-cad', label: 'Plan / CAD' }
	];

	const generalTiles: TileDef[] = [
		{ id: 'image-photo', label: 'Image / Photo', accent: 'from-sky-700/50 to-blue-900/50' },
		{ id: 'diagram', label: 'Diagram', accent: 'from-cyan-700/40 to-slate-800/50' },
		{ id: 'slides', label: 'Slides', accent: 'from-orange-700/35 to-stone-800/60' },
		{ id: 'web-icon', label: 'Web / Icon', accent: 'from-slate-500/25 to-slate-800/70' },
		{ id: 'clipboard', label: 'From Clipboard', accent: 'from-slate-700/20 to-slate-900/60' },
		{ id: 'template', label: 'From Template', accent: 'from-amber-700/35 to-yellow-900/40' }
	];

	const tileCategoryMap: Record<NewFileTile, NewFileTab> = {
		'image-photo': 'image-photo',
		diagram: 'diagram',
		slides: 'slides',
		'web-icon': 'web-icon',
		clipboard: 'general',
		template: 'general'
	};

	const presetOptions = ['Custom Size', 'HD 1080p', '4K UHD', 'A4', 'Square', 'Instagram Post'];
	const unitOptions: Unit[] = ['px', 'Inches', 'Millimeters'];
	const backgroundOptions: Background[] = ['White', 'Transparent', 'Black', 'Gray', 'Custom'];

	let activeTab = $state<NewFileTab>('general');
	let selectedTile = $state<NewFileTile>('image-photo');
	let docName = $state('Untitled');
	let preset = $state('Custom Size');
	let width = $state(1080);
	let height = $state(1920);
	let unit = $state<Unit>('px');
	let orientation = $state<Orientation>('portrait');
	let background = $state<Background>('White');
	let backgroundCustomColor = $state('#ffffff');
	let advancedOpen = $state(true);
	let dialogEl: HTMLDivElement | null = $state(null);
	let backgroundControlEl: HTMLButtonElement | null = $state(null);
	let backgroundPaletteOpen = $state(false);
	let backgroundPaletteAnchorRect = $state<{ left: number; bottom: number } | null>(null);
	let dragOffsetX = $state(0);
	let dragOffsetY = $state(0);
	let dragging = $state(false);
	let dragStartPointerX = 0;
	let dragStartPointerY = 0;
	let dragStartOffsetX = 0;
	let dragStartOffsetY = 0;

	const visibleTiles = $derived.by<TileDef[]>(() => {
		if (activeTab === 'general') return generalTiles;
		return generalTiles.filter((tile) => tileCategoryMap[tile.id] === activeTab || tile.id === 'clipboard' || tile.id === 'template');
	});

	const summaryWidth = $derived(width);
	const summaryHeight = $derived(height);
	const estimatedMemoryMb = $derived.by(() => {
		const bytes = Math.max(1, summaryWidth) * Math.max(1, summaryHeight) * 4;
		return Math.max(1, Math.round(bytes / (1024 * 1024)));
	});
	const currentBackgroundColor = $derived.by(() => {
		if (background === 'White') return '#ffffff';
		if (background === 'Black') return '#000000';
		if (background === 'Gray') return '#A3A3A3';
		if (background === 'Transparent') return 'transparent';
		return backgroundCustomColor;
	});

	function closeDialog(): void {
		backgroundPaletteOpen = false;
		onclose?.();
	}

	function openBackgroundPalette(): void {
		if (backgroundPaletteOpen) {
			backgroundPaletteOpen = false;
			return;
		}
		const rect = backgroundControlEl?.getBoundingClientRect();
		if (rect) backgroundPaletteAnchorRect = { left: rect.left - 2, bottom: rect.bottom + 4 };
		backgroundPaletteOpen = true;
	}

	function applyBackgroundColor(color: string): void {
		if (color === 'transparent') {
			background = 'Transparent';
			return;
		}
		const normalized = color.toLowerCase();
		if (normalized === '#ffffff') {
			background = 'White';
			backgroundCustomColor = '#ffffff';
			return;
		}
		if (normalized === '#000000') {
			background = 'Black';
			backgroundCustomColor = '#000000';
			return;
		}
		if (normalized === '#a3a3a3') {
			background = 'Gray';
			backgroundCustomColor = '#A3A3A3';
			return;
		}
		backgroundCustomColor = color;
		background = 'Custom';
	}

	function applyTile(tileId: NewFileTile): void {
		selectedTile = tileId;
		const mappedTab = tileCategoryMap[tileId];
		if (mappedTab !== 'general') activeTab = mappedTab;
		if (tileId === 'web-icon') {
			preset = 'Square';
			width = 1024;
			height = 1024;
		}
		if (tileId === 'slides') {
			preset = 'HD 1080p';
			width = 1920;
			height = 1080;
		}
	}

	function chooseTab(tabId: NewFileTab): void {
		activeTab = tabId;
		if (tabId !== 'general') {
			const firstMatch = generalTiles.find((tile) => tileCategoryMap[tile.id] === tabId);
			if (firstMatch) selectedTile = firstMatch.id;
		}
	}

	function setOrientation(next: Orientation): void {
		if (orientation === next) return;
		[width, height] = [height, width];
		orientation = next;
	}

	function applyPreset(value: string): void {
		preset = value;
		if (value === 'HD 1080p') {
			width = 1920; height = 1080; unit = 'px'; orientation = 'landscape';
		} else if (value === '4K UHD') {
			width = 3840; height = 2160; unit = 'px'; orientation = 'landscape';
		} else if (value === 'A4') {
			width = 210; height = 297; unit = 'Millimeters'; orientation = 'portrait';
		} else if (value === 'Square') {
			width = 1080; height = 1080; unit = 'px';
		} else if (value === 'Instagram Post') {
			width = 1080; height = 1350; unit = 'px'; orientation = 'portrait';
		}
	}

	function emitCreate(): void {
		oncreate?.({
			category: activeTab,
			tile: selectedTile,
			name: docName.trim() || 'Untitled',
			preset,
			width,
			height,
			unit,
			orientation,
			background,
			backgroundColor: currentBackgroundColor,
			colorMode: 'RGB',
			bitDepth: 8
		});
	}

	function handleBackdropClick(event: MouseEvent): void {
		if (event.target === event.currentTarget) closeDialog();
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			closeDialog();
		}
	}

	function onHeaderPointerDown(event: PointerEvent): void {
		if (event.button !== 0) return;
		dragging = true;
		dragStartPointerX = event.clientX;
		dragStartPointerY = event.clientY;
		dragStartOffsetX = dragOffsetX;
		dragStartOffsetY = dragOffsetY;
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		event.preventDefault();
	}

	function onHeaderPointerMove(event: PointerEvent): void {
		if (!dragging) return;
		dragOffsetX = dragStartOffsetX + (event.clientX - dragStartPointerX);
		dragOffsetY = dragStartOffsetY + (event.clientY - dragStartPointerY);
	}

	function onHeaderPointerUp(event: PointerEvent): void {
		dragging = false;
		(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
	}

	$effect(() => {
		if (!open) return;
		dragOffsetX = 0;
		dragOffsetY = 0;
		setTimeout(() => dialogEl?.focus(), 0);
	});

	$effect(() => {
		if (open) return;
		backgroundPaletteOpen = false;
	});
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="fixed inset-0 z-[140] flex items-start justify-center bg-slate-950/55 backdrop-blur-[2px] px-4 py-5 sm:px-5 sm:py-6 lg:px-6 lg:py-8"
		onclick={handleBackdropClick}
	>
		<div
			bind:this={dialogEl}
			class="flex w-[min(760px,74vw)] max-w-[760px] max-h-[70vh] flex-col overflow-hidden rounded-[16px] border border-white/10 bg-[radial-gradient(circle_at_top,#2b2f3a_0%,#1a1d27_55%,#161922_100%)] text-[11px] text-slate-100 shadow-[0_26px_70px_rgba(0,0,0,0.5)] outline-none"
			style={`transform: translate(${dragOffsetX}px, ${dragOffsetY}px);`}
			role="dialog"
			aria-modal="true"
			aria-label="Create image"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={handleKeydown}
		>
			<div class="flex items-center justify-between border-b border-white/8 px-3 py-2 sm:px-4 sm:py-2.5 cursor-move select-none"
				onpointerdown={onHeaderPointerDown}
				onpointermove={onHeaderPointerMove}
				onpointerup={onHeaderPointerUp}
			>
				<h2 class="text-[17px] font-semibold tracking-[0.01em] text-slate-100 sm:text-[18px]">Create image</h2>
				<button
					class="btn btn-ghost btn-sm btn-circle text-slate-300 hover:bg-white/8 hover:text-white"
					title="Close new file dialog"
					aria-label="Close new file dialog"
					onclick={closeDialog}
					onpointerdown={(e) => e.stopPropagation()}
				>
					<svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
						<line x1="18" y1="6" x2="6" y2="18" />
						<line x1="6" y1="6" x2="18" y2="18" />
					</svg>
				</button>
			</div>

			<div class="border-b border-white/8 px-2.5 pt-1.5 sm:px-3">
				<div class="flex flex-wrap gap-1.5 pb-2 sm:gap-2">
					{#each tabs as tab}
						<button
							class="rounded-[6px] border px-2 py-1.5 text-[11px] leading-none transition-colors sm:px-2.5 sm:text-[12px] {activeTab === tab.id ? 'border-sky-500/45 bg-sky-900/45 text-white shadow-[inset_0_0_0_1px_rgba(96,165,250,0.18)]' : 'border-transparent bg-transparent text-slate-300 hover:bg-white/5 hover:text-white'}"
							onclick={() => chooseTab(tab.id)}
						>
							{tab.label}
						</button>
					{/each}
				</div>
			</div>

			<div class="grid flex-1 overflow-auto md:grid-cols-[minmax(0,1.3fr)_350px]">
				<div class="border-b border-white/8 px-3.5 py-3.5 md:border-b-0 md:border-r md:border-white/8 md:px-4 md:py-4">
					<h3 class="mb-3 text-[15px] font-semibold text-slate-100 md:text-[16px]">What do you want to make?</h3>

					<div class="grid grid-cols-2 gap-2.5 lg:grid-cols-3">
						{#each visibleTiles as tile}
							<button
								class="group flex aspect-square flex-col items-center justify-center rounded-[6px] border px-1 pb-1 pt-1.5 text-center shadow-[0_10px_22px_rgba(0,0,0,0.2)] transition-all {selectedTile === tile.id ? 'border-sky-500/45 bg-[linear-gradient(180deg,rgba(30,64,102,.85),rgba(25,33,49,.98))]' : 'border-white/8 bg-[linear-gradient(180deg,rgba(55,60,76,.45),rgba(27,30,39,.92))] hover:border-white/14 hover:bg-[linear-gradient(180deg,rgba(64,69,87,.55),rgba(29,33,44,.98))]'}"
								onclick={() => applyTile(tile.id)}
							>
								<div class={`flex h-[36px] w-[36px] items-center justify-center rounded-[6px] border border-white/8 bg-gradient-to-br ${tile.accent} shadow-[inset_0_1px_0_rgba(255,255,255,.08)] sm:h-[40px] sm:w-[40px]`}>
									{#if tile.id === 'image-photo'}
										<svg class="h-[36px] w-[36px]" viewBox="0 0 94 70" fill="none">
											<rect x="8" y="10" width="62" height="44" rx="5" fill="#ece9dd" stroke="#c8c1af" />
											<path d="M14 45l14-15 9 10 11-14 16 19H14z" fill="#7fb37a" />
											<path d="M14 45l9-8 10 6 13-16 18 18H14z" fill="#4f7aa2" opacity=".95" />
											<circle cx="22" cy="21" r="4" fill="#ebca82" />
											<circle cx="74" cy="12" r="10" fill="#f6a623" stroke="#ffd27a" />
										</svg>
									{:else if tile.id === 'diagram'}
										<svg class="h-[36px] w-[36px]" viewBox="0 0 94 70" fill="none">
											<rect x="6" y="8" width="16" height="16" rx="3" fill="#3db7dd" stroke="#73d4ef" />
											<rect x="39" y="24" width="18" height="18" rx="3" fill="#f18b34" stroke="#ffb366" />
											<rect x="66" y="10" width="18" height="18" rx="3" fill="#32c0bf" stroke="#70ece7" />
											<rect x="3" y="44" width="16" height="16" rx="3" fill="#f1d453" stroke="#fff0a0" />
											<circle cx="80" cy="53" r="8" fill="#66c7f2" stroke="#b5e8ff" />
											<path d="M22 16h18M22 16l17 17M57 32h9M19 52h53" stroke="#79d3de" stroke-width="2.4" stroke-linecap="round" />
										</svg>
									{:else if tile.id === 'slides'}
										<svg class="h-[36px] w-[36px]" viewBox="0 0 94 70" fill="none">
											<rect x="9" y="10" width="76" height="47" rx="5" fill="#f4efe6" stroke="#ceb89a" />
											<path d="M9 18h76" stroke="#c67e46" stroke-width="7" />
											<circle cx="31" cy="36" r="13" fill="#f0b12c" />
											<path d="M31 23a13 13 0 0 1 10 21L31 36z" fill="#5ca0db" />
											<path d="M31 36h13a13 13 0 0 1-6 10z" fill="#7ccfba" />
											<path d="M51 28h24M51 36h24M51 44h16" stroke="#b6b4ae" stroke-width="3.2" stroke-linecap="round" />
										</svg>
									{:else if tile.id === 'web-icon'}
										<svg class="h-[36px] w-[36px]" viewBox="0 0 94 70" fill="none">
											<rect x="8" y="10" width="76" height="50" rx="4" fill="#d7d8dd" stroke="#9ea6b7" />
											<rect x="17" y="18" width="22" height="18" rx="2" fill="#8ca0ba" />
											<path d="M47 18h26M47 25h22M47 32h22M17 42h56" stroke="#a5adb7" stroke-width="3.2" stroke-linecap="round" />
											<path d="M70 49l12 12" stroke="#bcc3ce" stroke-width="7" stroke-linecap="round" />
											<path d="M72 49l10 10" stroke="#6f7480" stroke-width="2.2" stroke-linecap="round" />
										</svg>
									{:else if tile.id === 'clipboard'}
										<svg class="h-[36px] w-[36px]" viewBox="0 0 94 70" fill="none">
											<rect x="29" y="14" width="36" height="44" rx="4" fill="#efeff4" stroke="#c5cad3" />
											<rect x="36" y="10" width="22" height="10" rx="4" fill="#7f8594" />
											<path d="M39 27h16M39 35h16M39 43h16" stroke="#98a0ad" stroke-width="3" stroke-linecap="round" />
										</svg>
									{:else}
										<svg class="h-[36px] w-[36px]" viewBox="0 0 94 70" fill="none">
											<path d="M11 22h34l5 7h33v24a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4z" fill="#f6c14a" stroke="#dba12e" />
											<path d="M11 22a4 4 0 0 1 4-4h22l5 7H11z" fill="#f4d071" />
											<path d="M62 39l9 4-2 9-7 3-7-3-2-8z" fill="#fff4a5" stroke="#d2951d" />
										</svg>
									{/if}
								</div>
								<div class="mt-1.5 text-[10px] font-medium text-slate-100 sm:text-[11px]">{tile.label}</div>
							</button>
						{/each}
					</div>

					<div class="mt-5 border-t border-white/8 pt-4">
						<div class="flex flex-wrap items-center gap-0 text-[10px] text-slate-200/95 sm:text-[11px]">
							<button class="flex items-center gap-2 pr-5 hover:text-white" onclick={() => applyTile('clipboard')}>
								<svg class="h-6 w-6 text-slate-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="7" height="16" rx="1.5" /><rect x="14" y="4" width="7" height="16" rx="1.5" /></svg>
								<span>From Clipboard</span>
							</button>
							<span class="h-8 w-px bg-white/10"></span>
							<button class="flex items-center gap-2 px-5 hover:text-white" onclick={() => applyTile('template')}>
								<svg class="h-6 w-6 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 6h7l2 2h9v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M14.5 13l1.2 2.3 2.6.4-1.9 1.8.5 2.5-2.4-1.2-2.4 1.2.5-2.5-1.9-1.8 2.6-.4z" fill="currentColor" stroke="none" /></svg>
								<span>From Template</span>
							</button>
							<span class="h-8 w-px bg-white/10"></span>
							<button class="flex items-center gap-2 pl-5 hover:text-white" onclick={() => (preset = 'Custom Size')}>
								<svg class="h-6 w-6 text-slate-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></svg>
								<span>Recent Presets</span>
							</button>
						</div>
					</div>
				</div>

				<div class="px-3.5 py-3.5 md:px-4 md:py-4">
					<div class="space-y-2.5 text-[10px] sm:text-[11px]">
						<label class="grid grid-cols-[72px_1fr] items-center gap-4">
							<span class="text-slate-200/90">File name:</span>
							<input class="h-8 rounded-[6px] border border-white/8 bg-white/[0.045] px-2.5 text-[10px] text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-sky-500/45 sm:text-[11px]" bind:value={docName} />
						</label>

						<div class="border-t border-white/8"></div>

						<label class="grid grid-cols-[72px_1fr] items-center gap-4">
							<span class="text-slate-200/90">Preset:</span>
							<select class="h-8 rounded-[6px] border border-white/8 bg-[#4B5563] px-2.5 text-[10px] text-slate-100 outline-none focus:border-sky-500/45 sm:text-[11px]" value={preset} onchange={(e) => applyPreset((e.target as HTMLSelectElement).value)}>
								{#each presetOptions as option}
									<option value={option}>{option}</option>
								{/each}
							</select>
						</label>

						<div class="border-t border-white/8"></div>

						<div class="grid grid-cols-[72px_1fr] gap-4">
							<span class="pt-2 text-slate-200/90">Size:</span>
							<div class="grid grid-cols-[56px_56px_52px] gap-1.5 sm:grid-cols-[60px_60px_56px]">
								<input type="number" min="1" class="h-7 rounded-[6px] border border-white/8 bg-white/[0.045] px-1.5 text-center text-[10px] text-slate-100 outline-none focus:border-sky-500/45 sm:text-[11px]" bind:value={width} />
								<input type="number" min="1" class="h-7 rounded-[6px] border border-white/8 bg-white/[0.045] px-1.5 text-center text-[10px] text-slate-100 outline-none focus:border-sky-500/45 sm:text-[11px]" bind:value={height} />
								<select class="h-7 rounded-[6px] border border-white/8 bg-[#4B5563] px-1 text-center text-[10px] text-slate-100 outline-none focus:border-sky-500/45 sm:text-[11px]" bind:value={unit}>
									{#each unitOptions as option}
										<option value={option}>{option}</option>
									{/each}
								</select>
							</div>
						</div>

						<div class="border-t border-white/8"></div>

						<div class="grid grid-cols-[88px_1fr] items-center gap-3">
							<span class="text-slate-200/90">Orientation:</span>
							<div class="flex gap-2">
								<button class="flex h-8 w-10 items-center justify-center rounded-[6px] border transition-colors {orientation === 'landscape' ? 'border-sky-500/45 bg-sky-900/45 text-white' : 'border-white/8 bg-white/[0.045] text-slate-200 hover:bg-white/[0.07]'}" onclick={() => setOrientation('landscape')} title="Landscape" aria-label="Landscape orientation">
									<svg class="h-4 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="7" width="18" height="10" rx="1.5" /></svg>
								</button>
								<button class="flex h-8 w-10 items-center justify-center rounded-[6px] border transition-colors {orientation === 'portrait' ? 'border-sky-500/45 bg-sky-900/45 text-white' : 'border-white/8 bg-white/[0.045] text-slate-200 hover:bg-white/[0.07]'}" onclick={() => setOrientation('portrait')} title="Portrait" aria-label="Portrait orientation">
									<svg class="h-5 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="7" y="3" width="10" height="18" rx="1.5" /></svg>
								</button>
							</div>
						</div>

						<div class="border-t border-white/8"></div>

						<div class="grid grid-cols-[88px_1fr] items-center gap-3">
							<span class="text-slate-200/90">Background:</span>
							<div class="flex items-center gap-2">
								<select class="h-8 min-w-0 flex-1 rounded-[6px] border border-white/8 bg-[#4B5563] px-2.5 text-[10px] text-slate-100 outline-none focus:border-sky-500/45 sm:text-[11px]" bind:value={background}>
									{#each backgroundOptions as option}
										<option value={option}>{option}</option>
									{/each}
								</select>
								<button
									bind:this={backgroundControlEl}
									type="button"
									class="relative h-8 w-8 shrink-0 overflow-hidden rounded-[6px] border border-white/10 bg-[linear-gradient(45deg,rgba(255,255,255,.1)_25%,transparent_25%,transparent_50%,rgba(255,255,255,.1)_50%,rgba(255,255,255,.1)_75%,transparent_75%,transparent)] bg-[length:8px_8px] shadow-[inset_0_1px_0_rgba(255,255,255,.05)] hover:border-sky-500/45"
									title="Pick background color"
									aria-label="Pick background color"
									onclick={openBackgroundPalette}
								>
									{#if currentBackgroundColor !== 'transparent'}
										<span class="absolute inset-[3px] rounded-[4px] border border-black/15" style={`background:${currentBackgroundColor};`}></span>
									{:else}
										<span class="absolute inset-[3px] rounded-[4px] border border-white/15 bg-[linear-gradient(135deg,transparent_43%,#f87171_43%,#f87171_57%,transparent_57%)]"></span>
									{/if}
								</button>
							</div>
						</div>

						<button class="mt-1 inline-flex items-center gap-1.5 text-left text-[10px] text-sky-400 hover:text-sky-300 sm:text-[11px]" onclick={() => (advancedOpen = !advancedOpen)}>
							<span>Advanced Options</span>
							<svg class="h-4 w-4 transition-transform {advancedOpen ? 'rotate-90' : ''}" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><polyline points="4,2 8,6 4,10" /></svg>
						</button>

						{#if advancedOpen}
							<div class="rounded-[8px] border border-white/8 bg-white/[0.045] px-3 py-2.5 text-[10px] text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,.03)] sm:text-[11px]">
								<div>{summaryWidth} × {summaryHeight} {unit === 'px' ? 'px' : unit === 'Inches' ? 'in' : 'mm'}</div>
								<div class="mt-3 text-slate-200/95">RGB / 8-bit</div>
								<div class="mt-3 text-slate-200/95">Estimated Memory: {estimatedMemoryMb} MB</div>
							</div>
						{/if}
					</div>
				</div>
			</div>

			<div class="flex items-center justify-end gap-2 border-t border-white/8 px-4 py-2.5 sm:px-5">
				<button class="btn h-8 min-h-0 rounded-[6px] border border-white/8 bg-white/[0.045] px-4 text-[11px] font-medium text-slate-100 hover:bg-white/[0.075]" onclick={closeDialog}>Cancel</button>
				<button class="btn h-8 min-h-0 rounded-[6px] border border-sky-500/45 bg-[linear-gradient(180deg,#2c6fd5,#2258b2)] px-4 text-[11px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,.15)] hover:brightness-110" onclick={emitCreate}>Create</button>
			</div>
		</div>
	</div>

	<ColorMiniPalette
		title="Background colors"
		storageKey={NEW_FILE_BACKGROUND_MY_COLORS_KEY}
		currentColor={currentBackgroundColor}
		allowTransparent={true}
		onchange={(c) => applyBackgroundColor(c)}
		bind:open={backgroundPaletteOpen}
		anchorRect={backgroundPaletteAnchorRect}
		onclose={() => { backgroundPaletteOpen = false; }}
		zIndex={1000}
	/>
{/if}
