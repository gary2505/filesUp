// Generic, non-mutating sorter for TreeNode hierarchies
import type { TreeNode } from '$lib/shared/core-types';

export type SortKey = 'name' | 'date' | 'size' | 'type';
export type SortDir = 'asc' | 'desc';

function extOf(name: string) {
	const i = name.lastIndexOf('.');
	return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function cmp(a: TreeNode, b: TreeNode, key: SortKey): number {
	switch (key) {
		case 'name':
			return collator.compare(a.item.name, b.item.name);
		case 'type':
			return collator.compare(extOf(a.item.name), extOf(b.item.name));
		case 'size': {
			const av = a.item.is_directory ? -1 : (a.item.size ?? 0); // folders first
			const bv = b.item.is_directory ? -1 : (b.item.size ?? 0);
			return av - bv;
		}
		case 'date': {
			// support both `modified` (Date|string|number) and `mtime` (number)
			const aRaw = (a.item as any).modified ?? (a.item as any).mtime ?? 0;
			const bRaw = (b.item as any).modified ?? (b.item as any).mtime ?? 0;
			const av = typeof aRaw === 'string' ? Date.parse(aRaw) : Number(aRaw) || 0;
			const bv = typeof bRaw === 'string' ? Date.parse(bRaw) : Number(bRaw) || 0;
			return av - bv;
		}
	}
}

export function sortTree(
	nodes: TreeNode[],
	key: SortKey,
	dir: SortDir,
	foldersFirst = true
): TreeNode[] {
	const out = [...nodes].map((n) => ({ ...n })); // shallow copy nodes (no in-place mutation)

	out.sort((a, b) => {
		if (foldersFirst) {
			const fa = a.item.is_directory ? 0 : 1;
			const fb = b.item.is_directory ? 0 : 1;
			if (fa !== fb) return fa - fb;
		}
		const diff = cmp(a, b, key);
		return dir === 'asc' ? diff : -diff;
	});

	// Recursively sort children (keep references new so Svelte sees changes)
	for (const n of out) {
		if (n.children?.length) {
			n.children = sortTree(n.children, key, dir, foldersFirst);
		}
	}
	return out;
}
