import type { FileItem, SortKey, Direction, SortGroupSettings } from './types';
import { naturalCompare } from './buckets';

function cmpNumber(a: number | null | undefined, b: number | null | undefined) {
	if (a == null && b == null) return 0;
	if (a == null) return 1;
	if (b == null) return -1;
	return a - b;
}

function cmpString(a?: string | null, b?: string | null) {
	return naturalCompare(String(a ?? ''), String(b ?? ''));
}

// Tie-breakers: name asc then original index
export function buildComparator(settings: SortGroupSettings, indexMap?: Map<string, number>) {
	const dirMul = settings.direction === 'asc' ? 1 : -1;

	const core = (a: FileItem, b: FileItem): number => {
		switch (settings.sortKey) {
			case 'name':
				return cmpString(a.name, b.name);
			case 'dateModified':
				return cmpNumber(a.mtime, b.mtime);
			case 'dateCreated':
				return cmpNumber(a.ctime, b.ctime);
			case 'size':
				return cmpNumber(a.size ?? null, b.size ?? null);
			case 'type':
				return cmpString(a.ext, b.ext);
			case 'extension':
				return cmpString(a.ext, b.ext);
			case 'kind':
				return cmpString(a.kind, b.kind);
			default:
				return 0;
		}
	};

	const withDirection = (n: number) => n * dirMul;

	return (a: FileItem, b: FileItem) => {
		// Folders-first option
		if (settings.foldersFirst) {
			if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
		}

		let r = withDirection(core(a, b));
		if (r !== 0) return r;

		// tie-breakers
		r = cmpString(a.name, b.name);
		if (r !== 0) return r;

		if (indexMap) {
			const ai = indexMap.get(a.id) ?? 0;
			const bi = indexMap.get(b.id) ?? 0;
			if (ai !== bi) return ai - bi;
		}
		return 0;
	};
}

// ✅ GPT-5 Phase 3: Precompute sort keys (Schwartzian transform)
// Extract sort key once per item (O(N)) instead of N log N times in comparator
// This prevents expensive property access during sorting
type SortKeyValue = string | number | null | undefined;

function extractSortKey(item: FileItem, sortKey: SortKey): SortKeyValue {
	switch (sortKey) {
		case 'name':
			return item.name;
		case 'dateModified':
			return item.mtime ?? null;
		case 'dateCreated':
			return item.ctime ?? null;
		case 'size':
			return item.size ?? null;
		case 'type':
			return item.ext ?? '';
		case 'extension':
			return item.ext ?? '';
		case 'kind':
			return item.kind;
		default:
			return null;
	}
}

export function sortItems(items: FileItem[], settings: SortGroupSettings): FileItem[] {
	const t0 = performance.now();

	// ✅ Precompute sort keys once (O(N) instead of O(N log N))
	type KeyedItem = {
		item: FileItem;
		index: number;
		sortKey: SortKeyValue;
		nameKey: string;
		isFolder: boolean;
	};

	const keyed: KeyedItem[] = items.map((item, index) => ({
		item,
		index,
		sortKey: extractSortKey(item, settings.sortKey),
		nameKey: item.name, // For tie-breaking
		isFolder: item.kind === 'folder'
	}));
	const t1 = performance.now();

	// ✅ Sort using precomputed keys (no property access in comparator)
	const dirMul = settings.direction === 'asc' ? 1 : -1;

	keyed.sort((a, b) => {
		// Folders-first option
		if (settings.foldersFirst && a.isFolder !== b.isFolder) {
			return a.isFolder ? -1 : 1;
		}

		// Compare precomputed sort keys
		let cmp: number;
		const aKey = a.sortKey;
		const bKey = b.sortKey;

		// Handle nulls
		if (aKey == null && bKey == null) cmp = 0;
		else if (aKey == null) cmp = 1;
		else if (bKey == null) cmp = -1;
		// Compare numbers
		else if (typeof aKey === 'number' && typeof bKey === 'number') {
			cmp = aKey - bKey;
		}
		// Compare strings (natural)
		else {
			cmp = naturalCompare(String(aKey), String(bKey));
		}

		// Apply direction
		cmp *= dirMul;
		if (cmp !== 0) return cmp;

		// Tie-breaker: name (precomputed)
		cmp = naturalCompare(a.nameKey, b.nameKey);
		if (cmp !== 0) return cmp;

		// Final tie-breaker: original index
		return a.index - b.index;
	});
	const t2 = performance.now();

	// ✅ Map back to items
	const out = keyed.map((k) => k.item);
	const t3 = performance.now();

	const total = t3 - t0;
	if (total > 50) {
		console.log(
			`🔍 [sortItems BREAKDOWN] ${items.length} items in ${total.toFixed(0)}ms:\n` +
				`  🔹 Precompute keys: ${(t1 - t0).toFixed(0)}ms\n` +
				`  🔹 Sort (keyed): ${(t2 - t1).toFixed(0)}ms\n` +
				`  🔹 Map back: ${(t3 - t2).toFixed(0)}ms`
		);
	}

	return out;
}
