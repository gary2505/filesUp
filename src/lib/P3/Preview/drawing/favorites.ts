import { ALL_TOOLS, DRAW_TOOLS, getToolById } from './tools/tool-registry';
import { llog } from '$lib/system/logging/llog';
import { drawing } from '$lib/settings/registry';

export type DrawFavoriteKind = 'tool' | 'shape-preset';

export interface DrawFavorite {
	key: string;
	kind: DrawFavoriteKind;
	label: string;
	toolId?: string;
	shapePresetId?: string;
	createdAt: number;
}


export const DRAW_FAVORITES_UPDATED_EVENT = 'draw-favorites-updated';
export const DRAW_FAVORITE_APPLY_EVENT = 'draw-favorite-apply';
export const DRAW_FAVORITES_PRESET_OPEN_EVENT = 'draw-favorites-preset-open';

// 🔍 SEARCH: draw favorites in-memory cache backed by drawing module settings
// CRITICAL for next agent: _favoritesCache is loaded async on first access; sync callers get current snapshot
let _favoritesCache: DrawFavorite[] | null = null;
let _cacheLoaded = false;

async function ensureCacheLoaded(): Promise<DrawFavorite[]> {
	if (_cacheLoaded && _favoritesCache !== null) return _favoritesCache;
	_cacheLoaded = true;
	try {
		const file = await drawing.loadSettings();
		const stored = (file.favorites as Array<Partial<DrawFavorite>>) ?? [];
		if (Array.isArray(stored)) {
			_favoritesCache = stored
				.map((entry) => normalizeFavorite(entry))
				.filter((entry): entry is DrawFavorite => !!entry)
				.sort((a, b) => a.createdAt - b.createdAt);
		} else {
			_favoritesCache = [];
		}
	} catch {
		_favoritesCache = [];
	}
	return _favoritesCache;
}

// Kick off initial load immediately
void ensureCacheLoaded();

function isBrowser(): boolean {
	return typeof window !== 'undefined';
}

function resolveCanonicalToolId(rawToolId: string): string | null {
	if (!rawToolId) return null;
	const byId = getToolById(rawToolId);
	if (byId?.controllerTool) {
		const drawMatch = DRAW_TOOLS.find((tool) => tool.controllerTool === byId.controllerTool && !tool.action);
		return (drawMatch ?? byId).id;
	}
	const byControllerTool = ALL_TOOLS.find((tool) => tool.controllerTool === rawToolId && !tool.action);
	if (!byControllerTool?.controllerTool) return null;
	const drawMatch = DRAW_TOOLS.find((tool) => tool.controllerTool === byControllerTool.controllerTool && !tool.action);
	return (drawMatch ?? byControllerTool).id;
}

function normalizeFavorite(input: Partial<DrawFavorite>): DrawFavorite | null {
	if (!input || typeof input !== 'object') return null;
	if (typeof input.key !== 'string' || !input.key.trim()) return null;
	if (input.kind !== 'tool' && input.kind !== 'shape-preset') return null;
	if (typeof input.label !== 'string' || !input.label.trim()) return null;

	const normalized: DrawFavorite = {
		key: input.key,
		kind: input.kind,
		label: input.label,
		createdAt: Number.isFinite(input.createdAt) ? Number(input.createdAt) : Date.now()
	};

	if (normalized.kind === 'tool') {
		if (typeof input.toolId !== 'string' || !input.toolId.trim()) return null;
		const canonicalToolId = resolveCanonicalToolId(input.toolId);
		if (!canonicalToolId) return null;
		normalized.toolId = canonicalToolId;
		normalized.key = toolFavoriteKey(canonicalToolId);
	}

	if (normalized.kind === 'shape-preset') {
		if (typeof input.shapePresetId !== 'string' || !input.shapePresetId.trim()) return null;
		normalized.shapePresetId = input.shapePresetId;
	}

	return normalized;
}

function notifyFavoritesUpdated(): void {
	if (!isBrowser()) return;
	window.dispatchEvent(new CustomEvent(DRAW_FAVORITES_UPDATED_EVENT));
}

export function loadDrawFavorites(): DrawFavorite[] {
	return _favoritesCache ?? [];
}

export async function loadDrawFavoritesAsync(): Promise<DrawFavorite[]> {
	return ensureCacheLoaded();
}

export function saveDrawFavorites(favorites: DrawFavorite[]): void {
	const normalized = favorites
		.map((entry) => normalizeFavorite(entry))
		.filter((entry): entry is DrawFavorite => !!entry)
		.sort((a, b) => a.createdAt - b.createdAt);
	_favoritesCache = normalized;
	void drawing.saveSettings({ favorites: normalized });
	notifyFavoritesUpdated();
}

export function upsertDrawFavorite(favorite: DrawFavorite): DrawFavorite[] {
	const normalized = normalizeFavorite(favorite);
	if (!normalized) {
		return loadDrawFavorites();
	}
	const current = loadDrawFavorites();
	const next = current.filter((entry) => entry.key !== normalized.key);
	next.push(normalized);
	saveDrawFavorites(next);
	return next;
}

export function removeDrawFavorite(key: string): DrawFavorite[] {
	if (!key) return loadDrawFavorites();
	const current = loadDrawFavorites();
	const next = current.filter((entry) => entry.key !== key);
	saveDrawFavorites(next);
	return next;
}

export function isDrawFavorite(key: string): boolean {
	if (!key) return false;
	return loadDrawFavorites().some((entry) => entry.key === key);
}

export function dispatchApplyDrawFavorite(key: string): void {
	if (!isBrowser() || !key) return;
	window.dispatchEvent(new CustomEvent(DRAW_FAVORITE_APPLY_EVENT, { detail: { key } }));
}

export function dispatchOpenDrawFavoritesPreset(key?: string): void {
	if (!isBrowser()) return;
	window.dispatchEvent(new CustomEvent(DRAW_FAVORITES_PRESET_OPEN_EVENT, { detail: { key } }));
}

export function toolFavoriteKey(toolId: string): string {
	return `tool:${toolId}`;
}

export function shapePresetFavoriteKey(shapePresetId: string): string {
	return `shape-preset:${shapePresetId}`;
}
