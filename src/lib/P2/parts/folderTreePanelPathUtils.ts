import { normalizePathSafe } from '$lib/P2/utils/breadcrumbPath';

/**
 * Return the basename portion of a file system path using either separator.
 */
export function basenameFromPath(path: string): string {
	if (!path) return '';
	const segments = path.split(/\\|\//).filter(Boolean);
	return segments.at(-1) ?? path;
}

/**
 * Normalize a path for case-insensitive comparisons on Windows-like layouts.
 */
export function normalizeForCompare(path: string): string {
	if (!path) return '';
	const normalized = normalizePathSafe(path) ?? path;
	return normalized.replace(/\//g, '\\').replace(/\\+$/g, '').toLowerCase();
}

/**
 * Remove descendant paths when an ancestor is already present.
 */
export function pruneNestedPaths(paths: string[]): string[] {
	if (paths.length <= 1) return paths;

	const sorted = [...paths].sort((a, b) => a.length - b.length);
	const kept: string[] = [];

	for (const candidate of sorted) {
		const hasAncestor = kept.some((parent) => isDescendantPath(parent, candidate));
		if (!hasAncestor) {
			kept.push(candidate);
		}
	}

	const keepSet = new Set(kept);
	return paths.filter((path) => keepSet.has(path));
}

function isDescendantPath(parent: string, child: string): boolean {
	if (!parent || !child) return false;
	const normalizedParent = normalizeForCompare(parent);
	const normalizedChild = normalizeForCompare(child);
	if (!normalizedParent || !normalizedChild) return false;
	if (normalizedParent === normalizedChild) return false;

	const prefix = normalizedParent.endsWith('\\') ? normalizedParent : `${normalizedParent}\\`;
	return normalizedChild.startsWith(prefix);
}
