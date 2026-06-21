<!-- FolderTreeNavBar Component - Extracted from FolderTreePanel -->
<script lang="ts">
	import { onDestroy, tick, onMount } from 'svelte';
	import SelectAllControl from '../selection/SelectAllControl.svelte';
	import NewItemControl from '../../folderTree/controls/NewItemControl.svelte';
	import NewViewControl from './NewViewControl.svelte';
	import SortGroupControl from '../../folderTree/controls/sort-group-control.svelte';
	import { sortGroupStore } from '$lib/P2/store/sortGroup.store';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	const log = createDebugLogger('FolderTreeNavBar');
	const SCOPE = 'ui' as const;
	console.log('[FolderTreeNavBar] 🟢 SCRIPT LOADED');
	// ============================================================================
	// 🧭 NEW: Unified Navigation Button (Finder-style)
	// ============================================================================
	import UnifiedNavButton from '../../features/navigation/UnifiedNavButton.svelte';
	import type { PanelId } from '$lib/P2/NavigationHistory/ephemeral';
	import { navHistory } from '$lib/P2/NavigationHistory/ephemeral';
	import { folderName } from '$lib/P2/NavigationHistory/pathUtils';
	import { invoke } from '$lib/tauri/ipc';

	// ============================================================================
	// 🍞 Breadcrumb Navigation (Windows 11-style)
	// ============================================================================
	import Breadcrumb from '../../features/navigation/Breadcrumb.svelte';

	// ============================================================================
	// 🧠 Smart Path Resolution (Added 2025-10-23)
	// ============================================================================
	import { resolveSmartPath } from '$lib/shared/path-resolver';
	import { addToast } from '$lib/features/toast/toast-store';

	// ===== PROPS =====
	let {
		panelId = 'P2' as PanelId,
		currentPath = '',
		currentFolderName = '',
		selectedPaths = [] as string[],
		canGoBack = false,
		canGoForward = false,
		canGoUp = false,
		totalFiles = 0,
		totalFolders = 0,
		selectedFiles = new Set<string>(),
		selectedFolders = new Set<string>(),
		loading = false,
		isEditingPath = false,
		pathInputValue = '',
		showSelectAll = true,
		showNavButtons = true,
		showViewControls = true,
		showPathEdit = true,
		onViewControlClose = undefined as (() => void) | undefined,
		onback,
		onforward,
		onup,
		onnavigate,
		onpathEditStart,
		onpathEditCancel,
		onpathEditSubmit,
		onpathEditKeydown,
		onselect,
		onrefresh,
		oncollapse,
		onnewFolder,
		onnewFolderNamed,
		onnewFile,
		onnewTemplate,
	}: {
		panelId?: PanelId;
		currentPath?: string;
		currentFolderName?: string;
		selectedPaths?: string[];
		canGoBack?: boolean;
		canGoForward?: boolean;
		canGoUp?: boolean;
		totalFiles?: number;
		totalFolders?: number;
		selectedFiles?: Set<string>;
		selectedFolders?: Set<string>;
		loading?: boolean;
		isEditingPath?: boolean;
		pathInputValue?: string;
		showSelectAll?: boolean;
		showNavButtons?: boolean;
		showViewControls?: boolean;
		showPathEdit?: boolean;
		onViewControlClose?: (() => void) | undefined;
		onback?: () => void;
		onforward?: () => void;
		onup?: () => void;
		onnavigate?: (detail: string) => void;
		onpathEditStart?: () => void;
		onpathEditCancel?: () => void;
		onpathEditSubmit?: (detail: { value: string }) => void;
		onpathEditKeydown?: (detail: { event: KeyboardEvent }) => void;
		onselect?: (detail: { mode: 'all' | 'folders' | 'files' | 'none' }) => void;
		onrefresh?: () => void;
		oncollapse?: () => void;
		onnewFolder?: () => void;
		onnewFolderNamed?: (detail: { name: string }) => void;
		onnewFile?: (detail: { name: string }) => void;
		onnewTemplate?: (detail: { template: string }) => void;
	} = $props();

	// ===== SLOTS INTERFACE =====
	interface $$Slots {
		'view-controls': {};
	}

	// ===== EVENT DISPATCHER =====

	// ===== INTERNAL STATE =====
	let pathInputElement = $state<HTMLInputElement | null>(null);
	let navbarElement = $state<HTMLDivElement | null>(null);
	let navbarLeftElement = $state<HTMLDivElement | null>(null);
	let navbarRightElement = $state<HTMLDivElement | null>(null);
	let hideForwardButton = $state(false);
	let hideLeftUtilityControls = $state(false);
	let hideSortGroupControl = $state(false);
	let navResizeObserver: ResizeObserver | null = null;

	// New: local edit buffer - no transforms while typing
	let editValue = $state('');

	// Pointer tracking for outside-click handling
	let pointerDownInside = false;

	// Path validation state
	let pathValidationState: 'idle' | 'validating' | 'valid' | 'invalid' = $state('idle');
	let pathValidationMessage = $state('');
	let validationTimer: ReturnType<typeof setTimeout> | null = null;

	// Validate path (debounced)
	async function validatePath(path: string) {
		if (!path || path.trim() === '') {
			pathValidationState = 'idle';
			pathValidationMessage = '';
			return;
		}

		// Log input width when validating
		if (pathInputElement) {
			console.log('[NavBar] Path input width:', {
				clientWidth: pathInputElement.clientWidth,
				offsetWidth: pathInputElement.offsetWidth,
				scrollWidth: pathInputElement.scrollWidth,
				parentWidth: pathInputElement.parentElement?.clientWidth
			});
		}

		pathValidationState = 'validating';

		try {
			// Try to list directory - if it succeeds, path is valid
			await invoke('list_dir', { path: path.trim() });
			pathValidationState = 'valid';
			pathValidationMessage = '✓ Valid path';
		} catch (error: any) {
			pathValidationState = 'invalid';
			if (error?.message?.includes('not found') || error?.message?.includes('does not exist')) {
				pathValidationMessage = '✗ Folder not found';
			} else if (
				error?.message?.includes('Access is denied') ||
				error?.message?.includes('Permission denied')
			) {
				pathValidationMessage = '✗ Access denied';
			} else {
				pathValidationMessage = '✗ Invalid path';
			}
		}
	}

	// Debounced validation on input change
	function scheduleValidation(path: string) {
		if (validationTimer) clearTimeout(validationTimer);
		validationTimer = setTimeout(() => validatePath(path), 500);
	}

	// When entering edit mode, seed editValue and focus
	$effect(() => {
		if (isEditingPath) {
			// Seed from "pretty" value: show clean form (C:\foo\bar)
			editValue = toCleanDisplay(pathInputValue || currentPath || '');
			pathValidationState = 'idle';
			pathValidationMessage = '';
			focusInputSoon();
		}
	});

	async function focusInputSoon() {
		await tick();
		if (pathInputElement) {
			pathInputElement.focus();
			pathInputElement.select();
		}
	}

	// ===== HELPERS: Clean <-> Parent Format =====
	function toCleanDisplay(src: string): string {
		if (!src) return '';
		let s = src;
		s = s.replace(/Local Disk \(([A-Z]):\)/g, '$1:');
		s = s.replace(/\w+\s*\(([A-Z]):\)/g, '$1:');
		s = s.replace(/\(([A-Z]):\)/g, '$1:');
		s = s.replace(/([A-Z]:)\s*>\s*/g, '$1\\');
		return s;
	}

	function toParentExpected(src: string): string {
		// Map "C:" or "C:\foo\bar" -> "Local Disk (C:)" or "Local Disk (C:) > foo > bar"
		const s = src.trim();
		if (/^[A-Z]:$/i.test(s)) return `Local Disk (${s.toUpperCase()})`;
		const m = s.match(/^([A-Z]):\\(.*)$/i);
		if (m) {
			const drive = m[1].toUpperCase();
			const folders = m[2].split('\\').filter(Boolean);
			return `Local Disk (${drive}:) > ${folders.join(' > ')}`;
		}
		// Fallback: return as-is (parent can validate)
		return s;
	}

	// ===== OUTSIDE-CLICK HANDLING =====
	function onPointerDownDoc(ev: PointerEvent) {
		// Mark if pointer started inside navbar; prevents immediate cancel when clicking input
		pointerDownInside = !!(navbarElement && navbarElement.contains(ev.target as Node));
	}

	function handleDocumentClick(event: MouseEvent) {
		if (!isEditingPath) return;
		if (!navbarElement) return;
		if (pointerDownInside) return; // Started inside; ignore this click
		if (!navbarElement.contains(event.target as Node)) {
			log.debug(SCOPE, 'path.edit.cancel', 'Document click outside navbar - canceling edit');
			onpathEditCancel?.();
		}
	}

	// Wire listeners only in edit mode
	$effect(() => {
		if (isEditingPath) {
			log.debug(SCOPE, 'path.edit.listeners.add', 'Adding document listeners');
			document.addEventListener('pointerdown', onPointerDownDoc, true);
			document.addEventListener('click', handleDocumentClick, true);
		} else {
			log.debug(SCOPE, 'path.edit.listeners.remove', 'Removing document listeners');
			document.removeEventListener('pointerdown', onPointerDownDoc, true);
			document.removeEventListener('click', handleDocumentClick, true);
		}
	});

	// ===== COMPUTED PROPERTIES =====
	// Get forward folder name for tooltip (reactive access to store)
	// ✅ FIX: Access store directly (reactive) instead of using peekForward (non-reactive get())
	let forwardPath = $derived($navHistory[panelId]?.forward?.at(-1)?.path ?? null);
	let forwardFolderName = $derived(forwardPath ? folderName(forwardPath) : '');

	// Format tooltip path to show drive letters as "C:" instead of "Local Disk (C:)"
	let displayTooltipPath = $derived.by(() => {
		if (!currentPath) return '';

		// Replace various drive patterns in the full path for tooltip
		let cleanPath = currentPath;

		// Replace "Local Disk (X:)" with "X:"
		cleanPath = cleanPath.replace(/Local Disk \(([A-Z]):\)/g, '$1:');

		// Replace other patterns like "System (X:)" or "Drive (X:)" with "X:"
		cleanPath = cleanPath.replace(/\w+\s*\(([A-Z]):\)/g, '$1:');

		// Replace any standalone "(X:)" with "X:"
		cleanPath = cleanPath.replace(/\(([A-Z]):\)/g, '$1:');

		return cleanPath;
	});

	// ===== INTERNAL EVENT HANDLERS =====
	function handlePathInputChange(e: Event) {
		editValue = (e.target as HTMLInputElement).value; // No transforms while typing
		log.debug(SCOPE, 'path.edit.change', 'Input changed (no transform)', { editValue });
		// Schedule validation
		scheduleValidation(editValue);
	}

	/**
	 * Handle path input keydown with smart path resolution
	 *
	 * FEATURES (Added 2025-10-23):
	 * - Absolute paths: C:\Path, \\Server\Share
	 * - Relative paths: Test, ..\Parent, ..\..\GrandParent
	 * - Environment variables: %USERPROFILE%\Desktop, %TEMP%
	 * - Shell shortcuts: shell:downloads, shell:documents
	 * - Validation with friendly error messages
	 */
	async function handlePathEditKeydown(event: KeyboardEvent) {
		log.debug(SCOPE, 'path.edit.keydown', 'Key pressed', { key: event.key });

		// Allow Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A (standard clipboard operations)
		if (event.ctrlKey || event.metaKey) {
			const key = event.key.toLowerCase();
			if (key === 'c' || key === 'x' || key === 'v' || key === 'a') {
				// Let browser handle these
				return;
			}
		}

		if (event.key === 'Enter') {
			event.preventDefault();

			const input = editValue.trim();
			if (!input) {
				log.debug(SCOPE, 'path.edit.cancel', 'Empty input, canceling');
				onpathEditCancel?.();
				return;
			}

			// Show validating state
			pathValidationState = 'validating';
			pathValidationMessage = 'Resolving path...';

			try {
				// Use smart path resolver (handles absolute, relative, env vars, shell shortcuts)
				const result = await resolveSmartPath(input, currentPath);

				if (result.success) {
					pathValidationState = 'valid';
					pathValidationMessage = `Resolved via ${result.method}`;

					log.debug(SCOPE, 'path.resolve.success', 'Smart path resolved', {
						input,
						resolved: result.resolvedPath,
						method: result.method
					});

					// Navigate to resolved path
					onnavigate?.(result.resolvedPath);

					// ✅ CRITICAL: Exit edit mode after successful navigation
					onpathEditCancel?.();

					// Show success toast with folder name
					const folderNameOnly = result.resolvedPath.split(/[\\\/]/).pop() || result.resolvedPath;
					addToast('success', `Navigated to ${folderNameOnly}`, 1500);
				} else {
					pathValidationState = 'invalid';
					pathValidationMessage = result.error;

					log.debug(SCOPE, 'path.resolve.failed', 'Path resolution failed', {
						input,
						error: result.error
					});

					// Show error with suggestions
					const suggestionText = result.suggestions.join('\n• ');
					addToast('error', `${result.error}\n\n• ${suggestionText}`, 3000);
				}
			} catch (error: any) {
				pathValidationState = 'invalid';
				pathValidationMessage = 'Invalid path';

				log.debug(SCOPE, 'path.resolve.error', 'Unexpected error', { error });

				addToast('error', `Cannot resolve path '${input}'`, 2500);
			}
		} else if (event.key === 'Escape') {
			event.preventDefault();
			log.debug(SCOPE, 'path.edit.cancel', 'Escape pressed - canceling');
			onpathEditCancel?.();
		} else {
			// Bubble for parent if needed
			onpathEditKeydown?.({ event });
		}
	}

	function handlePathEditBlur() {
		log.debug(SCOPE, 'path.edit.blur', 'Blur event fired');
		// Single source of truth for cancel on losing focus
		onpathEditCancel?.();
	}

	function handlePathEditClick() {
		log.debug(SCOPE, 'path.edit.start', 'Starting path edit mode');
		onpathEditStart?.();
	}

	function updateResponsiveNavLayout() {
		if (!navbarElement) return;
		const totalWidth = navbarElement.clientWidth;

		// Use total navbar width as the sole decision variable.
		// This avoids oscillation: hiding controls changes child widths
		// which would change centerAvail and re-trigger show → infinite loop.
		if (!hideLeftUtilityControls && totalWidth < 420) hideLeftUtilityControls = true;
		else if (hideLeftUtilityControls && totalWidth > 480) hideLeftUtilityControls = false;

		if (hideLeftUtilityControls) {
			hideForwardButton = true;
		} else {
			if (!hideForwardButton && totalWidth < 380) hideForwardButton = true;
			else if (hideForwardButton && totalWidth > 440) hideForwardButton = false;
		}

		if (!hideSortGroupControl && totalWidth < 340) hideSortGroupControl = true;
		else if (hideSortGroupControl && totalWidth > 400) hideSortGroupControl = false;
	}

	function handlePathEditKeyPress(event: KeyboardEvent) {
		if (event.key === 'Enter' || event.key === ' ') {
			onpathEditStart?.();
		}
	}

	function handleSelectEvent(detail: { mode: 'all' | 'folders' | 'files' | 'none' }) {
		onselect?.(detail);
	}

	/**
	 * Handle breadcrumb segment click - navigate to that path
	 */
	function handleBreadcrumbNavigate(detail: string) {
		const targetPath = detail;
		log.debug(SCOPE, 'breadcrumb.navigate', 'Navigate to', { targetPath });
		onnavigate?.(targetPath);
	}

	// ===== LOGGING =====
	$effect(() => {
		log.debug(SCOPE, 'state', 'NavBar state', {
			currentPath,
			currentFolderName,
			canGoBack,
			canGoForward,
			canGoUp,
			totalFiles,
			totalFolders,
			loading,
			isEditingPath
		});
	});

	// Monitor path editing state changes
	$effect(() => {
		if (isEditingPath) {
			log.debug(SCOPE, 'path.edit.enter', 'Entered edit mode', {
				pathInputValue,
				editValue,
				currentPath,
				currentFolderName
			});
		} else {
			log.debug(SCOPE, 'path.edit.exit', 'Exited edit mode', {
				pathInputValue,
				editValue,
				currentPath,
				currentFolderName
			});
		}
	});

	// Monitor path value changes
	$effect(() => {
		log.debug(SCOPE, 'path.values', 'Path values changed', {
			pathInputValue,
			editValue,
			isEditingPath
		});
	});

	// Monitor folder path changes from parent
	$effect(() => {
		log.debug(SCOPE, 'folder.change', 'Current folder changed', {
			currentPath,
			currentFolderName,
			isEditingPath
		});
	});

	// ===== KEYBOARD SHORTCUTS =====
	function handleGlobalKeyDown(e: KeyboardEvent) {
		// Alt+D - Focus path input (Windows Explorer standard)
		if (e.altKey && (e.key === 'd' || e.key === 'D')) {
			e.preventDefault();
			e.stopPropagation();
			if (!isEditingPath) {
				onpathEditStart?.();
			}
			return;
		}

		// When editing path:
		if (isEditingPath) {
			// ESC - Cancel edit
			if (e.key === 'Escape') {
				e.preventDefault();
				onpathEditCancel?.();
				return;
			}

			// Ctrl+A - Select all (handled by browser, but we ensure it works)
			// Ctrl+C - Copy path (handled by browser)
		}
	}

	// ========================================================================
	// 🎹 Alt+D: Focus Address Bar Handler
	// ========================================================================
	function handleFocusAddressbar(e: Event) {
		const ce = e as CustomEvent<{ panel: string }>;
		if (ce.detail?.panel !== panelId) return;

		log.debug(SCOPE, 'focus-addressbar', 'Alt+D triggered', { panelId });
		// Dispatch pathEditStart to tell parent to enter edit mode
		onpathEditStart?.();
	}

	// Register global keyboard listener
	onMount(() => {
		document.addEventListener('keydown', handleGlobalKeyDown, { capture: true });
		window.addEventListener('filesup:focus-addressbar', handleFocusAddressbar);
		updateResponsiveNavLayout();
		if (typeof ResizeObserver !== 'undefined') {
			navResizeObserver = new ResizeObserver(() => updateResponsiveNavLayout());
			if (navbarElement) navResizeObserver.observe(navbarElement);
		}
	});

	// Cleanup on component destroy
	onDestroy(() => {
		log.debug(SCOPE, 'destroy', 'Component destroying - cleaning up listeners');
		document.removeEventListener('pointerdown', onPointerDownDoc, true);
		document.removeEventListener('click', handleDocumentClick, true);
		document.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
		window.removeEventListener('filesup:focus-addressbar', handleFocusAddressbar);
		navResizeObserver?.disconnect();
		navResizeObserver = null;
	});
</script>

<!-- Navigation Header with back/forward/up buttons and current folder -->
<div
	class="folder-tree-navbar bg-green-200"
	role="banner"
	aria-label="Folder navigation toolbar"
	bind:this={navbarElement}
>
	<!-- Left Section: Selection + Navigation -->
	<div class="navbar-left" bind:this={navbarLeftElement}>
		{#if showSelectAll}
			{#if !hideLeftUtilityControls}
				<div class="navbar-section-new">
					<NewItemControl
						{currentPath}
						{panelId}
						disabled={loading || !currentPath}
						oncreateFolder={() => onnewFolder?.()}
						oncreateFolderNamed={(detail) => onnewFolderNamed?.(detail)}
						oncreateFile={(detail) => onnewFile?.(detail)}
						oncreateTemplate={(detail) => onnewTemplate?.(detail)}
					/>
				</div>
				<div class="navbar-section-select">
					<SelectAllControl
						{totalFolders}
						{totalFiles}
						{selectedFolders}
						{selectedFiles}
						disabled={loading}
						onselect={handleSelectEvent}
					/>
				</div>
			{/if}
		{/if}

		{#if showNavButtons}
			<div class="navbar-section-nav nav-group" role="group" aria-label="Folder navigation">
				<!-- ✅ NEW: Unified Back/Up button (Finder-style) -->
				<UnifiedNavButton
					panel={panelId}
					onback={() => onback?.()}
					onup={() => onup?.()}
				/>

				<!-- Forward button (kept separate) -->
				{#if !hideForwardButton}
					<button
						type="button"
						class="nav-button"
						class:nav-button--disabled={!canGoForward}
						disabled={!canGoForward}
						onclick={() => onforward?.()}
						title={canGoForward ? `Forward to ${forwardFolderName} (Alt+→)` : 'No forward history'}
						aria-label="Go forward"
					>
						<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								stroke-width="2"
								d="M4 12h16m-8-8l8 8-8 8"
							/>
						</svg>
					</button>
				{/if}
			</div>
		{/if}
	</div>

	<!-- Center Section: Path Display/Edit -->
	{#if showPathEdit}
		<div class="navbar-center">
			{#if isEditingPath}
				<!-- Path input mode with validation -->
				<div class="path-input-wrapper">
					<input
						type="text"
						class="path-input"
						class:validating={pathValidationState === 'validating'}
						class:valid={pathValidationState === 'valid'}
						class:invalid={pathValidationState === 'invalid'}
						bind:this={pathInputElement}
						bind:value={editValue}
						oninput={handlePathInputChange}
						onkeydown={handlePathEditKeydown}
						onblur={handlePathEditBlur}
						onclick={(e) => e.stopPropagation()}
						placeholder="Enter path... (Alt+D)"
						spellcheck={false}
						aria-label="Edit current path"
						title={pathValidationMessage || 'Enter folder path'}
						size={Math.max(12, Math.min(editValue.length + 5, 80))}
					/>
					{#if pathValidationState !== 'idle'}
						<span
							class="validation-icon"
							class:valid={pathValidationState === 'valid'}
							class:invalid={pathValidationState === 'invalid'}
						>
							{#if pathValidationState === 'validating'}
								<span class="loading-spinner">⏳</span>
							{:else if pathValidationState === 'valid'}
								✓
							{:else}
								✗
							{/if}
						</span>
					{/if}
				</div>
			{:else}
				<!-- Breadcrumb navigation mode (Windows 11-style) -->
				<!-- Single click = focus input, Double click = focus cursor at position -->
				<div
					id="breadcrumb-display"
					class="breadcrumb-wrapper"
					onclick={(e) => {
						// Don't switch to edit mode when clicking breadcrumb buttons/chevrons
						const target = e.target as HTMLElement;
						if (target.closest('button')) return;
						handlePathEditClick();
					}}
					ondblclick={(e) => {
						const target = e.target as HTMLElement;
						if (target.closest('button')) return;
						onpathEditStart?.();
						setTimeout(() => {
							if (pathInputElement) pathInputElement.focus();
						}, 50);
					}}
					role="button"
					tabindex="0"
					onkeypress={handlePathEditKeyPress}
				>
					<Breadcrumb
						{currentPath}
						disabled={false}
						{selectedPaths}
						onnavigate={handleBreadcrumbNavigate}
					/>
				</div>
			{/if}
		</div>
	{/if}

	<!-- Right Section: View Controls -->
	{#if showViewControls}
		<div class="navbar-right" bind:this={navbarRightElement}>
			<!-- Default view controls -->
			<div class="flex items-center gap-1">
				<NewViewControl disabled={loading} onClose={onViewControlClose} />
				{#if !hideSortGroupControl}
					<SortGroupControl store={sortGroupStore} />
				{/if}
			</div>
		</div>
	{/if}
</div>

<style lang="postcss">
	/* Base navbar styles */
	.folder-tree-navbar {
		display: flex;
		align-items: center;
		width: 100%;
		max-width: 100%;
		min-width: 0;
		overflow: hidden;
		padding: 4px 8px 4px 4px;
		background-color: hsl(var(--b2));
		border-bottom: 1px solid hsl(var(--bc) / 0.1);
		gap: 6px;
		flex-shrink: 0;
		min-height: 36px;
	}

	/* Left section */
	.navbar-left {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
	}

	.navbar-section-new {
		display: flex;
		align-items: center;
	}

	.navbar-section-select {
		display: flex;
		align-items: center;
	}

	.navbar-section-nav {
		display: flex;
		align-items: center;
		gap: 2px;
	}

	/* Navigation buttons */
	.nav-button {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border: none;
		background: transparent;
		border-radius: 0;
		cursor: pointer;
		color: hsl(var(--bc) / 0.8);
		transition: all 0.15s ease;
		margin: 0;
		padding: 0;
	}

	.nav-button:hover:not(:disabled) {
		background-color: hsl(var(--bc) / 0.06);
		color: hsl(var(--bc));
	}

	.nav-button:active:not(:disabled) {
		background-color: hsl(var(--bc) / 0.12);
	}

	.nav-button--disabled,
	.nav-button:disabled {
		cursor: default; /* No red circle - just grey arrow */
		opacity: 0.4; /* Grey out disabled buttons */
		background: transparent;
		pointer-events: none; /* Prevent any interaction */
	}

	/* Connected control group styling */
	.nav-group {
		display: inline-flex;
		align-items: center;
		gap: 0;
		padding: 1px;
		background: hsl(var(--b1));
		border: 1px solid hsl(var(--bc) / 0.12);
		border-radius: 6px;
		box-shadow: none;
		overflow: hidden;
	}

	.nav-group:focus-within {
		box-shadow: 0 0 0 3px hsl(var(--primary) / 0.12);
	}

	/* ✅ REMOVED: .nav-group selectors - Not used in current layout */

	/* Center section - 50% width with 150px minimum */
	.navbar-center {
		flex: 1 1 auto;
		min-width: 0;
		display: flex;
		align-items: center;
		justify-content: flex-start;
		overflow: hidden;
	}

	/* Breadcrumb wrapper - fill parent width with horizontal scroll */
	.breadcrumb-wrapper {
		width: 100%;
		max-width: 100%;
		min-width: 0;
		display: flex;
		align-items: center;
		overflow-x: hidden;
		overflow-y: hidden;
	}

	/* ✅ REMOVED: .path-display and .current-folder-name styles - Replaced by Breadcrumb component */

	.path-input-wrapper {
		position: relative;
		display: inline-flex;
		align-items: center;
		width: 100%;
		max-width: 100%;
		min-width: 0;
	}

	.path-input {
		padding: 4px 32px 4px 8px; /* Extra padding on right for validation icon */
		background: hsl(var(--b1));
		border: 1px solid hsl(var(--p));
		border-radius: 4px;
		font-size: 12px;
		color: hsl(var(--bc));
		outline: none;
		width: 100%;
		max-width: 100%;
		min-width: 80px;
		box-shadow: 0 0 0 2px hsl(var(--p) / 0.12);
		transition:
			border-color 0.2s,
			box-shadow 0.2s;
	}

	.path-input:focus {
		border-color: hsl(var(--p));
		box-shadow: 0 0 0 2px hsl(var(--p) / 0.2);
	}

	.path-input.valid {
		border-color: hsl(var(--su)); /* Success green */
		box-shadow: 0 0 0 2px hsl(var(--su) / 0.15);
	}

	.path-input.invalid {
		border-color: hsl(var(--er)); /* Error red */
		box-shadow: 0 0 0 2px hsl(var(--er) / 0.15);
	}

	.path-input.validating {
		border-color: hsl(var(--in)); /* Info blue */
		box-shadow: 0 0 0 2px hsl(var(--in) / 0.15);
	}

	.validation-icon {
		position: absolute;
		right: 8px;
		top: 50%;
		transform: translateY(-50%);
		font-size: 16px;
		pointer-events: none;
		transition: opacity 0.2s;
	}

	.validation-icon.valid {
		color: hsl(var(--su)); /* Success green */
	}

	.validation-icon.invalid {
		color: hsl(var(--er)); /* Error red */
	}

	.loading-spinner {
		display: inline-block;
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		from {
			transform: rotate(0deg);
		}
		to {
			transform: rotate(360deg);
		}
	}

	/* Right section */
	.navbar-right {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}

	/* Responsive behavior */
	@media (max-width: 768px) {
		.navbar-center {
			min-width: 80px;
		}

		.path-input {
			min-width: 80px;
		}

		.folder-tree-navbar {
			gap: 4px;
		}

		.navbar-left,
		.navbar-right {
			gap: 2px;
		}
	}
</style>
