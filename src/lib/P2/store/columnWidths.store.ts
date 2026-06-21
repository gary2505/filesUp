// Shared column width store for P2 details view
import { writable } from 'svelte/store';
import { getSetting, setSetting } from '$lib/features/settings/settings';

export interface ColumnWidths {
	name: number; // percentage
	dateModified: number;
	size: number;
	type: number;
}

const STORAGE_KEY = 'p2ColumnWidthsPct';
export const DEFAULT_WIDTHS: ColumnWidths = {
	name: 50, // 50%
	dateModified: 16, // 16%
	size: 12, // 12%
	type: 14 // 14%
	// Total: 92% (leaving 8% for chevron ~3% + icon ~5%)
};

function createColumnWidthsStore() {
	const initialWidths = { ...DEFAULT_WIDTHS };

	const { subscribe, set, update } = writable<ColumnWidths>(initialWidths);
	let persistEnabled = false;

	// 🔍 SEARCH: p2 column widths hydration
	// CRITICAL for next agent: persistence key must remain canonical and non-dotted
	void (async () => {
		try {
			const loaded = await getSetting<ColumnWidths>(STORAGE_KEY, { ...DEFAULT_WIDTHS });
			set({ ...DEFAULT_WIDTHS, ...(loaded ?? {}) });
		} catch (e) {
			console.warn('[ColumnWidths] Failed to hydrate from settings.ts:', e);
		} finally {
			persistEnabled = true;
		}
	})();

	const persist = (widths: ColumnWidths) => {
		if (!persistEnabled) return;
		// 🔍 SEARCH: p2 column widths persist
		// CRITICAL for next agent: keep writes routed through settings.ts only
		void setSetting(STORAGE_KEY, widths);
	};

	return {
		subscribe,
		set: (widths: ColumnWidths) => {
			set(widths);
			persist(widths);
		},
		update: (fn: (widths: ColumnWidths) => ColumnWidths) => {
			update((current) => {
				const newWidths = fn(current);
				persist(newWidths);
				return newWidths;
			});
		},
		reset: () => {
			set(DEFAULT_WIDTHS);
			persist(DEFAULT_WIDTHS);
		}
	};
}

export const columnWidthsStore = createColumnWidthsStore();
