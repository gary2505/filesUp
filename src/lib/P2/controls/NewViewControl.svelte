<!-- New Custom View Control for P2 Navbar -->
<script lang="ts">
	import { viewState, setViewMode, setIconSize } from '$lib/P2/store/view.store';
	import type { ViewMode, IconSize } from '$lib/P2/store/view.store';
	import { onMount, onDestroy, tick } from 'svelte';
	import { get } from 'svelte/store';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { llog } from '$lib/system/logging/llog';

	// Props
	let {
		disabled = false,
		onClose = undefined
	}: {
		disabled: boolean;
		onClose: (() => void) | undefined;
	} = $props();

	const log = createDebugLogger('NewViewControl');
	const SCOPE = 'ui' as const;

	// local state
	let showPopup = $state(false);
	let switching = $state(false); // prevents double actions
	let destroyed = $state(false);
	let hasUserMadeSelection = $state(false);

	let closeTimer: number | null = null;
	let isComponentDestroyed = $state(false);
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;

	// Check if we have saved preferences (view store handles persistence)
	let hasSavedPreferences = $state(false);

	$effect(() => {
		// hasSavedPreferences becomes true once user has made a selection or store is non-default
		if ($viewState.mode !== 'list' || $viewState.size !== 'medium') hasSavedPreferences = true;
	});

	// Reactive variables derived from store
	let currentViewMode = $derived($viewState.mode);
	let currentIconSize = $derived($viewState.size);
	let showVisualSquare = $derived(hasSavedPreferences || hasUserMadeSelection);
	let selectedView: 'grid' | 'gallery' | 'list' | 'details' = $derived(
		currentViewMode === 'grid' ? 'grid'
		: currentViewMode === 'gallery' ? 'gallery'
		: currentViewMode === 'details' ? 'details'
		: 'list'
	);
	let selectedSize: IconSize = $derived(currentIconSize);
	let buttonDisplayText = $derived(viewModeToLabel(currentViewMode));
	let buttonSizeClass = $derived(getSizeSquareClass(selectedSize));

	// Component lifecycle tracking
	let isComponentMounted = $state(false);
	let popupEl = $state<HTMLDivElement | null>(null);
	let buttonEl = $state<HTMLButtonElement | null>(null);
	let portalHost: HTMLDivElement | null = null;


	// HMR-/multi-mount-safe listener registry
	// ensures only ONE global handler set at a time
	function addGlobalListeners() {
		const win = window as any;
		if (!win.__filesup_vc_listeners) {
			window.addEventListener('keydown', onKeyDown, true);
			window.addEventListener('click', onGlobalClick, true);
			win.__filesup_vc_listeners = 1;
		} else {
			win.__filesup_vc_listeners++;
		}
	}
	function removeGlobalListeners() {
		const win = window as any;
		if (!win.__filesup_vc_listeners) return;
		win.__filesup_vc_listeners--;
		if (win.__filesup_vc_listeners <= 0) {
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('click', onGlobalClick, true);
			win.__filesup_vc_listeners = 0;
		}
	}

	// —— Portal (escape panel stacking context) ——
	function ensurePortal() {
		if (!portalHost) {
			portalHost = document.createElement('div');
			portalHost.style.position = 'fixed';
			portalHost.style.top = '0';
			portalHost.style.left = '0';
			portalHost.style.zIndex = '60';
			portalHost.setAttribute('data-vc-portal', '');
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
		const w = popupEl.offsetWidth || 160;
		const h = popupEl.offsetHeight || 300;
		const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - w - 8));
		const top = Math.min(r.bottom + margin, Math.max(8, window.innerHeight - h - 8));
		portalHost.style.transform = `translate(${left}px, ${top}px)`;
	}

	function openPopup() {
		if (showPopup || switching) return;
		const t0 = performance.now();
		showPopup = true;

		// Use tick() (microtask) to portal before browser paint — prevents 1-frame layout shift
		void tick().then(() => {
			ensurePortal();
			positionPopup();
		});
	}

	function closePopup(source = 'unknown') {
		if (!showPopup) return;
		showPopup = false;
		buttonEl?.focus();
		onClose?.();
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			closePopup('escape');
		}
	}

	function onGlobalClick(e: MouseEvent) {
		// if the click is outside the component root and portal, close
		const root = document.querySelector('[data-vc-root]');
		const portal = document.querySelector('[data-vc-portal]');
		const target = e.target as Node;
		const insideRoot = root && root.contains(target);
		const insidePortal = portal && portal.contains(target);
		if (!insideRoot && !insidePortal) {
			closePopup('click-outside');
		}
	}

	// Safe select that avoids redundant writes & UI thrash
	async function selectView(next: 'grid' | 'gallery' | 'list' | 'details') {
		const current = get(viewState).mode;
		if (switching) {
			return;
		}
		switching = true;

		// Debounce rapid view changes
		if (debounceTimer) {
			clearTimeout(debounceTimer);
		}

		try {
			if (current === next) {
				return; // ignore noop
			}

			// Mark that user has made a selection
			hasUserMadeSelection = true;

			// Use debounced execution for store update
			debounceTimer = setTimeout(async () => {
				// write atomically; store has no-op guard
				const storeViewMode: ViewMode =
					next === 'grid'
						? 'grid'
						: next === 'gallery'
							? 'gallery'
							: next === 'details'
								? 'details'
								: 'list';
				setViewMode(storeViewMode);

				// let layout settle before closing the popup (avoids HMR re-create during close)
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
				closePopup('view-select');
			}, 100); // 100ms debounce
		} finally {
			switching = false;
		}
	}

	// Component lifecycle management
	onMount(() => {
		isComponentMounted = true;
		addGlobalListeners();

		// Start monitoring after mount
		setTimeout(startVisibilityMonitoring, 100);

		// Cleanup on destroy
		return stopVisibilityMonitoring;
	});

	onDestroy(() => {
		destroyed = true;
		removeGlobalListeners();
		// Cleanup debounce timer
		if (debounceTimer) clearTimeout(debounceTimer);
		log.debug(SCOPE, 'destroy', 'Component destroyed');
	});

	// Also protect against HMR dispose (SvelteKit + Vite)
	if (import.meta.hot) {
		import.meta.hot.dispose(() => {
			removeGlobalListeners();
		});
	}

	// Set up robust visibility monitoring
	let rootEl: HTMLElement;
	let observer: MutationObserver | null = null;

	function startVisibilityMonitoring() {
		stopVisibilityMonitoring();

		if (!rootEl) return;

		try {
			observer = new MutationObserver((mutations) => {
				mutations.forEach((mutation) => {
					if (mutation.type === 'attributes' && mutation.attributeName === 'style') {
						const target = mutation.target as HTMLElement;
						if (target.classList.contains('new-view-control')) {
								//llog('P2-View', 'STYLE_MUTATION', `display=${target.style.display} visibility=${target.style.visibility} opacity=${target.style.opacity}`);
						}
					}
				});
			});

			observer.observe(rootEl, {
				attributes: true,
				attributeFilter: ['style', 'class']
			});
			console.log('[NewViewControl] Started visibility monitoring');
		} catch (error) {
			console.warn('[NewViewControl] visibility monitoring failed:', error);
		}
	}

	function stopVisibilityMonitoring() {
		if (observer) {
			try { observer.disconnect(); } catch (_) { /* ignore */ }
			observer = null;
		}
	}

	onDestroy(() => {
		destroyed = true;

		// Cleanup timer
		if (closeTimer) {
			clearTimeout(closeTimer);
			closeTimer = null;
		}

		// Destroy portal if open
		destroyPortal();

		// Stop visibility monitoring
		stopVisibilityMonitoring();
	});

	// Get current state from store


	// Store changes are now tracked via $derived (selectedView, selectedSize, buttonDisplayText)

	// Auto-close popup when component becomes disabled
	$effect(() => {
		if (disabled && showPopup) {
			closePopup('disabled');
		}
	});

	// Computed button label - show "View" for first time users, then show selection



	// buttonDisplayText is now $derived — no effect needed

	// Focus popup when it opens - but only if user isn't actively typing
	$effect(() => { if (showPopup && popupEl) {
		const activeElement = document.activeElement as HTMLElement | null;
		const isTyping =
			activeElement &&
			(activeElement.tagName === 'INPUT' ||
				activeElement.tagName === 'TEXTAREA' ||
				activeElement.isContentEditable);

		if (!isTyping) {
			setTimeout(() => popupEl?.focus(), 10);
		} else {
			//llog('P2-View', 'POPUP_FOCUS_SKIP', `typing in ${activeElement?.tagName}`);
		}
	} });

	// State monitor removed — all values are now $derived, no cascading writes

	// View options configuration
	const viewOptions = [
		{
			id: 'gallery' as const,
			label: 'Gallery',
			description: 'Clean thumbnails without labels'
		},
		{
			id: 'grid' as const,
			label: 'Grid',
			description: 'Thumbnail grid with labels'
		},
		{
			id: 'list' as const,
			label: 'List',
			description: 'Compact list with icons'
		},
		{
			id: 'details' as const,
			label: 'Dets',
			description: 'Detailed information columns'
		}
	];

	const sizeOptions: { value: IconSize; label: string }[] = [
		{ value: 'xlarge', label: 'XL - Extra-large' },
		{ value: 'large', label: 'L - Large' },
		{ value: 'medium', label: 'M - Medium' },
		{ value: 'small', label: 'S - Small' }
	];

	// Helper functions
	function getButtonViewName(viewMode: string): string {
		const map: Record<string, string> = {
			grid: 'Grid',
			gallery: 'Gallery',
			list: 'List',
			details: 'Dets'
		};
		const result = map[viewMode] ?? 'View';
		log.debug(SCOPE, 'button.name', 'getButtonViewName', { viewMode, result });
		return result;
	}

	function viewModeToLabel(
		mode: ViewMode | 'grid' | 'gallery' | 'list' | 'details'
	): 'Grid' | 'Gallery' | 'List' | 'Dets' {
		if (mode === 'grid') return 'Grid';
		if (mode === 'gallery') return 'Gallery';
		if (mode === 'details') return 'Dets';
		return 'List';
	}

	function getSizeSquareClass(size: string): string {
		const result =
			size === 'xlarge'
				? 'size-20x20'
				: size === 'large'
					? 'size-15x15'
					: size === 'small'
						? 'size-5x5'
						: 'size-10x10';
		log.debug(SCOPE, 'size.class', 'getSizeSquareClass', { size, result });
		return result;
	}

	function getSizeSquare(size: string): string {
		const result =
			size === 'xlarge' ? '▪▪▪▪▪' : size === 'large' ? '▪▪▪▪' : size === 'small' ? '▪' : '▪▪▪';
		log.debug(SCOPE, 'size.square', 'getSizeSquare', { size, result });
		return result;
	}

	function selectSize(size: IconSize) {

		if (isComponentDestroyed) {
			//llog('P2-View', 'SELECT_SIZE_ABORT', 'destroyed');
			return;
		}

		// Debounce rapid size changes
		if (debounceTimer) {
			clearTimeout(debounceTimer);
		}

		debounceTimer = setTimeout(() => {
			hasUserMadeSelection = true;
			hasSavedPreferences = true;

			setIconSize(size);

			closePopup('size-select');
		}, 100); // 100ms debounce
	}

	// Keyboard handling - only when popup is open
	function handlePopupKeydown(event: KeyboardEvent) {
		// Only handle if popup is actually open
		if (!showPopup) {
			return; // Removed verbose logging for ignored keydowns
		}

		// Ignore if user is typing in an input/textarea/contenteditable
		const target = event.target as HTMLElement | null;
		if (
			target &&
			(target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
		) {
			return;
		}

		// Only handle specific keys and only if they're not being used for text input
		if (event.key === 'Escape' && !event.defaultPrevented) {
			event.preventDefault();
			event.stopPropagation();
			closePopup('escape-popup');
		}
	}

	// Handle backdrop click without interfering with keyboard events
	function handleBackdropClick(event: MouseEvent) {
		if (isComponentDestroyed) return;
		closePopup('backdrop');
	}
</script>

<!-- Main View Control -->
<div bind:this={rootEl} class="new-view-control relative" data-vc-root>
	<!-- Main View Button -->
	<button
		bind:this={buttonEl}
		class="btn btn-ghost btn-sm select-none pl-0 pr-2"
		data-open={showPopup}
		disabled={disabled || switching}
		onclick={() => {llog('P2-View', 'BTN_CLICK', `wasOpen=${showPopup}`); showPopup ? closePopup('btn') : openPopup(); }}
		title="View and size options"
		aria-expanded={showPopup}
		aria-controls="vc-menu"
		aria-haspopup="dialog"
	>
		<span class="flex items-center gap-0.5">
			<span class="min-w-[2.5rem]">{buttonDisplayText}</span>
			{#if showVisualSquare}
				<div class="size-square-button {buttonSizeClass}"></div>
			{/if}
		</span>
	</button>

	<!-- Popup -->
	{#if showPopup}
		<div
			id="vc-menu"
			class="view-popup"
			role="menu"
			aria-label="View options"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={handlePopupKeydown}
			bind:this={popupEl}
		>
			<!-- <div class="popup-header">
        <h3 class="text-sm font-medium" id="view-options-title">View Options</h3>
        <p class="text-xs text-base-content/70 mt-1" id="view-options-desc">
          Select view mode and icon size. View changes close after 2 seconds, size changes close immediately.
        </p>
      </div> -->

			{#each viewOptions as option, index}
				<button
					class="view-row"
					class:selected={selectedView === option.id}
					disabled={switching}
					onclick={() => {
						const currentMode = get(viewState).mode;
						selectView(option.id);
					}}
					role="option"
					aria-selected={selectedView === option.id}
					tabindex="-1"
				>
					<span class="selection-indicator" aria-hidden="true">
						{selectedView === option.id ? '●' : ' '}
					</span>
					<span class="view-label">{option.label}</span>
				</button>
			{/each}

			<div class="size-row">
				<span class="size-label">Size</span>
				<select
					class="select select-xs size-select"
					disabled={switching}
					value={selectedSize}
				onchange={(e) => selectSize((e.target as HTMLSelectElement).value as IconSize)}
					aria-label="Size"
				>
					{#each sizeOptions as option}
						<option value={option.value}>{option.label}</option>
					{/each}
				</select>
			</div>
		</div>
	{/if}
</div>

<!-- Click outside to close backdrop -->
{#if showPopup}
	<div
		class="popup-backdrop"
		role="presentation"
		aria-hidden="true"
		onclick={handleBackdropClick}
	></div>
{/if}

<style>
	.new-view-control {
		position: relative;
	}

	.new-view-control:has(button:disabled) {
		opacity: 0.6;
		pointer-events: none;
	}

	.view-popup {
		position: absolute;
		top: 100%;
		left: 0;
		width: 160px;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--b3));
		border-radius: 0.5rem;
		box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1);
		pointer-events: auto;
		animation: popup-enter 0.15s ease-out;
		padding: 0.5rem;
	}

	@keyframes popup-enter {
		from {
			opacity: 0;
			transform: translateY(-0.5rem) scale(0.95);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}

	.popup-header {
		padding: 0.75rem 1rem;
		border-bottom: 1px solid oklch(var(--b3));
	}

	.view-row {
		display: flex;
		align-items: center;
		flex: 1;
		gap: 0.75rem;
		padding: 0.5rem 0.75rem;
		border-radius: 0.5rem;
		background: transparent;
		border: none;
		cursor: pointer;
		transition: background-color 0.2s;
		outline: none;
		font: inherit;
		color: inherit;
		text-align: left;
		width: 100%;
	}

	.view-row:hover,
	.view-row:focus-visible {
		background: oklch(var(--b2));
	}
	.view-row.selected {
		background: oklch(var(--p) / 0.1);
	}

	.selection-indicator {
		width: 1rem;
		text-align: center;
		color: oklch(var(--p));
		font-weight: bold;
		font-size: 0.875rem;
	}

	.view-label {
		font-weight: 500;
		font-size: 0.875rem;
	}

	/* Screen reader only text */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	.size-buttons {
		display: flex;
		gap: 0.5rem;
	}

	.size-button {
		padding: 0.5rem;
		border-radius: 0.25rem;
		border: 1px solid oklch(var(--b3));
		background: oklch(var(--b1));
		cursor: pointer;
		transition: all 0.2s ease;
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 2rem;
		min-height: 2rem;
	}

	.size-button:hover {
		background-color: oklch(var(--p) / 0.15);
		border-color: oklch(var(--p) / 0.6);
		transform: scale(1.1);
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
	}

	.size-button.selected {
		background-color: oklch(var(--b1));
		border-color: oklch(var(--p));
		border-width: 2px;
		box-shadow: 0 0 0 1px oklch(var(--p) / 0.2);
	}

	.size-buttonfocus {
		outline: 2px solid oklch(var(--p));
		outline-offset: 2px;
	}

	/* Size square visual indicators - empty inside with borders */
	.size-square {
		border: 1px solid currentColor;
		border-radius: 1px;
		background-color: transparent;
	}

	.size-square.size-5x5 {
		width: 5px;
		height: 5px;
	}

	.size-square.size-10x10 {
		width: 10px;
		height: 10px;
	}

	.size-square.size-15x15 {
		width: 15px;
		height: 15px;
	}

	.size-square.size-20x20 {
		width: 20px;
		height: 20px;
	}

	/* Size square for button (similar styling) */
	.size-square-button {
		border: 1.25px solid currentColor;
		border-radius: 1px;
		background-color: transparent;
		flex-shrink: 0;
	}

	.size-square-button.size-5x5 {
		width: 5px;
		height: 5px;
	}

	.size-square-button.size-10x10 {
		width: 10px;
		height: 10px;
	}

	.size-square-button.size-15x15 {
		width: 15px;
		height: 15px;
	}

	.size-square-button.size-20x20 {
		width: 20px;
		height: 20px;
	}

	.size-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.75rem;
		border-top: 1px solid oklch(var(--b3));
	}

	.size-label {
		font-size: 0.75rem;
		opacity: 0.7;
	}

	.size-select {
		min-width: 120px;
	}

	/* Popup backdrop - inert and non-interfering */
	.popup-backdrop {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 59;
		background: transparent;
		pointer-events: auto;
		/* No keyboard event handling - only click detection */
	}

	/* Responsive adjustments */
	@media (max-width: 640px) {
		.view-popup {
			width: 180px;
		}

		.size-button {
			min-width: 1.5rem;
			min-height: 1.5rem;
			padding: 0.25rem;
		}
	}
</style>
