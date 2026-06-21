<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { llog } from '$lib/system/logging/llog';
	import { currentPanelFocus } from '$lib/features/tabs/active-panel-store';

	/**
	 * New Item Control - Create new folders/files
	 * - Left: ⊕ button - Click = Create New Folder immediately
	 * - Right: Dropdown chevron with menu for more options
	 * - Keyboard: Ctrl+Shift+N = Create New Folder
	 */

	let {
		disabled = false,
		currentPath = '',
		panelId = '?' as string,
		oncreateFolderNamed,
		oncreateFile,
		oncreateFolder,
		oncreateTemplate,
	}: {
		disabled?: boolean;
		currentPath?: string;
		panelId?: string;
		oncreateFolderNamed?: (detail: { name: string }) => void;
		oncreateFile?: (detail: { name: string }) => void;
		oncreateFolder?: () => void;
		oncreateTemplate?: (detail: { template: string }) => void;
	} = $props();

	let isHovered = $state(false);
	let dropdownOpen = $state(false);
	let containerEl: HTMLDivElement | null = null;

	// Input field values
	let folderInputValue = $state('Newfolder');
	let fileInputValue = $state('Newfile.txt');

	// 🔍 SEARCH: "new-item-ctrl-shift-n" - Ctrl+Shift+N new folder shortcut; both P2 and P3 instances listen on window
	// CRITICAL for next agent: both instances register on window — only the focused panel should fire
	function handleKeydown(e: KeyboardEvent) {
		// Ctrl+Shift+N = New Folder
		if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'n') {
			e.preventDefault();
			const focused = get(currentPanelFocus);
			// T:NEW-FOLDER-KEY — logs which instance fired and what panel has focus
			llog('NIC', 'KEY_CSN', panelId, `focused=${focused} disabled=${disabled} path=${currentPath ? 'y' : 'n'}`);
			if (!disabled && currentPath) {
				if (focused !== panelId) {
					llog('NIC', 'KEY_SKIP', panelId, `skipped — focused=${focused}`);
					return;
				}
				llog('NIC', 'KEY_FIRE', panelId, 'calling oncreateFolder');
				oncreateFolder?.();
			}
		}
	}

	onMount(() => {
		window.addEventListener('keydown', handleKeydown);
	});

	onDestroy(() => {
		window.removeEventListener('keydown', handleKeydown);
	});

	// Main button click - create folder immediately
	function handleMainClick() {
		if (disabled) return;
		oncreateFolder?.();
	}

	// Toggle dropdown visibility
	function toggleDropdown(e: MouseEvent) {
		e.stopPropagation();
		if (disabled) return;
		dropdownOpen = !dropdownOpen;
	}

	// Close dropdown
	function closeDropdown() {
		dropdownOpen = false;
	}

	// Click outside action
	function clickOutside(node: HTMLElement, callback: () => void) {
		function handleClick(event: MouseEvent) {
			if (!node.contains(event.target as Node)) {
				callback();
			}
		}
		document.addEventListener('click', handleClick, true);
		return {
			destroy() {
				document.removeEventListener('click', handleClick, true);
			}
		};
	}

	// Create folder from input
	function createFolderFromInput() {
		if (!folderInputValue.trim()) return;
		oncreateFolderNamed?.({ name: folderInputValue.trim() });
		closeDropdown();
	}

	// Create file from input
	function createFileFromInput() {
		if (!fileInputValue.trim()) return;
		oncreateFile?.({ name: fileInputValue.trim() });
		closeDropdown();
	}

	// Create from template
	function createFromTemplate(template: 'txt' | 'odt' | 'zip') {
		oncreateTemplate?.({ template });
		closeDropdown();
	}

	// Handle keyboard in inputs
	function handleFolderKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			createFolderFromInput();
		}
	}

	function handleFileKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			createFileFromInput();
		}
	}

	// Hover handlers
	function handleMouseEnter() {
		isHovered = true;
	}

	function handleMouseLeave() {
		isHovered = false;
	}
</script>

<!-- Main container with hover effect -->
<div
	id="NewItemControl"
	bind:this={containerEl}
	role="group"
	class="inline-flex items-stretch join new-item-container"
	class:hovered={isHovered}
	aria-label="Create new item control"
	onmouseenter={handleMouseEnter}
	onmouseleave={handleMouseLeave}
	use:clickOutside={closeDropdown}
>
	<!-- Left: Main ⊕ button - Create Folder -->
	<button
		id="new-folder-button"
		class="join-item btn btn-sm btn-ghost w-6 h-6 p-0 min-h-0 hover:bg-transparent"
		title="New folder (Ctrl+Shift+N)"
		aria-label="Create new folder"
		aria-disabled={disabled}
		{disabled}
		onclick={handleMainClick}
	>
		<!-- ⊕ Plus in circle icon -->
		<div class="w-4 h-4 flex items-center justify-center text-base font-bold">
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 20 20"
				fill="currentColor"
				class="w-4 h-4"
			>
				<path
					fill-rule="evenodd"
					d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v2.5h-2.5a.75.75 0 000 1.5h2.5v2.5a.75.75 0 001.5 0v-2.5h2.5a.75.75 0 000-1.5h-2.5v-2.5z"
					clip-rule="evenodd"
				/>
			</svg>
		</div>
	</button>

	<!-- Right: Dropdown chevron with menu -->
	<div class="join-item dropdown dropdown-caret" class:dropdown-open={dropdownOpen}>
		<button
			id="new-item-options-button"
			class="btn btn-sm btn-ghost w-5 h-6 p-0 min-h-0 hover:bg-transparent"
			title="More create options"
			aria-haspopup="menu"
			aria-expanded={dropdownOpen}
			aria-label="Open create menu"
			{disabled}
			onclick={toggleDropdown}
		>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 20 20"
				fill="currentColor"
				class="w-3 h-3"
			>
				<path
					fill-rule="evenodd"
					d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.21 8.29a.75.75 0 01.02-1.08z"
					clip-rule="evenodd"
				/>
			</svg>
		</button>

		<!-- Dropdown menu -->
		<div
			class="dropdown-content menu bg-base-100 rounded-box shadow-lg z-[50] w-64 p-3"
			style="left: 0; right: auto;"
		>
			<!-- Quick Create Section -->
			<div class="text-xs font-semibold text-base-content/60 uppercase mb-2">Quick Create</div>

			<!-- Folder input -->
			<div class="form-control mb-2">
				<label class="label py-0.5" for="folder-input">
					<span class="label-text text-xs">Folder:</span>
				</label>
				<div class="flex gap-1">
					<input
						id="folder-input"
						type="text"
						bind:value={folderInputValue}
						onkeydown={handleFolderKeydown}
						class="input input-xs input-bordered flex-1 font-mono"
						placeholder="Newfolder"
					/>
					<button
						type="button"
						class="btn btn-xs btn-primary"
						onclick={createFolderFromInput}
						title="Create folder (Enter)"
					>
						Create
					</button>
				</div>
			</div>

			<!-- File input -->
			<div class="form-control mb-3">
				<label class="label py-0.5" for="file-input">
					<span class="label-text text-xs" title="Enter file name with an extension (like file.txt)"
						>File:</span
					>
				</label>
				<div class="flex gap-1">
					<input
						id="file-input"
						type="text"
						bind:value={fileInputValue}
						onkeydown={handleFileKeydown}
						class="input input-xs input-bordered flex-1 font-mono"
						placeholder="Newfile.txt"
						title="Enter file name with an extension (like file.txt)"
					/>
					<button
						type="button"
						class="btn btn-xs btn-primary"
						onclick={createFileFromInput}
						title="Create file (Enter)"
					>
						Create
					</button>
				</div>
			</div>

			<!-- Divider -->
			<div class="divider my-1 text-xs text-base-content/50">Templates</div>

			<!-- Template shortcuts -->
			<ul class="menu menu-xs p-0">
				<li>
					<button
						type="button"
						class="menu-item flex justify-between"
						onclick={() => createFromTemplate('txt')}
					>
						<span>📄 New text document</span>
						<span class="text-base-content/50">.txt</span>
					</button>
				</li>
				<li>
					<button
						type="button"
						class="menu-item flex justify-between"
						onclick={() => createFromTemplate('odt')}
					>
						<span>📝 New open document</span>
						<span class="text-base-content/50">.odt</span>
					</button>
				</li>
				<li>
					<button
						type="button"
						class="menu-item flex justify-between"
						onclick={() => createFromTemplate('zip')}
					>
						<span>📦 New ZIP archive</span>
						<span class="text-base-content/50">.zip</span>
					</button>
				</li>
			</ul>
		</div>
	</div>
</div>

<style>
	/* Container hover effect */
	#NewItemControl {
		transition: all 0.15s ease;
		border-radius: 0.375rem;
		padding: 1px;
		border: 1px solid transparent;
		background-color: transparent;
	}

	/* Combined hover selector */
	#NewItemControl.hovered,
	.new-item-container.hovered,
	.new-item-container:hover,
	#NewItemControl:hover {
		background-color: var(--row-hover-bg, hsl(var(--b2))) !important;
		border-color: hsl(var(--bc) / 0.2) !important;
	}

	/* Base styling */
	.new-item-container {
		transition: all 0.15s ease;
		border-radius: 0.375rem;
		padding: 1px;
		border: 1px solid transparent;
		background-color: transparent;
	}

	/* Remove gap between button and dropdown */
	.dropdown-caret {
		margin-left: -2px;
	}

	.dropdown-caret .btn {
		border-left: none;
		border-radius: 0 0.375rem 0.375rem 0;
	}

	/* Main button only round left corners */
	#new-folder-button {
		border-radius: 0.375rem 0 0 0.375rem;
	}

	/* Remove individual button hover effects */
	.btn:hover:not(:disabled) {
		background-color: transparent !important;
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
	}

	.menu-item:hover {
		background-color: hsl(var(--bc) / 0.1);
	}

	/* Dropdown menu styling */
	.dropdown-content {
		z-index: 90;
		display: none;
	}

	/* Dropdown open state */
	.dropdown.dropdown-open .dropdown-content {
		display: block !important;
	}

	/* Force close when not open */
	.dropdown:not(.dropdown-open) .dropdown-content {
		display: none !important;
	}

	/* Input styling */
	.input-xs {
		height: 1.5rem;
		min-height: 1.5rem;
		font-size: 0.75rem;
	}
</style>
