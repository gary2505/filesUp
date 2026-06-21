/**
====================================================================
FILE: src/lib/api/delete.ts    not used
LINES: 20
USED BY: P2/P3 context menus, keyboard handlers
PURPOSE: Frontend wrapper for Tauri delete_stage_and_purge command
TRIGGER: User delete action (Del key, context menu)
EVENT FLOW: UI → deletePaths() → Tauri → DeleteEngine → debug bundle
FUNCTIONS: deletePaths
CRITICAL:
- Uses staged delete system (.filesUp-tmp/del)
- Supports both trash (is_permanently=false) and permanent (is_permanently=true)
- Returns job_id for progress tracking
====================================================================
*/

import { invoke } from '@tauri-apps/api/core';

/**
 * What: Deletes paths using staged delete system
 * Why: Provides safety via staging before actual deletion
 * Input: paths (array of absolute paths), is_permanently (boolean)
 * Output: Promise<string> (job_id for tracking)
 * Side effects: Emits delete:// events, writes debug bundle logs
 */
export async function deletePaths(
	paths: string[],
	is_permanently: boolean = false
): Promise<string> {
	if (paths.length === 0) {
		throw new Error('No paths provided for deletion');
	}

	const job_id = `del-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
	const trash_root = 'W:\\.filesUp-tmp'; // TODO: Make configurable

	// Call Tauri command for each path
	for (const path of paths) {
		await invoke('transfer_delete_smart', {
			target: path,
			trashRoot: trash_root,
			isPermanently: is_permanently
		});
	}

	return job_id;
}
