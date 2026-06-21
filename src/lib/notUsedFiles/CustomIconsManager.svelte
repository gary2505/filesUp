<!-- CustomIconsManager.svelte - Custom icons management component -->
<!-- Integrated into settings modal for managing user-defined icons -->

<script lang="ts">
	import { onMount, createEventDispatcher } from 'svelte';
	import { userIconManager, type UserIconConfig } from '$lib/services/IconService/userIcons';
	import { iconService } from '$lib/services/IconService';
	import IconForFile from '$lib/components/Icon-for-file.svelte';
	import IconForFileSVG from '$lib/components/Icon-for-file-SVG.svelte';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	const dispatch = createEventDispatcher<{
		close: void;
		save: { config: UserIconConfig };
	}>();

	let config: UserIconConfig | null = $state(null);
	let loading = $state(true);
	let error = $state('');
	let saveStatus: 'idle' | 'saving' | 'success' | 'error' = $state('idle');

	// Form state
	let newExtension = $state('');
	let newFolderName = '';
	let newMimeType = '';
	let newIconPath = $state('');
	let selectedIconFile: File | null = null;

	// UI state
	let activeTab: 'extensions' | 'folders' | 'mime' = $state('extensions');
	let showAddForm = $state(false);

	onMount(async () => {
		await loadConfig();
	});

	async function loadConfig() {
		loading = true;
		error = '';
		try {
			config = await userIconManager.getAllCustomIcons();
		} catch (err) {
			error = 'Failed to load custom icons configuration';
			console.error('Failed to load custom icons:', err);
		} finally {
			loading = false;
		}
	}

	async function handleSave() {
		if (!config) return;

		saveStatus = 'saving';
		try {
			await userIconManager.saveConfig(config);
			await iconService.clearCache(); // Clear icon cache to refresh
			saveStatus = 'success';
			dispatch('save', { config });

			// Reset success status after 2 seconds
			setTimeout(() => {
				saveStatus = 'idle';
			}, 2000);
		} catch (err) {
			saveStatus = 'error';
			error = 'Failed to save custom icons configuration';
			console.error('Failed to save custom icons:', err);
		}
	}

	async function handleFileSelect(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];

		if (file) {
			// Convert file to data URL for preview
			const reader = new FileReader();
			reader.onload = (e) => {
				newIconPath = e.target?.result as string;
			};
			reader.readAsDataURL(file);
			selectedIconFile = file;
		}
	}

	async function addCustomIcon() {
		if (!config || !newIconPath) return;

		try {
			if (activeTab === 'extensions' && newExtension) {
				await userIconManager.addCustomIcon(newExtension, newIconPath);
			} else if (activeTab === 'folders' && newFolderName) {
				await userIconManager.addCustomFolderIcon(newFolderName, newIconPath);
			} else if (activeTab === 'mime' && newMimeType) {
				await userIconManager.addCustomMimeIcon(newMimeType, newIconPath);
			}

			// Reload config
			await loadConfig();

			// Reset form
			newExtension = '';
			newFolderName = '';
			newMimeType = '';
			newIconPath = '';
			selectedIconFile = null;
			showAddForm = false;
		} catch (err) {
			error = 'Failed to add custom icon';
			console.error('Failed to add custom icon:', err);
		}
	}

	async function removeCustomIcon(type: 'extensions' | 'folders' | 'mime', key: string) {
		if (!config) return;

		try {
			if (type === 'extensions') {
				await userIconManager.removeCustomIcon(key);
			} else if (type === 'folders') {
				await userIconManager.removeCustomFolderIcon(key);
			} else if (type === 'mime') {
				await userIconManager.removeCustomMimeIcon(key);
			}

			// Reload config
			await loadConfig();
		} catch (err) {
			error = 'Failed to remove custom icon';
			console.error('Failed to remove custom icon:', err);
		}
	}

	async function exportConfig() {
		if (!config) return;

		try {
			const configJson = await userIconManager.exportConfig();
			const blob = new Blob([configJson], { type: 'application/json' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = 'filesup-custom-icons.json';
			a.click();
			URL.revokeObjectURL(url);
		} catch (err) {
			error = 'Failed to export configuration';
			console.error('Failed to export config:', err);
		}
	}

	async function importConfig(event: Event) {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];

		if (file) {
			try {
				const text = await file.text();
				await userIconManager.importConfig(text);
				await loadConfig();
				await iconService.clearCache(); // Clear icon cache to refresh
			} catch (err) {
				error = 'Failed to import configuration';
				console.error('Failed to import config:', err);
			}
		}
	}

	function closeModal() {
		open = false;
		dispatch('close');
	}
</script>

{#if open}
	<div class="modal modal-open">
		<div class="modal-box w-11/12 max-w-4xl">
			<div class="flex justify-between items-center mb-4">
				<h3 class="text-lg font-bold">Custom Icons Management</h3>
				<button class="btn btn-sm btn-circle btn-ghost" onclick={closeModal}>✕</button>
			</div>

			{#if error}
				<div class="alert alert-error mb-4">
					<span>{error}</span>
				</div>
			{/if}

			{#if loading}
				<div class="flex justify-center items-center py-8">
					<span class="loading loading-spinner loading-lg"></span>
				</div>
			{:else if config}
				<!-- Tabs -->
				<div class="tabs tabs-boxed mb-4">
					<button
						class="tab"
						class:tab-active={activeTab === 'extensions'}
						onclick={() => (activeTab = 'extensions')}
					>
						File Extensions
					</button>
					<button
						class="tab"
						class:tab-active={activeTab === 'folders'}
						onclick={() => (activeTab = 'folders')}
					>
						Folders
					</button>
					<button
						class="tab"
						class:tab-active={activeTab === 'mime'}
						onclick={() => (activeTab = 'mime')}
					>
						MIME Types
					</button>
				</div>

				<!-- Add New Icon Form -->
				{#if showAddForm}
					<div class="card bg-base-200 p-4 mb-4">
						<h4 class="font-semibold mb-2">Add New Custom Icon</h4>

						<div class="form-control mb-2">
							<label class="label" for="custom-icon-input">
								<span class="label-text">
									{#if activeTab === 'extensions'}
										File Extension (e.g., "pdf", "jpg")
									{:else if activeTab === 'folders'}
										Folder Name (e.g., "Documents", "Downloads")
									{:else}
										MIME Type (e.g., "image/*", "text/plain")
									{/if}
								</span>
							</label>
							<input
								id="custom-icon-input"
								type="text"
								class="input input-bordered input-sm"
								bind:value={newExtension}
								placeholder="pdf"
							/>
						</div>

						<div class="form-control mb-2">
							<label class="label" for="custom-icon-file">
								<span class="label-text">Icon File (PNG, SVG, ICO)</span>
							</label>
							<input
								id="custom-icon-file"
								type="file"
								class="file-input file-input-bordered file-input-sm w-full"
								accept="image/png,image/svg+xml,image/x-icon"
								onchange={handleFileSelect}
							/>
						</div>

						{#if newIconPath}
							<div class="mb-2">
								<span class="text-sm">Preview:</span>
								<img src={newIconPath} alt="Icon preview" class="w-8 h-8 ml-2 inline-block" />
							</div>
						{/if}

						<div class="flex gap-2">
							<button
								class="btn btn-primary btn-sm"
								onclick={addCustomIcon}
								disabled={!newIconPath}
							>
								Add Icon
							</button>
							<button class="btn btn-ghost btn-sm" onclick={() => (showAddForm = false)}>
								Cancel
							</button>
						</div>
					</div>
				{/if}

				<!-- Current Icons List -->
				<div class="space-y-2">
					{#if activeTab === 'extensions'}
						{#each Object.entries(config.extensions) as [ext, iconPath]}
							<div class="flex items-center justify-between p-2 bg-base-100 rounded">
								<div class="flex items-center gap-3">
									<img src={iconPath} alt="Icon" class="w-6 h-6" />
									<span class="font-mono text-sm">.{ext}</span>
								</div>
								<button
									class="btn btn-error btn-xs"
									onclick={() => removeCustomIcon('extensions', ext)}
								>
									Remove
								</button>
							</div>
						{/each}
					{:else if activeTab === 'folders'}
						{#each Object.entries(config.folders) as [folderName, iconPath]}
							<div class="flex items-center justify-between p-2 bg-base-100 rounded">
								<div class="flex items-center gap-3">
									<img src={iconPath} alt="Icon" class="w-6 h-6" />
									<span class="text-sm">{folderName}</span>
								</div>
								<button
									class="btn btn-error btn-xs"
									onclick={() => removeCustomIcon('folders', folderName)}
								>
									Remove
								</button>
							</div>
						{/each}
					{:else if activeTab === 'mime'}
						{#each Object.entries(config.mimeTypes) as [mimeType, iconPath]}
							<div class="flex items-center justify-between p-2 bg-base-100 rounded">
								<div class="flex items-center gap-3">
									<img src={iconPath} alt="Icon" class="w-6 h-6" />
									<span class="text-sm font-mono">{mimeType}</span>
								</div>
								<button
									class="btn btn-error btn-xs"
									onclick={() => removeCustomIcon('mime', mimeType)}
								>
									Remove
								</button>
							</div>
						{/each}
					{/if}
				</div>

				<!-- Actions -->
				<div class="flex justify-between items-center mt-6">
					<div class="flex gap-2">
						<button class="btn btn-primary btn-sm" onclick={() => (showAddForm = true)}>
							Add New Icon
						</button>
						<button class="btn btn-outline btn-sm" onclick={exportConfig}> Export Config </button>
						<label class="btn btn-outline btn-sm">
							Import Config
							<input type="file" class="hidden" accept=".json" onchange={importConfig} />
						</label>
					</div>

					<div class="flex gap-2">
						<button class="btn btn-ghost btn-sm" onclick={closeModal}> Close </button>
						<button
							class="btn btn-primary btn-sm"
							onclick={handleSave}
							disabled={saveStatus === 'saving'}
						>
							{#if saveStatus === 'saving'}
								<span class="loading loading-spinner loading-xs"></span>
								Saving...
							{:else if saveStatus === 'success'}
								✓ Saved
							{:else if saveStatus === 'error'}
								✗ Error
							{:else}
								Save Changes
							{/if}
						</button>
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}
