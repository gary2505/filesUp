<script lang="ts">
	import { onMount } from 'svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { p3Selection } from '../stores/p3.store';

	/**
	 * P3 Select All control - Independent from P2 selection
	 * Gmail-style with custom tri-state checkbox
	 * - Left: Custom tri-state checkbox (✓ / – / □)
	 * - Right: Dropdown caret with menu: All/Folders/Only Files/None
	 */

	// Create logger for this component
	const log = createDebugLogger('P3SelectAllControl');
	const SCOPE = 'ui' as const;

	// External state from parent
	let { totalFolders = 0, totalFiles = 0, selectedFolders = new Set<string>(), selectedFiles = new Set<string>(), disabled = false, onselect }: {
		totalFolders: number;
		totalFiles: number;
		selectedFolders: Set<string>;
		selectedFiles: Set<string>;
		disabled: boolean;
		onselect?: (detail: { mode: 'all' | 'folders' | 'files' | 'none' }) => void;
	} = $props();

	// Derived tri-state logic
	let total = $derived(totalFolders + totalFiles);
	let selectedCount = $derived((selectedFolders?.size ?? 0) + (selectedFiles?.size ?? 0));
	let triState = $derived((
		selectedCount === 0 ? 'unchecked' : selectedCount === total && total > 0 ? 'checked' : 'mixed'
	) as 'unchecked' | 'mixed' | 'checked');

	// Dynamic tooltip based on state
	let dynamicTooltip = $derived(triState === 'checked' ? 'Unselect All' : 'Select All');

	// Invisible native checkbox for accessibility
	let nativeCb: HTMLInputElement | null = null;
	let containerEl: HTMLDivElement | null = null;
	let isHovered = $state(false);
	let dropdownOpen = $state(false);

	onMount(() => syncNativeIndeterminate());
	$effect(() => { syncNativeIndeterminate(); });

	// Debug reactive statement to track dropdown state changes
	$effect(() => {
		log.debug(SCOPE, 'dropdown.state', 'Reactive: dropdownOpen changed to', { dropdownOpen });
		log.debug(SCOPE, 'state.tristate', 'Reactive: triState is', { triState });
		log.debug(SCOPE, 'state.disabled', 'Reactive: disabled is', { disabled });
		log.debug(SCOPE, 'css.class', 'Reactive: CSS class dropdown-open should be', {
			action: dropdownOpen ? 'ADDED' : 'REMOVED'
		});
	});

	function syncNativeIndeterminate() {
		if (!nativeCb) return;
		nativeCb.checked = triState === 'checked';
		nativeCb.indeterminate = triState === 'mixed';
	}

	// Main toggle behavior (Gmail-style: toggles between All and None)
	function toggleFromButton() {
		// console.log('[P3SelectAll] 🎏 toggleFromButton called:', { disabled, triState });
		log.debug(SCOPE, 'toggle', 'toggleFromButton called', { disabled, triState });
		if (disabled) {
			// console.log('[P3SelectAll] ❌ disabled, returning');
			log.debug(SCOPE, 'toggle.disabled', 'toggleFromButton - disabled, returning');
			return;
		}

		// If mixed state ("-"), always clear all selections
		if (triState === 'mixed') {
			// console.log('[P3SelectAll] 🔵 mixed state, selecting none');
			log.debug(SCOPE, 'toggle.mixed', 'toggleFromButton - mixed state, selecting none');
			selectMode('none');
		}
		// If all checked ("✓"), clear all selections
		else if (triState === 'checked') {
			// console.log('[P3SelectAll] ✅ checked state, selecting none');
			log.debug(SCOPE, 'toggle.checked', 'toggleFromButton - checked state, selecting none');
			selectMode('none');
		}
		// If nothing selected ("□"), select all
		else {
			// console.log('[P3SelectAll] 🊧 unchecked state, selecting all');
			log.debug(SCOPE, 'toggle.unchecked', 'toggleFromButton - unchecked state, selecting all');
			selectMode('all');
		}
	}

	function onKeyDown(e: KeyboardEvent) {
		log.debug(SCOPE, 'keydown', 'onKeyDown called', { key: e.key, disabled });
		if (disabled) return;
		if (e.key === ' ' || e.key === 'Enter') {
			e.preventDefault();
			log.debug(SCOPE, 'keydown.toggle', 'onKeyDown - calling toggleFromButton');
			toggleFromButton();
		}
	}

	function selectMode(mode: 'all' | 'folders' | 'files' | 'none') {
		// console.log('[P3SelectAll] 📤 selectMode called:', { mode });
		log.debug(SCOPE, 'select.mode', 'selectMode called', { mode, dropdownOpen });
		// Close dropdown after selection
		dropdownOpen = false;
		log.debug(SCOPE, 'dropdown.close', 'dropdownOpen set to false', { dropdownOpen });

		// Force DOM update as fallback (in case DaisyUI interferes)
		if (containerEl) {
			const dropdownDiv = containerEl.querySelector('.dropdown');
			if (dropdownDiv) {
				dropdownDiv.classList.remove('dropdown-open');
				log.debug(SCOPE, 'dropdown.dom', 'Force removed dropdown-open class from DOM');
			}
		}

		// Emit event for parent to handle actual selection logic
		onselect?.({ mode });
		// console.log('[P3SelectAll] ✅ Dispatched select event:', { mode });
		log.debug(SCOPE, 'select.dispatch', 'select event dispatched for mode', { mode });
	}

	// Toggle dropdown visibility
	function toggleDropdown() {
		if (disabled) return;
		log.debug(SCOPE, 'dropdown.toggle', 'toggleDropdown called', { current: dropdownOpen });
		dropdownOpen = !dropdownOpen;
		log.debug(SCOPE, 'dropdown.toggle.result', 'toggleDropdown result', { dropdownOpen });
	}

	// Close dropdown when clicking outside
	function closeDropdown() {
		log.debug(SCOPE, 'dropdown.close', 'closeDropdown called', { current: dropdownOpen });
		dropdownOpen = false;
		log.debug(SCOPE, 'dropdown.close.result', 'closeDropdown result', { dropdownOpen });
	}

	// Click outside action
	function clickOutside(node: HTMLElement, callback: () => void) {
		function handleClick(event: MouseEvent) {
			log.debug(SCOPE, 'click.outside', 'clickOutside handleClick', {
				targetElement: event.target,
				nodeContainsTarget: node.contains(event.target as Node),
				dropdownOpen
			});
			if (!node.contains(event.target as Node)) {
				log.debug(SCOPE, 'click.outside.detected', 'Click outside detected, calling callback');
				callback();
			} else {
				log.debug(SCOPE, 'click.inside', 'Click inside component, not calling callback');
			}
		}

		log.debug(SCOPE, 'click.outside.init', 'clickOutside action initialized');
		document.addEventListener('click', handleClick, true);
		return {
			destroy() {
				log.debug(SCOPE, 'click.outside.destroy', 'clickOutside action destroyed');
				document.removeEventListener('click', handleClick, true);
			}
		};
	}

	// Hover handlers for container
	function handleMouseEnter() {
		log.debug(SCOPE, 'hover.enter', 'Mouse enter - setting hovered to true');
		isHovered = true;
	}

	function handleMouseLeave() {
		log.debug(SCOPE, 'hover.leave', 'Mouse leave - setting hovered to false');
		isHovered = false;
	}
</script>

<!-- Main container with hover effect -->
<div
	id="P3SelectAllControl"
	bind:this={containerEl}
	role="group"
	class="inline-flex items-stretch join p3-select-all-container"
	class:hovered={isHovered}
	aria-label="Bulk selection control"
	onmouseenter={handleMouseEnter}
	onmouseleave={handleMouseLeave}
	use:clickOutside={closeDropdown}
>
	<!-- Left: Custom tri-state checkbox -->
	<button
		id="P3-select-checkbox"
		class="join-item btn btn-sm btn-ghost w-6 h-6 p-0 min-h-0 hover:bg-transparent"
		title={dynamicTooltip}
		role="checkbox"
		aria-checked={triState === 'mixed' ? 'mixed' : triState === 'checked' ? 'true' : 'false'}
		aria-label={dynamicTooltip}
		aria-disabled={disabled}
		{disabled}
		onclick={(e) => { e.stopPropagation();
			console.log('[P3SelectAll] 🖱️ Checkbox button CLICKED:', {
				disabled,
				triState,
				target: e.target
			});
			log.debug(SCOPE, 'checkbox.click', 'Checkbox button clicked', {
				disabled,
				triState,
				event: e
			});
			toggleFromButton();
		}}
		onkeydown={onKeyDown}
	>
		<!-- Custom tri-state visuals -->
		<div
			class="w-4 h-4 border border-base-content/30 bg-base-100 flex items-center justify-center text-sm font-bold rounded-sm"
		>
			{#if triState === 'checked'}
				<!-- Checkmark when all selected -->
				<span class="text-success">✓</span>
			{:else if triState === 'mixed'}
				<!-- Dash when partially selected -->
				<span class="text-warning">–</span>
			{:else}
				<!-- Empty square when nothing selected -->
				<span class="sr-only">None selected</span>
			{/if}
		</div>

		<!-- Hidden native checkbox for screen readers -->
		<input bind:this={nativeCb} type="checkbox" class="sr-only" tabindex="-1" aria-hidden="true" />
	</button>

	<!-- Right: Dropdown caret with menu -->
	<div class="join-item dropdown dropdown-caret" class:dropdown-open={dropdownOpen}>
		<button
			id="p3-selection-options-button"
			class="btn btn-sm btn-ghost w-6 h-6 p-0 min-h-0 hover:bg-transparent"
			title="Selection options"
			aria-haspopup="menu"
			aria-expanded={dropdownOpen}
			aria-label="Open selection menu"
			{disabled}
			onclick={(e) => { e.stopPropagation(); toggleDropdown(); }}
		>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 20 20"
				fill="currentColor"
				class="w-4 h-4"
			>
				<path
					fill-rule="evenodd"
					d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.21 8.29a.75.75 0 01.02-1.08z"
					clip-rule="evenodd"
				/>
			</svg>
		</button>

		<!-- Dropdown menu - aligned to left -->
		<ul
			class="dropdown-content menu menu-sm bg-base-100 rounded-box shadow z-[52] w-44"
			style="left: 0; right: auto;"
		>
			<li>
				<button
					type="button"
					role="menuitem"
					onclick={() => {
						console.log('[P3SelectAll] 🖱️ Menu "All" clicked');
						log.debug(SCOPE, 'menu.all', 'Menu item "All" clicked');
						selectMode('all');
					}}
					class="menu-item"
				>
					<span class="font-medium">All</span>
					{#if total > 0}
						<span class="opacity-60">({total})</span>
					{/if}
				</button>
			</li>
			<li>
				<button
					type="button"
					role="menuitem"
					onclick={() => {
						log.debug(SCOPE, 'menu.folders', 'Menu item "Folders" clicked');
						selectMode('folders');
					}}
					class="menu-item"
				>
					<span class="font-medium">Folders</span>
					{#if totalFolders > 0}
						<span class="opacity-60">({totalFolders})</span>
					{/if}
				</button>
			</li>
			<li>
				<button
					type="button"
					role="menuitem"
					onclick={() => {
						log.debug(SCOPE, 'menu.files', 'Menu item "Only Files" clicked');
						selectMode('files');
					}}
					class="menu-item"
				>
					<span class="font-medium">Only Files</span>
					{#if totalFiles > 0}
						<span class="opacity-60">({totalFiles})</span>
					{/if}
				</button>
			</li>
			{#if selectedCount > 0}
				<li class="border-t border-base-300 mt-1 pt-1">
					<button
						type="button"
						role="menuitem"
						onclick={() => {
							log.debug(SCOPE, 'menu.none', 'Menu item "None" clicked');
							selectMode('none');
						}}
						class="menu-item"
					>
						<span class="font-medium">None</span>
					</button>
				</li>
			{/if}
		</ul>
	</div>
</div>

<style>
	/* Container hover effect */
	#P3SelectAllControl {
		transition: all 0.15s ease;
		border-radius: 0.375rem;
		padding: 1px;
		border: 1px solid transparent;
		background-color: transparent;
	}

	/* Combined high-specificity hover selector with fallback */
	#P3SelectAllControl.hovered,
	.p3-select-all-container.hovered,
	.p3-select-all-container:hover,
	#P3SelectAllControl:hover {
		background-color: var(--row-hover-bg, hsl(var(--b2))) !important;
		border-color: hsl(var(--bc) / 0.2) !important;
	}

	/* Original class selector for basic styling */
	.p3-select-all-container {
		transition: all 0.15s ease;
		border-radius: 0.375rem;
		padding: 1px;
		border: 1px solid transparent;
		background-color: transparent;
	}

	/* Remove gap between checkbox and dropdown button */
	.dropdown-caret {
		margin-left: -4px; /* Increased overlap to bring buttons closer */
	}

	.dropdown-caret .btn {
		border-left: none; /* Remove left border to avoid double border */
		border-radius: 0 0.375rem 0.375rem 0; /* Only round right corners */
	}

	/* Adjust checkbox button to only round left corners */
	#P3-select-checkbox {
		border-radius: 0.375rem 0 0 0.375rem; /* Only round left corners */
	}

	/* Remove individual button hover effects */
	.btn:hover:not(:disabled) {
		background-color: transparent !important;
	}

	/* Remove border hover effects */
	.btn:hover:not(:disabled) .border-base-content\/30 {
		border-color: hsl(var(--bc) / 0.3);
	}

	/* Focus state */
	.btn:focus {
		outline: 2px solid hsl(var(--p) / 0.3);
		outline-offset: 2px;
	}

	/* Menu item styling */
	.menu-item {
		width: 100%;
		text-align: left;
		background: transparent;
		border: none;
		border-radius: 0.375rem;
		padding: 0.5rem 0.75rem;
		transition: all 0.15s ease;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.menu-item:hover {
		background-color: hsl(var(--bc) / 0.1);
	}

	.menu-item:focus {
		outline: 2px solid hsl(var(--p));
		outline-offset: -2px;
	}

	/* Dropdown menu styling */
	.dropdown-content {
		z-index: 37;
		padding: 0.5rem;
		left: 0 !important;
		right: auto !important;
		transform: none !important;
		display: none; /* Hidden by default */
	}

	/* Dropdown open state - override DaisyUI */
	.dropdown.dropdown-open .dropdown-content {
		display: block !important;
	}

	/* Force close when not open */
	.dropdown:not(.dropdown-open) .dropdown-content {
		display: none !important;
	}
</style>
