// FILE: src/lib/features/pdf-js-v2/services/font-favorites.ts
// PURPOSE: Per-OS font favorites — default popular lists, full Windows-11 font list,
//          load/save via fontFavorites module settings (create on first user change).
// 🔍 SEARCH: "font favorites per-os" | "popular-font-family schema"

import { fontFavorites } from '$lib/settings/registry';
import { globalOSInfo } from '$lib/stores/platform-store';

export const SCHEMA_VERSION = 1;

export type OsKey = 'windows' | 'linux' | 'macos';

export interface FontFavoritesFile {
	schemaVersion: number;
	updatedAt: string;
	favoritesByOs: Record<OsKey, string[]>;
}

// ── Default popular lists per OS ──────────────────────────────────────────────
const DEFAULT_WINDOWS: string[] = [
	'Arial', 'Segoe UI', 'Calibri', 'Cambria', 'Verdana',
	'Georgia', 'Times New Roman', 'Courier New', 'Tahoma', 'Trebuchet MS',
	'Consolas', 'Roboto', 'Open Sans', 'Lato', 'Montserrat'
];

const DEFAULT_LINUX: string[] = [
	'Roboto', 'Open Sans', 'Lato', 'DejaVu Sans', 'Liberation Sans',
	'Noto Sans', 'Ubuntu', 'Cantarell', 'Source Sans 3', 'Fira Sans'
];

const DEFAULT_MACOS: string[] = [
	'Arial', 'Helvetica Neue', 'SF Pro Text', 'Georgia', 'Avenir Next',
	'Gill Sans', 'Futura', 'Palatino', 'Optima', 'Roboto'
];

// ── Full "All fonts" catalog per OS (Windows 11 baseline) ─────────────────────
// Load-on-demand (only when user opens All tab).
export const ALL_FONTS_WINDOWS: string[] = [
	'Agency FB', 'Algerian', 'Arial', 'Arial Black', 'Arial Narrow', 'Arial Rounded MT Bold',
	'Bahnschrift', 'Baskerville Old Face', 'Bauhaus 93', 'Bell MT', 'Berlin Sans FB',
	'Bernard MT Condensed', 'Blackadder ITC', 'Bodoni MT', 'Book Antiqua', 'Bookman Old Style',
	'Bookshelf Symbol 7', 'Bradley Hand ITC', 'Britannic Bold', 'Broadway', 'Brush Script MT',
	'Calibri', 'Californian FB', 'Calisto MT', 'Cambria', 'Cambria Math', 'Candara', 'Castellar',
	'Centaur', 'Century', 'Century Gothic', 'Century Schoolbook', 'Chiller', 'Colonna MT',
	'Comic Sans MS', 'Consolas', 'Constantia', 'Cooper Black', 'Copperplate Gothic Bold',
	'Copperplate Gothic Light', 'Corbel', 'Courier New', 'Curlz MT', 'Dubai',
	'Ebrima', 'Edwardian Script ITC', 'Elephant', 'Engravers MT', 'Eras Bold ITC',
	'Eras Demi ITC', 'Eras Light ITC', 'Eras Medium ITC', 'Felix Titling', 'Footlight MT Light',
	'Forte', 'Franklin Gothic Book', 'Franklin Gothic Demi', 'Franklin Gothic Heavy',
	'Franklin Gothic Medium', 'Freestyle Script', 'French Script MT', 'Garamond', 'Gautami',
	'Georgia', 'Gigi', 'Gill Sans MT', 'Gloucester MT Extra Condensed', 'Goudy Old Style',
	'Goudy Stout', 'Haettenschweiler', 'Harlow Solid Italic', 'Harrington', 'High Tower Text',
	'HoloLens MDL2 Assets', 'Impact', 'Imprint MT Shadow', 'Informal Roman', 'Ink Free',
	'Javanese Text', 'Jokerman', 'Juice ITC', 'Kristen ITC', 'Kunstler Script',
	'Lao UI', 'Latha', 'Leelawadee', 'Leelawadee UI', 'Lucida Bright', 'Lucida Calligraphy',
	'Lucida Console', 'Lucida Fax', 'Lucida Handwriting', 'Lucida Sans', 'Lucida Sans Typewriter',
	'Lucida Sans Unicode', 'Magneto', 'Maiandra GD', 'Malgun Gothic', 'Mangal',
	'Marlett', 'Matura MT Script Capitals', 'Microsoft Himalaya', 'Microsoft JhengHei',
	'Microsoft New Tai Lue', 'Microsoft PhagsPa', 'Microsoft Sans Serif', 'Microsoft Tai Le',
	'Microsoft Uighur', 'Microsoft YaHei', 'Microsoft Yi Baiti', 'MingLiU', 'Mistral',
	'Modern No. 20', 'Mongolian Baiti', 'Monotype Corsiva', 'MS Gothic', 'MS Outlook',
	'MS PGothic', 'MS Reference Sans Serif', 'MS Reference Specialty', 'MS UI Gothic',
	'MT Extra', 'MV Boli', 'Myanmar Text', 'Niagara Engraved', 'Niagara Solid', 'Nirmala UI',
	'OCR A Extended', 'Old English Text MT', 'Onyx', 'Palace Script MT', 'Palatino Linotype',
	'Papyrus', 'Parchment', 'Perpetua', 'Perpetua Titling MT', 'Playbill', 'Poor Richard',
	'Pristina', 'Rage Italic', 'Ravie', 'Rockwell', 'Rockwell Condensed', 'Rockwell Extra Bold',
	'Script MT Bold', 'Segoe MDL2 Assets', 'Segoe Print', 'Segoe Script', 'Segoe UI',
	'Segoe UI Emoji', 'Segoe UI Historic', 'Segoe UI Symbol', 'Showcard Gothic', 'Shruti',
	'SimSun', 'Sitka', 'Snap ITC', 'Stencil', 'Sylfaen', 'Symbol', 'Tahoma',
	'Tempus Sans ITC', 'Times New Roman', 'Trebuchet MS', 'Tunga', 'Tw Cen MT',
	'Utsaah', 'Vani', 'Verdana', 'Vijaya', 'Viner Hand ITC', 'Vivaldi', 'Webdings',
	'Wide Latin', 'Wingdings', 'Wingdings 2', 'Wingdings 3', 'Yu Gothic', 'Yu Mincho'
].sort((a, b) => a.localeCompare(b));

export const ALL_FONTS_LINUX: string[] = [
	'Cantarell', 'DejaVu Sans', 'DejaVu Sans Mono', 'DejaVu Serif',
	'Droid Sans', 'Droid Serif', 'Fira Mono', 'Fira Sans',
	'FreeMono', 'FreeSans', 'FreeSerif',
	'Lato', 'Liberation Mono', 'Liberation Sans', 'Liberation Serif',
	'Linux Libertine', 'Noto Mono', 'Noto Sans', 'Noto Serif',
	'Open Sans', 'Oxygen', 'Oxygen Mono',
	'Roboto', 'Roboto Condensed', 'Roboto Mono', 'Roboto Slab',
	'Source Code Pro', 'Source Sans 3', 'Source Serif 4',
	'Ubuntu', 'Ubuntu Condensed', 'Ubuntu Mono',
].sort((a, b) => a.localeCompare(b));

export const ALL_FONTS_MACOS: string[] = [
	'American Typewriter', 'Andale Mono', 'Arial', 'Arial Black', 'Arial Narrow',
	'Arial Rounded MT Bold', 'Avenir', 'Avenir Next', 'Avenir Next Condensed',
	'Baskerville', 'Big Caslon', 'Bodoni 72', 'Bradley Hand', 'Brush Script MT',
	'Chalkboard', 'Chalkboard SE', 'Chalkduster', 'Charter', 'Cochin',
	'Comic Sans MS', 'Copperplate', 'Courier', 'Courier New', 'Damascus',
	'Didot', 'DIN Alternate', 'DIN Condensed', 'Futura', 'Geneva',
	'Georgia', 'Gill Sans', 'Gujarati Sangam MN', 'Helvetica', 'Helvetica Neue',
	'Herculanum', 'Hoefler Text', 'Impact', 'Iowan Old Style',
	'Lucida Grande', 'Luminari', 'Marker Felt', 'Menlo',
	'Monaco', 'New York', 'Noteworthy', 'Optima', 'Palatino',
	'Papyrus', 'Phosphate', 'Rockwell', 'SF Compact', 'SF Compact Rounded',
	'SF Mono', 'SF Pro', 'SF Pro Rounded', 'SF Pro Text', 'Silom', 'Skia',
	'Snell Roundhand', 'Superclarendon', 'Symbol', 'Tahoma', 'Times New Roman',
	'Trattatello', 'Trebuchet MS', 'Verdana', 'Webdings', 'Wingdings', 'Zapf Chancery'
].sort((a, b) => a.localeCompare(b));

// ── Current OS helpers ────────────────────────────────────────────────────────
export function currentOsKey(): OsKey {
	const os = globalOSInfo()?.os;
	if (os === 'macos') return 'macos';
	if (os === 'linux') return 'linux';
	return 'windows'; // default
}

export function defaultFavoritesForOs(osKey: OsKey): string[] {
	if (osKey === 'linux') return [...DEFAULT_LINUX];
	if (osKey === 'macos') return [...DEFAULT_MACOS];
	return [...DEFAULT_WINDOWS];
}

export function allFontsForOs(osKey: OsKey): string[] {
	if (osKey === 'linux') return ALL_FONTS_LINUX;
	if (osKey === 'macos') return ALL_FONTS_MACOS;
	return ALL_FONTS_WINDOWS;
}

// ── Load / save ───────────────────────────────────────────────────────────────

let _cache: FontFavoritesFile | null = null;

export async function loadFontFavorites(): Promise<string[]> {
	const osKey = currentOsKey();
	if (!_cache) {
		const file = await fontFavorites.loadSettings();
		const raw = file as Partial<FontFavoritesFile>;
		if (raw.schemaVersion === SCHEMA_VERSION && raw.favoritesByOs) {
			_cache = raw as FontFavoritesFile;
		}
	}
	const list = _cache?.favoritesByOs?.[osKey];
	if (Array.isArray(list) && list.length > 0) return list;
	return defaultFavoritesForOs(osKey);
}

// CRITICAL: create file only on first user change, not on first load.
export function saveFontFavorites(list: string[]): void {
	const osKey = currentOsKey();
	const now = new Date().toISOString();

	if (!_cache) {
		_cache = {
			schemaVersion: SCHEMA_VERSION,
			updatedAt: now,
			favoritesByOs: {
				windows: [...DEFAULT_WINDOWS],
				linux: [...DEFAULT_LINUX],
				macos: [...DEFAULT_MACOS],
				[osKey]: list
			}
		};
	} else {
		_cache = {
			..._cache,
			updatedAt: now,
			favoritesByOs: { ..._cache.favoritesByOs, [osKey]: list }
		};
	}

	void fontFavorites.saveSettings(_cache as unknown as Record<string, unknown>);
}
