<!-- P3 Sort-Group Control (Portal + Roving Tabindex) - Independent from P2 -->
<script lang="ts">
	import { onMount, onDestroy, tick } from 'svelte';
	import { p3Actions, p3SortKey, p3SortDirection, p3State } from '../stores/p3.store';
	import {
		getSortKeyShort,
		getSortKeyLabel,
		getGroupKeyShort,
		getGroupKeyLabel
	} from '$lib/folderTree/sort/helpers';
	import type { SortKey, GroupKey, Direction } from '$lib/P3/store/sortGroup.store';

	type Mode = 'sort' | 'group';
	type Key = SortKey | GroupKey;

	let showPopup = $state(false);
	let hasUserInteracted = $state(false);
	let debounceTimer: ReturnType<typeof setTimeout> | null = null; // ✅ Declared for HMR compatibility (unused)

	let buttonEl = $state<HTMLButtonElement | null>(null);
	let popupEl = $state<HTMLDivElement | null>(null);
	let portalHost: HTMLDivElement | null = null;

	// P3 local state for mode (sort/group toggle within P3)
	let localMode = $state<Mode>('sort');
	let groupKey = $state<GroupKey>('dateModified');

	// Roving tabindex state
	let optionEls: HTMLButtonElement[] = $state([]);
	let activeIndex = $state(0);

	const popupId = `p3-sort-group-menu-${Math.random().toString(36).slice(2)}`;

	// Available options
	const availableSortOptions: SortKey[] = ['name', 'size', 'type', 'dateModified', 'dateCreated'];
	const availableGroupOptions: GroupKey[] = ['dateModified', 'size', 'type', 'dateCreated', 'name'];

	// —— Derived state ——
	let isDefault = $derived(localMode === 'sort' && $p3SortKey === 'name' && $p3SortDirection === 'asc');

	let currentKey = $derived((localMode === 'sort' ? $p3SortKey : groupKey) as Key);

	let directionIcon = $derived($p3SortDirection === 'asc' ? '⬆' : '⬇');

	function keyShort(mode: Mode, key: Key) {
		return mode === 'sort' ? getSortKeyShort(key as SortKey) : getGroupKeyShort(key as GroupKey);
	}
	function keyLabel(mode: Mode, key: Key) {
		return mode === 'sort' ? getSortKeyLabel(key as SortKey) : getGroupKeyLabel(key as GroupKey);
	}

	let buttonText = $derived(getButtonText(
		localMode,
		currentKey,
		$p3SortDirection,
		hasUserInteracted,
		isDefault
	));
	function getButtonText(
		mode: Mode,
		key: Key,
		direction: Direction,
		hasInteracted: boolean,
		isDefaultState: boolean
	): string {
		// ✅ Show full key name instead of short code, with custom shortened labels
		let fullKeyName = keyLabel(mode, key);
		// Make date labels shorter for navbar
		if (fullKeyName === 'Date modified') fullKeyName = 'Date';
		if (fullKeyName === 'Date created') fullKeyName = 'Crtd';
		// Show key name if user has interacted OR if not in default state (e.g., direction changed)
		return hasInteracted || !isDefaultState ? fullKeyName : mode === 'sort' ? 'Sort' : 'Group';
	}

	let availableOptions = $derived((
		localMode === 'sort' ? availableSortOptions : availableGroupOptions
	) as Key[]);

	function selectMode(mode: Mode) {
		localMode = mode;
		hasUserInteracted = true;
		// Rebuild options & reset activeIndex on mode change
		queueMicrotask(initRovingToCurrent);
	}

	function selectKey(key: Key) {
		if (localMode === 'sort') {
			p3Actions.setSort(key as SortKey);
		} else {
			groupKey = key as GroupKey;
			// Note: P3 grouping would need additional implementation if needed
		}
		hasUserInteracted = true;
		closePopup(); // Close immediately for responsiveness
	}

	function toggleDirection() {
		const next: Direction = $p3SortDirection === 'asc' ? 'desc' : 'asc';
		// console.log('[P3SortGroup] toggleDirection', $p3SortDirection, '→', next);
		p3Actions.setSort($p3SortKey, next);
		hasUserInteracted = true;
		// No debounce needed - state updates immediately for responsiveness
	}

	function openPopup() {
		if (showPopup) return;
		showPopup = true;
		hasUserInteracted = true;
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
				selectMode(localMode === 'sort' ? 'group' : 'sort');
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
			title="Sort and Group options"
		>
			<span class="button-text">{buttonText}</span>
		</button>

		<button
			type="button"
			class="btn btn-ghost btn-sm"
			onclick={toggleDirection}
			title="Toggle sort direction ({$p3SortDirection === 'asc' ? 'ascending' : 'descending'})"
		>
			<span class="text-lg font-bold text-primary">{$p3SortDirection === 'asc' ? '⬆' : '⬇'}</span>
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
						class:active={localMode === 'sort'}
						onclick={() => selectMode('sort')}
						role="tab"
						aria-selected={localMode === 'sort'}
					>
						<span class="tab-dot">{localMode === 'sort' ? '●' : '○'}</span>
						<span class="tab-label">Sort</span>
					</button>

					<button
						class="tab-option"
						class:active={localMode === 'group'}
						onclick={() => selectMode('group')}
						role="tab"
						aria-selected={localMode === 'group'}
					>
						<span class="tab-dot">{localMode === 'group' ? '●' : '○'}</span>
						<span class="tab-label">Group</span>
					</button>
				</div>

				<button
					type="button"
					class="dir-toggle"
					onclick={toggleDirection}
					title="Toggle direction (Asc/Desc)"
					aria-label="Toggle direction"
				>
					{directionIcon}
				</button>
			</div>

			<div class="option-section" role="listbox" aria-label="Options">
				{#each availableOptions as option, i}
					<button
						data-option="true"
						bind:this={optionEls[i]}
						class="option-row"
						class:selected={currentKey === option}
						onclick={() => selectKey(option)}
						role="option"
						aria-checked={currentKey === option}
						aria-selected={currentKey === option ? 'true' : 'false'}
						tabindex="-1"
					>
						<span class="option-radio">{currentKey === option ? '●' : ''}</span>
						<span class="option-label">{keyLabel(localMode, option)}</span>
					</button>
				{/each}
			</div>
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

	/* ✅ Remove individual button hover and gaps */
	.sort-control-wrapper .btn {
		margin: 0 !important;
		border-radius: 0 !important;
		min-width: auto !important;
		padding-left: 0.25rem !important;
		padding-right: 0.25rem !important;
	}

	.sort-control-wrapper .btn + .btn {
		margin-left: 0 !important;
		border-left: 1px solid oklch(var(--b3));
	}

	.sort-control-wrapper .btn:hover {
		background: transparent !important;
	}

	.sort-control-wrapper .btn:first-child {
		border-radius: 0.375rem 0 0 0.375rem !important;
	}

	.sort-control-wrapper .btn:last-child {
		border-radius: 0 0.375rem 0.375rem 0 !important;
		padding-left: 0.5rem !important;
		padding-right: 0.5rem !important;
	}

	.button-text {
		white-space: nowrap;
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
	.option-row {
		display: flex;
		align-items: center;
		width: 100%;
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
	.button-text {
		font-size: 0.875rem;
		font-weight: 500;
	}
</style>
