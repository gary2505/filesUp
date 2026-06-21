/**
 * Cross-platform path utilities for navigation
 * Based on existing path handling from FolderTreePanel.svelte
 *
 * Supports:
 * - Windows paths (C:\, \\server\share)
 * - POSIX paths (/, /home/user)
 * - Proper parent detection
 * - Path normalization
 */

/**
 * Detect if running on Windows
 */
export function isWindows(): boolean {
	if (typeof navigator === 'undefined') return false;
	return navigator.userAgent.includes('Windows');
}

/**
 * Normalize path (handle trailing slashes, separators)
 * Based on existing logic from FolderTreePanel
 */
export function normPath(raw: string): string {
	if (!raw) return '';

	// Remove quotes and trim
	let p = raw.trim().replace(/["']/g, '');

	// Normalize separators to platform-specific
	p = p.replace(/[\\/]+/g, isWindows() ? '\\' : '/');

	if (isWindows()) {
		// Don't strip trailing backslash from drive roots (C:\) or UNC roots (\\server\share\)
		if (!/^[A-Za-z]:\\?$/.test(p) && !/^\\\\[^\\]+\\[^\\]+\\?$/.test(p)) {
			p = p.replace(/[\\]+$/, '');
		}
	} else {
		// POSIX: keep root / but strip trailing slashes from other paths
		if (p !== '/') {
			p = p.replace(/[\/]+$/, '');
		}
	}

	return p;
}

/**
 * Get parent path (returns null if at root)
 * Based on existing getParentPath() from FolderTreePanel.svelte (lines 1810-1830)
 */
export function parentOf(path: string): string | null {
	if (!path) return null;

	const p = normPath(path);
	if (!p) return null;

	// Special case: "This PC" has no parent
	if (p === 'This PC') return null;

	if (isWindows()) {
		// Drive root: C:\ or C:
		if (/^[A-Za-z]:\\?$/.test(p)) {
			return null; // At root level
		}

		// UNC root: \\server\share
		if (/^\\\\[^\\]+\\[^\\]+\\?$/.test(p)) {
			return null; // At UNC root
		}

		// Regular path: go up one level
		const parent = p.replace(/[\\][^\\]+$/, '');

		// If result is just drive letter, add backslash
		if (/^[A-Za-z]:$/i.test(parent)) {
			return parent + '\\';
		}

		return parent || null;
	} else {
		// POSIX: root is /
		if (p === '/') return null;

		const parent = p.replace(/\/[^/]+$/, '');
		return parent || '/';
	}
}

/**
 * Extract folder name from path
 * Based on existing logic from FolderTreePanel (lines 2412-2416, 2442-2446)
 */
export function folderName(path: string): string {
	const p = normPath(path);

	if (!p) return 'Unknown';
	if (p === 'This PC') return 'This PC';

	// Handle root paths
	if (isWindows()) {
		// Drive root: C:\ -> "Local Disk (C:)"
		const driveMatch = p.match(/^([A-Za-z]):\\?$/);
		if (driveMatch) {
			return `Local Disk (${driveMatch[1].toUpperCase()}:)`;
		}

		// UNC root: \\server\share -> "share"
		const uncMatch = p.match(/^\\\\([^\\]+)\\([^\\]+)\\?$/);
		if (uncMatch) {
			return uncMatch[2];
		}
	} else {
		if (p === '/') return 'Root';
	}

	// Extract last segment
	const sep = isWindows() ? '\\' : '/';
	const segments = p.split(sep).filter(Boolean);

	if (segments.length === 0) return 'Unknown';

	return segments[segments.length - 1] || 'Unknown';
}

/**
 * Check if path is a root (drive, UNC root, or /)
 */
export function isRoot(path: string): boolean {
	const p = normPath(path);

	if (!p) return false;
	if (p === 'This PC') return true;

	if (isWindows()) {
		// Drive root: C:\
		if (/^[A-Za-z]:\\?$/.test(p)) return true;

		// UNC root: \\server\share
		if (/^\\\\[^\\]+\\[^\\]+\\?$/.test(p)) return true;

		return false;
	} else {
		return p === '/';
	}
}

/**
 * Compare two paths (case-insensitive on Windows)
 */
export function pathsEqual(a: string, b: string): boolean {
	const na = normPath(a);
	const nb = normPath(b);

	if (isWindows()) {
		return na.toLowerCase() === nb.toLowerCase();
	}

	return na === nb;
}

/**
 * Extract file name from path (including extension)
 * For folders, returns the folder name
 */
export function fileName(path: string): string {
	const p = normPath(path);

	if (!p) return 'Unknown';

	// Extract last segment (file or folder name)
	const sep = isWindows() ? '\\' : '/';
	const segments = p.split(sep).filter(Boolean);

	if (segments.length === 0) return 'Unknown';

	return segments[segments.length - 1] || 'Unknown';
}
