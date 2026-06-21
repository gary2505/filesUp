import { derived, writable } from 'svelte/store';

export type InlineToolbarAction = 'rename' | 'copy' | 'cut' | 'paste' | 'delete' | 'bookmark';

type ClipboardSource = Extract<InlineToolbarAction, 'copy' | 'cut'> | null;

interface PrimaryInlineState {
	primary: InlineToolbarAction | null;
	clipboardSource: ClipboardSource;
}

// P2 store (FolderTreePanel)
const stateP2 = writable<PrimaryInlineState>({ primary: null, clipboardSource: null });

export const primaryInlineToolbarAction = derived(stateP2, ($state) => $state.primary);

export const primaryInlineToolbarClipboardSource = derived(
	stateP2,
	($state) => $state.clipboardSource
);

export function recordInlineToolbarAction(action: InlineToolbarAction): void {
	stateP2.update((current) => {
		const newState = (() => {
			if (action === 'copy' || action === 'cut') {
				return {
					primary: 'paste',
					clipboardSource: action
				} satisfies PrimaryInlineState;
			}

			if (action === 'paste') {
				const fallback = current.clipboardSource ?? null;
				return {
					primary: fallback,
					clipboardSource: current.clipboardSource
				} satisfies PrimaryInlineState;
			}

			return {
				primary: action,
				clipboardSource: current.clipboardSource
			} satisfies PrimaryInlineState;
		})();

		return newState;
	});
}

export function clearPrimaryInlineToolbarAction(): void {
	stateP2.update((current) => {
		console.log('[P2 InlineToolbar] clearPrimary:', {
			previousPrimary: current.primary,
			clipboardSource: current.clipboardSource
		});
		return { ...current, primary: null };
	});
}

// P1 store (MyPCPanel) - separate from P2
const stateP1 = writable<PrimaryInlineState>({ primary: null, clipboardSource: null });

export const primaryInlineToolbarActionP1 = derived(stateP1, ($state) => $state.primary);

export const primaryInlineToolbarClipboardSourceP1 = derived(
	stateP1,
	($state) => $state.clipboardSource
);

export function recordInlineToolbarActionP1(action: InlineToolbarAction): void {
	stateP1.update((current) => {
		const newState = (() => {
			if (action === 'copy' || action === 'cut') {
				return {
					primary: 'paste',
					clipboardSource: action
				} satisfies PrimaryInlineState;
			}

			if (action === 'paste') {
				const fallback = current.clipboardSource ?? null;
				return {
					primary: fallback,
					clipboardSource: current.clipboardSource
				} satisfies PrimaryInlineState;
			}

			return {
				primary: action,
				clipboardSource: current.clipboardSource
			} satisfies PrimaryInlineState;
		})();

		return newState;
	});
}

export function clearPrimaryInlineToolbarActionP1(): void {
	stateP1.update((current) => {
		console.log('[P1 InlineToolbar] clearPrimary:', {
			previousPrimary: current.primary,
			clipboardSource: current.clipboardSource
		});
		return { ...current, primary: null };
	});
}
