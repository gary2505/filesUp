/**
 * ====================================================================
 * FILE: src/lib/features/clipboard/clipboard-router.ts
 * LINES: ~60
 * USED BY: P1/MyPCPanel, P2/FolderTreePanel, P3/FolderTreePanel
 * PURPOSE: Routes clipboard operations to old (direct) or new (staged) based on conflict count
 * TRIGGER: User presses Ctrl+V or clicks Paste
 * EVENT FLOW: Panel → router → analyze → show modal if conflicts → invoke old/new command
 * FUNCTIONS: executePaste, analyzeBeforePaste
 * CRITICAL: Must support both old paste (working) and new staged paste (with conflict modal)
 * ====================================================================
 */

import { invoke } from '@tauri-apps/api/core';

interface PastePlan {
	dest_dir: string;
	required_bytes: number;
	available_bytes: number;
	insufficient_space: boolean;
	conflicts: Array<{
		rel_path: string;
		src_size: number;
		dst_size?: number;
	}>;
}

// 🔍 SEARCH: "paste router" - routes to old or new paste system
export async function executePaste(
	destDir: string,
	options?: {
		useStaged?: boolean;
		globalPolicy?: 'skip' | 'overwrite';
		perItemPolicy?: Record<string, 'skip' | 'overwrite'>;
	}
) {
	if (!options?.useStaged) {
		// OLD PATH: Direct paste (existing system)
		return await invoke('ops:fs_ops:paste_from_clipboard', {
			targetDir: destDir,
			moveInsteadOfCopy: false,
			collision: 'skip'
		});
	} else {
		// NEW PATH: Staged paste with conflict resolution
		return await invoke('transfer_clip_paste', {
			destDir,
			globalPolicy: options.globalPolicy || 'skip',
			perItemPolicy: options.perItemPolicy || {}
		});
	}
}

// 🔍 SEARCH: "paste analysis" - Phase 0 validation before paste
export async function analyzeBeforePaste(destDir: string): Promise<PastePlan> {
	return await invoke('transfer_paste_analyze', { destDir });
}
