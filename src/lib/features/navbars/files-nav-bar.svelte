<!--
====================================================================
FILE: src/lib/features/navbars/files-nav-bar.svelte
LINES: 125
USED BY: src/lib/layout/tabs/Tab1Layout.svelte, src/lib/layout/tabs/Tab2Layout.svelte, src/lib/layout/tabs/Tab3Layout.svelte
PURPOSE: Main navigation bar component providing bookmarks bar and configurable clipboard operations for file management tabs
TRIGGER: Imported by tab layouts, mounted when tabs are active (explorer/transfer/fileDiff modes)
EVENT FLOW: UI → clipboard/bookmark handlers → window custom events → P2 panel state updates
FUNCTIONS: handleBookmarkNavigate, handleClipboardCopy, handleClipboardCut, handleClipboardPaste, handleClipboardDelete, handleClipboardRename
CRITICAL:
- Central hub for file operations across all tab layouts
- Dispatches global window events for P2 panel coordination
- Supports configurable clipboard menu positioning (left/right/none)
====================================================================
-->
<script lang="ts">
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { onMount } from 'svelte';
	import ClipboardMenu from '$lib/features/clipboard/clipboard-tools.svelte';
	import BookmarksBar from '$lib/features/bookmarks/bookmarks-bar.svelte';
	import CompareBar from '$lib/features/compare/CompareBar.svelte';
	import { compareModeCtrl } from '$lib/features/compare/compare-mode-controller.svelte';
	const compareModeActive = $derived(compareModeCtrl.compareModeActive);
	import { clipboardMenuPosition } from '$lib/features/clipboard/menu-position-store';
	import { P2_State } from '$lib/features/sidepanel/side-panel-store';
	import {
		panelVisibilityActions,
		panelVisibilityState,
		sidebarVisible,
		p1Visible
	} from '$lib/stores/panelVisibility.store';
	import { p23Actions, p23ShouldShow } from '$lib/stores/p23-panel.store';
	import { p3Mode } from '$lib/P3/Preview/stores/p3.store';

	let { tabType, currentPath = '' }: { tabType: string; currentPath?: string } = $props();

	// Panel visibility toggle - cycles through: both visible → sidebar hidden → both hidden → P1 visible → both visible
	function handlePanelToggle() {
		panelVisibilityActions.toggle();
		log.debug(SCOPE, 'panel.toggle', 'Panel visibility toggled', { state: $panelVisibilityState });
	}

	// Create logger for this component
	const log = createDebugLogger('files-nav-bar');
	const SCOPE = 'ui' as const;

	onMount(() => {
		log.debug(SCOPE, 'load', 'Files NavBar loading for tab type', { tabType });
	});

	let menuPosition = $derived($clipboardMenuPosition);
	let showClipboardLeft = $derived(menuPosition.position === 'navbar-left');
	let showClipboardCenter = $derived(menuPosition.position === 'navbar-center');
	let showClipboardRight = $derived(menuPosition.position === 'navbar-right');

	// Handle bookmark navigation - dispatch to P2
	function handleBookmarkNavigate(detail: { path: string; name: string; isDir: boolean }) {
		const { path, name, isDir } = detail;
		log.debug(SCOPE, 'bookmark.navigate', 'Navigating to bookmark', { path, name, isDir });

		// Navigate via P2 state or dispatch event
		if (isDir) {
			window.dispatchEvent(
				new CustomEvent('filesup:navigate-to-folder', {
					detail: { path, name }
				})
			);
		} else {
			// Open file
			window.dispatchEvent(
				new CustomEvent('filesup:open-file', {
					detail: { path }
				})
			);
		}
	}

	// Clipboard actions - dispatch to P2
	function handleClipboardCopy() {
		window.dispatchEvent(new CustomEvent('filesup:clipboard-copy'));
	}

	function handleClipboardCut() {
		window.dispatchEvent(new CustomEvent('filesup:clipboard-cut'));
	}

	function handleClipboardPaste() {
		window.dispatchEvent(new CustomEvent('filesup:clipboard-paste'));
	}

	function handleClipboardDelete(detail: { shiftKey?: boolean } | undefined) {
		console.log('[files-nav-bar] Clipboard delete, shiftKey:', detail?.shiftKey);
		window.dispatchEvent(
			new CustomEvent('filesup:clipboard-delete', {
				detail: { shiftKey: detail?.shiftKey ?? false }
			})
		);
	}

	function handleClipboardRename() {
		window.dispatchEvent(new CustomEvent('filesup:clipboard-rename'));
	}
</script>

<nav class="files-navbar bg-base-100 border-b border-base-content/10 px-2 py-1">
	<div class="navbar-inner flex items-center h-7 gap-2 w-full">
		<!-- LEFT: Panel toggle button + clipboard toolbar -->
		<div class="flex items-center flex-shrink-0 gap-1">
			<!-- Panel visibility toggle button (VS Code style) -->
			<button
				class="btn btn-ghost btn-xs h-6 w-6 p-0 min-h-0"
				onclick={handlePanelToggle}
				title={$panelVisibilityState === 0 || $panelVisibilityState === 3
					? 'Hide Sidebar'
					: $panelVisibilityState === 1
						? 'Hide MyPC Panel'
						: 'Show MyPC Panel'}
			>
				<svg class="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
					{#if $panelVisibilityState === 0 || $panelVisibilityState === 3}
						<!-- Both visible - full sidebar icon -->
						<path
							d="M0 2a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V2zm1 0v12h3V2H1zm4 0v12h10V2H5z"
						/>
					{:else if $panelVisibilityState === 1}
						<!-- Sidebar hidden - partial sidebar icon -->
						<path
							d="M0 2a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V2zm1 0v12h14V2H1z"
							opacity="0.5"
						/>
						<path d="M1 2h3v12H1z" fill="currentColor" opacity="0.3" />
					{:else}
						<!-- Both hidden - empty layout icon -->
						<path
							d="M0 2a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V2zm1 0v12h14V2H1z"
						/>
					{/if}
				</svg>
			</button>

			{#if showClipboardLeft}
				<ClipboardMenu
					variant="navbar"
					oncopy={handleClipboardCopy}
					oncut={handleClipboardCut}
					onpaste={handleClipboardPaste}
					ondelete={handleClipboardDelete}
					onrename={handleClipboardRename}
				/>
				<div class="nav-separator ml-3"></div>
			{/if}
		</div>

		{#if showClipboardCenter}
			<!-- 🔍 SEARCH: navbar-center clipboard slot -->
			<!-- CRITICAL for next agent: true center docking must render in an absolute center slot;
				rendering inside bookmarks-wrapper makes navbar-center appear left-shifted even when
				the store/state correctly says position === 'navbar-center'. -->
			<div class="clipboard-center-slot">
				<ClipboardMenu
					variant="navbar"
					oncopy={handleClipboardCopy}
					oncut={handleClipboardCut}
					onpaste={handleClipboardPaste}
					ondelete={handleClipboardDelete}
					onrename={handleClipboardRename}
				/>
			</div>
		{/if}

		<!-- CENTER: bookmarks (normal) or compare bar (compare mode) -->
		<div class="bookmarks-wrapper flex-1 flex items-center gap-2 min-w-0 ml-2" class:has-center-clipboard={showClipboardCenter}>
			{#if compareModeActive}
				<CompareBar />
			{:else}
				<BookmarksBar {currentPath} onnavigate={handleBookmarkNavigate} />
			{/if}
		</div>

		<!-- RIGHT: action tools toggle + docked clipboard toolbar -->
		<div class="flex items-center justify-end flex-shrink-0 gap-1">
			<!-- P23 Actions panel toggle button (hidden during preview) -->
			{#if $p3Mode !== 'preview'}
			<button
				class="btn btn-ghost btn-xs h-6 w-6 p-0 min-h-0"
				class:btn-active={$p23ShouldShow}
				onclick={() => p23Actions.toggle()}
				title={$p23ShouldShow ? 'Hide Action tools' : 'Show Action tools'}
				aria-label="Toggle Action tools panel"
			>
				<svg class="w-4 h-4" viewBox="0 0 16 16" fill="currentColor">
					{#if $p23ShouldShow}
						<!-- Action tool visible: left | center | right panels -->
						<path
							d="M0 2a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V2zm1 0v12h4.5V2H1zm5.5 0v12h4V2H6.5zm5 0v12H15V2h-3.5z"
						/>
					{:else}
						<!-- Action tool hidden: left | right panels only -->
						<path
							d="M0 2a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V2zm1 0v12h6.5V2H1zm7.5 0v12H15V2H8.5z"
						/>
					{/if}
				</svg>
			</button>
			{/if}

			{#if showClipboardRight}
				<div class="nav-separator mr-3"></div>
				<ClipboardMenu
					variant="navbar"
					oncopy={handleClipboardCopy}
					oncut={handleClipboardCut}
					onpaste={handleClipboardPaste}
					ondelete={handleClipboardDelete}
					onrename={handleClipboardRename}
				/>
			{/if}
		</div>
	</div>
</nav>

<style>
	.files-navbar {
		flex-shrink: 0;
		min-height: 36px;
		overflow: visible;
		position: relative;
		z-index: 32;
	}

	.navbar-inner {
		overflow: visible;
		position: relative;
	}

	.bookmarks-wrapper {
		overflow: visible;
	}

	.bookmarks-wrapper.has-center-clipboard {
		padding-inline: 8.5rem;
	}

	.clipboard-center-slot {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 2;
		pointer-events: none;
	}

	.clipboard-center-slot :global(.clipboard-menu) {
		pointer-events: auto;
	}

	.nav-separator {
		width: 1px;
		height: 20px;
		background: oklch(var(--bc) / 0.1);
	}
</style>
