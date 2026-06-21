<script lang="ts">
	import { activeTab } from '$lib/features/tabs/active-tab-store';

	// Get the current tab's layout type
	let layoutType = $derived($activeTab?.layoutType);

	$effect(() => {
		console.log('[Viewer] Active tab layout type:', layoutType);
	});
</script>

<div id="Viewer-content" class="h-full w-full overflow-hidden">
	{#if layoutType === 'explorer'}
		<!-- Explorer Tab - Clean content area -->
		<div class="flex flex-col h-full p-4">
			<div class="flex-1 bg-base-100 rounded overflow-auto">
				<!-- Clean empty content area for main file viewing -->
				<div class="h-full flex items-center justify-center text-base-content/50">
					<div class="text-center">
						<div class="text-4xl mb-4">�</div>
						<p>Main content area</p>
					</div>
				</div>
			</div>
		</div>
	{:else if layoutType === 'transfer'}
		<!-- Commander Tab content -->
		<div class="flex-1 bg-base-100 p-4 overflow-auto">
			<div class="flex-1 bg-base-200 rounded p-4">
				<p class="text-base-content/70">File transfer interface goes here...</p>
			</div>
		</div>
	{:else if layoutType === 'fileDiff'}
		<!-- Diff Tab content -->
		<div class="flex-1 bg-base-100 p-4 overflow-auto">
			<div class="flex-1 bg-base-200 rounded p-4">
				<p class="text-base-content/70">File diff viewer goes here...</p>
			</div>
		</div>
	{:else if layoutType === 'clear'}
		<!-- Cleaner Tab content -->
		<div class="flex-1 bg-base-100 p-4 overflow-auto">
			<div class="flex-1 bg-base-200 rounded p-4">
				<p class="text-base-content/70">System cleaning tools go here...</p>
			</div>
		</div>
	{:else if layoutType === 'logging'}
		<!-- Logging Tab content -->
		<div class="flex-1 bg-base-100 p-4 overflow-auto">
			<div class="flex-1 bg-base-200 rounded p-4">
				<p class="text-base-content/70">System logs and monitoring goes here...</p>
			</div>
		</div>
	{:else}
		<!-- Default/fallback content -->
		<div class="flex items-center justify-center h-full bg-base-200">
			<div class="text-center">
				<h2 class="text-2xl font-bold mb-4">Welcome to FilesUP</h2>
				<p class="text-base-content/70">Select a tab to begin working with files</p>
				<!-- Keep slot for demo content from parent -->
				<!-- svelte-ignore slot_element_deprecated -->
				<slot />
			</div>
		</div>
	{/if}
</div>
