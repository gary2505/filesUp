<script lang="ts">
	import FilesNavBar from '$lib/features/navbars/files-nav-bar.svelte';
	import SideBar from '$lib/features/sidepanel/side-panel.svelte';
	import FileViewPanel from '$lib/features/panels/FileViewPanel.svelte';
	import ToolBar from '$lib/features/toolsbar/tool-bar.svelte';
	import Resizer from '$lib/features/resizer/resizer.svelte';
	import { createDebugLogger } from '$lib/system/logging/unified-logger';

	// Create logger for this component
	const log = createDebugLogger('Tab3Layout');
	const SCOPE = 'ui' as const;

	log.debug(SCOPE, 'init', 'Files Tab 3 (Diff) layout loading');
</script>

<div class="tab3-layout h-full flex flex-col">
	<!-- NavBar for this tab -->
	<div class="navbar-container">
		<FilesNavBar tabType="fileDiff" />
	</div>

	<!-- Main content with resizable panels -->
	<div class="main-container flex-1 flex overflow-hidden">
		<!-- Left Sidebar -->
		<div class="sidebar-container">
			<SideBar />
		</div>

		<Resizer direction="vertical" />

		<!-- File Selection Panel -->
		<div class="file-selection-container flex-initial">
			<div class="h-full p-4 bg-base-200">
				<h3 class="text-lg font-semibold mb-4">File Comparison</h3>
				<div class="space-y-4">
					<div>
						<label class="label" for="file1-input">File 1:</label>
						<input
							id="file1-input"
							type="text"
							class="input input-sm w-full"
							placeholder="Select first file..."
						/>
					</div>
					<div>
						<label class="label" for="file2-input">File 2:</label>
						<input
							id="file2-input"
							type="text"
							class="input input-sm w-full"
							placeholder="Select second file..."
						/>
					</div>
					<button class="btn btn-primary btn-sm">Compare</button>
				</div>
			</div>
		</div>

		<Resizer direction="vertical" />

		<!-- Diff View Panel -->
		<div class="diff-view-container flex-1">
			<FileViewPanel viewType="diff" />
		</div>

		<Resizer direction="vertical" />

		<!-- Right ToolBar -->
		<div class="toolbar-container">
			<ToolBar tabType="fileDiff" />
		</div>
	</div>
</div>

<style>
	.sidebar-container {
		width: 60px;
		min-width: 50px;
		max-width: 120px;
	}

	.file-selection-container {
		width: 250px;
		min-width: 200px;
		max-width: 350px;
	}

	.toolbar-container {
		width: 60px;
		min-width: 50px;
		max-width: 120px;
	}
</style>
