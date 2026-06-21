/**
 * Format tooltip for file/folder showing full metadata
 */

import { formatBytes } from '$lib/folderTree/properties/folder-scan-service';

export function formatItemTooltip(item: any, stats?: any): string {
	if (!item) return '';

	const isFolder = item.is_directory || item.isDirectory;
	const name = item.name || 'Unknown';

	// Handle different date formats (Unix timestamp in ms or seconds, or ISO string)
	const formatDate = (dateValue: any): string => {
		if (!dateValue) return 'Unknown';
		try {
			let date: Date;
			if (typeof dateValue === 'number') {
				// Check if timestamp is in seconds (< year 2100) and convert to ms
				date = new Date(dateValue < 10000000000 ? dateValue * 1000 : dateValue);
			} else if (typeof dateValue === 'string') {
				date = new Date(dateValue);
			} else {
				return 'Unknown';
			}

			if (isNaN(date.getTime())) return 'Unknown';
			return date.toLocaleString();
		} catch {
			return 'Unknown';
		}
	};

	const modified = formatDate(item.modified || item.mtime || item.modifiedAt);
	const created = formatDate(item.created || item.ctime || item.createdAt);
	const size = formatBytes(item.size || 0);

	const parts: string[] = [name];
	parts.push(`Modified: ${modified}`);
	parts.push(`Created: ${created}`);

	if (isFolder && stats) {
		// Folder with cached stats
		const fileCount = stats.file_count || 0;
		const folderCount = stats.folder_count || 0;
		parts.push(`Size: ${formatBytes(stats.size_bytes || 0)}`);
		parts.push(`Files: ${fileCount.toLocaleString()}`);
		parts.push(`Folders: ${folderCount.toLocaleString()}`);
	} else if (isFolder) {
		// Folder without stats
		parts.push(`Size: ${size}`);
		parts.push(`Type: Folder`);
	} else {
		// File
		parts.push(`Size: ${size}`);
		parts.push(`Type: File`);
	}

	const result = parts.join('\n');

	// Debug: Log if tooltip seems incomplete
	if (result.split('\n').length < 3) {
		console.warn('[TooltipFormatter] ⚠️ Incomplete tooltip:', {
			name,
			modified,
			created,
			size,
			hasStats: !!stats,
			isFolder,
			itemKeys: Object.keys(item),
			result
		});
	}

	return result;
}
