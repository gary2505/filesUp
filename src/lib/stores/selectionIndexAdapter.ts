/**
 * Selection Index Adapter
 * Provides index-based selection interface over path-based createSelection store
 * For list/grid views that think in indices but need to work with path keys
 */

import { createSelection } from '../P2/store/selection.store';

export function createIndexSelectionAdapter<T extends { path: string }>(
	items: () => T[], // getter (reactive)
	filteredIdx: () => number[] // getter (reactive)
) {
	const sel = createSelection();

	const idAt = (i: number) => {
		const idx = filteredIdx()[i];
		return idx == null ? null : (items()[idx]?.path ?? null);
	};

	const visibleKeys = () => filteredIdx().map((i) => items()[i].path);

	return {
		store: sel,

		// Index-based selection methods
		replaceByIndex(i: number) {
			const k = idAt(i);
			if (k) sel.replace([k]);
		},

		toggleByIndex(i: number, setAnchor = false) {
			const k = idAt(i);
			if (k) sel.toggle(k, setAnchor);
		},

		rangeToIndex(i: number, additive = false) {
			const k = idAt(i);
			if (k) sel.rangeTo(k, visibleKeys(), additive);
		},

		selectAllVisible() {
			sel.selectAll(visibleKeys());
		},

		clear() {
			sel.clear();
		},

		// Utility methods
		isSelectedIndex(i: number): boolean {
			const k = idAt(i);
			return k ? sel.isSelected(k) : false;
		},

		getVisibleSelectionStats() {
			return sel.getSelectionStats(visibleKeys().length);
		}
	};
}
