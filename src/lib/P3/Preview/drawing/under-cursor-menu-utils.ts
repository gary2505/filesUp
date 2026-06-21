// 🔍 SEARCH: "under cursor menu close guard" | "context menu capture close"
// CRITICAL for next agent:
// 1) The under-cursor menu is closed by a capture-phase window pointerdown listener.
// 2) Pointer events that start inside the menu must NOT dismiss it before button click handlers run.
// 3) do-not-break rule: null menu refs should still fall back to close-on-pointer-down behavior.
export function shouldCloseUnderCursorMenu(target: EventTarget | null, menuEl: HTMLElement | null): boolean {
	if (!menuEl) return true;
	if (!(target instanceof Node)) return true;
	return !menuEl.contains(target);
}
