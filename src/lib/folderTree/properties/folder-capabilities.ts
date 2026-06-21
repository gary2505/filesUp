import { invoke } from '$lib/tauri/ipc';
import { sortGroupStore } from '$lib/P2/store/sortGroup.store';
import type { SortKey, GroupKey } from '$lib/P2/store/sortGroup.store';

export interface FolderCapabilities {
	hasDocuments: boolean;
	hasImages: boolean;
	hasVideos: boolean;
	hasAudio: boolean;
	hasMetadata: boolean;
	hasTags: boolean;
	hasAuthors: boolean;
	hasTitle: boolean;
	totalFiles: number;
	sampleSize: number;
}

/**
 * Scans a folder to determine what sort/group options should be available
 */
export async function scanFolderCapabilities(folderPath: string): Promise<FolderCapabilities> {
	try {
		// This would call the Rust backend when implemented
		// For now, return mock capabilities based on basic heuristics
		const capabilities = await mockScanFolder(folderPath);
		updateAvailableOptions(capabilities);
		return capabilities;
	} catch (error) {
		console.warn('Failed to scan folder capabilities:', error);
		// Return basic capabilities on error
		const basicCaps: FolderCapabilities = {
			hasDocuments: false,
			hasImages: false,
			hasVideos: false,
			hasAudio: false,
			hasMetadata: false,
			hasTags: false,
			hasAuthors: false,
			hasTitle: false,
			totalFiles: 0,
			sampleSize: 0
		};
		updateAvailableOptions(basicCaps);
		return basicCaps;
	}
}

/**
 * Mock implementation - replace with actual Rust command later
 */
async function mockScanFolder(folderPath: string): Promise<FolderCapabilities> {
	// Simulate scanning delay
	await new Promise((resolve) => setTimeout(resolve, 100));

	// Mock capabilities - in real implementation this would come from Rust
	return {
		hasDocuments: true,
		hasImages: true,
		hasVideos: false,
		hasAudio: false,
		hasMetadata: true,
		hasTags: false,
		hasAuthors: true,
		hasTitle: false,
		totalFiles: 25,
		sampleSize: 25
	};
}

/**
 * Updates the available sort/group options based on folder capabilities
 */
export function updateAvailableOptions(capabilities: FolderCapabilities) {
	const baseSortOptions: SortKey[] = ['name', 'dateModified', 'size', 'type'];
	const baseGroupOptions: GroupKey[] = ['dateModified', 'size', 'type', 'name'];

	const sortOptions: SortKey[] = [...baseSortOptions];
	const groupOptions: GroupKey[] = [...baseGroupOptions];

	// Add dateCreated if filesystem supports it
	if (capabilities.totalFiles > 0) {
		sortOptions.push('dateCreated');
		groupOptions.push('dateCreated');
	}

	// Add metadata-dependent options
	if (capabilities.hasTags) {
		sortOptions.push('tags');
		groupOptions.push('tags');
	}

	if (capabilities.hasAuthors) {
		sortOptions.push('authors');
		groupOptions.push('authors');
	}

	if (capabilities.hasTitle) {
		sortOptions.push('title');
		groupOptions.push('title');
	}

	// Update store with new available options
	sortGroupStore.update((state) => ({
		...state,
		availableOptions: {
			sort: sortOptions,
			group: groupOptions
		}
	}));
}

/**
 * Gets a description of what files were found in the folder
 */
export function getCapabilitiesDescription(capabilities: FolderCapabilities): string {
	const types = [];
	if (capabilities.hasDocuments) types.push('documents');
	if (capabilities.hasImages) types.push('images');
	if (capabilities.hasVideos) types.push('videos');
	if (capabilities.hasAudio) types.push('audio');

	if (types.length === 0) return 'No specific file types detected';

	const fileTypesText =
		types.length > 1 ? types.slice(0, -1).join(', ') + ' and ' + types[types.length - 1] : types[0];

	const metadataText = capabilities.hasMetadata ? ' with metadata support' : '';

	return `Found ${capabilities.totalFiles} files including ${fileTypesText}${metadataText}`;
}
