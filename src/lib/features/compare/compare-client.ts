/**
 * FILE: src/lib/features/compare/compare-client.ts
 * USED BY: compare-start-flow.ts, compare-store.ts
 * PURPOSE: Tauri boundary wrapper for starting/canceling compares and receiving streaming events.
 * TRIGGER: Called by flows from UI actions.
 * EVENT FLOW: UI → Flow → invoke(compare_start) → Rust emits → listen(fileUp://compare) → store updates
 * FUNCTIONS: compareStart, compareCancel, subscribeCompareEvents
 * CRITICAL:
 * - Must ignore stale events (sessionId mismatch).
 * - Batch updates only; never per-node re-render loops.
 * ====================================================================
 */

import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import type { CompareRequest } from './compare-types';

export type CompareEvent =
	| { type: 'SessionStarted'; data: { sessionId: string } }
	| { type: 'Progress'; data: any }
	| { type: 'NodeBatchUpsert'; data: any }
	| { type: 'Completed'; data: any }
	| { type: 'Cancelled'; data: any }
	| { type: 'Error'; data: { message: string } };

export async function compareStart(req: CompareRequest): Promise<{ sessionId: string }> {
	const id = await invoke<string>('compare_start', { request: req });
	return { sessionId: id };
}

export async function compareCancel(sessionId: string): Promise<void> {
	await invoke('compare_cancel', { sessionId });
}

export function subscribeCompareEvents(handler: (ev: CompareEvent) => void): () => void {
	let disposed = false;

	// 🔍 SEARCH: "compare event subscription" - single channel for all compare events
	const unlistenP = listen<CompareEvent>('fileUp://compare', (event) => {
		if (disposed) return;
		const payload = event.payload;
		import('$lib/system/logging/llog').then(({ llog }) => {
		});
		handler(payload);
	});

	return () => {
		disposed = true;
		unlistenP.then((unlisten) => unlisten()).catch(() => {});
	};
}
