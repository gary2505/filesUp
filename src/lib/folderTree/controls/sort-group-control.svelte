<!-- Sort-Group Control (Portal + Roving Tabindex) -->
<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import type { Writable } from 'svelte/store';
	import {
		getSortKeyShort,
		getSortKeyLabel,
		getGroupKeyShort,
		getGroupKeyLabel
	} from '../sort/helpers';
	import type { SortKey, GroupKey, SortGroupState } from '$lib/P2/store/sortGroup.store';
	import { _ } from 'svelte-i18n';

	// Accept store as a prop
	let { store }: { store: Writable<SortGroupState> } = $props();

	type Mode = 'sort' | 'group';
	type Key = SortKey | GroupKey;

	let showPopup = $state(false);
	let hasUserInteracted = false;
	let debounceTimer: ReturnType<typeof setTimeout> | null = null; // ✅ Declared for HMR compatibility (unused)

	// Track which mode user has actually made a selection in (not just switched to)
	let selectedModes: { sort: boolean; group: boolean } = { sort: false, group: false };

	// Initialize selectedModes based on store.mode
	$effect(() => {
		if (store) {
			selectedModes.sort = selectedModes.sort || $store.mode === 'sort';
			selectedModes.group = selectedModes.group || $store.mode === 'group';
		}
	});
	// Track current viewing mode - sync to store mode only on popup open
	let viewingMode = $state<'sort' | 'group'>('sort');

	let buttonEl = $state<HTMLButtonElement | null>(null);
	let popupEl = $state<HTMLDivElement | null>(null);
	let portalHost: HTMLDivElement | null = null;

	// Roving tabindex state
	let optionEls = $state<HTMLButtonElement[]>([]);
	let activeIndex = 0;

	const popupId = `sort-group-menu-${Math.random().toString(36).slice(2)}`;

	// Files checkbox state - uncomment to debug
	// $: console.log('📋 [SortGroupControl] Files checkbox state:', { groupShowFiles: $store?.groupShowFiles, groupShowFolders: $store?.groupShowFolders });

	// —— Derived state ——
	let isDefault = $derived(
		store && $store.mode === 'sort' && $store.sortKey === 'name' && $store.direction === 'asc');

	let currentKey = $derived(store
		? (($store.mode === 'sort' ? $store.sortKey : $store.groupKey) as Key)
		: ('name' as Key));

	let directionIcon = $derived(store ? ($store.direction === 'asc' ? 'asc' : 'desc') : 'asc');

	// Translation helper for sort/group keys
	function getTranslatedKeyLabel(key: Key): string {
		const keyMap: Record<string, string> = {
			name: $_('sortGroup.name'),
			dateModified: $_('sortGroup.dateModified'),
			dateCreated: $_('sortGroup.dateCreated'),
			size: $_('sortGroup.size'),
			type: $_('sortGroup.type')
		};
		return keyMap[key] || key;
	}

	function keyShort(mode: Mode, key: Key) {
		return mode === 'sort' ? getSortKeyShort(key as SortKey) : getGroupKeyShort(key as GroupKey);
	}
	function keyLabel(mode: Mode, key: Key) {
		return getTranslatedKeyLabel(key);
	}

	let buttonText = $derived(store
		? getButtonText($store.mode, currentKey, $store.direction, isDefault)
		: $_('sortGroup.sort'));

	// Get shortened label for navbar display
	function getShortLabel(key: Key): string {
		// Special short labels for date keys in navbar
		if (key === 'dateModified') return 'Date';
		if (key === 'dateCreated') return 'CRTD'; // Never translate CRTD
		return getTranslatedKeyLabel(key);
	}

	function getButtonText(
		mode: Mode,
		key: Key,
		direction: 'asc' | 'desc',
		isDefaultState: boolean
	): string {
		// Show shortened key name if not in default state
		if (!isDefaultState) {
			return getShortLabel(key);
		}
		return mode === 'sort' ? $_('sortGroup.sort') : $_('sortGroup.group');
	}

	// Dynamic tooltip based on current state
	let buttonTooltip = $derived(getButtonTooltip($store?.mode, currentKey));
	function getButtonTooltip(mode: Mode | undefined, key: Key): string {
		if (mode === 'group' && key === 'dateCreated') {
			return $_('sortGroup.crtdTooltip');
		}
		return $_('sortGroup.tooltip');
	}

	let availableOptions = $derived(store
		? (($store.mode === 'sort'
				? ($store.availableOptions.sort as SortKey[])
				: ($store.availableOptions.group as GroupKey[])) as Key[])
		: []);

	function selectMode(mode: Mode) {
		if (!store) return;
		// Just change viewing mode, don't update store until user selects an option
		viewingMode = mode;
		hasUserInteracted = true;
		// Rebuild options & reset activeIndex on mode change
		queueMicrotask(initRovingToCurrent);
	}

	function selectKey(key: Key) {
		if (!store) return;

		// NOW update the store with the new mode and key
		if (viewingMode === 'sort') {
			store.update((s) => {
				const updated = { ...s, mode: 'sort' as const, sortKey: key as SortKey };
				return updated;
			});
			selectedModes.sort = true;
		} else {
			store.update((s) => {
				const updated = { ...s, mode: 'group' as const, groupKey: key as GroupKey };
				return updated;
			});
			selectedModes.group = true;
		}
		hasUserInteracted = true;
		closePopup(); // Close immediately for responsiveness
	}

	function toggleDirection() {
		if (!store) return;
		store.update((s) => {
			const next = s.direction === 'asc' ? 'desc' : 'asc';
			// console.log('[SortGroup] toggleDirection', s.direction, '→', next);
			return { ...s, direction: next };
		});
		hasUserInteracted = true;
		// No debounce needed - state updates immediately for responsiveness
	}

	function openPopup() {
		if (showPopup) return;
		showPopup = true;
		hasUserInteracted = true;
		viewingMode = $store.mode; // Sync to store mode when opening
		void tick().then(() => {
			ensurePortal();
			positionPopup();
			initRovingToCurrent();
		});
	}

	function closePopup() {
		if (!showPopup) return;
		showPopup = false;
		buttonEl?.focus();
	}

	function togglePopup() {
		showPopup ? closePopup() : openPopup();
	}

	// —— Portal ——
	function ensurePortal() {
		if (!portalHost) {
			portalHost = document.createElement('div');
			portalHost.style.position = 'fixed';
			portalHost.style.top = '0';
			portalHost.style.left = '0';
			portalHost.style.zIndex = '60';
			document.body.appendChild(portalHost);
		}
		if (popupEl && portalHost && popupEl.parentElement !== portalHost) {
			portalHost.appendChild(popupEl);
		}
	}
	function destroyPortal() {
		if (portalHost?.parentNode) portalHost.parentNode.removeChild(portalHost);
		portalHost = null;
	}
	function positionPopup() {
		if (!buttonEl || !portalHost || !popupEl) return;
		const r = buttonEl.getBoundingClientRect();
		const margin = 4;
		const w = popupEl.offsetWidth || 280;
		const h = popupEl.offsetHeight || 240;
		const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - w - 8));
		const top = Math.min(r.bottom + margin, Math.max(8, window.innerHeight - h - 8));
		portalHost.style.transform = `translate(${left}px, ${top}px)`;
	}

	// —— Global listeners ——
	function handleWindowPointerDown(e: PointerEvent) {
		if (!showPopup) return;
		const t = e.target as Node;
		if (buttonEl?.contains(t)) return;
		if (popupEl?.contains(t)) return;
		closePopup();
	}
	function handleWindowResize() {
		if (!showPopup) return;
		positionPopup();
	}

	// —— Roving Tabindex helpers ——
	function initRovingToCurrent() {
		// capture option buttons in render order
		optionEls = Array.from(
			popupEl?.querySelectorAll<HTMLButtonElement>('[data-option="true"]') ?? []
		);
		// find index of currently selected key
		const selectedIdx = availableOptions.findIndex((k) => k === currentKey);
		activeIndex = selectedIdx >= 0 ? selectedIdx : 0;
		applyRoving();
		optionEls[activeIndex]?.focus();
	}

	function applyRoving() {
		optionEls.forEach((el, i) => {
			el.tabIndex = i === activeIndex ? 0 : -1;
			el.setAttribute('aria-selected', String(i === activeIndex));
		});
	}

	function moveActive(delta: number) {
		if (!optionEls.length) return;
		activeIndex = (activeIndex + delta + optionEls.length) % optionEls.length;
		applyRoving();
		optionEls[activeIndex]?.focus();
	}

	function moveToEdge(toStart: boolean) {
		if (!optionEls.length) return;
		activeIndex = toStart ? 0 : optionEls.length - 1;
		applyRoving();
		optionEls[activeIndex]?.focus();
	}

	function handlePopupKeydown(e: KeyboardEvent) {
		if (!showPopup) return;

		switch (e.key) {
			case 'Escape':
				e.preventDefault();
				e.stopPropagation();
				closePopup();
				break;
			case 'Tab':
				e.preventDefault();
				selectMode(viewingMode === 'sort' ? 'group' : 'sort');
				break;
			case 'ArrowDown':
				e.preventDefault();
				moveActive(+1);
				break;
			case 'ArrowUp':
				e.preventDefault();
				moveActive(-1);
				break;
			case 'Home':
				e.preventDefault();
				moveToEdge(true);
				break;
			case 'End':
				e.preventDefault();
				moveToEdge(false);
				break;
			case ' ':
			case 'Enter':
				e.preventDefault();
				optionEls[activeIndex]?.click(); // triggers selectKey(option)
				break;
		}
	}

	onMount(() => {
		window.addEventListener('pointerdown', handleWindowPointerDown, true);
		window.addEventListener('resize', handleWindowResize);
		window.addEventListener('scroll', handleWindowResize, true);
	});

	onDestroy(() => {
		window.removeEventListener('pointerdown', handleWindowPointerDown, true);
		window.removeEventListener('resize', handleWindowResize);
		window.removeEventListener('scroll', handleWindowResize, true);
		destroyPortal();
		if (debounceTimer) clearTimeout(debounceTimer); // ✅ Cleanup (unused, kept for HMR compatibility)
	});
</script>

{#if store}
	<div class="sort-group-control">
		<!-- ✅ Simple wrapper div for unified hover -->
		<div class="sort-control-wrapper">
			<button
				bind:this={buttonEl}
				type="button"
				class="btn btn-ghost btn-sm"
				onclick={togglePopup}
				aria-haspopup="menu"
				aria-expanded={showPopup}
				aria-controls={popupId}
				title={buttonTooltip}
			>
				<span id="sort-group-display" class="button-text">{buttonText}</span>
			</button>

			<button
				type="button"
				class="btn btn-ghost btn-sm"
				onclick={toggleDirection}
				title="Toggle sort direction ({$store.direction === 'asc' ? 'ascending' : 'descending'})"
			>
				<svg class="w-5 h-5 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					{#if $store.direction === 'asc'}
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M7 16V4m0 0L3 8m4-4l4 4"
						/>
					{:else}
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M7 8v12m0 0l-4-4m4 4l4-4"
						/>
					{/if}
				</svg>
			</button>
		</div>

		{#if showPopup}
			<!-- Moved into a fixed portal host in <body> -->
			<div
				bind:this={popupEl}
				id={popupId}
				class="sort-popup"
				role="menu"
				tabindex="-1"
				onkeydown={(e) => { e.stopPropagation(); handlePopupKeydown(e); }}
				onfocusin={() => positionPopup()}
				aria-label="Sort and Group menu"
			>
				<div class="tab-section">
					<div class="tabs" role="tablist" aria-label="Mode">
						<button
							class="tab-option"
							class:active={viewingMode === 'sort'}
							onclick={() => selectMode('sort')}
							role="tab"
							aria-selected={viewingMode === 'sort'}
						>
							<span class="tab-dot">{viewingMode === 'sort' ? '●' : '○'}</span>
							<span class="tab-label">{$_('sortGroup.sort')}</span>
						</button>

						<button
							class="tab-option"
							class:active={viewingMode === 'group'}
							onclick={() => selectMode('group')}
							role="tab"
							aria-selected={viewingMode === 'group'}
						>
							<span class="tab-dot">{viewingMode === 'group' ? '●' : '○'}</span>
							<span class="tab-label">{$_('sortGroup.group')}</span>
						</button>
					</div>

					<button
						type="button"
						class="dir-toggle"
						onclick={toggleDirection}
						title="Toggle direction (Asc/Desc)"
						aria-label="Toggle direction"
					>
						<svg class="w-4 h-4 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							{#if $store.direction === 'asc'}
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									stroke-width="2"
									d="M7 16V4m0 0L3 8m4-4l4 4"
								/>
							{:else}
								<path
									stroke-linecap="round"
									stroke-linejoin="round"
									stroke-width="2"
									d="M7 8v12m0 0l-4-4m4 4l4-4"
								/>
							{/if}
						</svg>
					</button>
				</div>

				<div class="option-section" role="listbox" aria-label="Options">
					{#each availableOptions as option, i}
						<div class="option-container">
							<button
								data-option="true"
								bind:this={optionEls[i]}
								class="option-row"
								class:selected={viewingMode === $store.mode &&
									selectedModes[viewingMode] &&
									currentKey === option}
								onclick={() => selectKey(option)}
								role="option"
								aria-checked={currentKey === option}
								aria-selected="false"
								tabindex="-1"
							>
								<span class="option-radio"
									>{viewingMode === $store.mode &&
									selectedModes[viewingMode] &&
									currentKey === option
										? '●'
										: ''}</span
								>
								<span class="option-label">{keyLabel(viewingMode, option)}</span>
							</button>
						</div>
					{/each}
				</div>

				{#if viewingMode === 'group'}
					<div class="group-filter-section">
						<button
							type="button"
							class="filter-toggle"
							onclick={(e) => { e.stopPropagation();
								store.update((s) => {
									const newShowFolders = !s.groupShowFolders;
									// If unchecking Folders and Files is also unchecked, force Files on
									if (!newShowFolders && !s.groupShowFiles) {
										return { ...s, groupShowFolders: false, groupShowFiles: true };
									}
									return { ...s, groupShowFolders: newShowFolders };
								});
							}}
							aria-label="Toggle show folders"
							title="Select to show folders. At least one filter must be selected."
						>
							<span class="filter-icon">{$store.groupShowFolders ? '✅' : '⬜'}</span>
							<span class="filter-label">{$_('sortGroup.folders')}</span>
						</button>

						<button
							type="button"
							class="filter-toggle"
							onclick={(e) => { e.stopPropagation();
								store.update((s) => {
									const newShowFiles = !s.groupShowFiles;
									// If unchecking Files and Folders is also unchecked, force Folders on
									if (!newShowFiles && !s.groupShowFolders) {
										return { ...s, groupShowFiles: false, groupShowFolders: true };
									}
									return { ...s, groupShowFiles: newShowFiles };
								});
							}}
							aria-label="Toggle show files"
							title="Select to show files. At least one filter must be selected."
						>
							<span class="filter-icon">{$store.groupShowFiles ? '✅' : '⬜'}</span>
							<span class="filter-label">{$_('sortGroup.files')}</span>
						</button>

						<button
							type="button"
							class="filter-toggle"
							onclick={(e) => { e.stopPropagation();
								store.update((s) => ({
									...s,
									groupRecursive: !s.groupRecursive
								}));
								console.log('🌳 +Tree checkbox toggled:', !$store.groupRecursive);
							}}
							aria-label="Toggle recursive folder scanning"
							title={$_('sortGroup.treeTooltip')}
						>
							<span class="filter-icon">{$store.groupRecursive ? '✅' : '⬜'}</span>
							<span class="filter-label">{$_('sortGroup.tree')}</span>
						</button>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<style>
		.sort-group-control {
			position: relative;
			display: inline-flex;
			align-items: center;
		}

		/* ✅ Simple wrapper with hover effect */
		.sort-control-wrapper {
			display: flex;
			align-items: center;
			gap: 0;
			border-radius: 0.375rem;
			transition: background-color 0.2s ease;
		}

		.sort-control-wrapper:hover {
			background: oklch(var(--b2));
		}

		.sort-control-wrapper .btn {
			margin: 0 !important;
			border-radius: 0 !important;
			min-width: auto !important;
			padding-left: 0 !important;
			padding-right: 0 !important;
			outline: none !important;
			box-shadow: none !important;
		}

		.sort-control-wrapper .btn:focus {
			outline: none !important;
			box-shadow: none !important;
		}

		.sort-control-wrapper .btn:last-child {
			background-color: transparent;
			border-radius: 0 4px 4px 0;
		}

		.sort-control-wrapper .btn + .btn {
			margin-left: 0 !important;
			border-left: none !important;
		}

		.sort-control-wrapper .btn:hover {
			background: transparent !important;
		}

		.sort-control-wrapper .btn:first-child {
			border-radius: 0.375rem 0 0 0.375rem !important;
		}

		.button-text {
			font-size: 0.875rem;
			font-weight: 500;
			padding-right: 10px;
			text-align: right;
		}

		.sort-popup {
			position: relative;
			width: 280px;
			background: oklch(var(--b1));
			border: 1px solid oklch(var(--b3));
			border-radius: 0.75rem;
			box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.3);
			overflow: hidden;
			min-height: 200px;
			outline: none;
		}
		.tab-section {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 0.75rem;
			padding: 0.75rem 0.75rem 0.75rem 1rem;
			border-bottom: 1px solid oklch(var(--b3));
		}
		.tabs {
			display: flex;
			gap: 0.5rem;
		}
		.tab-option {
			display: flex;
			align-items: center;
			gap: 0.5rem;
			padding: 0.5rem 0.75rem;
			border-radius: 0.5rem;
			background: transparent;
			border: none;
			cursor: pointer;
			transition: background-color 0.2s;
		}
		.tab-option:hover {
			background: oklch(var(--b2));
		}
		.tab-option.active {
			background: oklch(var(--p) / 0.1);
		}
		.tab-dot {
			font-size: 0.875rem;
			color: oklch(var(--p));
			font-weight: bold;
		}
		.tab-label {
			font-weight: 500;
		}
		.dir-toggle {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			width: 2rem;
			height: 2rem;
			border-radius: 0.5rem;
			border: 1px solid oklch(var(--b3));
			background: transparent;
			cursor: pointer;
		}
		.dir-toggle:hover {
			background: oklch(var(--b2));
		}
		.option-section {
			max-height: 240px;
			overflow-y: auto;
			padding: 0.5rem;
		}
		.option-container {
			display: flex;
			align-items: stretch;
			gap: 0.25rem;
		}
		.option-row {
			display: flex;
			align-items: center;
			flex: 1;
			padding: 0.5rem 0.75rem;
			border-radius: 0.5rem;
			background: transparent;
			border: none;
			cursor: pointer;
			transition: background-color 0.2s;
			outline: none;
		}
		.option-row:hover,
		.option-row:focus-visible {
			background: oklch(var(--b2));
		}
		.option-row.selected {
			background: oklch(var(--p) / 0.1);
		}
		.option-radio {
			width: 1rem;
			text-align: center;
			color: oklch(var(--p));
			font-weight: bold;
		}
		.option-label {
			flex: 1;
			text-align: left;
			margin-left: 0.75rem;
			font-size: 0.875rem;
		}

		.group-filter-section {
			display: flex;
			gap: 0.5rem;
			padding: 0.75rem;
			border-top: 1px solid oklch(var(--b3));
			justify-content: center;
		}

		.filter-toggle {
			display: flex;
			align-items: center;
			gap: 0.375rem;
			padding: 0.5rem 0.75rem;
			border-radius: 0.5rem;
			border: 1px solid oklch(var(--b3));
			background: transparent;
			cursor: pointer;
			transition:
				background-color 0.2s,
				border-color 0.2s;
			outline: none;
			font-size: 0.875rem;
		}

		.filter-toggle:hover {
			background: oklch(var(--b2));
		}

		.filter-toggle.checked {
			border-color: oklch(var(--p));
			background: oklch(var(--p) / 0.1);
		}

		.filter-icon {
			font-size: 0.875rem;
		}
		.filter-label {
			font-weight: 500;
		}

		.checkbox-button {
			display: flex;
			align-items: center;
			gap: 0.25rem;
			padding: 0.5rem 0.5rem;
			border-radius: 0.5rem;
			background: transparent;
			border: none;
			cursor: pointer;
			transition: background-color 0.2s;
			outline: none;
		}
		.checkbox-button:hover {
			background: oklch(var(--b2));
		}
		.checkbox-icon {
			font-size: 0.875rem;
		}
		.checkbox-label {
			font-size: 0.75rem;
			color: oklch(var(--bc) / 0.7);
		}
		.button-text {
			font-size: 0.875rem;
			font-weight: 500;
			padding-right: 10px;
			text-align: right;
		}
	</style>
{/if}
