/**
 * FILE: src/lib/features/compare/compare-mode-controller.ts
 * PURPOSE: Controls compare mode with Svelte 5 runes: unified rows, ghost rows, sync scroll, view switching.
 * USED BY: p23-actions-panel.svelte (onStart), CompareBar.svelte (onExit), FolderTreePanel P2/P3
 * TRIGGER: compareStore.start() → enterCompareMode(), compareStore.stop() → exitCompareMode()
 */

import { get } from 'svelte/store';
import { viewMode as p2ViewMode, setViewMode as setP2ViewMode } from '$lib/P2/store/view.store';
import { viewMode as p3ViewModeStore, setViewMode as setP3ViewMode } from '$lib/P3/store/view.store';
import { compareStore } from './compare-store.svelte';
import { p23Actions, p23Visible } from '$lib/stores/p23-panel.store';
import { panelVisibilityState, panelVisibilityActions } from '$lib/stores/panelVisibility.store';
import type { CompareNode, NodeStatus } from './compare-types';
import { llog } from '$lib/system/logging/llog';

/**
 * Unified row: one entry per relPath in the compare union.
 * Each side is either a real node or a ghost (null).
 */
export interface UnifiedRow {
	key: string;         // normalized relPath key from compareStore
	relPath: string;
	name: string;
	isDir: boolean;
	status: NodeStatus;
	leftExists: boolean;
	rightExists: boolean;
	inRecycleBin: boolean;
	node: CompareNode;
}

// ─── Compare mode reactive state (class pattern – Svelte 5 requirement) ───
class CompareModeCtrl {
	compareModeOn = $state(false);

	/** Shared expansion state for compare mode — both panels read this */
	compareExpanded = $state(new Set<string>());

	private _lastActiveState = false;
	private _lastPhase = 'idle';

	compareModeActive = $derived.by(() => {
		const active = compareStore.active || compareStore.phase === 'completed';
		if (active !== this._lastActiveState || compareStore.phase !== this._lastPhase) {
			this._lastActiveState = active;
			this._lastPhase = compareStore.phase;
		}
		return active;
	});

	unifiedRows = $derived.by(() => {
		if (!compareStore.active && compareStore.phase !== 'completed') return [];

		const rows: UnifiedRow[] = [];
		for (const key of compareStore.keys) {
			const node = compareStore.nodes.get(key);
			if (!node) continue;
			rows.push({
				key,
				relPath: node.relPath,
				name: node.name || node.relPath.split(/[\\/]/).pop() || node.relPath,
				isDir: node.isDir,
				status: node.status,
				leftExists: node.leftExists,
				rightExists: node.rightExists,
				inRecycleBin: !!node.inRecycleBin,
				node
			});
		}
		// Sort: siblings grouped under parent, dirs-first within each level, then alphabetical.
		// Build a map of which keys are directories for segment-level comparison.
		const dirKeys = new Set(rows.filter(r => r.isDir).map(r => r.key));
		rows.sort((a, b) => {
			const aParts = a.key.split('/');
			const bParts = b.key.split('/');
			const minLen = Math.min(aParts.length, bParts.length);
			for (let i = 0; i < minLen; i++) {
				if (aParts[i] === bParts[i]) continue;
				// At this segment level, check if each segment is a directory
				const aSegKey = aParts.slice(0, i + 1).join('/');
				const bSegKey = bParts.slice(0, i + 1).join('/');
				const aIsDir = dirKeys.has(aSegKey) || i < aParts.length - 1 || a.isDir;
				const bIsDir = dirKeys.has(bSegKey) || i < bParts.length - 1 || b.isDir;
				if (aIsDir !== bIsDir) return aIsDir ? -1 : 1;
				return aParts[i].localeCompare(bParts[i], undefined, { sensitivity: 'base' });
			}
			// One path is prefix of the other — shorter (parent) comes first
			return aParts.length - bParts.length;
		});
		return rows;
	});

	filteredUnifiedRows = $derived.by(() => {
		if (compareStore.filter === 'all') return this.unifiedRows;
		return this.unifiedRows.filter((r) => {
			switch (compareStore.filter) {
				case 'diffs':
					return r.status === 'diff' || r.status === 'left-only' || r.status === 'right-only' || r.status === 'type-mismatch' || r.status === 'error' || r.status === 'conflict';
				case 'same':
					return r.status === 'same';
				case 'left-only':
					return r.status === 'left-only';
				case 'right-only':
					return r.status === 'right-only';
				case 'errors':
					return r.status === 'error';
				case 'conflicts':
					return r.status === 'conflict';
				default:
					return true;
			}
		});
	});

	/**
	 * Unified rows filtered by both compare filter AND expansion state.
	 * Only top-level items + children of expanded directories are included.
	 * Use this as the authoritative row list for both P2 and P3 in compare mode.
	 */
	visibleUnifiedRows = $derived.by(() => {
		const rows = this.filteredUnifiedRows;
		if (rows.length === 0) return [];
		const expanded = this.compareExpanded;
		return rows.filter((row) => {
			// Top-level items (no '/' in key) always visible
			if (!row.key.includes('/')) return true;
			// For nested items, every ancestor directory must be expanded
			const parts = row.key.split('/');
			for (let i = 1; i < parts.length; i++) {
				const parentKey = parts.slice(0, i).join('/');
				if (!expanded.has(parentKey)) return false;
			}
			return true;
		});
	});

	/** Toggle expand/collapse of a directory in compare mode (shared between P2/P3) */
	toggleCompareExpand(key: string) {
		const next = new Set(this.compareExpanded);
		if (next.has(key)) {
			// Collapse: also remove all children
			for (const k of next) {
				if (k === key || k.startsWith(key + '/')) next.delete(k);
			}
		} else {
			next.add(key);
		}
		this.compareExpanded = next;
	}

	/** Reset expansion state (call when entering/exiting compare mode) */
	resetCompareExpanded() {
		this.compareExpanded = new Set<string>();
	}

	/** Smart expand: expand a dir key and all its descendant dirs in unified rows */
	smartExpandCompare(key: string) {
		const next = new Set(this.compareExpanded);
		next.add(key);
		// Expand all descendant dirs under this key
		for (const row of this.filteredUnifiedRows) {
			if (row.isDir && (row.key === key || row.key.startsWith(key + '/'))) {
				next.add(row.key);
			}
		}
		this.compareExpanded = next;
	}
}

export const compareModeCtrl = new CompareModeCtrl();

// ─── Saved view modes to restore on exit ───
let savedP2ViewMode: string | null = null;
let savedP3ViewMode: string | null = null;
// Panel visibility state saved before compare mode (so X-close P23 restores correctly)
let savedPanelVisState: 0 | 1 | 2 | 3 = 0;

// ─── Rescan flag ───
// Set before exitCompareMode so p23-actions-panel auto-opens Compare block
let _rescanRequested = false;
export function requestRescan() { _rescanRequested = true; }
export function consumeRescanRequest(): boolean {
	const v = _rescanRequested;
	_rescanRequested = false;
	return v;
}

/**
 * Enter compare mode: switch both panels to Details view, hide P23.
 * Call AFTER compareStore.start().
 */
export function enterCompareMode() {
	// Save current view modes from live stores
	try { savedP2ViewMode = get(p2ViewMode) || 'list'; } catch { savedP2ViewMode = 'list'; }
	try { savedP3ViewMode = get(p3ViewModeStore) || 'list'; } catch { savedP3ViewMode = 'list'; }

	// Force Details view on both panels
	setP2ViewMode('details');
	setP3ViewMode('details');

	// Properly close P23 — this restores sidebar/P1 from P23 auto-hide
	p23Actions.hide();
	// Save the restored panel visibility so exitCompareMode can re-establish it
	savedPanelVisState = get(panelVisibilityState) as 0 | 1 | 2 | 3;
	// Now hide all panels for compare mode
	panelVisibilityActions.hideAll();

	// Set mode flag
	compareModeCtrl.compareModeOn = true;
	compareModeCtrl.resetCompareExpanded();
	//llog('CompareMode', 'ENTER_DONE', `compareModeOn=true storeActive=${compareStore.active} phase=${compareStore.phase} nodesCount=${compareStore.nodes.size} keysCount=${compareStore.keys.length}`);
}

/**
 * Exit compare mode: restore view modes.
 * @param showP23 - If true (default), re-open P23 panel (e.g. Rescan).
 *                  If false, close P23 and just restore sidebar/P1 (e.g. Exit X).
 */
export function exitCompareMode(showP23 = true) {
	compareModeCtrl.compareModeOn = false;
	compareModeCtrl.resetCompareExpanded();

	// Stop compare
	compareStore.stop();

	// Restore panel visibility to pre-compare state
	panelVisibilityActions.setState(savedPanelVisState);

	if (showP23) {
		// Restore P23 (which will auto-hide panels for P23 with correct _stateBeforeP23)
		p23Actions.show();
	} else {
		// Close P23 and keep sidebar/P1 restored
		p23Actions.hide();
	}
}

// ─── Sync scroll ───

let p2ScrollEl: HTMLElement | null = null;
let p3ScrollEl: HTMLElement | null = null;
let syncing = false;

export function registerScrollContainer(panel: 'P2' | 'P3', el: HTMLElement | null) {
	if (panel === 'P2') {
		if (p2ScrollEl) p2ScrollEl.removeEventListener('scroll', onP2Scroll);
		p2ScrollEl = el;
		if (el) el.addEventListener('scroll', onP2Scroll, { passive: true });
	} else {
		if (p3ScrollEl) p3ScrollEl.removeEventListener('scroll', onP3Scroll);
		p3ScrollEl = el;
		if (el) el.addEventListener('scroll', onP3Scroll, { passive: true });
	}
}

function onP2Scroll() {
	if (syncing || !p2ScrollEl || !p3ScrollEl) return;
	syncing = true;
	p3ScrollEl.scrollTop = p2ScrollEl.scrollTop;
	requestAnimationFrame(() => { syncing = false; });
}

function onP3Scroll() {
	if (syncing || !p2ScrollEl || !p3ScrollEl) return;
	syncing = true;
	p2ScrollEl.scrollTop = p3ScrollEl.scrollTop;
	requestAnimationFrame(() => { syncing = false; });
}

export function unregisterAllScroll() {
	if (p2ScrollEl) p2ScrollEl.removeEventListener('scroll', onP2Scroll);
	if (p3ScrollEl) p3ScrollEl.removeEventListener('scroll', onP3Scroll);
	p2ScrollEl = null;
	p3ScrollEl = null;
}
