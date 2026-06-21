<!-- P3 Custom View Control - Independent from P2 -->
<script lang="ts">
	import { p3Actions, p3ViewMode, p3IconSize, p3State } from '../stores/p3.store';
	import type { ViewMode, IconSize } from '$lib/P3/store/view.store';
	import { onMount, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { lockBody, unlockBody } from '$lib/shared/bodyScrollLock';

	const LOCK_ID = 'p3-view-control-popup';

	// Props
	let { disabled = false }: { disabled: boolean } = $props();

	const log = createDebugLogger('P3ViewControl');
	const SCOPE = 'ui' as const;
	log.debug(SCOPE, 'init', 'Component initializing...');

	// local state
	let showPopup = $state(false);
	let switching = $state(false); // prevents double actions
	let destroyed = $state(false);
	let hasUserMadeSelection = $state(false);
	let closeTimer: number | null = null;
	let isComponentDestroyed = $state(false);
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;

	// Check if we have saved preferences via settings (always false initially, set after hydration)
	let hasSavedPreferences = $state(false);
	// p3.store hydrates from settings.ts on init; assume preferences exist if p3State has been loaded
	const unsubCheck = p3State.subscribe((s) => {
		if (s.currentPath !== null || s.visible !== true) hasSavedPreferences = true;
	});

	// Reactive variables derived from store
	let currentViewMode = $derived($p3ViewMode);
	let currentIconSize = $derived($p3IconSize);
	let showVisualSquare = $derived(hasSavedPreferences || hasUserMadeSelection);
	let selectedView: 'grid' | 'gallery' | 'list' | 'details' = $derived(
		currentViewMode === 'grid'
			? 'grid'
			: currentViewMode === 'gallery'
				? 'gallery'
				: currentViewMode === 'details'
					? 'details'
					: 'list'
	);
	let selectedSize: IconSize = $derived(currentIconSize);
	let buttonSizeClass = $derived(getSizeSquareClass(selectedSize));
	let buttonDisplayText = $derived(viewModeToLabel(currentViewMode));

	// Component lifecycle tracking
	let isComponentMounted = $state(false);
	let popupEl = $state<HTMLDivElement | null>(null);

	// HMR-/multi-mount-safe listener registry
	// ensures only ONE global handler set at a time
	function addGlobalListeners() {
		const win = window as any;
		if (!win.__filesup_p3_vc_listeners) {
			window.addEventListener('keydown', onKeyDown, true);
			window.addEventListener('click', onGlobalClick, true);
			win.__filesup_p3_vc_listeners = 1;
		} else {
			win.__filesup_p3_vc_listeners++;
		}
	}
	function removeGlobalListeners() {
		const win = window as any;
		if (!win.__filesup_p3_vc_listeners) return;
		win.__filesup_p3_vc_listeners--;
		if (win.__filesup_p3_vc_listeners <= 0) {
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('click', onGlobalClick, true);
			win.__filesup_p3_vc_listeners = 0;
		}
	}

	function openPopup() {
		if (showPopup || switching) return;
		showPopup = true;
		lockBody(LOCK_ID);
		log.debug(SCOPE, 'popup.open', 'Popup opened');
	}

	function closePopup() {
		if (!showPopup) return;
		showPopup = false;
		unlockBody(LOCK_ID);
		log.debug(SCOPE, 'popup.close', 'Popup closed');
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') closePopup();
	}

	function onGlobalClick(e: MouseEvent) {
		if (!showPopup) return;
		const root = rootEl ?? document.querySelector('[data-p3-vc-root]');
		const path = (e.composedPath?.() ?? []) as EventTarget[];
		const target = e.target as HTMLElement | null;
		const activeEl = document.activeElement as HTMLElement | null;

		const isInside =
			(root && path.includes(root)) ||
			(!!popupEl && path.includes(popupEl)) ||
			(root && root.contains(target as Node));

		const isSelectInteraction =
			!!target && (target.tagName === 'SELECT' || target.tagName === 'OPTION');

		const isSelectFocused = !!activeEl && activeEl.tagName === 'SELECT';

		if (isInside || isSelectInteraction || isSelectFocused) return;
		closePopup();
	}

	// Safe select that avoids redundant writes & UI thrash
	async function selectView(next: 'grid' | 'gallery' | 'list' | 'details') {
		if (switching) return;
		switching = true;

		// Debounce rapid view changes
		if (debounceTimer) {
			clearTimeout(debounceTimer);
		}

		try {
			let current = $p3ViewMode;
			if (current === next) return; // ignore noop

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
				p3Actions.setViewMode(storeViewMode);

				// let layout settle before closing the popup (avoids HMR re-create during close)
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
				closePopup();
			}, 100); // 100ms debounce
		} finally {
			switching = false;
		}
	}

	// Component lifecycle management
	onMount(() => {
		isComponentMounted = true;
		addGlobalListeners();
		log.debug(SCOPE, 'mount', 'Component mounted successfully');

		// Start monitoring after mount
		setTimeout(startVisibilityMonitoring, 100);

		// Cleanup on destroy
		return stopVisibilityMonitoring;
	});

	onDestroy(() => {
		destroyed = true;
		unsubCheck();
		// always unlock on destroy to avoid frozen scroll
		unlockBody(LOCK_ID);
		removeGlobalListeners();
		// Cleanup debounce timer
		if (debounceTimer) clearTimeout(debounceTimer);
		log.debug(SCOPE, 'destroy', 'Component destroyed');
	});

	// Also protect against HMR dispose (SvelteKit + Vite)
	if (import.meta.hot) {
		import.meta.hot.dispose(() => {
			unlockBody(LOCK_ID);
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
						if (target.classList.contains('p3-view-control')) {
							console.log('[P3ViewControl] 👁️ Style mutation detected:', {
								display: target.style.display,
								visibility: target.style.visibility,
								opacity: target.style.opacity,
								transform: target.style.transform,
								className: target.className,
								timestamp: new Date().toISOString()
							});
						}
					}
				});
			});

			observer.observe(rootEl, {
				attributes: true,
				attributeFilter: ['style', 'class']
			});
			console.log('[P3ViewControl] 👁️ Started visibility monitoring');
		} catch (error) {
			console.warn('[P3ViewControl] Failed to start visibility monitoring:', error);
		}
	}

	function stopVisibilityMonitoring() {
		if (observer) {
			try {
				observer.disconnect();
			} catch (error) {
				console.warn('[P3ViewControl] Error disconnecting observer:', error);
			} finally {
				observer = null;
				console.log('[P3ViewControl] 👁️ Visibility monitoring stopped');
			}
		}
	}

	onDestroy(() => {
		destroyed = true;
		console.log('[P3ViewControl] 💀 Component destroying...', {
			showPopup,
			hasUserMadeSelection,
			timestamp: new Date().toISOString()
		});

		// Cleanup timer
		if (closeTimer) {
			clearTimeout(closeTimer);
			closeTimer = null;
		}

		// ALWAYS unlock body scroll on teardown
		unlockBody(LOCK_ID);

		// Stop visibility monitoring
		stopVisibilityMonitoring();
	});

	// Enhanced logging for store changes
	$effect(() => {
		if (isComponentMounted && !isComponentDestroyed) {
			console.log('🏪 [P3ViewControl] Store state changed:', {
				viewMode: currentViewMode,
				iconSize: currentIconSize,
				fullState: $p3State,
				timestamp: new Date().toISOString()
			});
		}
	});

	// Auto-close popup when component becomes disabled
	$effect(() => {
		if (disabled && showPopup) {
			console.log('[P3ViewControl] 🚫 Component disabled while popup open - auto-closing');
			closePopup();
		}
	});

	// Focus popup when it opens - but only if user isn't actively typing
	$effect(() => {
		if (showPopup && popupEl) {
			// Check if user is currently typing in an input field
			const activeElement = document.activeElement as HTMLElement | null;
			const isTyping =
				activeElement &&
				(activeElement.tagName === 'INPUT' ||
					activeElement.tagName === 'TEXTAREA' ||
					activeElement.isContentEditable);

			// Only auto-focus if user isn't typing
			if (!isTyping) {
				setTimeout(() => popupEl?.focus(), 10);
			}
		}
	});

	// Log computed values changes
	$effect(() => {
		if (isComponentMounted) {
			log.debug(SCOPE, 'computed', 'Computed values updated', {
				showVisualSquare,
				buttonDisplayText,
				buttonSizeClass,
				hasUserMadeSelection,
				hasSavedPreferences,
				selectedView,
				selectedSize,
				timestamp: new Date().toISOString()
			});
		}
	});

	// Enhanced debug logging for all reactive values (reduced frequency)
	let lastLoggedState = $state('');
	$effect(() => {
		if (isComponentMounted && !isComponentDestroyed) {
			const currentState = JSON.stringify({
				currentViewMode,
				selectedView,
				buttonDisplayText,
				showVisualSquare,
				showPopup
			});

			// Only log when state actually changes
			if (currentState !== lastLoggedState) {
				console.log('[P3ViewControl] 🔍 State changed:', {
					currentViewMode,
					currentIconSize,
					selectedView,
					selectedSize,
					buttonDisplayText,
					showVisualSquare,
					showPopup,
					timestamp: new Date().toISOString()
				});
				lastLoggedState = currentState;
			}
		}
	});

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
		console.log('[P3ViewControl] 📏 selectSize STARTING:', {
			size,
			currentSelectedSize: selectedSize,
			isComponentMounted,
			isComponentDestroyed,
			timestamp: new Date().toISOString()
		});

		if (isComponentDestroyed) {
			console.warn('[P3ViewControl] ⚠️ selectSize called on destroyed component!');
			return;
		}

		// Debounce rapid size changes
		if (debounceTimer) {
			clearTimeout(debounceTimer);
		}

		debounceTimer = setTimeout(() => {
			// Mark that user has made a selection
			const oldHasUserMadeSelection = hasUserMadeSelection;
			hasUserMadeSelection = true;
			console.log('[P3ViewControl] 🎯 hasUserMadeSelection:', {
				from: oldHasUserMadeSelection,
				to: hasUserMadeSelection
			});

			// Force update localStorage detection
			const oldHasSavedPreferences = hasSavedPreferences;
			hasSavedPreferences = true;
			console.log('[P3ViewControl] 💾 hasSavedPreferences:', {
				from: oldHasSavedPreferences,
				to: hasSavedPreferences
			});

			console.log('[P3ViewControl] 📤 About to call p3Actions.setIconSize with:', size);
			p3Actions.setIconSize(size);
			console.log('[P3ViewControl] ✅ setIconSize called successfully');

			console.log('[P3ViewControl] 📏 selectSize FINISHING:', {
				newSelectedSize: selectedSize,
				timestamp: new Date().toISOString()
			});

			// Close popup immediately for size selection
			closePopup();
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
			console.log('[P3ViewControl] ⌨️ Ignoring keydown - user is typing in input field');
			return;
		}

		// Only handle specific keys and only if they're not being used for text input
		if (event.key === 'Escape' && !event.defaultPrevented) {
			console.log('[P3ViewControl] ⌨️ Escape key pressed - closing popup');
			event.preventDefault();
			event.stopPropagation();
			closePopup();
		}
	}

	// Handle backdrop click without interfering with keyboard events
	function handleBackdropClick(event: MouseEvent) {
		// Backdrop click handler

		if (isComponentDestroyed) {
			console.warn('[P3ViewControl] ⚠️ handleBackdropClick called on destroyed component!');
			return;
		}

		// Only close if click is outside the popup content
		closePopup();
	}
</script>

<!-- Main View Control -->
<div bind:this={rootEl} class="p3-view-control relative" data-p3-vc-root>
	<!-- Main View Button -->
	<button
		class="btn btn-ghost btn-sm select-none pl-0 pr-2"
		data-open={showPopup}
		disabled={disabled || switching}
		onclick={() => (showPopup ? closePopup() : openPopup())}
		title="View and size options"
		aria-expanded={showPopup}
		aria-controls="p3-vc-menu"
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
			id="p3-vc-menu"
			class="view-popup"
			role="menu"
			aria-label="View options"
			tabindex="-1"
		onclick={(e) => e.stopPropagation()}
			onkeydown={handlePopupKeydown}
			bind:this={popupEl}
		>
			{#each viewOptions as option, index}
				<div
					class="view-row group transition duration-200 border border-transparent
                    hover:bg-base-200 hover:border-primary/40 hover:shadow-md hover:-translate-y-px"
					role="option"
					aria-selected={selectedView === option.id}
					tabindex="0"
					onmouseenter={() => {
						// Mouse hover on option row
					}}
					onmouseleave={() => {
						// Mouse leave option row
					}}
				>
					<!-- Selection Indicator + Label (grouped hover) -->
					<div
						class="view-option-group w-full hover:translate-x-0.5
                   focus:outline-none focus:ring focus:ring-primary/40
                   group-hover:bg-primary/10 rounded {switching
							? 'pointer-events-none opacity-50'
							: ''}"
						role="button"
						tabindex="0"
						onclick={() => selectView(option.id)}
						onkeydown={(e) => {
							if (e.key === 'Enter' || e.key === ' ') {
								e.preventDefault();
								selectView(option.id);
							}
						}}
						aria-pressed={selectedView === option.id}
						aria-describedby={`p3-view-${option.id}-desc`}
					>
						<span class="selection-indicator" aria-hidden="true">
							{selectedView === option.id ? '●' : ' '}
						</span>
						<div>
							<span class="view-label">{option.label}</span>
							<span class="sr-only" id={`p3-view-${option.id}-desc`}>{option.description}</span>
						</div>
					</div>

				</div>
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
	.p3-view-control {
		position: relative;
	}

	.p3-view-control:has(button:disabled) {
		opacity: 0.6;
		pointer-events: none;
	}

	.view-popup {
		position: absolute;
		top: 100%;
		left: 0;
		margin-top: 0.25rem;
		width: 160px;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--b3));
		border-radius: 0.5rem;
		box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1);
		z-index: 39;
		pointer-events: auto;
		animation: popup-enter 0.15s ease-out;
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
		justify-content: space-between;
		padding: 0.5rem 0.75rem;
		transition: all 0.2s ease;
		border-radius: 0.25rem;
		margin: 0.0625rem;
		cursor: pointer;
		border: 1px solid transparent;
	}

	.view-option-group {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex: 1;
		cursor: pointer;
		border-radius: 0.25rem;
		padding: 0.25rem 0.5rem;
		transition: all 0.2s ease;
		border: none;
		background: transparent;
		text-align: left;
		width: 100%;
	}

	/* Bullet-proof hover rules that can't be overridden */
	:global(.view-row:hover) {
		background-color: oklch(var(--b2)) !important;
		border-color: oklch(var(--p) / 0.4) !important;
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.15) !important;
		transform: translateY(-1px);
	}

	:global(.view-row:hover .view-option-group) {
		background-color: oklch(var(--p) / 0.1) !important;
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
