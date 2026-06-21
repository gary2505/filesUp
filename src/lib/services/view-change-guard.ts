/**
 * Used by: SelectViewModeControl.svelte
 * Purpose: Prevents race conditions during view mode changes (grid/list/details) by canceling active panel operations and applying changes atomically
 * Trigger: User switches view mode while folder loading, thumbnails generating, or icons rendering
 * Event Flow: View change → exclusive lock acquired → cancel active GPS processes (folder-load, thumbnail, icons, sort, watcher) → RAF delay → apply view state → release lock
 * Functions: guardedViewChange(panel, apply), runExclusive(key, task) - serializes view transitions per panel
 *
 * Guarded view changes: cancel active work for the panel, yield briefly,
 * then apply the new view state atomically.
 *
 * Prevents race conditions when switching between Grid/List views while
 * folder contents are loading, thumbnails are generating, etc.
 */
import { gps } from '$lib/system/GPS';
import type { Panel } from '$lib/system/GPS';

type Fn = () => void | Promise<void>;

// Exclusive lock to avoid overlapping view transitions
const locks = new Map<string, Promise<void>>();

async function runExclusive(key: string, task: () => Promise<void>) {
	const prev = locks.get(key) || Promise.resolve();
	let resolveNext: () => void;
	const next = new Promise<void>((r) => (resolveNext = r));
	locks.set(
		key,
		prev.then(task).then(() => resolveNext!())
	);
	await locks.get(key);
}

/**
 * Perform a guarded view change for a panel
 *
 * @param panel - The panel ID (P1, P2, P3)
 * @param apply - Function to apply the view change
 *
 * @example
 * ```typescript
 * async function onViewChange(newMode: 'grid' | 'list') {
 *   await guardedViewChange('P2', () => {
 *     viewStateP2.update(s => ({ ...s, mode: newMode }));
 *   });
 * }
 * ```
 */
export async function guardedViewChange(panel: Panel, apply: Fn) {
	await runExclusive(`${panel}.viewChange`, async () => {
		// 1) Cancel any ongoing work (folder-load, thumbnails, icons, etc.)
		//    Our GPS tracks all async operations by panel
		const activeProcesses = gps.getActiveProcesses(panel);
		for (const proc of activeProcesses) {
			if (['folder-load', 'thumbnail', 'icons', 'sort', 'watcher'].includes(proc.type)) {
				gps.cancelProcess(proc.opId);
			}
		}

		// 2) Let aborted promises settle; keep UI responsive
		await new Promise(requestAnimationFrame);

		// 3) Apply the new state without heavy recomputations
		await Promise.resolve(apply());
	});
}
