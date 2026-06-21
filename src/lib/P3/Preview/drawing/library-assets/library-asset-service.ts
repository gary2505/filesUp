/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/library-asset-service.ts
 * LINES: ≤200 target
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Async Tauri-backed load/save bridge for persisted drawing library state.
 * TRIGGER: Called when drawing popup/controller needs library assets.
 * EVENT FLOW: controller ensure-load/save -> Tauri app-data path -> read/write JSON file -> normalized library state.
 * FUNCTIONS: loadDrawingLibraryState, saveDrawingLibraryState
 * CRITICAL:
 * - Keep failures non-fatal and fall back to valid default state.
 * - Keep path resolution centralized so popup/controller do not duplicate Tauri IO code.
 * - Persist only normalized schema output.
 */

import { invoke } from '@tauri-apps/api/core';
import { createDefaultDrawingLibraryState } from './library-asset-defaults';
import { parseDrawingLibraryState, resolveDrawingLibraryStoragePath, serializeDrawingLibraryState } from './library-asset-store';
import type { DrawingLibraryState } from './library-asset-types.ts';

let drawingLibraryStoragePath: string | null = null;

// 🔍 SEARCH: "drawing library service path" - memoized app-data file path resolution for library storage
// CRITICAL: 1) app-data path lookup should happen once per session 2) do-not-break rule: returned path must stay stable for load and save calls
async function getDrawingLibraryStoragePath(): Promise<string> {
	if (drawingLibraryStoragePath) return drawingLibraryStoragePath;
	const appDataDir = await invoke<string>('get_app_data_dir');
	drawingLibraryStoragePath = resolveDrawingLibraryStoragePath(appDataDir);
	return drawingLibraryStoragePath;
}

export async function loadDrawingLibraryState(): Promise<DrawingLibraryState> {
	try {
		const path = await getDrawingLibraryStoragePath();
		const raw = await invoke<string>('read_text_file', { path });
		if (!raw?.trim()) return createDefaultDrawingLibraryState();
		return parseDrawingLibraryState(raw);
	} catch {
		return createDefaultDrawingLibraryState();
	}
}

// 🔍 SEARCH: "drawing library service save" - normalized JSON persistence for library state
// CRITICAL: 1) always serialize normalized state before saving 2) do-not-break rule: save failures should surface to caller without mutating the normalized payload
export async function saveDrawingLibraryState(state: DrawingLibraryState): Promise<DrawingLibraryState> {
	const normalized = parseDrawingLibraryState(serializeDrawingLibraryState(state));
	const path = await getDrawingLibraryStoragePath();
	await invoke('write_text_file', {
		path,
		contents: serializeDrawingLibraryState(normalized)
	});
	return normalized;
}
