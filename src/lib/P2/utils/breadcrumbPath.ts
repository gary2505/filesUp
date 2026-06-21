/**
 * Breadcrumb Path Utilities
 * Handles path parsing for Windows-style breadcrumb navigation
 *
 * Features:
 * - Windows drive paths (C:\Users\Documents)
 * - UNC paths (\\server\share\folder)
 * - Proper segment splitting with full paths
 * - Safe normalization with validation
 */

const DRIVE_RE = /^[A-Za-z]:[\\/]/;
const UNC_RE = /^\\\\[^\\]+\\[^\\]+/;

export interface BreadcrumbSegment {
	name: string;
	path: string;
}

/**
 * Check if path is a drive root (C:\ or C:)
 */
export function isDriveRoot(p: string): boolean {
	return /^[A-Za-z]:[\\/]?$/.test(p);
}

/**
 * Check if path is UNC (\\server\share)
 */
export function isUnc(p: string): boolean {
	return UNC_RE.test(p);
}

/**
 * Check if path is POSIX root (/)
 */
export function isPosixRoot(p: string): boolean {
	return p === '/';
}

/**
 * Normalize path safely with validation
 * Returns null if path is invalid
 */
export function normalizePathSafe(raw: string): string | null {
	if (!raw || typeof raw !== 'string') return null;

	let p = raw.trim();
	if (!p) return null;

	// Handle tilde expansion (if needed in future)
	// For now, just normalize separators

	// Detect path type
	const isUNC = isUnc(p);
	const isPosix = p.startsWith('/');

	// Normalize separators to backslashes for Windows
	if (!isPosix && !isUNC) {
		p = p.replace(/\//g, '\\');
	}

	// Collapse duplicate separators
	p = p.replace(/[\\/]+/g, (m) => (m.includes('\\') ? '\\' : '/'));

	// Remove trailing slash except at root
	if (!isDriveRoot(p) && !isPosixRoot(p) && !isUNC) {
		p = p.replace(/[\\/]$/, '');
	}

	return p || null;
}

/**
 * Split path into breadcrumb segments
 * Each segment has a display name and full path
 *
 * Examples:
 * - C:\Users\Documents → [{name: 'C:', path: 'C:\'}, {name: 'Users', path: 'C:\Users'}, {name: 'Documents', path: 'C:\Users\Documents'}]
 * - \\server\share\dir → [{name: '\\server\share', path: '\\server\share'}, {name: 'dir', path: '\\server\share\dir'}]
 */
export function splitSegments(absPath: string): BreadcrumbSegment[] {
	const p = normalizePathSafe(absPath);
	if (!p) return [];

	const segs: BreadcrumbSegment[] = [];

	// Handle POSIX root
	if (isPosixRoot(p)) {
		return [{ name: '/', path: '/' }];
	}

	// Handle UNC paths: \\server\share\dir\sub
	if (isUnc(p)) {
		const match = p.match(UNC_RE);
		if (match) {
			const head = match[0]; // \\server\share
			segs.push({ name: head, path: head });

			const rest = p.slice(head.length).replace(/^[\\/]*/, '');
			if (rest) {
				let acc = head;
				for (const part of rest.split(/[\\/]/).filter(Boolean)) {
					acc += '\\' + part;
					segs.push({ name: part, path: acc });
				}
			}
			return segs;
		}
	}

	// Handle Windows drive paths: C:\Users\Documents
	if (DRIVE_RE.test(p)) {
		const drive = p.slice(0, 2).toUpperCase(); // C:
		segs.push({ name: drive, path: `${drive}\\` });

		const rest = p.slice(2).replace(/^[\\/]*/, '');
		if (rest) {
			let acc = `${drive}\\`;
			for (const part of rest.split(/[\\/]/).filter(Boolean)) {
				acc = acc.endsWith('\\') ? acc + part : acc + '\\' + part;
				segs.push({ name: part, path: acc });
			}
		}
		return segs;
	}

	// Generic fallback (shouldn't reach here for valid Windows paths)
	let acc = '';
	for (const part of p.split(/[\\/]/).filter(Boolean)) {
		acc += acc ? '\\' + part : part;
		segs.push({ name: part, path: acc });
	}

	return segs;
}

/**
 * Get parent path (returns null if already at root)
 */
export function getParentPath(p: string): string | null {
	const n = normalizePathSafe(p);
	if (!n) return null;

	// Already at root
	if (isPosixRoot(n) || isDriveRoot(n)) return null;

	// UNC root check
	if (isUnc(n)) {
		const parts = n.split('\\').filter(Boolean);
		// \\server\share is root (3 parts including empty leading)
		if (parts.length <= 2) return null;
		return parts.slice(0, -1).join('\\');
	}

	// Regular path
	const parts = n.split('\\').filter(Boolean);
	if (parts.length <= 1) return null;

	const parent = parts.slice(0, -1).join('\\');
	// If result is just drive letter, add backslash
	if (/^[A-Za-z]:$/.test(parent)) {
		return parent + '\\';
	}

	return parent;
}
