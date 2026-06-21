import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import type { FileItem, Group } from './types';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const naturalCompare = (a: string, b: string) => collator.compare(a, b);

// Helper to get translated label with fallback
function t(key: string, fallback: string): string {
	try {
		const translate = get(_);
		if (translate) {
			const result = translate(key);
			// If translation fails (returns key, undefined, or contains the key path), use fallback
			if (!result || result === key || result.includes('groups.')) {
				return fallback;
			}
			return result;
		}
	} catch {
		// i18n not initialized yet, use fallback
	}
	return fallback;
}

// ——— Date buckets ———
// ✅ Aligned with backend: Last hour, Today, Last week (7 days), Last month (30 days), Last year, A long time ago
export function dateBucket(
	ts: number | null,
	now = Date.now()
): { id: string; label: string; order: number } | null {
	if (!ts) {
		console.log('⚠️ Skipping item with missing date metadata for grouping');
		return null;
	}

	const diffMs = now - ts;
	const diffHours = diffMs / (1000 * 60 * 60);
	const diffDays = diffMs / (1000 * 60 * 60 * 24);

	const d = new Date(ts);
	const n = new Date(now);

	// Last hour
	if (diffHours <= 1)
		return { id: 'lastHour', label: t('groups.date.lastHour', 'Last hour'), order: 0 };

	// Today (same calendar day)
	if (d.toDateString() === n.toDateString())
		return { id: 'today', label: t('groups.date.today', 'Today'), order: 1 };

	// Last week (within 7 days)
	if (diffDays <= 7)
		return { id: 'lastWeek', label: t('groups.date.lastWeek', 'Last week'), order: 2 };

	// Last month (within 30 days)
	if (diffDays <= 30)
		return { id: 'lastMonth', label: t('groups.date.lastMonth', 'Last month'), order: 3 };

	// Last year (within 365 days)
	if (diffDays <= 365)
		return { id: 'lastYear', label: t('groups.date.lastYear', 'Last year'), order: 4 };

	// A long time ago
	return { id: 'older', label: t('groups.date.older', 'A long time ago'), order: 5 };
}

// ——— Size buckets ———
export function sizeBucket(bytes: number | null): { id: string; label: string; order: number } {
	if (bytes === null || bytes === undefined) {
		return { id: 'unspecified', label: t('groups.size.unspecified', 'Unspecified'), order: 99999 };
	}
	if (bytes === 0) return { id: 'empty', label: t('groups.size.empty', 'Empty (0 B)'), order: 0 };
	if (bytes < 10_000)
		return { id: 'tiny', label: t('groups.size.tiny', 'Tiny (0–10 KB)'), order: 10_000 };
	if (bytes < 100_000)
		return { id: 'small', label: t('groups.size.small', 'Small (10–100 KB)'), order: 100_000 };
	if (bytes < 1_000_000)
		return {
			id: 'medium',
			label: t('groups.size.medium', 'Medium (100 KB–1 MB)'),
			order: 1_000_000
		};
	if (bytes < 10_000_000)
		return { id: 'large', label: t('groups.size.large', 'Large (1–10 MB)'), order: 10_000_000 };
	if (bytes < 100_000_000)
		return {
			id: 'veryLarge',
			label: t('groups.size.veryLarge', 'Very large (10–100 MB)'),
			order: 100_000_000
		};
	if (bytes < 1_000_000_000)
		return { id: 'huge', label: t('groups.size.huge', 'Huge (100 MB–1 GB)'), order: 1_000_000_000 };
	return {
		id: 'massive',
		label: t('groups.size.massive', 'Massive (>1 GB)'),
		order: 10_000_000_000
	};
}

// ——— Name bucket (initial) ———
export function nameInitialBucket(name: string): { id: string; label: string; order: number } {
	if (!name) return { id: 'other', label: t('groups.name.other', 'Other'), order: 9999 };
	const first = name.trim()[0]?.toUpperCase();
	if (!first) return { id: 'other', label: t('groups.name.other', 'Other'), order: 9999 };

	// Letter ranges: A-C, D-F, G-I, J-L, M-O, P-R, S-U, V-X, Y-Z
	if (first >= 'A' && first <= 'C') return { id: 'A-C', label: 'A - C', order: 'A'.charCodeAt(0) };
	if (first >= 'D' && first <= 'F') return { id: 'D-F', label: 'D - F', order: 'D'.charCodeAt(0) };
	if (first >= 'G' && first <= 'I') return { id: 'G-I', label: 'G - I', order: 'G'.charCodeAt(0) };
	if (first >= 'J' && first <= 'L') return { id: 'J-L', label: 'J - L', order: 'J'.charCodeAt(0) };
	if (first >= 'M' && first <= 'O') return { id: 'M-O', label: 'M - O', order: 'M'.charCodeAt(0) };
	if (first >= 'P' && first <= 'R') return { id: 'P-R', label: 'P - R', order: 'P'.charCodeAt(0) };
	if (first >= 'S' && first <= 'U') return { id: 'S-U', label: 'S - U', order: 'S'.charCodeAt(0) };
	if (first >= 'V' && first <= 'X') return { id: 'V-X', label: 'V - X', order: 'V'.charCodeAt(0) };
	if (first >= 'Y' && first <= 'Z') return { id: 'Y-Z', label: 'Y - Z', order: 'Y'.charCodeAt(0) };

	if (first >= '0' && first <= '9')
		return { id: '#', label: t('groups.name.numbers', '# 0–9'), order: '#'.charCodeAt(0) - 100 };
	return { id: 'other', label: t('groups.name.other', 'Other'), order: 9999 };
}

// ——— Type family ———
export function typeFamily(item: FileItem): { id: string; label: string; order: number } {
	// ✅ Match backend: group by extension, not by category
	if (item.kind === 'folder')
		return { id: '(folder)', label: t('groups.type.folders', 'Folders'), order: -2000 };

	// Extract extension from item.ext OR from filename
	let ext = (item.ext || '').toLowerCase();
	if (!ext && item.name) {
		const lastDot = item.name.lastIndexOf('.');
		if (lastDot > 0 && lastDot < item.name.length - 1) {
			ext = item.name.slice(lastDot + 1).toLowerCase();
		}
	}

	if (!ext)
		return {
			id: '(no extension)',
			label: t('groups.type.noExtension', '(No Extension)'),
			order: 99999
		};

	// Return extension as both id and label (uppercase for display)
	return { id: ext, label: ext.toUpperCase(), order: naturalCompare(ext, ext) };
}

// Utility to build groups
export function asGroups(
	map: Map<string, { label: string; order: number; items: FileItem[] }>,
	direction: 'asc' | 'desc' = 'asc'
): Group[] {
	const groups = [...map.entries()]
		.map(([id, v]) => ({ id, label: v.label, items: v.items }))
		.sort(
			(a, b) => map.get(a.id)!.order - map.get(b.id)!.order || naturalCompare(a.label, b.label)
		);

	// Reverse group order if descending
	return direction === 'desc' ? groups.reverse() : groups;
}
