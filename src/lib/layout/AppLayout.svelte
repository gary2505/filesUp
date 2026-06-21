<!--
====================================================================
FILE: src/lib/layout/AppLayout.svelte
LINES: ~250
USED BY: src/lib/app/App.svelte
PURPOSE: Main application layout component that orchestrates tabs, panels, status bar, and global modals for the filesUp desktop app.
TRIGGER: Imported and mounted in src/lib/app/App.svelte as the root layout component.
EVENT FLOW: UI interactions → tab switches → layout updates → panel renders → clipboard events dispatched globally
FUNCTIONS: handleClipboardCopy, handleClipboardCut, handleClipboardPaste, handleClipboardDelete
CRITICAL:
- Maintain global event dispatching for clipboard operations without breaking panel isolation
- Ensure tab layout switching preserves panel state and doesn't cause re-renders
- Keep status bar and modals properly positioned relative to panels
====================================================================
-->
<script lang="ts">
	import TabBar from '$lib/features/tabs/tab-bar.svelte';
	import { activeTab } from '$lib/features/tabs/active-tab-store';
	import StatusBar from '$lib/features/statusbar/status-bar.svelte';
	import ClipboardMenu from '$lib/features/clipboard/clipboard-tools.svelte';
	import { clipboardMenuPosition } from '$lib/features/clipboard/menu-position-store';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	// Import all tab layouts
	import Tab1Layout from '$lib/layout/tabs/Tab1Layout.svelte';
	import Tab2Layout from '$lib/layout/tabs/Tab2Layout.svelte';
	import Tab3Layout from '$lib/layout/tabs/Tab3Layout.svelte';
	import DbHubLayout from '$lib/layout/tabs/DbHubLayout.svelte';
	import ServicesTabLayout from '$lib/layout/tabs/ServicesTabLayout.svelte';

	// Global modals and components
	import ExceptionLog from '$lib/system/logging/exception-log.svelte';

	// MDI Document System Components
	import StatusBarShelf from '$lib/features/statusbar/status-bar-shelf.svelte';
	import QuickLook from '$lib/components/viewers/QuickLook.svelte';

	// Create logger for this component
	const log = createDebugLogger('AppLayout');
	const SCOPE = 'app' as const;

	log.debug(SCOPE, 'init', 'AppLayout loading');

	// Get the current tab's layout type
	let layoutType = $derived($activeTab?.layoutType);

	// Clipboard menu position
	let menuPosition = $derived($clipboardMenuPosition);
	let isFloating = $derived(menuPosition.position === 'floating');
	let showStatusbarLeft = $derived(menuPosition.position === 'statusbar-left');
	let showStatusbarRight = $derived(menuPosition.position === 'statusbar-right');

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

	function handleClipboardDelete(detail: { shiftKey?: boolean } | void) {
		const d = detail as { shiftKey?: boolean } | undefined;
		console.log('[AppLayout] Clipboard delete, detail:', d, 'shiftKey:', d?.shiftKey);
		window.dispatchEvent(
			new CustomEvent('filesup:clipboard-delete', {
				detail: { shiftKey: d?.shiftKey ?? false }
			})
		);
	}

	function handleClipboardRename() {
		window.dispatchEvent(new CustomEvent('filesup:clipboard-rename'));
	}

	// Map layout types to components
	const layoutComponents = {
		explorer: Tab1Layout, // Files Tab 1 (Explorer)
		transfer: Tab2Layout, // Files Tab 2 (Commander/Transfer)
		fileDiff: Tab3Layout, // Files Tab 3 (Diff) — legacy
		dbhub: DbHubLayout,   // DB Hub
		services: ServicesTabLayout, // Services Tab
		clear: ServicesTabLayout // Map 'clear' to services for backward compatibility
	} as const;

	let currentLayoutComponent = $derived(
		(layoutType && layoutComponents[layoutType as keyof typeof layoutComponents]) || Tab1Layout
	);

	// 🔍 SEARCH: "dbhub lazy-mount keep-alive" — mount DbHubLayout once, then hide via CSS on tab switch
	// CRITICAL for next agent: {#if} destroys DbHubLayout on every tab switch, which calls loadConnections()
	// inside DbHubShell.onMount → resets all statuses to disconnected → forces 15s MSSQL reconnect.
	// Fix: track first activation and keep the component mounted permanently via display:none.
	let dbhubEverActivated = $state(false);
	$effect(() => {
		if (layoutType === 'dbhub') dbhubEverActivated = true;
	});
</script>

<div class="app-shell h-screen flex flex-col bg-base-100">
	<!-- Top Tab Bar -->
	<div class="tab-bar-container">
		<TabBar />
	</div>

	<!-- Active Tab Layout - Use {#if} instead of svelte:component for Svelte 5 compatibility -->
	<div class="tab-content-container flex-1 overflow-hidden">
		<!-- DB1Hub: lazy-mount on first visit, then keep alive with CSS hide/show to preserve connection state -->
		{#if dbhubEverActivated}
			<div class="h-full{layoutType !== 'dbhub' ? ' hidden' : ''}"><DbHubLayout /></div>
		{/if}
		<!-- Other tabs conditionally mounted (no long-lived backend sessions to preserve) -->
		{#if layoutType !== 'dbhub'}
			{#if layoutType === 'explorer' || !layoutType}
				<Tab1Layout />
			{:else if layoutType === 'transfer'}
				<Tab2Layout />
			{:else if layoutType === 'fileDiff'}
				<Tab3Layout />
			{:else if layoutType === 'services' || layoutType === 'clear'}
				<ServicesTabLayout />
			{:else}
				<Tab1Layout />
			{/if}
		{/if}
	</div>

	<!-- Global StatusBar with optional clipboard menu -->
	<div class="status-bar-container">
		<div class="status-bar-wrapper">
			<!-- Clipboard menu on statusbar left -->
			{#if showStatusbarLeft}
				<div class="statusbar-clipboard-slot left">
					<ClipboardMenu
						variant="statusbar"
						oncopy={handleClipboardCopy}
						oncut={handleClipboardCut}
						onpaste={handleClipboardPaste}
						ondelete={handleClipboardDelete}
						onrename={handleClipboardRename}
					/>
				</div>
			{/if}

			<div class="status-bar-flex-fill">
				<StatusBar />
			</div>

			<!-- Clipboard menu on statusbar right -->
			{#if showStatusbarRight}
				<div class="statusbar-clipboard-slot right">
					<ClipboardMenu
						variant="statusbar"
						oncopy={handleClipboardCopy}
						oncut={handleClipboardCut}
						onpaste={handleClipboardPaste}
						ondelete={handleClipboardDelete}
						onrename={handleClipboardRename}
					/>
				</div>
			{/if}
		</div>
	</div>

	<!-- Floating Clipboard Menu -->
	{#if isFloating}
		<ClipboardMenu
			variant="floating"
			oncopy={handleClipboardCopy}
			oncut={handleClipboardCut}
			onpaste={handleClipboardPaste}
			ondelete={handleClipboardDelete}
			onrename={handleClipboardRename}
		/>
	{/if}

	<!-- MDI Document Shelf -->
	<StatusBarShelf />

	<!-- Global Modals -->
	<ExceptionLog />

	<!-- MDI Quick Look Overlay -->
	<QuickLook />
</div>

<style>
	.app-shell {
		font-family:
			'Inter',
			-apple-system,
			BlinkMacSystemFont,
			'Segoe UI',
			Roboto,
			sans-serif;
	}

	.tab-content-container {
		min-height: 0;
	}

	.status-bar-container {
		flex-shrink: 0;
		border-top: 1px solid oklch(var(--bc) / 0.1);
	}

	.status-bar-wrapper {
		display: flex;
		align-items: stretch;
		width: 100%;
	}

	.status-bar-flex-fill {
		flex: 1;
		display: flex;
		align-items: stretch;
	}

	.statusbar-clipboard-slot {
		display: flex;
		align-items: center;
		padding: 0 4px;
		background: oklch(var(--b2));
	}

	.statusbar-clipboard-slot.left {
		border-right: 1px solid oklch(var(--bc) / 0.1);
	}

	.statusbar-clipboard-slot.right {
		border-left: 1px solid oklch(var(--bc) / 0.1);
	}
</style>
