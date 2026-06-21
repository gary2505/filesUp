/**
 * pasteRenamePatterns.ts
 *
 * Generates auto-rename suggestions for paste conflicts based on user settings.
 * Supports multiple naming patterns (OS default, numbered, copy, padded, etc.)
 */

export type RenamePattern =
	| 'os-default'
	| 'name-n'
	| 'name-copy-n'
	| 'name-paren-n'
	| 'name-padded-n'
	| 'name-dash-n';

/**
 * Get the OS-specific default pattern
 */
function getOSDefaultPattern(): Exclude<RenamePattern, 'os-default'> {
	if (typeof navigator === 'undefined') return 'name-n';

	const platform = navigator.platform.toLowerCase();
	const userAgent = navigator.userAgent.toLowerCase();

	if (platform.includes('mac') || userAgent.includes('mac')) {
		return 'name-copy-n'; // Mac: "file copy 2"
	} else if (platform.includes('linux') || userAgent.includes('linux')) {
		return 'name-copy-n'; // Linux: "file (copy 2)"
	} else {
		return 'name-n'; // Windows: "file (2)"
	}
}

/**
 * Apply a rename pattern to generate a new name
 */
export function applyRenamePattern(
	originalName: string,
	pattern: RenamePattern,
	counter: number = 2
): string {
	// Resolve OS default
	const actualPattern = pattern === 'os-default' ? getOSDefaultPattern() : pattern;

	// Split name and extension
	const lastDotIndex = originalName.lastIndexOf('.');
	const hasExtension = lastDotIndex > 0 && lastDotIndex < originalName.length - 1;

	const baseName = hasExtension ? originalName.substring(0, lastDotIndex) : originalName;
	const extension = hasExtension ? originalName.substring(lastDotIndex) : '';

	let newBaseName: string;

	switch (actualPattern) {
		case 'name-n':
			// No space: file(2).txt
			newBaseName = `${baseName}(${counter})`;
			break;

		case 'name-copy-n':
			// No space, with "Copy": fileCopy2.txt (Mac/Linux style)
			newBaseName = `${baseName}Copy${counter}`;
			break;

		case 'name-paren-n':
			// No space, no parens: file2.txt
			newBaseName = `${baseName}${counter}`;
			break;

		case 'name-padded-n':
			// Padded 3-digit: file 001.txt
			const padded = String(counter).padStart(3, '0');
			newBaseName = `${baseName} ${padded}`;
			break;

		case 'name-dash-n':
			// With dash: file - 2.txt
			newBaseName = `${baseName} - ${counter}`;
			break;

		default:
			// Fallback to Windows default
			newBaseName = `${baseName} (${counter})`;
			break;
	}

	return newBaseName + extension;
}

/**
 * Find the next available name by checking existing names
 */
export function findAvailableName(
	originalName: string,
	pattern: RenamePattern,
	existingNames: string[],
	maxAttempts: number = 999
): string {
	const lowerExisting = existingNames.map((n) => n.toLowerCase());

	for (let counter = 2; counter <= maxAttempts; counter++) {
		const candidate = applyRenamePattern(originalName, pattern, counter);

		if (!lowerExisting.includes(candidate.toLowerCase())) {
			return candidate;
		}
	}

	// Fallback: use timestamp
	const timestamp = Date.now();
	return applyRenamePattern(originalName, pattern, timestamp);
}

/**
 * Suggest a name for the given pattern (always returns counter=2)
 */
export function suggestName(originalName: string, pattern: RenamePattern): string {
	return applyRenamePattern(originalName, pattern, 2);
}
