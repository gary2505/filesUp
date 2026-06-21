import { writable } from 'svelte/store';
import { coreModule } from '$lib/settings/registry';

export type ClipboardMenuPosition =
	| 'floating'
	| 'navbar-left'
	| 'navbar-center'
	| 'navbar-right'
	| 'statusbar-left'
	| 'statusbar-right';

export interface ClipboardMenuPositionState {
	/**
	 * Current docking mode / location.
	 */
	position: ClipboardMenuPosition;

	/**
	 * Last known coordinates for floating mode (CSS left/top in px).
	 * Only meaningful when position === 'floating'.
	 */
	floatingX: number;
	floatingY: number;

	/**
	 * Drag state - survives component unmount/remount during undock transition.
	 */
	isDragging: boolean;
	dragOffsetX: number;
	dragOffsetY: number;
}

const STORAGE_KEY = 'clipboardMenuPosition'; // settings.ts key

const DEFAULT_STATE: ClipboardMenuPositionState = {
	// Start pinned into the left side of the navbar by default
	position: 'navbar-left',
	floatingX: 32,
	floatingY: 96,
	isDragging: false,
	dragOffsetX: 0,
	dragOffsetY: 0
};


function createClipboardMenuPositionStore() {
	const { subscribe, set, update } = writable<ClipboardMenuPositionState>({ ...DEFAULT_STATE });

	// 🔍 SEARCH: clipboard menu position hydration via coreModule session
	void (async () => {
		try {
			const sf = await coreModule.loadSession();
			const stored = sf.clipboardMenuPosition as Partial<ClipboardMenuPositionState> ?? null;
			if (stored && typeof stored === 'object') {
				set({ ...DEFAULT_STATE, ...stored, isDragging: false, dragOffsetX: 0, dragOffsetY: 0 });
			}
		} catch { /* keep defaults */ }
	})();

	// Persist changes via coreModule session
	subscribe((value) => {
		coreModule.saveSession({ clipboardMenuPosition: value });
	});

	return {
		subscribe,

		/**
		 * Hard reset to default state.
		 */
		reset() {
			set(DEFAULT_STATE);
		},

		/**
		 * Set the current position directly.
		 * Use this sparingly; usually you want pin() or setFloatingPosition().
		 */
		setPosition(position: ClipboardMenuPosition) {
			update((state) => ({
				...state,
				position
			}));
		},

		/**
		 * Pin toolbar into a non-floating dock: navbar or status bar.
		 * Doesn't change floatingX/floatingY (so if you undock later
		 * you can restore previous coordinates).
		 */
		pin(position: Exclude<ClipboardMenuPosition, 'floating'>) {
			update((state) => ({
				...state,
				position
			}));
		},

		/**
		 * Switch to floating mode and update coordinates.
		 * Used by drag logic or any "undock to floating" action.
		 */
		setFloatingPosition(x: number, y: number) {
			update((state) => ({
				...state,
				position: 'floating',
				floatingX: x,
				floatingY: y
			}));
		},

		/**
		 * Toggle between floating and last docked position.
		 */
		toggleFloating() {
			update((state) => {
				if (state.position === 'floating') {
					// Return to navbar-left when un-floating
					return { ...state, position: 'navbar-left' };
				}
				return { ...state, position: 'floating' };
			});
		},

		/**
		 * Hide the toolbar completely (without clearing clipboard).
		 * Moves it off-screen in floating mode.
		 */
		hide() {
			update((state) => ({
				...state,
				position: 'floating',
				floatingX: -9999,
				floatingY: -9999
			}));
		},

		/**
		 * Start dragging - stores offset so it survives component remount.
		 */
		startDrag(offsetX: number, offsetY: number) {
			update((state) => ({
				...state,
				isDragging: true,
				dragOffsetX: offsetX,
				dragOffsetY: offsetY
			}));
		},

		/**
		 * End dragging.
		 */
		endDrag() {
			update((state) => ({
				...state,
				isDragging: false
			}));
		},

		/**
		 * Update position during drag (doesn't change isDragging).
		 */
		updateDragPosition(x: number, y: number) {
			update((state) => ({
				...state,
				floatingX: x,
				floatingY: y
			}));
		}
	};
}

export const clipboardMenuPosition = createClipboardMenuPositionStore();

// Re-export for backward compatibility
export type ClipboardMenuState = ClipboardMenuPositionState;
