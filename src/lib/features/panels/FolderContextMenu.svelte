<script lang="ts">
		import { invoke } from '@tauri-apps/api/core';
	import { ConfirmDeleteModal } from '$lib/components';
	import { get } from 'svelte/store';
	import { appSettings } from '$lib/features/settings/settings-store';
	import { validateName } from '$lib/services/file-ops.service';
	import { removeClipboardItem } from '$lib/features/clipboard/clipboard.store';
	import { statusBarActions } from '$lib/features/statusbar/statusbar.store';

	interface FileItem {
		name: string;
		path: string;
		is_directory: boolean;
		size?: number;
	}

	interface DriveInfo {
		name: string;
		path: string;
		drive_type: string;
	}

	interface FileOperationResult {
		success: boolean;
		message: string;
		path?: string;
	}

	type SelectedItem = FileItem | DriveInfo | null;

	// Props
	let { visible = $bindable(false), selectedItem = null, x = 0, y = 0, onshowNotification, oncreateFolder, onrefresh }: {
		visible: boolean; selectedItem: SelectedItem; x: number; y: number;
		onshowNotification?: (detail: { type: string; message: string }) => void;
		oncreateFolder?: (detail: { parentPath: string; proposedName: string; type: string }) => void;
		onrefresh?: () => void;
	} = $props();

	let showRenameDialog = $state(false);
	let showCreateDialog = $state(false);
	let showDeleteModal = $state(false);
	let newName = $state('');
	let createType = $state<'folder' | 'file'>('folder');

	// Close context menu
	function closeMenu(): void {
		visible = false;
		showRenameDialog = false;
		showCreateDialog = false;
		newName = '';
	}

	// Handle click outside
	function handleClickOutside(event: MouseEvent): void {
		const target = event.target as Element | null;
		if (visible && target && !target.closest('.context-menu') && !target.closest('.modal')) {
			closeMenu();
		}
	}

	// File operations
	async function createNew(type: 'folder' | 'file'): Promise<void> {
		createType = type;
		showCreateDialog = true;
	}

	let showExistsDialog = $state(false);
	let showInvalidNameDialog = $state(false);
	let invalidNameMessage = $state('');

	async function confirmCreate(): Promise<void> {
		const trimmed = newName.trim();
		if (!trimmed) return;

		const kind = createType === 'file' ? 'file' : 'folder';
		const validation = validateName(trimmed, kind);

		if (!validation.ok) {
			const firstError = validation.issues.find((issue) => issue.severity === 'error');
			invalidNameMessage = firstError?.message ?? 'Invalid name.';
			showInvalidNameDialog = true;
			return;
		}

		const basePath = selectedItem ? selectedItem.path : '';
		oncreateFolder?.({
			parentPath: basePath,
			proposedName: validation.normalized,
			type: createType
		});
		closeMenu();
	}

	async function renameItem(): Promise<void> {
		if (!selectedItem) return;
		newName = selectedItem.name;
		showRenameDialog = true;
	}

	async function confirmRename(): Promise<void> {
		if (!selectedItem) return;
		const trimmed = newName.trim();
		if (!trimmed) return;

		const isDirectory = 'is_directory' in selectedItem ? selectedItem.is_directory : false;
		const kind = isDirectory ? 'folder' : 'file';
		const validation = validateName(trimmed, kind);

		if (!validation.ok) {
			const firstError = validation.issues.find((issue) => issue.severity === 'error');
			invalidNameMessage = firstError?.message ?? 'Invalid name.';
			showInvalidNameDialog = true;
			return;
		}

		try {
			const parentPath = selectedItem.path.substring(0, selectedItem.path.lastIndexOf('\\'));
			const normalizedName = validation.normalized;
			const newPath = parentPath ? `${parentPath}\\${normalizedName}` : normalizedName;
			const result = await invoke<FileOperationResult>('rename_item', {
				old_path: selectedItem.path,
				new_path: newPath
			});
			console.log('[FolderContextMenu] Item renamed:', result);
			onrefresh?.();
			onshowNotification?.({
				type: 'success',
				message: result.message || `Renamed successfully`
			});
		} catch (error: unknown) {
			console.error('[FolderContextMenu] Rename error:', error);
			onshowNotification?.({
				type: 'error',
				message: `Failed to rename: ${error}`
			});
		} finally {
			closeMenu();
		}
	}

	async function deleteItem(): Promise<void> {
		if (!selectedItem) return;

		// Check if user wants confirmation dialog
		const settings = get(appSettings);
		const confirmDelete = settings.confirmDeleteFiles ?? true; // Default to true for safety

		if (confirmDelete) {
			// Show the modern ConfirmDeleteModal
			showDeleteModal = true;
		} else {
			// Skip confirmation, delete directly
			await performDelete();
		}
	}

	async function performDelete(): Promise<void> {
		if (!selectedItem) return;

		const deletedPath = selectedItem.path;

		// 🔥 Remove from clipboard IMMEDIATELY when user clicks delete (before backend call)
		await removeClipboardItem(deletedPath);

		try {
			const result = await invoke<FileOperationResult>('delete_item', {
				path: deletedPath
			});
			console.log('[FolderContextMenu] Item deleted:', result);

			onrefresh?.();
			onshowNotification?.({
				type: 'success',
				message: result.message || `Deleted successfully`
			});
		} catch (error: unknown) {
			console.error('[FolderContextMenu] Delete error:', error);
			onshowNotification?.({
				type: 'error',
				message: `Failed to delete: ${error}`
			});
		} finally {
			closeMenu();
			showDeleteModal = false;
		}
	}

	function handleCancelDelete(): void {
		showDeleteModal = false;
		closeMenu();
	}

	async function copyPath(): Promise<void> {
		if (selectedItem) {
			try {
				await navigator.clipboard.writeText(selectedItem.path);
				statusBarActions.setMessage('Path copied to clipboard', 'success', 3000);
			} catch (error: unknown) {
				console.error('[FolderContextMenu] Copy path error:', error);
			}
		}
		closeMenu();
	}
</script>

<div class="divider my-1 border-t border-base-300"></div>

<!-- Item Operations -->
<div class="menu-section">
	<button
		class="menu-item w-full px-3 py-2 text-left hover:bg-base-200 flex items-center gap-2"
		onclick={renameItem}
	>
		<svg class="w-4 h-4 text-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				stroke-width="2"
				d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
			/>
		</svg>
		Rename
	</button>
	<button
		class="menu-item w-full px-3 py-2 text-left hover:bg-base-200 flex items-center gap-2"
		onclick={copyPath}
	>
		<svg class="w-4 h-4 text-info" fill="none" viewBox="0 0 24 24" stroke="currentColor">
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				stroke-width="2"
				d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
			/>
		</svg>
		Copy Path
	</button>
	<button
		class="menu-item w-full px-3 py-2 text-left hover:bg-base-200 text-error flex items-center gap-2"
		onclick={deleteItem}
	>
		<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
			<path
				stroke-linecap="round"
				stroke-linejoin="round"
				stroke-width="2"
				d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
			/>
		</svg>
		Delete
	</button>
</div>

<!-- Create Dialog -->
{#if showCreateDialog}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="font-bold text-lg">Create New {createType === 'folder' ? 'Folder' : 'File'}</h3>
			<div class="py-4">
				<label class="label" for="create-name-input">
					<span class="label-text">Name:</span>
				</label>
				<input
					id="create-name-input"
					type="text"
					placeholder="Enter name"
					class="input input-bordered w-full"
					bind:value={newName}
					onkeydown={(e) => e.key === 'Enter' && confirmCreate()}
				/>
			</div>
			<div class="modal-action">
				<button class="btn btn-ghost" onclick={closeMenu}>Cancel</button>
				<button class="btn btn-primary" onclick={confirmCreate} disabled={!newName.trim()}>
					Create
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Invalid Name Dialog -->
{#if showInvalidNameDialog}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="font-bold text-lg text-error">Invalid folder name</h3>
			<div class="py-4">
				<p class="text-base-content">{invalidNameMessage}</p>
			</div>
			<div class="modal-action">
				<button
					class="btn btn-primary"
					onclick={() => {
						showInvalidNameDialog = false;
						showCreateDialog = true;
					}}
				>
					OK
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Exists Dialog -->
{#if showExistsDialog}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="font-bold text-lg text-error">A folder with that name already exists.</h3>
			<div class="py-4">
				<p class="text-base-content">Please choose a different name.</p>
			</div>
			<div class="modal-action">
				<button
					class="btn btn-primary"
					onclick={() => {
						showExistsDialog = false;
						showCreateDialog = true;
					}}
				>
					OK
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Rename Dialog -->
{#if showRenameDialog}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="font-bold text-lg">Rename Item</h3>

			<div class="py-4">
				<label class="label" for="rename-name-input">
					<span class="label-text">New name:</span>
				</label>
				<input
					id="rename-name-input"
					type="text"
					class="input input-bordered w-full"
					bind:value={newName}
					onkeydown={(e) => e.key === 'Enter' && confirmRename()}
				/>
			</div>

			<div class="modal-action">
				<button class="btn btn-ghost" onclick={closeMenu}>Cancel</button>
				<button class="btn btn-primary" onclick={confirmRename} disabled={!newName.trim()}>
					Rename
				</button>
			</div>
		</div>
	</div>
{/if}

{#if visible}
	<div
		class="context-menu fixed bg-base-100 border border-base-300 rounded-lg shadow-lg py-1 z-50 min-w-48"
		style="left: {x}px; top: {y}px;"
	>
		{#if selectedItem}
			<div class="selected-item-info px-3 py-1 text-xs text-base-content/60">
				Selected: {selectedItem.name ?? selectedItem.path ?? 'Unknown'}
			</div>
			<div class="divider my-1 border-t border-base-300"></div>
		{/if}
		<div class="menu-section">
			<button
				class="menu-item w-full px-3 py-2 text-left hover:bg-base-200 flex items-center gap-2"
				onclick={renameItem}
			>
				<svg class="w-4 h-4 text-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor"
					><path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
					/></svg
				>
				Rename
			</button>
			<button
				class="menu-item w-full px-3 py-2 text-left hover:bg-base-200 flex items-center gap-2"
				onclick={copyPath}
			>
				<svg class="w-4 h-4 text-info" fill="none" viewBox="0 0 24 24" stroke="currentColor"
					><path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
					/></svg
				>
				Copy Path
			</button>
			<button
				class="menu-item w-full px-3 py-2 text-left hover:bg-base-200 text-error flex items-center gap-2"
				onclick={deleteItem}
			>
				<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"
					><path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
					/></svg
				>
				Delete
			</button>
		</div>
	</div>
{/if}

<!-- ConfirmDeleteModal for delete confirmation -->
<ConfirmDeleteModal
	bind:open={showDeleteModal}
	itemCount={1}
	message={selectedItem
		? `Are you sure you want to delete "${selectedItem.name}"? This action cannot be undone.`
		: ''}
	onConfirm={performDelete}
	onCancel={handleCancelDelete}
/>

<style>
	.context-menu {
		user-select: none;
		max-height: 400px;
		overflow-y: auto;
	}

	.menu-item {
		transition: background-color 0.15s ease;
		font-size: 0.875rem;
	}

	.menu-item:hover {
		background-color: hsl(var(--b2));
	}

	.divider {
		margin: 4px 0;
		height: 1px;
		background-color: hsl(var(--b3));
	}
</style>
