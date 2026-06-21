// 🔍 SEARCH: "db1hub panel layout store" | "panel persist" | "panel resize"
// CRITICAL for next agent:
// 1) All panel state (open/close/width/orientation) lives here — never in components
// 2) localStorage key = DB1HUB_PANEL_STATE — do not rename (breaks user prefs)
// 3) Width clamps: p1 120-400px, p3 200-600px, p4 280-480px

import { writable, derived } from 'svelte/store';
import type { PanelState, Role } from '../types/db1hub.types';
import { db1hub } from '$lib/settings/registry';


// Default panel state per role
const ROLE_DEFAULTS: Record<string, Partial<PanelState>> = {
	developer: { p1Open: true, p3Open: true,  p4Open: false },
	admin:     { p1Open: true, p3Open: true,  p4Open: false },
	expert:    { p1Open: true, p3Open: true,  p4Open: false },
};

const DEFAULT_STATE: PanelState = {
	p1Open: true,
	p3Open: false,
	p4Open: false,
	p1Width: 220,
	p3Width: 300,
	p4Width: 320,
	p3Orientation: 'vertical',
	focusMode: false,
	p3PinnedPack: null,
};

// 🔍 SEARCH: db1hub panel layout load/save via db1hub session module
function saveState(s: PanelState) {
	db1hub.saveSession({ panelState: s });
}

export const panelLayout = writable<PanelState>({ ...DEFAULT_STATE });

void (async () => {
	try {
		const sf = await db1hub.loadSession();
		const stored = sf.panelState as Partial<PanelState> ?? null;
		if (stored && typeof stored === 'object') {
			panelLayout.set({ ...DEFAULT_STATE, ...stored });
		}
	} catch { /* keep defaults */ }
})();

// Persist every change
panelLayout.subscribe(saveState);

export function applyRoleDefaults(role: Role) {
	const defaults = ROLE_DEFAULTS[role] ?? {};
	panelLayout.update((s) => ({ ...s, ...defaults }));
}

export function toggleP1() {
	panelLayout.update((s) => ({ ...s, p1Open: !s.p1Open }));
}

export function toggleP3() {
	panelLayout.update((s) => ({ ...s, p3Open: !s.p3Open }));
}

export function toggleP4() {
	panelLayout.update((s) => ({ ...s, p4Open: !s.p4Open }));
}

export function toggleFocusMode() {
	panelLayout.update((s) => ({ ...s, focusMode: !s.focusMode }));
}

export function setP3Orientation(o: 'vertical' | 'horizontal') {
	panelLayout.update((s) => ({ ...s, p3Orientation: o }));
}

// 🔍 SEARCH: "panel resize handlers" - called by PanelResizer drag
export function resizeP1(delta: number) {
	panelLayout.update((s) => ({ ...s, p1Width: Math.max(120, Math.min(400, s.p1Width + delta)) }));
}

export function resizeP3(delta: number) {
	panelLayout.update((s) => ({ ...s, p3Width: Math.max(200, Math.min(600, s.p3Width + delta)) }));
}

export function resizeP4(delta: number) {
	panelLayout.update((s) => ({ ...s, p4Width: Math.max(280, Math.min(480, s.p4Width + delta)) }));
}

// 🔍 SEARCH: P3 pin override
// CRITICAL for next agent: when p3PinnedPack is set, P3-Preview uses it instead of activePack
export function pinP3(pack: import('../types/db1hub.types').PackId | null) {
	panelLayout.update((s) => ({ ...s, p3PinnedPack: pack }));
}

export const isFocusMode = derived(panelLayout, ($s) => $s.focusMode);
