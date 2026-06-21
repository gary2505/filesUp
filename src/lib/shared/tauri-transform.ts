/**
 * This is src/lib/utils/tauri-transform.ts
 * Used by: not used
 * Purpose: Utility functions for transforming Tauri FileItem data to ensure compatibility with frontend components
 * Trigger: Called when processing file items from Tauri backend
 * Event Flow: Transform raw data to typed FileItem objects
 * List of functions: transformTauriFileItem, transformTauriFileItems, debugFileItem
 */

/**
 * Utility functions for transforming Tauri FileItem data
 * to ensure compatibility with frontend components
 */

import type { FileItem } from '$lib/shared/core-types';

/**
 * Transform a raw Tauri FileItem to ensure all expected fields are present
 */
export function transformTauriFileItem(item: any): FileItem {
	// Create a properly typed FileItem with all required fields
	const transformed: FileItem = {
		id: item.path, // Use path as stable ID
		name: item.name,
		path: item.path,
		kind:
			item.kind === 'directory' || item.kind === 'folder' || item.is_directory === true
				? 'folder'
				: 'file',
		is_directory: item.kind === 'directory' || item.kind === 'folder' || item.is_directory === true,
		size: item.size || undefined,
		mtime: item.modified || undefined, // Handle Option<String> from Rust
		ctime: undefined // Not provided by Tauri
	};

	return transformed;
}

/**
 * Transform an array of Tauri FileItems
 */
export function transformTauriFileItems(items: any[]): FileItem[] {
	return items.map(transformTauriFileItem);
}

/**
 * Debug function to log FileItem structure
 */
export function debugFileItem(item: any, label: string = 'FileItem') {
	if (typeof window !== 'undefined') {
		console.group(`🔍 ${label} Debug`);
		console.log('Raw item:', item);
		console.log('JSON:', JSON.stringify(item, null, 2));
		console.log('Keys:', Object.keys(item || {}));
		console.log('Date fields:', {
			mtime: item?.mtime,
			ctime: item?.ctime,
			modifiedAt: item?.modifiedAt,
			createdAt: item?.createdAt
		});
		console.groupEnd();
	}
}
