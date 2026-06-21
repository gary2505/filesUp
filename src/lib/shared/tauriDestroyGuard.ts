/**
 * This is src/lib/utils/tauriDestroyGuard.ts
 * Used by: app.svelte
 * Purpose: Guards against accidental window destruction by patching destroy methods to use close instead
 * Trigger: Called during app initialization to prevent crashes
 * Event Flow: Patches window destroy methods to redirect to close
 * List of functions: guardAgainstDestroy
 */

// src/lib/utils/tauriDestroyGuard.ts
import { getCurrentWindow } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { createDebugLogger } from '$lib/system/logging/unified-logger';
const log = createDebugLogger('DestroyGuard');
const SCOPE = 'window' as const;

export function guardAgainstDestroy(): void {
	try {
		// Patch current window instance
		const inst: any = getCurrentWindow() as any;
		if (inst && typeof inst.destroy === 'function' && !inst.__destroyPatched) {
			inst.__destroyPatched = true;
			const orig = inst.destroy.bind(inst);
			inst.destroy = async (...args: any[]) => {
				const err = new Error('[Guard] appWindow.destroy() blocked → using close()');
				console.warn(err); // prints stack → shows the caller
				log.warn(SCOPE, 'guard', err.message);
				return inst.close();
			};
		}

		// Patch prototype (covers getByLabel/new WebviewWindow)
		const proto: any = (WebviewWindow as unknown as { prototype: any }).prototype;
		if (proto && typeof proto.destroy === 'function' && !proto.__destroyPatched) {
			proto.__destroyPatched = true;
			const origProto = proto.destroy;
			proto.destroy = async function (...args: any[]) {
				const err = new Error('[Guard] WebviewWindow.prototype.destroy blocked → using close()');
				console.warn(err); // stack → real callsite
				log.warn(SCOPE, 'guard', err.message);
				return this.close();
			};
		}
	} catch (e) {
		console.error('[DestroyGuard] Failed to install destroy() guard:', e);
	}
}
