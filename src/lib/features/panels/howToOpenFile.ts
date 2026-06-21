import type { Classified, FileRef } from '$lib/shared/core-types';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import type { OpenMode } from './opener-defaults';
import { OPENER_DEFAULTS } from './opener-defaults';
import { isTauriContext } from '$lib/shared/platform';
import { invoke } from '$lib/tauri/ipc';

export interface OpenDecision {
	mode: OpenMode;
	reason: string;
}

export interface OpenResult {
	action: 'quick' | 'monaco' | 'external';
	success: boolean;
	error?: string;
}

/**
 * Decide how to open a file based on its classification and user preferences
 */
export function decideOpener(file: FileRef, meta: Classified): OpenDecision {
	const groupRules = OPENER_DEFAULTS[meta.group];
	if (!groupRules) {
		return { mode: 'external', reason: 'Unknown file group' };
	}

	// Check for extension-specific override
	const ext = `.${meta.extension}`;
	if (groupRules.overrides && groupRules.overrides[ext]) {
		return {
			mode: groupRules.overrides[ext],
			reason: `Extension override for ${ext}`
		};
	}

	// Use group default
	return {
		mode: groupRules.default,
		reason: `Default for ${meta.group} group`
	};
}

/**
 * Open a file according to the decision
 */
export async function openFile(
	file: FileRef,
	meta: Classified,
	decision: OpenDecision
): Promise<OpenResult> {
	try {
		switch (decision.mode) {
			case 'quickView':
				return { action: 'quick', success: true };

			case 'monaco':
				return { action: 'monaco', success: true };

			case 'external':
				if (isTauriContext()) {
					await safeInvoke<void>(
						'open_with_default',
						{ path: file.path },
						() => {},
						new CancelToken()
					);
					return { action: 'external', success: true };
				} else {
					// Fallback for web context
					console.warn('External open not available in web context');
					return { action: 'quick', success: true };
				}

			default:
				throw new Error(`Unsupported open mode: ${decision.mode}`);
		}
	} catch (error) {
		console.error('Failed to open file:', error);
		return {
			action: 'external',
			success: false,
			error: error instanceof Error ? error.message : 'Unknown error'
		};
	}
}

/**
 * Open a file with a specific program
 */
export async function openWithProgram(
	file: FileRef,
	programPath: string,
	args: string[] = []
): Promise<OpenResult> {
	try {
		if (!isTauriContext()) {
			throw new Error('Program opening not available in web context');
		}

		await safeInvoke<void>(
			'open_with_program',
			{
				programPath,
				filePath: file.path,
				args
			},
			() => {},
			new CancelToken()
		);

		return { action: 'external', success: true };
	} catch (error) {
		console.error('Failed to open with program:', error);
		return {
			action: 'external',
			success: false,
			error: error instanceof Error ? error.message : 'Unknown error'
		};
	}
}
