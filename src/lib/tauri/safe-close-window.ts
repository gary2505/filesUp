// src/lib/tauri/safeCloseWindow.ts
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export async function safeCloseWindow() {
	// Detect Tauri v2 core at runtime (no top-level imports)
	const isTauri = typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__ != null;
	if (!isTauri) return window.close();

	try {
		const mod = await import('@tauri-apps/api/window');
		const win = mod.getCurrentWindow();
		// Prefer close (needs: window:allow-close)
		await win.close();
	} catch (err: any) {
		// Permission error? Try Tauri invoke to close via backend
		try {
			await safeInvoke<void>('close_window', {}, () => {}, new CancelToken());
		} catch {
			// Last resort: ignore — user can close via native chrome
			console.warn('[safeCloseWindow] Could not close/exit:', err);
		}
	}
}
