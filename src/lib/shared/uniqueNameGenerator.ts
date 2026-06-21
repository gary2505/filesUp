/**
 * This is src/lib/utils/uniqueNameGenerator.ts
 * Used by: not used
 * Purpose: Generates unique filenames/folder names with platform-specific formatting
 * Trigger: Called when creating files/folders to avoid name conflicts
 * Event Flow: Checks existing names, appends numbered suffix in platform format
 * List of functions: generateUniqueNameWithFormat, generateUniqueFileName, generateUniqueFolderName
 */

/**
 * Unique Name Generator with Platform-Specific Formatting
 *
 * Generates unique filenames/folder names by appending numbered suffixes:
 * - Windows: file (2).txt, folder (2)
 * - Non-Windows (macOS/Linux): file2.txt, folder2
 */

import { detectRuntimeOS, type OSKind } from './folderNameValidation';

interface UniqueNameOptions {
	/** Target operating system (auto-detected if not provided) */
	os?: OSKind;
	/** Case-insensitive comparison (default: true for Windows/macOS, false for Linux) */
	caseInsensitive?: boolean;
}

/**
 * Split filename into base name and extension
 *
 * @example
 * splitNameExt('file.txt') => ['file', '.txt']
 * splitNameExt('archive.tar.gz') => ['archive.tar', '.gz']
 * splitNameExt('folder') => ['folder', '']
 */
function splitNameExt(name: string): [string, string] {
	const lastDotIndex = name.lastIndexOf('.');

	// No extension or hidden file (starts with dot)
	if (lastDotIndex <= 0) {
		return [name, ''];
	}

	return [name.substring(0, lastDotIndex), name.substring(lastDotIndex)];
}

/**
 * Generate a unique name by appending a numbered suffix.
 * Format depends on platform:
 * - Windows: file (2).txt, folder (2)
 * - Non-Windows: file2.txt, folder2
 *
 * @param baseName - The desired name
 * @param existingNames - Array of existing names to avoid conflicts
 * @param options - Configuration options
 * @returns A unique name that doesn't conflict with existing names
 */
export function generateUniqueNameWithFormat(
	baseName: string,
	existingNames: string[],
	options: UniqueNameOptions = {}
): string {
	const os = options.os ?? detectRuntimeOS();
	const caseInsensitive = options.caseInsensitive ?? (os === 'windows' || os === 'macos');

	// Helper to check if name exists
	const nameExists = (target: string): boolean => {
		if (caseInsensitive) {
			const targetLower = target.toLowerCase();
			return existingNames.some((name) => name.toLowerCase() === targetLower);
		}
		return existingNames.includes(target);
	};

	// Return base name if it's unique
	if (!nameExists(baseName)) {
		return baseName;
	}

	// Split into base and extension
	const [nameWithoutExt, ext] = splitNameExt(baseName);

	// Determine format based on OS
	const isWindows = os === 'windows';

	// Try numbered variants
	let counter = 2;
	const maxAttempts = 10000;

	while (counter <= maxAttempts) {
		const suffix = isWindows ? ` (${counter})` : `${counter}`;
		const candidate = `${nameWithoutExt}${suffix}${ext}`;

		if (!nameExists(candidate)) {
			return candidate;
		}

		counter++;
	}

	// Extreme fallback: timestamp
	const timestamp = Date.now();
	const timestampSuffix = isWindows ? ` (${timestamp})` : `${timestamp}`;
	const timestampName = `${nameWithoutExt}${timestampSuffix}${ext}`;

	if (!nameExists(timestampName)) {
		return timestampName;
	}

	// Final fallback: timestamp + random
	const random = Math.floor(Math.random() * 10000);
	const finalSuffix = isWindows ? ` (${timestamp}_${random})` : `${timestamp}_${random}`;
	return `${nameWithoutExt}${finalSuffix}${ext}`;
}

/**
 * Generate a unique name for a file with platform-specific formatting.
 *
 * @param fileName - The desired filename (e.g., 'document.txt')
 * @param existingNames - Array of existing filenames
 * @param options - Configuration options
 * @returns A unique filename
 */
export function generateUniqueFileName(
	fileName: string,
	existingNames: string[],
	options: UniqueNameOptions = {}
): string {
	return generateUniqueNameWithFormat(fileName, existingNames, options);
}

/**
 * Generate a unique name for a folder with platform-specific formatting.
 *
 * @param folderName - The desired folder name
 * @param existingNames - Array of existing folder names
 * @param options - Configuration options
 * @returns A unique folder name
 */
export function generateUniqueFolderName(
	folderName: string,
	existingNames: string[],
	options: UniqueNameOptions = {}
): string {
	return generateUniqueNameWithFormat(folderName, existingNames, options);
}
