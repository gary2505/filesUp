import { writable, get } from 'svelte/store';
import { coreModule } from '$lib/settings/registry';

export interface GroupItem {
	/** Stable node id for cut/copy/paste/separators */
	id: string;
	/** Folder menu node type */
	type?: 'BOOKMARK' | 'SEPARATOR';
	/** Path to file/folder */
	path: string;
	/** Display name */
	name: string;
	/** Is directory */
	isDir: boolean;
	/** Order within group */
	order: number;
	/** When added to group */
	addedAt: number;
}

export interface BookmarkGroup {
	id: string;
	name: string;
	/** Color hex (e.g., #ef4444) */
	color: string;
	/** Opacity 20-100 */
	opacity: number;
	/** Hover opacity 20-100 */
	hoverOpacity: number;
	/** Items in this group */
	items: GroupItem[];
	/** Creation timestamp */
	createdAt: number;
	/** Last updated */
	updatedAt: number;
	/** Shared strip order with bookmark chips */
	barOrder?: number;
	/** Is this the auto-created favorites group */
	isFavorites?: boolean;
	/** Collapsed state in UI */
	collapsed?: boolean;
}

const STORAGE_KEY = 'bookmarkGroups'; // settings.ts key

function newId(): string {
	try {
		return crypto.randomUUID();
	} catch {
		return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
	}
}

// Preset colors for groups
export const GROUP_COLORS = [
	'#ef4444', // red
	'#f97316', // orange
	'#eab308', // yellow
	'#22c55e', // green
	'#14b8a6', // teal
	'#3b82f6', // blue
	'#8b5cf6', // purple
	'#ec4899', // pink
	'#6b7280', // gray
	'#ffffff' // white
];

// 🔍 SEARCH: "filesup group hover opacity defaults" | "filesup group opacity migration"
// CRITICAL for next agent:
// 1) New bookmark groups default to 40% base opacity and 100% hover opacity.
// 2) Older persisted groups are migrated by filling missing hoverOpacity during load.
// 3) Keep store-level defaults aligned with the modal defaults so preview and saved data match.
export const DEFAULT_GROUP_OPACITY = 40;
export const DEFAULT_GROUP_HOVER_OPACITY = 100;

export const GROUP_OPACITIES = [20, 40, 60, 80, 100];

function normalizeOpacity(value: unknown, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.min(100, Math.max(20, Math.round(value)));
}

function normalizeGroupItem(item: unknown, order: number): GroupItem | null {
	if (!item || typeof item !== 'object') return null;
	const raw = item as Partial<GroupItem>;
	const isSeparator = raw.type === 'SEPARATOR';
	const path = typeof raw.path === 'string' ? raw.path : '';
	if (!isSeparator && !path.trim()) return null;
	return {
		id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
		type: isSeparator ? 'SEPARATOR' : 'BOOKMARK',
		path: isSeparator ? '' : path,
		name: isSeparator ? '' : (typeof raw.name === 'string' ? raw.name : path.split(/[\\/]/).pop() || 'Bookmark'),
		isDir: isSeparator ? false : (raw.isDir ?? true),
		order,
		addedAt: raw.addedAt || Date.now()
	};
}

function loadInitialGroups(): BookmarkGroup[] { return []; } // kept for compatibility, no longer used

const _store = writable<BookmarkGroup[]>([]);

// 🔍 SEARCH: bookmark groups hydration via coreModule settings
void (async () => {
	try {
		const file = await coreModule.loadSettings();
		const raw = (file.bookmarkGroups as Partial<BookmarkGroup>[]) ?? [];
		if (Array.isArray(raw) && raw.length > 0) {
			const groups: BookmarkGroup[] = raw
				.filter((group): group is Partial<BookmarkGroup> => !!group && typeof group === 'object')
				.map((group) => ({
					id: typeof group.id === 'string' && group.id ? group.id : newId(),
					name: typeof group.name === 'string' && group.name.trim() ? group.name.slice(0, 50) : 'New Group',
					color: typeof group.color === 'string' && group.color ? group.color : GROUP_COLORS[0],
					opacity: normalizeOpacity(group.opacity, DEFAULT_GROUP_OPACITY),
					hoverOpacity: normalizeOpacity(group.hoverOpacity, DEFAULT_GROUP_HOVER_OPACITY),
					items: Array.isArray(group.items)
						? group.items.map((item, index) => normalizeGroupItem(item, index)).filter((item): item is GroupItem => !!item)
						: [],
					createdAt: group.createdAt || Date.now(),
					updatedAt: group.updatedAt || group.createdAt || Date.now(),
					barOrder: typeof group.barOrder === 'number' && Number.isFinite(group.barOrder) ? group.barOrder : undefined,
					isFavorites: group.isFavorites === true,
					collapsed: group.collapsed === true
				}));
			_store.set(groups);
		}
	} catch { /* keep defaults */ }
})();

// Debounced persistence via coreModule settings
let saveTimer: ReturnType<typeof setTimeout> | null = null;
_store.subscribe((value) => {
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		void coreModule.saveSettings({ bookmarkGroups: value });
	}, 250);
});

export const bookmarkGroupsStore = {
	subscribe: _store.subscribe,

	list(): BookmarkGroup[] {
		return get(_store);
	},

	getById(id: string): BookmarkGroup | undefined {
		return get(_store).find((g) => g.id === id);
	},

	/** Get all groups that contain a specific path */
	getGroupsForPath(path: string): BookmarkGroup[] {
		const normalizedPath = path.toLowerCase().replace(/\\/g, '/');
		return get(_store).filter((g) =>
			g.items.some((item) => item.path.toLowerCase().replace(/\\/g, '/') === normalizedPath)
		);
	}
};

export function createGroup(data: {
	name: string;
	color: string;
	opacity: number;
	hoverOpacity: number;
}): BookmarkGroup {
	const name = (data.name ?? '').trim() || 'New Group';

	const group: BookmarkGroup = {
		id: newId(),
		name: name.slice(0, 50),
		color: data.color || GROUP_COLORS[0],
		opacity: normalizeOpacity(data.opacity, DEFAULT_GROUP_OPACITY),
		hoverOpacity: normalizeOpacity(data.hoverOpacity, DEFAULT_GROUP_HOVER_OPACITY),
		items: [],
		createdAt: Date.now(),
		updatedAt: Date.now()
	};

	_store.update((groups) => [...groups, group]);
	return group;
}

export function updateGroup(
	id: string,
	data: Partial<Pick<BookmarkGroup, 'name' | 'color' | 'opacity' | 'hoverOpacity' | 'collapsed'>>
): void {
	_store.update((groups) =>
		groups.map((g) => {
			if (g.id !== id) return g;
			return {
				...g,
				...data,
				opacity:
					data.opacity !== undefined
						? normalizeOpacity(data.opacity, g.opacity)
						: g.opacity,
				hoverOpacity:
					data.hoverOpacity !== undefined
						? normalizeOpacity(data.hoverOpacity, g.hoverOpacity)
						: g.hoverOpacity,
				name: data.name !== undefined ? (data.name.trim() || g.name).slice(0, 50) : g.name,
				updatedAt: Date.now()
			};
		})
	);
}

export function deleteGroup(id: string): void {
	_store.update((groups) => groups.filter((g) => g.id !== id));
}

export function duplicateGroup(id: string): BookmarkGroup | null {
	const original = bookmarkGroupsStore.getById(id);
	if (!original) return null;

	const copy: BookmarkGroup = {
		...original,
		id: newId(),
		name: `${original.name} (copy)`.slice(0, 50),
		items: original.items.map((item) => ({ ...item })),
		createdAt: Date.now(),
		updatedAt: Date.now(),
		isFavorites: false
	};

	_store.update((groups) => [...groups, copy]);
	return copy;
}

export function addItemToGroup(
	groupId: string,
	item: { path: string; name: string; isDir: boolean }
): boolean {
	const normalizedPath = item.path.toLowerCase().replace(/\\/g, '/');
	let added = false;

	_store.update((groups) =>
		groups.map((g) => {
			if (g.id !== groupId) return g;

			// Check if already exists
			const exists = g.items.some(
				(i) => i.type !== 'SEPARATOR' && i.path.toLowerCase().replace(/\\/g, '/') === normalizedPath
			);

			if (exists) {
				added = false;
				return g;
			}

			added = true;
			const newItem: GroupItem = {
				id: newId(),
				type: 'BOOKMARK',
				path: item.path,
				name: item.name,
				isDir: item.isDir,
				order: g.items.length,
				addedAt: Date.now()
			};

			return {
				...g,
				items: [...g.items, newItem],
				updatedAt: Date.now()
			};
		})
	);

	return added;
}

export function addSeparatorToGroup(groupId: string): GroupItem | null {
	let addedItem: GroupItem | null = null;
	_store.update((groups) =>
		groups.map((g) => {
			if (g.id !== groupId) return g;
			addedItem = {
				id: newId(),
				type: 'SEPARATOR',
				path: '',
				name: '',
				isDir: false,
				order: g.items.length,
				addedAt: Date.now()
			};
			return {
				...g,
				items: [...g.items, addedItem],
				updatedAt: Date.now()
			};
		})
	);
	return addedItem;
}

export function removeItemFromGroup(groupId: string, path: string): void {
	const normalizedPath = path.toLowerCase().replace(/\\/g, '/');

	_store.update((groups) =>
		groups.map((g) => {
			if (g.id !== groupId) return g;
			return {
				...g,
				items: g.items.filter((i) => i.path.toLowerCase().replace(/\\/g, '/') !== normalizedPath),
				updatedAt: Date.now()
			};
		})
	);
}

export function removeItemFromGroupById(groupId: string, itemId: string): void {
	_store.update((groups) =>
		groups.map((g) => {
			if (g.id !== groupId) return g;
			return {
				...g,
				items: g.items
					.filter((item) => item.id !== itemId)
					.map((item, index) => ({ ...item, order: index })),
				updatedAt: Date.now()
			};
		})
	);
}

export function moveItemWithinGroup(groupId: string, fromIndex: number, toIndex: number): void {
	_store.update((groups) =>
		groups.map((g) => {
			if (g.id !== groupId) return g;
			if (fromIndex < 0 || fromIndex >= g.items.length) return g;
			if (toIndex < 0) toIndex = 0;
			if (toIndex >= g.items.length) toIndex = g.items.length - 1;
			if (fromIndex === toIndex) return g;

			const items = g.items.slice();
			const [item] = items.splice(fromIndex, 1);
			items.splice(toIndex, 0, item);

			// Update order values
			items.forEach((item, idx) => {
				item.order = idx;
			});

			return { ...g, items, updatedAt: Date.now() };
		})
	);
}

export function reorderGroups(fromIndex: number, toIndex: number): void {
	_store.update((groups) => {
		if (fromIndex < 0 || fromIndex >= groups.length) return groups;
		if (toIndex < 0) toIndex = 0;
		if (toIndex >= groups.length) toIndex = groups.length - 1;
		if (fromIndex === toIndex) return groups;

		const copy = groups.slice();
		const [group] = copy.splice(fromIndex, 1);
		copy.splice(toIndex, 0, group);
		return copy;
	});
}

// 🔍 SEARCH: "filesup group mixed bar order" | "setGroupBarOrders"
// CRITICAL for next agent:
// 1) Group chips share the same barOrder space as bookmarks for cross-lane drag.
// 2) This setter updates persisted presentation order only; group contents are untouched.
// 3) Keep bulk writes idempotent to avoid reactive churn during drag-drop commits.
export function setGroupBarOrders(orderById: Record<string, number>): void {
	_store.update((groups) =>
		groups.map((group) => {
			const nextOrder = orderById[group.id];
			if (typeof nextOrder !== 'number' || !Number.isFinite(nextOrder)) return group;
			if (group.barOrder === nextOrder) return group;
			return { ...group, barOrder: nextOrder, updatedAt: Date.now() };
		})
	);
}

/** Check if path exists in a specific group */
export function isInGroup(groupId: string, path: string): boolean {
	const group = bookmarkGroupsStore.getById(groupId);
	if (!group) return false;
	const normalizedPath = path.toLowerCase().replace(/\\/g, '/');
	return group.items.some((i) => i.path.toLowerCase().replace(/\\/g, '/') === normalizedPath);
}

/** Create favorites group if it doesn't exist */
export function ensureFavoritesGroup(): BookmarkGroup {
	const existing = get(_store).find((g) => g.isFavorites);
	if (existing) return existing;

	const favorites: BookmarkGroup = {
		id: newId(),
		name: 'Favorites',
		color: '#eab308',
		opacity: DEFAULT_GROUP_OPACITY,
		hoverOpacity: DEFAULT_GROUP_HOVER_OPACITY,
		items: [],
		createdAt: Date.now(),
		updatedAt: Date.now(),
		isFavorites: true
	};

	_store.update((groups) => [favorites, ...groups]);
	return favorites;
}
