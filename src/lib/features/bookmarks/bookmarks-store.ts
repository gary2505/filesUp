import { writable, get } from 'svelte/store';
import { coreModule } from '$lib/settings/registry';
import { bookmarkGroupsStore } from './bookmarks-groups-store';

export type BookmarkIcon =
	| 'folder'
	| 'star'
	| 'heart'
	| 'flag'
	| 'bookmark'
	| 'pin'
	| 'home'
	| 'work'
	| 'download'
	| 'cloud';

export type BookmarkNodeType = 'BOOKMARK' | 'SEPARATOR';

export interface BookmarkEntry {
	id: string;
	path: string;
	name: string;
	isDir: boolean;
	addedAt: number;
	updatedAt: number;
	barOrder?: number;
	type?: BookmarkNodeType;
	/** Optional custom icon */
	icon?: BookmarkIcon;
	/** Optional custom color (CSS color string) */
	color?: string;
	/** Is this a separator (visual divider, not a real bookmark) */
	isSeparator?: boolean;
	/** Firefox-like hidden bookmark: keep data, do not show in the bar unless explicitly revealed */
	hidden?: boolean;
}

const STORAGE_KEY = 'bookmarks'; // settings.ts key

function newId(): string {
	try {
		return crypto.randomUUID();
	} catch {
		return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
	}
}

function normalizePathForCompare(path: string): string {
	const p = (path ?? '').trim();
	const unified = p.replaceAll('\\', '/').replace(/\/+/g, '/').replace(/\/+$/, '');
	return unified.toLowerCase();
}

function defaultNameFromPath(path: string): string {
	const p = (path ?? '').replaceAll('\\', '/').replace(/\/+$/g, '');
	const last = p.split('/').filter(Boolean).pop();
	return last && last.length ? last : p || 'Bookmark';
}

function safeName(name: string): string {
	const n = (name ?? '').trim().replace(/\s+/g, ' ');
	if (!n) return 'Bookmark';
	return n.slice(0, 60);
}

function isValidBookmark(x: unknown): x is Partial<BookmarkEntry> {
	if (!x || typeof x !== 'object') return false;
	const b = x as Record<string, unknown>;
	return (
		typeof b.id === 'string' ||
		typeof b.path === 'string' ||
		b.isSeparator === true ||
		b.type === 'SEPARATOR'
	);
	}

function isSeparatorBookmark(item: Partial<BookmarkEntry>): boolean {
	return item.isSeparator === true || item.type === 'SEPARATOR';
	}

function normalizeLoadedBookmark(item: Partial<BookmarkEntry>): BookmarkEntry | null {
	const now = Date.now();
	const separator = isSeparatorBookmark(item);
	const rawPath = typeof item.path === 'string' ? item.path : '';
	if (!separator && !rawPath.trim()) return null;

	return {
		id: typeof item.id === 'string' && item.id ? item.id : newId(),
		path: separator ? '' : rawPath,
		name: separator ? '' : safeName(item.name ?? defaultNameFromPath(rawPath)),
		isDir: separator ? false : (item.isDir ?? true),
		addedAt: item.addedAt || now,
		updatedAt: item.updatedAt || item.addedAt || now,
		barOrder: typeof item.barOrder === 'number' && Number.isFinite(item.barOrder) ? item.barOrder : undefined,
		type: separator ? 'SEPARATOR' : 'BOOKMARK',
		icon: separator ? undefined : item.icon,
		color: separator ? undefined : item.color,
		isSeparator: separator,
		hidden: item.hidden === true
	};
}


const _store = writable<BookmarkEntry[]>([]);

// 🔍 SEARCH: bookmarks hydration via coreModule settings
void (async () => {
	try {
		const file = await coreModule.loadSettings();
		const raw = (file.bookmarks as BookmarkEntry[]) ?? [];
		if (Array.isArray(raw) && raw.length > 0) {
			const seen = new Set<string>();
			const out: BookmarkEntry[] = [];
			for (const item of raw) {
				if (!isValidBookmark(item)) continue;
				const normalized = normalizeLoadedBookmark(item);
				if (!normalized) continue;
				if (normalized.isSeparator) { out.push(normalized); continue; }
				const key = normalizePathForCompare(normalized.path);
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(normalized);
			}
			_store.set(out);
		}
	} catch { /* keep defaults */ }
})();

function getNextBarOrder(beforeId?: string): number | undefined {
	const currentBookmarks = get(_store);
	const bookmarkOrders = get(_store)
		.map((bookmark) => bookmark.barOrder)
		.filter((order): order is number => typeof order === 'number' && Number.isFinite(order));
	const currentGroups = bookmarkGroupsStore.list();
	const groupOrders = currentGroups
		.map((group) => group.barOrder)
		.filter((order): order is number => typeof order === 'number' && Number.isFinite(order));
	const allOrders = [...bookmarkOrders, ...groupOrders].sort((a, b) => a - b);

	if (beforeId) {
		const targetOrder =
			currentBookmarks.find((bookmark) => bookmark.id === beforeId)?.barOrder ??
			currentGroups.find((group) => group.id === beforeId)?.barOrder;
		if (typeof targetOrder === 'number' && Number.isFinite(targetOrder)) {
			const previousLower = [...allOrders].reverse().find((order) => order < targetOrder);
			return typeof previousLower === 'number'
				? previousLower + (targetOrder - previousLower) / 2
				: Math.max(1, targetOrder / 2);
		}
		return undefined;
	}

	const maxOrder = Math.max(0, ...allOrders);
	if (maxOrder > 0) return maxOrder + 100;
	return (currentBookmarks.length + currentGroups.length + 1) * 100;
}

// Debounced persistence via coreModule settings
let saveTimer: ReturnType<typeof setTimeout> | null = null;
_store.subscribe((value) => {
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		void coreModule.saveSettings({ bookmarks: value });
	}, 250);
});

export const bookmarksStore = {
	subscribe: _store.subscribe,

	/** Get current list */
	list(): BookmarkEntry[] {
		return get(_store);
	},

	/** Find bookmark by path (case-insensitive) */
	findByPath(path: string): BookmarkEntry | undefined {
		const key = normalizePathForCompare(path);
		return get(_store).find((b) => !b.isSeparator && normalizePathForCompare(b.path) === key);
	}
};

export function addBookmark(entry: {
	path: string;
	name?: string;
	isDir?: boolean;
}): BookmarkEntry {
	const p = (entry.path ?? '').trim();
	if (!p) throw new Error('Bookmark path is empty');

	const existing = bookmarksStore.findByPath(p);
	if (existing) {
		// Update name if provided and different
		if (entry.name && safeName(entry.name) !== existing.name) {
			renameBookmark(existing.id, entry.name);
		}
		return bookmarksStore.findByPath(p)!;
	}

	const bookmark: BookmarkEntry = {
		id: newId(),
		path: p,
		name: safeName(entry.name ?? defaultNameFromPath(p)),
		isDir: entry.isDir ?? true,
		addedAt: Date.now(),
		updatedAt: Date.now(),
		// 🔍 SEARCH: "filesup new bookmark append right" | "filesup getNextBarOrder"
		// CRITICAL for next agent:
		// 1) New bookmarks need an explicit shared barOrder so the mixed group/bookmark strip appends them on the right.
		// 2) Use BOTH bookmark + group orders because they share one reorder space in the bar.
		// 3) Without barOrder, fallback sorting can float a brand-new bookmark to the left of previously reordered nodes.
		barOrder: getNextBarOrder(),
		type: 'BOOKMARK',
		hidden: false
	};

	_store.update((current) => [...current, bookmark]);
	return bookmark;
}

export function removeBookmark(pathOrId: string): void {
	_store.update((current) => {
		// Try by ID first, then by path
		const byId = current.find((b) => b.id === pathOrId);
		if (byId) {
			return current.filter((b) => b.id !== pathOrId);
		}
		return current.filter(
			(b) => normalizePathForCompare(b.path) !== normalizePathForCompare(pathOrId)
		);
	});
}

export function renameBookmark(id: string, name: string): void {
	const n = safeName(name);
	_store.update((list) =>
		list.map((b) => (b.id === id ? { ...b, name: n, updatedAt: Date.now() } : b))
	);
}

export function moveBookmark(fromIndex: number, toIndex: number): void {
	_store.update((list) => {
		if (fromIndex < 0 || fromIndex >= list.length) return list;
		if (toIndex < 0) toIndex = 0;
		if (toIndex >= list.length) toIndex = list.length - 1;
		if (fromIndex === toIndex) return list;

		const copy = list.slice();
		const [item] = copy.splice(fromIndex, 1);
		copy.splice(toIndex, 0, item);
		return copy;
	});
}

export function moveBookmarkById(
	bookmarkId: string,
	targetBookmarkId: string,
	position: 'before' | 'after'
): void {
	_store.update((list) => {
		const orderedBookmarks = list.filter((item) => !item.isSeparator);
		const sourceIndex = orderedBookmarks.findIndex((item) => item.id === bookmarkId);
		const targetIndex = orderedBookmarks.findIndex((item) => item.id === targetBookmarkId);

		if (sourceIndex < 0 || targetIndex < 0) return list;
		if (bookmarkId === targetBookmarkId) return list;

		const reordered = orderedBookmarks.slice();
		const [movedBookmark] = reordered.splice(sourceIndex, 1);
		const insertAtBase = reordered.findIndex((item) => item.id === targetBookmarkId);

		if (!movedBookmark || insertAtBase < 0) return list;

		const insertAt = position === 'after' ? insertAtBase + 1 : insertAtBase;
		reordered.splice(insertAt, 0, movedBookmark);

		let bookmarkCursor = 0;
		// 🔍 SEARCH: "filesup bookmark reorder separators"
		// CRITICAL for next agent:
		// 1) reorder only non-separator bookmarks
		// 2) project reordered bookmarks back into the full list so separators keep their visual slots
		// 3) bookmark-to-bookmark drag must not reshuffle separator placement
		return list.map((item) => {
			if (item.isSeparator) return item;
			const nextBookmark = reordered[bookmarkCursor++];
			return nextBookmark ?? item;
		});
	});
}

export function setBookmarkIcon(id: string, icon: BookmarkIcon | undefined): void {
	_store.update((list) =>
		list.map((b) => (b.id === id ? { ...b, icon, updatedAt: Date.now() } : b))
	);
}

export function setBookmarkColor(id: string, color: string | undefined): void {
	_store.update((list) =>
		list.map((b) => (b.id === id ? { ...b, color, updatedAt: Date.now() } : b))
	);
}

export function setBookmarkHidden(id: string, hidden: boolean): void {
	_store.update((list) =>
		list.map((b) => (b.id === id ? { ...b, hidden, updatedAt: Date.now() } : b))
	);
}

// 🔍 SEARCH: "filesup bookmark mixed bar order" | "setBookmarkBarOrders"
// CRITICAL for next agent:
// 1) Mixed group/bookmark reordering is persisted through barOrder, not array position.
// 2) Only touched ids are updated so existing metadata stays intact.
// 3) Cross-type drag relies on groups + bookmarks sharing the same numeric order space.
export function setBookmarkBarOrders(orderById: Record<string, number>): void {
	_store.update((list) =>
		list.map((bookmark) => {
			const nextOrder = orderById[bookmark.id];
			if (typeof nextOrder !== 'number' || !Number.isFinite(nextOrder)) return bookmark;
			if (bookmark.barOrder === nextOrder) return bookmark;
			return { ...bookmark, barOrder: nextOrder, updatedAt: Date.now() };
		})
	);
}

export function addSeparator(beforeId?: string): BookmarkEntry {
	const separator: BookmarkEntry = {
		id: newId(),
		path: '',
		name: '',
		isDir: false,
		addedAt: Date.now(),
		updatedAt: Date.now(),
		// 🔍 SEARCH: "filesup separator before bookmark" | "filesup addSeparator barOrder"
		// CRITICAL for next agent:
		// 1) Separators participate in the same mixed bar order as groups + bookmarks.
		// 2) Context-menu add inserts BEFORE the selected bookmark/group, so compute a barOrder between the previous node and the target.
		// 3) If the target has no explicit barOrder yet, leave separator barOrder undefined so legacy array order still drives it.
		barOrder: getNextBarOrder(beforeId),
		type: 'SEPARATOR',
		isSeparator: true,
		hidden: false
	};

	_store.update((list) => {
		if (!beforeId) return [...list, separator];
		const idx = list.findIndex((b) => b.id === beforeId);
		if (idx < 0) return [...list, separator];
		const copy = list.slice();
		copy.splice(idx, 0, separator);
		return copy;
	});

	return separator;
}

export function isBookmarked(path: string): boolean {
	return !!bookmarksStore.findByPath(path);
}

export function clearBookmarks(): void {
	_store.set([]);
}
