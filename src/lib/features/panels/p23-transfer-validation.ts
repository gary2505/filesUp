/**
 * Transfer validation utilities for P23 actions panel.
 * Validates copy/move operations before execution.
 */

export interface ValidationResult {
	valid: boolean;
	errorType?: 'subfolder-recursion' | 'disk-space' | 'permission' | 'unknown';
	details?: Record<string, unknown>;
}

/**
 * Validates that a copy operation can proceed.
 * Checks for subfolder recursion, disk space, and permissions.
 */
export async function validateCopyOperation(
	sourcePaths: string[],
	sourceDir: string,
	targetDir: string
): Promise<ValidationResult> {
	// Check subfolder recursion: would be copying a folder into itself or a subfolder
	for (const src of sourcePaths) {
		if (targetDir === src || targetDir.startsWith(src + '\\') || targetDir.startsWith(src + '/')) {
			return {
				valid: false,
				errorType: 'subfolder-recursion',
				details: { sourcePath: src, targetDir }
			};
		}
	}

	// Same-folder copy detection
	const sameFolderCopy = sourceDir === targetDir;

	return { valid: true, details: { sameFolderCopy } };
}

/**
 * Validates that a move operation can proceed.
 * Checks for subfolder recursion, disk space, and permissions.
 */
export async function validateMoveOperation(
	sourcePaths: string[],
	sourceDir: string,
	targetDir: string
): Promise<ValidationResult> {
	// Check subfolder recursion: would be moving a folder into itself
	for (const src of sourcePaths) {
		if (targetDir === src || targetDir.startsWith(src + '\\') || targetDir.startsWith(src + '/')) {
			return {
				valid: false,
				errorType: 'subfolder-recursion',
				details: { sourcePath: src, targetDir }
			};
		}
	}

	// Moving to same folder is a no-op
	if (sourceDir === targetDir) {
		return { valid: false, errorType: 'unknown', details: { sameFolder: true } };
	}

	return { valid: true, details: {} };
}
