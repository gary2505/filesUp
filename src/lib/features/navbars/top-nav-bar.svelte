<!--
====================================================================
FILE: src/lib/features/navbars/top-nav-bar.svelte
LINES: 742
USED BY: src/lib/features/navbars/cleaner-nav-bar.svelte, src/lib/features/navbars/commander-nav-bar.svelte, src/lib/features/navbars/diff-nav-bar.svelte, src/lib/features/navbars/explorer-nav-bar.svelte, src/lib/features/navbars/logging-nav-bar.svelte
PURPOSE: Base navigation bar component providing common UI elements like title, path navigation, theme/language switchers, and notifications for file management panels
TRIGGER: Imported by specialized navbar components, mounted when those components are used in Tab1Layout/Tab2Layout/Tab3Layout/ServicesTabLayout
EVENT FLOW: UI → User interactions → dispatch events → Parent navbar components → Tab layouts → Panel state updates
FUNCTIONS: formatPathForDisplay, parseDisplayPathToRaw, showError, showSuccess, showInfo, handleBackClick, handleForwardClick, handleUpClick, submitPathEdit
CRITICAL:
- Shared base component for all specialized navbars (cleaner, commander, diff, explorer, logging)
- Handles path navigation and editing with user-friendly display format conversion
- Manages theme persistence across Tauri/web contexts and notification system
- Must maintain consistent event dispatch API for all extending navbar components
====================================================================
-->
<script lang="ts">
	import { tFallback } from '$lib/features/languages/i18n';
	import LanguageSwitcher from '$lib/features/languages/language-switcher.svelte';
	import ThemeSwitcher from '$lib/features/theme/theme-switcher.svelte';
	import NotificationToast from '$lib/features/toast/notification-toast.svelte';
	import type { ToastNotification } from '$lib/shared/core-types';
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	import { currentTheme } from '$lib/features/settings/settings-store';

	// Props for customization
	let {

		title = '',
		showTitle = true,
		extraClasses = '',
		showPathBar = false,
		currentPath = '',
		canGoBack = false,
		canGoForward = false,
		canGoUp = false,
		left = undefined,
		center = undefined,
		right = undefined,
	onnavigateBack,
	onnavigateForward,
	onnavigateToPath,
	onnavigateUp,
}: {
		title?: string;
		showTitle?: boolean;
		extraClasses?: string;
		showPathBar?: boolean;
		currentPath?: string;
		canGoBack?: boolean;
		canGoForward?: boolean;
		canGoUp?: boolean;
		left?: Snippet;
		center?: Snippet;
		right?: Snippet;
		onnavigateBack?: () => void;
		onnavigateForward?: () => void;
		onnavigateToPath?: (detail: { path: string; name: string }) => void;
		onnavigateUp?: () => void;
} = $props();

	// Note: currentFolderName is kept for potential future use in path display
	export const currentFolderName: string = '';

	// Notification system
	let notifications: ToastNotification[] = $state([]);

	// Error dialog state
	let showErrorDialog = $state(false);
	let errorDialogTitle = $state('');
	let errorDialogMessage = $state('');
	let errorDialogDetails = $state('');

	// Path input state
	let isEditingPath = $state(false);
	let pathInputValue = $state('');
	let pathInputElement: HTMLInputElement = $state(null as unknown as HTMLInputElement);

	const daisyuiThemes = [
		'light',
		'dark',
		'cupcake',
		'bumblebee',
		'synthwave',
		'valentine',
		'halloween',
		'garden',
		'aqua',
		'luxury',
		'night',
		'coffee',
		'winter'
	];
	// 🔍 SEARCH: theme store - currentTheme from settings-store (shared, persisted via Tauri backend)
	console.log('[BaseNavBar] Using global Tauri detection store');

	// Path navigation functions

	// Convert raw path to user-friendly display format
	function formatPathForDisplay(rawPath: string): string {
		if (!rawPath) return '';

		// Handle drive paths (e.g., "C:\" -> "Local Disk (C:)")
		const driveMatch = rawPath.match(/^([A-Z]):\\?$/i);
		if (driveMatch) {
			return `Local Disk (${driveMatch[1].toUpperCase()}:)`;
		}

		// Handle paths with folders (e.g., "C:\Users\Desktop" -> "Local Disk (C:) > Users > Desktop")
		const pathMatch = rawPath.match(/^([A-Z]):\\(.*)$/i);
		if (pathMatch) {
			const drive = pathMatch[1].toUpperCase();
			const folders = pathMatch[2];

			let result = `Local Disk (${drive}:)`;

			if (folders) {
				const folderSegments = folders.split('\\').filter(Boolean);
				if (folderSegments.length > 0) {
					result += ' > ' + folderSegments.join(' > ');
				}
			}

			return result;
		}

		// Fallback to original path if it doesn't match expected format
		return rawPath;
	}

	// Convert user-friendly display format back to raw path
	function parseDisplayPathToRaw(displayPath: string): string {
		if (!displayPath) return '';

		// Handle "Local Disk (X:)" format
		const driveOnlyMatch = displayPath.match(/^Local Disk \(([A-Z]):\)$/i);
		if (driveOnlyMatch) {
			return `${driveOnlyMatch[1].toUpperCase()}:\\`;
		}

		// Handle "Local Disk (X:) > folder1 > folder2" format
		const driveWithFoldersMatch = displayPath.match(/^Local Disk \(([A-Z]):\)\s*>\s*(.+)$/i);
		if (driveWithFoldersMatch) {
			const drive = driveWithFoldersMatch[1].toUpperCase();
			const foldersStr = driveWithFoldersMatch[2];
			const folders = foldersStr
				.split('>')
				.map((f) => f.trim())
				.filter(Boolean);
			return `${drive}:\\${folders.join('\\')}`;
		}

		// If it's already a raw path (contains backslashes), return as-is
		if (displayPath.includes('\\')) {
			return displayPath;
		}

		// Fallback to original if no pattern matches
		return displayPath;
	}

	function startPathEdit() {
		console.log('[BaseNavBar] [PathInput] Starting path edit mode');
		isEditingPath = true;
		pathInputValue = formatPathForDisplay(currentPath);
		setTimeout(() => {
			if (pathInputElement) {
				pathInputElement.focus();
				pathInputElement.select();
			}
		}, 0);
	}

	function cancelPathEdit() {
		console.log('[BaseNavBar] [PathInput] Cancelling path edit');
		isEditingPath = false;
		pathInputValue = formatPathForDisplay(currentPath);
	}

	// Helper function to handle navigation errors
	function handleNavigationError(path: string, error: any) {
		console.error('[BaseNavBar] Navigation error:', error);

		const displayPath = formatPathForDisplay(path);
		let errorMessage = `Cannot access "${displayPath}"`;
		let showAsDialog = false;
		let details = '';

		// Handle specific error types
		if (error.message) {
			if (error.message.includes('Access denied')) {
				errorDialogTitle = 'Access Denied';
				errorDialogMessage = `You don't have permission to access this location.`;
				errorDialogDetails = `Path: ${displayPath}\n\nThis folder requires administrator privileges. To access this folder, you need to:\n\n• Run the application as administrator\n• Contact your system administrator for access\n• Choose a different location`;
				showAsDialog = true;
			} else if (error.message.includes('not found') || error.message.includes('does not exist')) {
				errorMessage += ': The system cannot find the path specified.';
			} else if (error.message.includes('Permission denied')) {
				errorDialogTitle = 'Permission Denied';
				errorDialogMessage = `You don't have the required permissions to access this location.`;
				errorDialogDetails = `Path: ${displayPath}\n\nThis folder is restricted. Please contact your system administrator or try a different location.`;
				showAsDialog = true;
			} else {
				errorMessage += `: ${error.message}`;
			}
		} else {
			errorMessage += ': An unexpected error occurred.';
		}

		if (showAsDialog) {
			// Show critical errors in popup dialog
			showErrorDialog = true;
		} else {
			// Show minor errors as toast notifications
			notifications = [
				...notifications,
				{
					type: 'error',
					message: errorMessage
				}
			];
		}
	}

	// Error dialog functions
	function closeErrorDialog() {
		showErrorDialog = false;
		errorDialogTitle = '';
		errorDialogMessage = '';
		errorDialogDetails = '';
	}

	// Handle keyboard events for error dialog
	function handleBackdropKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			closeErrorDialog();
		}
	}

	function handleDialogKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			closeErrorDialog();
		}
	}

	async function submitPathEdit() {
		console.log('[BaseNavBar] [PathInput] Submitting path edit:', pathInputValue);

		if (!pathInputValue.trim()) {
			console.log('[BaseNavBar] [PathInput] Empty path, cancelling');
			cancelPathEdit();
			return;
		}

		const displayPath = pathInputValue.trim();
		const rawPath = parseDisplayPathToRaw(displayPath);

		console.log('[BaseNavBar] [PathInput] Converted display path to raw path:', {
			displayPath,
			rawPath
		});

		if (rawPath === currentPath) {
			console.log('[BaseNavBar] [PathInput] Path unchanged, exiting edit mode');
			isEditingPath = false;
			return;
		}

		try {
			isEditingPath = false;

			// Extract name from raw path
			const pathSegments = rawPath.split('\\').filter(Boolean);
			const name = pathSegments[pathSegments.length - 1] || rawPath;

			console.log('[BaseNavBar] [PathInput] Dispatching navigation event:', { rawPath, name });

			// Dispatch navigation event to parent
			onnavigateToPath?.({ path: rawPath, name });
		} catch (err) {
			console.error('[BaseNavBar] [PathInput] Failed to navigate to path:', err);
			handleNavigationError(rawPath, err);
			pathInputValue = formatPathForDisplay(currentPath);
		}
	}

	function handlePathInputKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			submitPathEdit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancelPathEdit();
		}
	}

	// Navigation button handlers
	function handleBackClick() {
		console.log('[BaseNavBar] Back button clicked');
		onnavigateBack?.();
	}

	function handleForwardClick() {
		console.log('[BaseNavBar] Forward button clicked');
		onnavigateForward?.();
	}

	function handleUpClick() {
		console.log('[BaseNavBar] Up button clicked');
		onnavigateUp?.();
	}

	// Notification management
	// Note: Notifications are automatically managed by NotificationToast component

	// Public API for external error reporting
	export function showError(message: string) {
		notifications = [
			...notifications,
			{
				type: 'error',
				message
			}
		];
	}

	export function showSuccess(message: string) {
		notifications = [
			...notifications,
			{
				type: 'success',
				message
			}
		];
	}

	export function showInfo(message: string) {
		notifications = [
			...notifications,
			{
				type: 'info',
				message
			}
		];
	}

	// Update path input value when currentPath changes
	$effect(() => {
		if (currentPath && !isEditingPath) {
			pathInputValue = formatPathForDisplay(currentPath);
		}
	});

	onMount(async () => {
		// Theme is applied by ThemeSwitcher's $effect reacting to $currentTheme store.
		// No manual load needed — initializeSettings() in App.svelte sets currentTheme store before mount.
	});

	async function handleThemeChange(theme: string) {
		// 🔍 SEARCH: "navbar-theme-notify" - ThemeSwitcher now owns theme persistence
		// Intent: keep navbar callback as post-save notification only and avoid duplicate writes/races.
		console.log('[BaseNavBar] Theme change requested:', theme);
		console.log('[BaseNavBar] Theme already persisted by ThemeSwitcher:', theme);
	}
</script>

<nav class="navbar bg-base-100 border-b border-base-content/10 min-h-12 {extraClasses}">
	<!-- Main navbar row -->
	<div class="navbar-start">
		{#if showTitle && title}
			<div class="text-lg font-semibold text-base-content ml-2">
				{title}
			</div>
		{/if}
		<!-- Slot for tab-specific content on the left -->
		{@render left?.()}
	</div>

	<!-- Center: Tab-specific main content -->
	<div class="navbar-center">
		{@render center?.()}
	</div>

	<!-- Right side: Common controls -->
	<div class="navbar-end">
		<!-- Slot for tab-specific content on the right -->
		{@render right?.()}

		<!-- Common controls: Language and Theme -->
		<div class="flex items-center gap-2 ml-4">
			<LanguageSwitcher />
			<ThemeSwitcher currentTheme={$currentTheme} onThemeChange={handleThemeChange} />

			<!-- Test Button for positioning verification -->
			<button
				class="btn btn-sm btn-secondary"
				onclick={() => console.log('Test button clicked!')}
				title="Test button"
			>
				Test
			</button>
		</div>
	</div>
</nav>

{#if showPathBar}
	<!-- Path navigation bar -->
	<div class="path-navbar bg-base-200/50 border-b border-base-content/10">
		<div class="container mx-auto px-4">
			<div class="flex items-center gap-2 py-2">
				<!-- Navigation buttons -->
				<div class="nav-buttons">
					<button
						type="button"
						class="nav-button"
						class:nav-button--disabled={!canGoBack}
						disabled={!canGoBack}
						onclick={handleBackClick}
						title={canGoBack ? 'Go back (Alt+←)' : 'Go back (no previous location)'}
						aria-label="Go back"
					>
						<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								stroke-width="2"
								d="M15 19l-7-7 7-7"
							/>
						</svg>
					</button>

					<button
						type="button"
						class="nav-button"
						class:nav-button--disabled={!canGoForward}
						disabled={!canGoForward}
						onclick={handleForwardClick}
						title={canGoForward ? 'Go forward (Alt+→)' : 'Go forward (no forward location)'}
						aria-label="Go forward"
					>
						<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								stroke-width="2"
								d="M9 5l7 7-7 7"
							/>
						</svg>
					</button>

					<button
						type="button"
						class="nav-button"
						class:nav-button--disabled={!canGoUp}
						disabled={!canGoUp}
						onclick={handleUpClick}
						title={canGoUp ? 'Go up one level (Alt+↑)' : 'Go up (at root level)'}
						aria-label="Go up one level"
					>
						<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path
								stroke-linecap="round"
								stroke-linejoin="round"
								stroke-width="2"
								d="M12 4V20m-8-8l8-8 8 8"
							/>
						</svg>
					</button>
				</div>

				<!-- Path display/input -->
				<div class="path-container">
					{#if isEditingPath}
						<!-- Path input mode -->
						<input
							type="text"
							class="path-input"
							bind:value={pathInputValue}
							bind:this={pathInputElement}
							onkeydown={handlePathInputKeydown}
							onblur={cancelPathEdit}
							placeholder="Enter path..."
							spellcheck={false}
						/>
					{:else}
						<!-- Path display mode -->
						<div
							class="path-display"
							role="button"
							tabindex="0"
							onclick={startPathEdit}
							onkeydown={(e) => (e.key === 'Enter' || e.key === ' ' ? startPathEdit() : null)}
							title="Click to edit path: {currentPath}"
						>
							<span class="path-text">
								{formatPathForDisplay(currentPath) || 'Click to navigate...'}
							</span>
						</div>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<!-- Error Dialog Modal -->
{#if showErrorDialog}
	<div
		class="error-dialog-backdrop"
		role="presentation"
		onclick={closeErrorDialog}
		onkeydown={handleBackdropKeydown}
		tabindex="-1"
	>
		<div
			class="error-dialog"
			role="dialog"
			aria-modal="true"
			aria-labelledby="error-dialog-title"
			aria-describedby="error-dialog-message"
			onclick={(e) => e.stopPropagation()}
			onkeydown={handleDialogKeydown}
			tabindex="0"
		>
			<!-- Dialog Header -->
			<div class="error-dialog-header">
				<div class="error-dialog-icon">
					<svg width="24" height="24" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.082 16.5c-.77.833.192 2.5 1.732 2.5z"
						/>
					</svg>
				</div>
				<h3 id="error-dialog-title" class="error-dialog-title">{errorDialogTitle}</h3>
				<button
					class="error-dialog-close"
					onclick={closeErrorDialog}
					aria-label="Close error dialog"
				>
					<svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24">
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M6 18L18 6M6 6l12 12"
						/>
					</svg>
				</button>
			</div>

			<!-- Dialog Body -->
			<div class="error-dialog-body">
				<p id="error-dialog-message" class="error-dialog-message">{errorDialogMessage}</p>
				<div class="error-dialog-details">
					<pre>{errorDialogDetails}</pre>
				</div>
			</div>

			<!-- Dialog Footer -->
			<div class="error-dialog-footer">
				<button class="error-dialog-button" onclick={closeErrorDialog}> OK </button>
			</div>
		</div>
	</div>
{/if}

<!-- Notification toasts -->
<NotificationToast {notifications} />

<style lang="postcss">
	.path-navbar {
		min-height: 40px;
	}

	.nav-buttons {
		display: flex;
		gap: 4px;
	}

	.nav-button {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border: 1px solid hsl(var(--bc) / 0.2);
		border-radius: 4px;
		background-color: transparent;
		color: hsl(var(--bc));
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.nav-button:hover:not(:disabled) {
		background-color: hsl(var(--bc) / 0.1);
		border-color: hsl(var(--bc) / 0.3);
	}

	.nav-button:active:not(:disabled) {
		background-color: hsl(var(--bc) / 0.15);
		transform: translateY(1px);
	}

	.nav-button--disabled,
	.nav-button:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.path-container {
		flex: 1;
		margin-left: 8px;
	}

	.path-display {
		flex: 1;
		cursor: pointer;
		padding: 6px 12px;
		border-radius: 4px;
		border: 1px solid hsl(var(--bc) / 0.2);
		background: hsl(var(--b1));
		transition: all 0.15s ease;
		font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
		font-size: 13px;
		color: hsl(var(--bc) / 0.8);
		min-height: 32px;
		display: flex;
		align-items: center;
	}

	.path-display:hover {
		background-color: hsl(var(--bc) / 0.05);
		border-color: hsl(var(--bc) / 0.3);
	}

	.path-display:focus {
		outline: 2px solid hsl(var(--primary));
		outline-offset: 2px;
		background-color: hsl(var(--bc) / 0.05);
	}

	.path-display:focus:not(:focus-visible) {
		outline: none;
	}

	.path-input {
		flex: 1;
		padding: 6px 12px;
		border: 1px solid hsl(var(--primary));
		border-radius: 4px;
		background-color: hsl(var(--b1));
		font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
		font-size: 13px;
		color: hsl(var(--bc));
		outline: none;
		box-shadow: 0 0 0 2px hsl(var(--primary) / 0.2);
		width: 100%;
		min-height: 32px;
	}

	.path-input:focus {
		border-color: hsl(var(--primary));
		box-shadow: 0 0 0 2px hsl(var(--primary) / 0.3);
	}

	.path-text {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		width: 100%;
	}

	/* Error Dialog Styles */
	.error-dialog-backdrop {
		position: fixed;
		top: 0;
		left: 0;
		width: 100%;
		height: 100%;
		background: rgba(0, 0, 0, 0.5);
		backdrop-filter: blur(4px);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 31;
		padding: 20px;
	}

	.error-dialog {
		background: hsl(var(--b1));
		border: 1px solid hsl(var(--bc) / 0.2);
		border-radius: 12px;
		box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
		max-width: 500px;
		width: 100%;
		max-height: 80vh;
		overflow: hidden;
		animation: error-dialog-appear 0.15s ease-out;
	}

	@keyframes error-dialog-appear {
		from {
			opacity: 0;
			transform: scale(0.95) translateY(-10px);
		}
		to {
			opacity: 1;
			transform: scale(1) translateY(0);
		}
	}

	.error-dialog-header {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 20px 24px 0 24px;
		border-bottom: 1px solid hsl(var(--bc) / 0.1);
		padding-bottom: 16px;
		margin-bottom: 0;
	}

	.error-dialog-icon {
		color: hsl(var(--er));
		flex-shrink: 0;
	}

	.error-dialog-title {
		flex: 1;
		font-size: 18px;
		font-weight: 600;
		color: hsl(var(--bc));
		margin: 0;
	}

	.error-dialog-close {
		background: none;
		border: none;
		color: hsl(var(--bc) / 0.6);
		cursor: pointer;
		padding: 4px;
		border-radius: 4px;
		transition: all 0.15s ease;
		flex-shrink: 0;
	}

	.error-dialog-close:hover {
		background: hsl(var(--bc) / 0.1);
		color: hsl(var(--bc));
	}

	.error-dialog-body {
		padding: 16px 24px;
	}

	.error-dialog-message {
		font-size: 16px;
		color: hsl(var(--bc));
		margin: 0 0 16px 0;
		line-height: 1.5;
	}

	.error-dialog-details {
		background: hsl(var(--b2));
		border: 1px solid hsl(var(--bc) / 0.1);
		border-radius: 8px;
		padding: 16px;
	}

	.error-dialog-details pre {
		margin: 0;
		font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
		font-size: 13px;
		color: hsl(var(--bc) / 0.8);
		line-height: 1.4;
		white-space: pre-wrap;
		word-break: break-word;
	}

	.error-dialog-footer {
		padding: 16px 24px 20px 24px;
		display: flex;
		justify-content: flex-end;
		gap: 12px;
		border-top: 1px solid hsl(var(--bc) / 0.1);
	}

	.error-dialog-button {
		background: hsl(var(--p));
		color: hsl(var(--pc));
		border: none;
		padding: 8px 24px;
		border-radius: 6px;
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
		transition: all 0.15s ease;
		min-width: 80px;
	}

	.error-dialog-button:hover {
		background: hsl(var(--p) / 0.9);
		transform: translateY(-1px);
	}

	.error-dialog-button:active {
		transform: translateY(0);
	}
</style>
