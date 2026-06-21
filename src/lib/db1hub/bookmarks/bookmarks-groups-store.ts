import { writable, get } from 'svelte/store';
import { db1hub } from '$lib/settings/registry';

export interface GroupItem {
	id: string;
	type?: 'BOOKMARK' | 'SEPARATOR';
	path: string;
	name: string;
	isDir: boolean;
	order: number;
	addedAt: number;
}

export interface BookmarkGroup {
	id: string;
	name: string;
	color: string;
	opacity: number;
	hoverColor: string;
	hoverOpacity: number;
	hoverLinked: boolean;
	items: GroupItem[];
	createdAt: number;
	updatedAt: number;
	barOrder?: number;
	isFavorites?: boolean;
	collapsed?: boolean;
}


function newId(): string {
	try {
		return crypto.randomUUID();
	} catch {
		return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
	}
}

export const GROUP_COLORS = [
	'#ef4444',
	'#f97316',
	'#eab308',
	'#22c55e',
	'#14b8a6',
	'#3b82f6',
	'#8b5cf6',
	'#ec4899',
	'#6b7280',
	'#ffffff'
];

// 🔍 SEARCH: "db1hub group hover opacity defaults" | "db1hub group opacity migration"
// CRITICAL for next agent:
// 1) New DB1Hub bookmark groups default to 40% base opacity and 100% hover opacity.
// 2) Older persisted groups are migrated by filling missing hoverOpacity during load.
// 3) Keep store-level defaults aligned with the modal defaults so preview and saved data match.
export const DEFAULT_GROUP_OPACITY = 40;
export const DEFAULT_GROUP_HOVER_OPACITY = 100;

export const GROUP_OPACITIES = [20, 40, 60, 80, 100];

function normalizeHexColor(value: unknown, fallback: string): string {
	if (typeof value !== 'string') return fallback;
	const normalized = value.trim();
	return /^#[0-9a-f]{6}$/i.test(normalized) ? normalized : fallback;
}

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


function normalizeGroup(group: Partial<BookmarkGroup>): BookmarkGroup {
	const color = normalizeHexColor(group.color, GROUP_COLORS[0]);
	const hoverLinked = group.hoverLinked !== false;
	const hoverColor = normalizeHexColor(group.hoverColor, color);
	return {
		id: typeof group.id === 'string' && group.id ? group.id : newId(),
		name: typeof group.name === 'string' && group.name.trim() ? group.name.slice(0, 50) : 'New Group',
		color,
		opacity: normalizeOpacity(group.opacity, DEFAULT_GROUP_OPACITY),
		hoverColor: hoverLinked ? color : hoverColor,
		hoverOpacity: normalizeOpacity(group.hoverOpacity, DEFAULT_GROUP_HOVER_OPACITY),
		hoverLinked,
		items: Array.isArray(group.items)
			? group.items.map((item, index) => normalizeGroupItem(item, index)).filter((item): item is GroupItem => !!item)
			: [],
		createdAt: group.createdAt || Date.now(),
		updatedAt: group.updatedAt || group.createdAt || Date.now(),
		barOrder: typeof group.barOrder === 'number' && Number.isFinite(group.barOrder) ? group.barOrder : undefined,
		isFavorites: group.isFavorites === true,
		collapsed: group.collapsed === true
	};
}

const _store = writable<BookmarkGroup[]>([]);

// 🔍 SEARCH: db1hub bookmark groups hydration via db1hub settings module
void (async () => {
	try {
		const file = await db1hub.loadSettings();
		const raw = (file.bookmarkGroups as Partial<BookmarkGroup>[]) ?? [];
		if (Array.isArray(raw) && raw.length > 0) {
			_store.set(raw.filter((g): g is Partial<BookmarkGroup> => !!g && typeof g === 'object').map(normalizeGroup));
		}
	} catch { /* keep defaults */ }
})();

let saveTimer: ReturnType<typeof setTimeout> | null = null;
_store.subscribe((value) => {
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		void db1hub.saveSettings({ bookmarkGroups: value });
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
	hoverColor: string;
	hoverOpacity: number;
	hoverLinked: boolean;
	barOrder?: number;
}): BookmarkGroup {
	const name = (data.name ?? '').trim() || 'New Group';
	const color = normalizeHexColor(data.color, GROUP_COLORS[0]);
	const hoverLinked = data.hoverLinked !== false;
	const hoverColor = normalizeHexColor(data.hoverColor, color);
	const barOrder =
		typeof data.barOrder === 'number' && Number.isFinite(data.barOrder)
			? data.barOrder
			: undefined;

	const group: BookmarkGroup = {
		id: newId(),
		name: name.slice(0, 50),
		color,
		opacity: normalizeOpacity(data.opacity, DEFAULT_GROUP_OPACITY),
		hoverColor: hoverLinked ? color : hoverColor,
		hoverOpacity: normalizeOpacity(data.hoverOpacity, DEFAULT_GROUP_HOVER_OPACITY),
		hoverLinked,
		items: [],
		createdAt: Date.now(),
		updatedAt: Date.now(),
		barOrder
	};

	_store.update((groups) => [...groups, group]);
	return group;
}

export function updateGroup(
	id: string,
	data: Partial<Pick<BookmarkGroup, 'name' | 'color' | 'opacity' | 'hoverColor' | 'hoverOpacity' | 'hoverLinked' | 'collapsed'>>
): void {
	_store.update((groups) =>
		groups.map((g) => {
			if (g.id !== id) return g;
			const nextColor =
				data.color !== undefined
					? normalizeHexColor(data.color, g.color)
					: g.color;
			const nextHoverLinked = data.hoverLinked !== undefined ? data.hoverLinked : g.hoverLinked;
			const requestedHoverColor =
				data.hoverColor !== undefined
					? normalizeHexColor(data.hoverColor, g.hoverColor)
					: g.hoverColor;
			return {
				...g,
				...data,
				color: nextColor,
				opacity:
					data.opacity !== undefined
						? normalizeOpacity(data.opacity, g.opacity)
						: g.opacity,
				hoverColor: nextHoverLinked ? nextColor : requestedHoverColor,
				hoverOpacity:
					data.hoverOpacity !== undefined
						? normalizeOpacity(data.hoverOpacity, g.hoverOpacity)
						: g.hoverOpacity,
				hoverLinked: nextHoverLinked,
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

// 🔍 SEARCH: "db1hub group mixed bar order" | "setGroupBarOrders"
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

export function isInGroup(groupId: string, path: string): boolean {
	const group = bookmarkGroupsStore.getById(groupId);
	if (!group) return false;
	const normalizedPath = path.toLowerCase().replace(/\\/g, '/');
	return group.items.some((i) => i.path.toLowerCase().replace(/\\/g, '/') === normalizedPath);
}

export function ensureFavoritesGroup(): BookmarkGroup {
	const existing = get(_store).find((g) => g.isFavorites);
	if (existing) return existing;

	const favorites: BookmarkGroup = {
		id: newId(),
		name: 'Favorites',
		color: '#eab308',
		opacity: DEFAULT_GROUP_OPACITY,
		hoverColor: '#eab308',
		hoverOpacity: DEFAULT_GROUP_HOVER_OPACITY,
		hoverLinked: true,
		items: [],
		createdAt: Date.now(),
		updatedAt: Date.now(),
		isFavorites: true
	};

	_store.update((groups) => [favorites, ...groups]);
	return favorites;
}
