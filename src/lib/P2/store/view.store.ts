import { writable, derived, get } from 'svelte/store';
import { sessionActions } from '$lib/system/operations/session-restore';
import { getSetting, setSetting } from '$lib/features/settings/settings';

export type ViewMode = 'grid' | 'gallery' | 'list' | 'details';
export type IconSize = 'small' | 'medium' | 'large' | 'xlarge';

type ViewState = {
	mode: ViewMode;
	size: IconSize;
};

// ——— Hard-coded defaults (NEVER depend on localStorage) ———
const HARD_DEFAULTS: ViewState = {
	mode: 'list',
	size: 'medium'
};

// ——— persistence (settings.ts) - BULLETPROOF ———
const KEY = 'p2ViewState';

function validateViewState(parsed: any): ViewState {
	try {
		const validModes: ViewMode[] = ['grid', 'gallery', 'list', 'details'];
		const validSizes: IconSize[] = ['small', 'medium', 'large', 'xlarge'];
		return {
			mode: validModes.includes(parsed?.mode) ? parsed.mode : HARD_DEFAULTS.mode,
			size: validSizes.includes(parsed?.size) ? parsed.size : HARD_DEFAULTS.size
		};
	} catch {
		return { ...HARD_DEFAULTS };
	}
}

async function save(s: ViewState): Promise<void> {
	// Never throw errors from save, just log warnings
	try {
		// Validate state before saving
		const validModes: ViewMode[] = ['grid', 'gallery', 'list', 'details'];
		const validSizes: IconSize[] = ['small', 'medium', 'large', 'xlarge'];

		if (!validModes.includes(s.mode) || !validSizes.includes(s.size)) {
			console.warn('[ViewStore] Invalid state, not saving:', s);
			return;
		}

		await setSetting(KEY, s);
		console.log('[ViewStore] Saved view state:', s);
	} catch (error) {
		console.warn('[ViewStore] Failed to save view state (non-critical):', error);
		// App continues to work, just loses persistence
	}
}

// ——— defaults ———
const initial: ViewState = { ...HARD_DEFAULTS };

// ——— main store ———
const _state = writable<ViewState>(initial);
let persistEnabled = false;

_state.subscribe((state) => {
	if (!persistEnabled) return;
	void save(state);
});

void (async () => {
	try {
		const loaded = await getSetting<ViewState>(KEY, { ...HARD_DEFAULTS });
		_state.set(validateViewState(loaded));
	} catch (error) {
		console.warn('[ViewStore] Failed to hydrate from settings.ts:', error);
	} finally {
		persistEnabled = true;
	}
})();

export const viewState = _state;

// handy deriveds
export const viewMode = derived(_state, (s) => s.mode);
export const iconSize = derived(_state, (s) => s.size);

// setters (no runes) - BULLETPROOF
export function setViewMode(mode: ViewMode) {
	try {
		const validModes: ViewMode[] = ['grid', 'gallery', 'list', 'details'];
		if (!validModes.includes(mode)) {
			console.warn('[ViewStore] Invalid view mode:', mode);
			return;
		}

		const s = get(_state);
		if (typeof window !== 'undefined' && (window as any).llog) {
		}
		if (s.mode !== mode) {
			_state.set({ ...s, mode });
			console.log('[ViewStore] View mode changed to:', mode);
			if (typeof window !== 'undefined' && (window as any).llog) {
			}
			// Save session after view mode change
			sessionActions.saveSession().catch(err => console.error('[ViewStore] Failed to save session:', err));
		} else {
			if (typeof window !== 'undefined' && (window as any).llog) {
			}
		}
	} catch (error) {
		console.error('[ViewStore] Failed to set view mode:', error);
	}
}

export function setIconSize(size: IconSize) {
	console.log('🔧 [ViewStore] setIconSize called with:', size);
	try {
		const validSizes: IconSize[] = ['small', 'medium', 'large', 'xlarge'];
		if (!validSizes.includes(size)) {
			console.warn('[ViewStore] Invalid icon size:', size);
			return;
		}

		const s = get(_state);
		console.log('🔧 [ViewStore] Current state:', s, 'New size:', size);
		if (s.size !== size) {
			const newState = { ...s, size };
			_state.set(newState);
			console.log('✅ [ViewStore] Icon size changed:', { from: s.size, to: size, newState });
			// Save session after icon size change
			sessionActions.saveSession().catch(err => console.error('[ViewStore] Failed to save session:', err));
		} else {
			console.log('ℹ️ [ViewStore] Icon size already set to:', size);
		}
	} catch (error) {
		console.error('❌ [ViewStore] Failed to set icon size:', error);
	}
}

// convenience toggles
export function cycleViewMode(direction: 1 | -1 = 1) {
	const order: ViewMode[] = ['grid', 'gallery', 'list', 'details'];
	const s = get(_state);
	const ix = order.indexOf(s.mode);
	const next = order[(ix + (direction === 1 ? 1 : order.length - 1)) % order.length];
	setViewMode(next);
}

export function cycleIconSize(direction: 1 | -1 = 1) {
	const order: IconSize[] = ['xlarge', 'large', 'medium', 'small'];
	const s = get(_state);
	const ix = order.indexOf(s.size);
	const next = order[(ix + (direction === 1 ? 1 : order.length - 1)) % order.length];
	setIconSize(next);
}
