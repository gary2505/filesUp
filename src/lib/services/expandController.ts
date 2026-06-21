/**
 * Used by: Not actively used (planned for MyPCPanel integration)
 * Purpose: Coordinates folder expansion requests with race condition prevention using epoch guards and single-flight deduplication
 * Trigger: User clicks chevron to expand folder (when integrated)
 * Event Flow: expandTo() → epoch guard check → singleFlight deduplication → abort signal check → load drives/children → update expanded state → return success/cancelled
 * Functions: ExpandController.expandTo(absPath, signal?) - expand folder with cancellation support
 */

// src/lib/folders/expandController.ts
import { forbidRapidRepeat, singleFlight, epochGuard } from '$lib/system/ux-controller/action-gate';
import { notifyHint } from '$lib/shared/ui/notify';

export interface ExpandResult {
	success: boolean;
	path?: string;
	error?: string;
	cancelled?: boolean;
}

class ExpandController {
	private epochGuard = epochGuard();

	async expandTo(absPath: string, signal?: AbortSignal): Promise<boolean> {
		// Prevent rapid expand spam on same path
		if (!forbidRapidRepeat(`expand:${absPath}`)) {
			console.log('🎯 [ExpandController] Expand blocked - too rapid:', absPath);
			return false;
		}

		const epoch = this.epochGuard.next();

		console.log('🎯 [ExpandController] Expanding to:', absPath, { epoch });

		try {
			const result = await singleFlight(`expand:${absPath}`, async (): Promise<ExpandResult> => {
				// Check if operation was cancelled by a newer request
				if (!this.epochGuard.isCurrent(epoch)) {
					console.log('🎯 [ExpandController] Expansion cancelled by newer request:', {
						absPath,
						epoch
					});
					return { success: false, cancelled: true };
				}

				// Check abort signal
				if (signal?.aborted) {
					console.log('🎯 [ExpandController] Expansion aborted:', {
						absPath,
						reason: signal.reason
					});
					return { success: false, cancelled: true };
				}

				// 1) Ensure drives loaded (this should be idempotent)
				// 2) Fetch children if not cached
				// 3) Update store: expanded.add(absPath) atomically

				// For now, this is a placeholder that returns success
				// The actual expansion logic should be handled by the existing MyPCPanel
				console.log('🎯 [ExpandController] Expansion completed:', absPath);
				return {
					success: true,
					path: absPath
				};
			});

			// Only accept results from current epoch
			if (!this.epochGuard.isCurrent(epoch)) {
				return false;
			}

			return result.success;
		} catch (error) {
			// Only log errors from current epoch
			if (this.epochGuard.isCurrent(epoch)) {
				console.warn('🎯 [ExpandController] Expansion failed:', { absPath, error });
				const { showWarningFolderExpandFailed } = await import('$lib/features/ui/warning-modals');
				showWarningFolderExpandFailed(absPath, error);
			}
			return false;
		}
	}
}

export const expandController = new ExpandController();
