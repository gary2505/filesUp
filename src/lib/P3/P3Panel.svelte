<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/P3Panel.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  Main P3 panel wrapper - dual-mode panel that operates as either:
  - BROWSE MODE: Full file browser (identical to P2 functionality)
  - PREVIEW MODE: File preview (Monaco editor, media viewers, etc.)

TRIGGERS:
  - Mode toggle button in navbar switches between modes
  - Double-click on folder in P2 opens Full file browser (identical to P2 functionality)
  - Double-click on file in P2 opens preview (switches to preview mode)
  - "Open Preview" context menu in P2 opens preview

FEATURES:
  - Independent navigation from P2 (own history, path, selection)
  - Shared components with P2 (NavBar, ViewControls, FileList)
  - Drag & drop between P2 and P3 when in browse mode

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';
	import { llog } from '$lib/system/logging/llog';

	// P3 Stores
	import {
		p3State,
		p3Mode,
		p3CurrentPath,
		p3PreviewPath,
		p3Visible,
		p3NavigationKey,
		p3Actions,
		p3Selection,
		type P3Mode
	} from '$lib/P3/Preview/stores/p3.store';

	// Components
	import FolderTreeNavBar from './controls/FolderTreeNavBar.svelte';
	import FolderTreePanel from './FolderTreePanel.svelte';
	import P3Preview from './Preview/P3-preview.svelte';

	// Compare Module
	import P3Toolbar from './compare/P3Toolbar.svelte';
	import CompareStatusBar from './compare/CompareStatusBar.svelte';
	import { compareActive } from './compare/store';

	const log = createDebugLogger('P3Panel');
	const SCOPE = 'ui' as const;

	// ═══════════════════════════════════════════════════════════════════════════
	// PROPS
	// ═══════════════════════════════════════════════════════════════════════════

	/** Initial folder path for browse mode */
	/** File path to preview (from P2 double-click) */
	let { initialPath = '', previewFile = null }: { initialPath?: string; previewFile?: string | null } = $props();

	// ═══════════════════════════════════════════════════════════════════════════
	// STATE
	// ═══════════════════════════════════════════════════════════════════════════

	let panelRoot: HTMLDivElement | null = $state(null);

	// Compare state
	// $compareActive is now a direct store subscription

	// ═══════════════════════════════════════════════════════════════════════════
	// REACTIVE
	// ═══════════════════════════════════════════════════════════════════════════

	// When previewFile prop changes, open preview
	$effect(() => {
		if (previewFile) {
			log.info(SCOPE, 'previewFile', 'Opening preview from prop', { previewFile });
			p3Actions.openPreview(previewFile, 'P3');
		}
	});

	// React to initialPath changes (from Tab1Layout prop updates)
	$effect(() => {
		if (initialPath && initialPath !== $p3CurrentPath) {
			log.info(SCOPE, 'initialPath', 'Navigate to path from prop change', {
				initialPath,
				currentPath: $p3CurrentPath
			});
			p3Actions.navigateTo(initialPath);
		}
	});

	// ═══════════════════════════════════════════════════════════════════════════
	// HANDLERS
	// ═══════════════════════════════════════════════════════════════════════════

	function handleModeToggle() {
		p3Actions.toggleMode();
	}

	function handleNavigate(path: string) {
		p3Actions.navigateTo(path);
	}

	function handlePreviewOpen(path: string) {
		p3Actions.openPreview(path, 'P3');
	}

	// ═══════════════════════════════════════════════════════════════════════════
	// LIFECYCLE
	// ═══════════════════════════════════════════════════════════════════════════

	onMount(() => {
		log.info(SCOPE, 'mount', 'P3Panel mounted', { mode: $p3Mode });
	});

	onDestroy(() => {
		log.debug(SCOPE, 'destroy', 'P3Panel destroyed');
	});

	// DEBUG: Track mode changes
	$effect(() => {
		console.log('[P3Panel] 🎯 Mode changed:', {
			mode: $p3Mode,
			previewPath: $p3PreviewPath,
			visible: $p3Visible
		});
	});

	$effect(() => {
		//llog('P3-Panel', 'MODE_CHANGE', String($p3PreviewPath || 'no-preview-path'), `mode=${$p3Mode} visible=${$p3Visible}`);
	});

	$effect(() => {
		if ($p3Mode === 'preview') {
		}
	});
</script>

<!-- ═══════════════════════════════════════════════════════════════════════════ -->
<!-- TEMPLATE -->
<!-- ═══════════════════════════════════════════════════════════════════════════ -->

{#if $p3Visible}
	<div
		bind:this={panelRoot}
		class="p3-panel h-full w-full bg-base-100 border-l border-base-300 flex flex-col"
		data-panel="P3"
		data-mode={$p3Mode}
		data-compare={$compareActive ? 'active' : 'inactive'}
	>
		<!-- Main content area with optional toolbar -->
		<div class="flex-1 flex min-h-0">
			<!-- Compare Toolbar (left side, only in browse mode) -->
			{#if $p3Mode === 'browse'}
				<P3Toolbar />
			{/if}

			<!-- Main panel content -->
			<div class="flex-1 min-w-0 h-full">
				{#if $p3Mode === 'browse'}
					<!-- Browse Mode: Full file browser like P2 -->
					{#key $p3NavigationKey}
						<FolderTreePanel
							panelId="P3"
							folderPath={$p3CurrentPath ?? ''}
							navigationKey={$p3NavigationKey}
						onnavigate={handleNavigate}
						onpreview={handlePreviewOpen}
						/>
					{/key}
				{:else}
					<!-- Preview Mode: File preview -->
					<P3Preview path={$p3PreviewPath} />
				{/if}
			</div>
		</div>

		<!-- Compare Status Bar (bottom, only when compare active) -->
		<CompareStatusBar />
	</div>
{/if}

<!-- ═══════════════════════════════════════════════════════════════════════════ -->
<!-- STYLES -->
<!-- ═══════════════════════════════════════════════════════════════════════════ -->

<style>
	.p3-panel {
		min-width: 200px;
		position: relative;
	}
</style>
