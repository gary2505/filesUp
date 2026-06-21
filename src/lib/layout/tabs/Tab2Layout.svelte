<script lang="ts">
	import FilesNavBar from '$lib/features/navbars/files-nav-bar.svelte';
	import SideBar from '$lib/features/sidepanel/side-panel.svelte';
	import FolderTreePanel from '$lib/P2/FolderTreePanel.svelte';
	import FileViewPanel from '$lib/features/panels/FileViewPanel.svelte';
	import ToolBar from '$lib/features/toolsbar/tool-bar.svelte';
	import Resizer from '$lib/features/resizer/resizer.svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	// Create logger for this component
	const log = createDebugLogger('Tab2Layout');
	const SCOPE = 'ui' as const;

	log.debug(SCOPE, 'init', 'Files Tab 2 (Commander/Transfer) layout loading');
</script>

<div class="tab2-layout h-full flex flex-col">
	<!-- NavBar for this tab -->
	<div class="navbar-container">
		<FilesNavBar tabType="transfer" />
	</div>

	<!-- Main content with resizable panels -->
	<div class="main-container flex-1 flex overflow-hidden">
		<!-- Left Sidebar -->
		<div class="sidebar-container">
			<SideBar />
		</div>

		<Resizer direction="vertical" />

		<!-- Left Pane (Commander style) -->
		<div class="left-pane flex-1">
			<FileViewPanel viewType="commander-left" />
		</div>

		<Resizer direction="vertical" />

		<!-- Right Pane (Commander style) -->
		<div class="right-pane flex-1">
			<FileViewPanel viewType="commander-right" />
		</div>

		<Resizer direction="vertical" />

		<!-- Right ToolBar -->
		<div class="toolbar-container">
			<ToolBar tabType="transfer" />
		</div>
	</div>
</div>

<style>
	.sidebar-container {
		width: 60px;
		min-width: 50px;
		max-width: 120px;
	}

	.toolbar-container {
		width: 60px;
		min-width: 50px;
		max-width: 120px;
	}
</style>
