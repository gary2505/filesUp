// src/lib/P2/parts/key-bindings.ts
import { createKeyController, type Keybinding } from '$lib/system/ux-controller/key-controller';

export interface P2KeybindingDeps {
	/** Root element for the P2 panel */
	rootEl: HTMLElement;
	/** Return true when the panel is currently in a renaming/editing mode */
	isRenaming?: () => boolean;
	/** Optional guard so only the active panel processes shortcuts */
	isPanelActive?: () => boolean;
	/** Toggle select-all (Ctrl+A) */
	toggleAllVisible: (signal: AbortSignal) => void | Promise<void>;
	/** Copy the current selection (Ctrl+C) */
	copySelection: (signal: AbortSignal) => void | Promise<void>;
	/** Cut the current selection (Ctrl+X) */
	cutSelection: (signal: AbortSignal) => void | Promise<void>;
	/** Paste into the active directory (Ctrl+V) */
	pasteIntoActiveDir: (signal: AbortSignal) => void | Promise<void>;
	/** Optional fallback handler for keys not claimed by this controller */
	onUnhandled?: (event: KeyboardEvent) => void;
}

function isTextInput(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el) return false;
	return !!el.closest(
		'input, textarea, [contenteditable=""], [contenteditable="true"], [role="textbox"]'
	);
}

function hasTextSelection(): boolean {
	const selection = window.getSelection();
	return selection ? selection.toString().length > 0 : false;
}

export function installP2Keybindings(deps: P2KeybindingDeps) {
	const { rootEl } = deps;

	const bindings: Keybinding[] = [
		{
			combo: 'Ctrl+A',
			async onPress(_info, ctx) {
				if (ctx.signal.aborted) return;
				await deps.toggleAllVisible(ctx.signal);
			}
		},
		{
			combo: 'Ctrl+C',
			async onPress(_info, ctx) {
				if (ctx.signal.aborted) return;
				await deps.copySelection(ctx.signal);
			}
		},
		{
			combo: 'Ctrl+X',
			async onPress(_info, ctx) {
				if (ctx.signal.aborted) return;
				await deps.cutSelection(ctx.signal);
			}
		},
		{
			combo: 'Ctrl+V',
			async onPress(_info, ctx) {
				if (ctx.signal.aborted) return;
				await deps.pasteIntoActiveDir(ctx.signal);
			}
		}
	];

	const controller = createKeyController(bindings, {
		acceptTarget(target) {
			// Allow native copy/cut if user has text selected
			if (hasTextSelection()) return false;

			const el = target as HTMLElement | null;
			if (!el) return true;
			if (!rootEl.contains(el)) return false;
			if (isTextInput(el)) return false;
			return true;
		}
	});

	const handleKeyDown = (event: KeyboardEvent) => {
		if (!rootEl || !rootEl.isConnected) return;
		if (deps.isPanelActive && !deps.isPanelActive()) return;
		if (deps.isRenaming?.()) return;

		controller.onKeyDown(event);

		if (!event.defaultPrevented) {
			if (deps.onUnhandled && !isTextInput(event.target)) {
				deps.onUnhandled(event);
			}
		}
	};

	const handleKeyUp = (event: KeyboardEvent) => {
		controller.onKeyUp(event);
	};

	rootEl.addEventListener('keydown', handleKeyDown);
	rootEl.addEventListener('keyup', handleKeyUp);

	return () => {
		rootEl.removeEventListener('keydown', handleKeyDown);
		rootEl.removeEventListener('keyup', handleKeyUp);
		controller.abort();
	};
}
