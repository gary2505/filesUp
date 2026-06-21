// =============================================
// Volume Detection Utility
// Detects if source and destination are on the same drive
// =============================================

/**
 * Extract drive letter from Windows path
 * Examples: "C:\Users\file.txt" → "C:", "D:\folder" → "D:", "\\network\share" → null
 */
export function extractVolume(path: string): string | null {
	if (!path) return null;

	// Match drive letter pattern (e.g., C:, D:)
	const driveMatch = path.match(/^([A-Z]):/i);
	if (driveMatch) {
		return driveMatch[1].toUpperCase() + ':';
	}

	// Network paths (UNC) - treat full \\server\share as volume
	if (path.startsWith('\\\\')) {
		const parts = path.split('\\').filter(Boolean);
		if (parts.length >= 2) {
			return `\\\\${parts[0]}\\${parts[1]}`;
		}
	}

	return null;
}

/**
 * Check if all source paths and destination are on the same volume
 * Returns true only if ALL paths share the same drive/volume
 */
export function isSameVolume(sourcePaths: string[], destPath: string): boolean {
	const destVolume = extractVolume(destPath);
	if (!destVolume) return false;

	for (const srcPath of sourcePaths) {
		const srcVolume = extractVolume(srcPath);
		if (!srcVolume || srcVolume !== destVolume) {
			return false;
		}
	}

	return true;
}

/**
 * Determine paste mode based on clipboard kind and volume detection
 */
export type PasteMode = 'copy' | 'move_same_volume' | 'move_cross_volume';

export function getPasteMode(
	clipboardKind: 'Copy' | 'Cut' | null,
	sourcePaths: string[],
	destPath: string
): PasteMode {
	if (clipboardKind !== 'Cut') {
		return 'copy';
	}

	if (isSameVolume(sourcePaths, destPath)) {
		return 'move_same_volume';
	}

	return 'move_cross_volume';
}
