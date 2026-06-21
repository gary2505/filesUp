// FILE: src/lib/db1hub/services/mssql-favorites.ts
// PURPOSE: Per-user MSSQL type favorites stored in popular-mssql-types.json.
//          Uses stable id+params schema. Create-on-first-change, not on first load.
// 🔍 SEARCH: "mssql favorites service" | "popular-mssql-types schema"

import { mssqlFavorites } from '$lib/settings/registry';
import defaultPopular from '../types/mssql-type-popular.json';

export const SCHEMA_VERSION = 1;

export type MssqlFavoriteKind = 'simple' | 'parametric';

export interface MssqlFavorite {
	id: string;        // lowercase sql token: "int", "nvarchar", "decimal"
	kind: MssqlFavoriteKind;
	params?: {
		length?: number | 'MAX';
		precision?: number;
		scale?: number;
	};
}

export interface MssqlFavoritesFile {
	schemaVersion: number;
	updatedAt: string;
	favorites: MssqlFavorite[];
}

// ── TypeEntry ↔ MssqlFavorite conversion ──────────────────────────────────────
interface LegacyTypeEntry { sqlToken: string; size: string; scale: string; }

function toFavorite(entry: LegacyTypeEntry): MssqlFavorite {
	const id = entry.sqlToken.toLowerCase();
	const hasSize = entry.size !== '' && entry.size !== null;
	const hasScale = entry.scale !== '' && entry.scale !== null;
	if (!hasSize && !hasScale) return { id, kind: 'simple' };

	const params: MssqlFavorite['params'] = {};
	if (hasSize) {
		params.length = entry.size.toUpperCase() === 'MAX' ? 'MAX' : Number(entry.size);
	}
	if (hasScale) {
		// size = precision, scale = scale for DECIMAL-style types
		if (hasSize && !isNaN(Number(entry.size))) {
			params.precision = Number(entry.size);
			delete params.length;
		}
		params.scale = Number(entry.scale);
	}
	return { id, kind: 'parametric', params };
}

export function favoriteToLabel(fav: MssqlFavorite): string {
	if (fav.kind === 'simple' || !fav.params) return fav.id.toUpperCase();
	const p = fav.params;
	if (p.precision !== undefined && p.scale !== undefined) {
		return `${fav.id.toUpperCase()}(${p.precision},${p.scale})`;
	}
	if (p.length !== undefined) {
		return `${fav.id.toUpperCase()}(${p.length})`;
	}
	return fav.id.toUpperCase();
}

export function favoriteToEntry(fav: MssqlFavorite): LegacyTypeEntry {
	if (fav.kind === 'simple' || !fav.params) {
		return { sqlToken: fav.id.toUpperCase(), size: '', scale: '' };
	}
	const p = fav.params;
	if (p.precision !== undefined) {
		return { sqlToken: fav.id.toUpperCase(), size: String(p.precision), scale: String(p.scale ?? 0) };
	}
	if (p.length !== undefined) {
		return { sqlToken: fav.id.toUpperCase(), size: String(p.length), scale: '' };
	}
	return { sqlToken: fav.id.toUpperCase(), size: '', scale: '' };
}

// ── Defaults ──────────────────────────────────────────────────────────────────
function buildDefaults(): MssqlFavorite[] {
	return (defaultPopular as LegacyTypeEntry[]).map(toFavorite);
}

// ── Load / save ───────────────────────────────────────────────────────────────
let _cache: MssqlFavoritesFile | null = null;

export async function loadMssqlFavorites(): Promise<MssqlFavorite[]> {
	if (!_cache) {
		const file = await mssqlFavorites.loadSettings();
		const raw = file as Partial<MssqlFavoritesFile>;
		if (raw.schemaVersion === SCHEMA_VERSION && Array.isArray(raw.favorites)) {
			_cache = raw as MssqlFavoritesFile;
		}
	}
	if (_cache && _cache.favorites.length > 0) return _cache.favorites;
	return buildDefaults();
}

// CRITICAL: create file only on first user change, not on first load.
export function saveMssqlFavorites(favorites: MssqlFavorite[]): void {
	const now = new Date().toISOString();
	_cache = { schemaVersion: SCHEMA_VERSION, updatedAt: now, favorites };
	void mssqlFavorites.saveSettings(_cache as unknown as Record<string, unknown>);
}
