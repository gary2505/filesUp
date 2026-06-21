/**
 * FILE: src/lib/features/compare/compare-adapter.ts
 * PURPOSE: Map absolute panel paths to compare nodes for status badges.
 */

import { compareStore } from './compare-store.svelte';
import type { CompareNode } from './compare-types';
import { llog } from '$lib/system/logging/llog';

function normalizeSlash(p: string): string {
	return (p || '').replaceAll('\\', '/');
}

export function getNodeForAbsPath(absPath: string, side: 'left' | 'right'): CompareNode | null {
	// With runes, access compareStore properties directly
	if (!compareStore.active && compareStore.nodes.size === 0) return null;
	if (!absPath) return null;

	const root = side === 'left' ? compareStore.leftPath : compareStore.rightPath;
	if (!root) return null;

	const a = normalizeSlash(absPath);
	let r = normalizeSlash(root);
	if (!r.endsWith('/')) r += '/';

	if (!a.toLowerCase().startsWith(r.toLowerCase())) return null;
	let rel = a.slice(r.length);
	if (rel.startsWith('/')) rel = rel.slice(1);

	const key = compareStore.normalizeRelKey(rel, compareStore.options.matchCase);
	const node = compareStore.nodes.get(key) ?? null;
	

	return node;
}
