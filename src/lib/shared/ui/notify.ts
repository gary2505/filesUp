/**
 * FILE: src/lib/shared/ui/notify.ts
 * USED BY: Svelte components, context menu actions, panels
 * PURPOSE: Single entry point for user notifications. Snackbar-first policy.
 * TRIGGER: UI layer calls this after service/validator returns error
 * EVENT FLOW: notifyError/notifyHint → getMessage → dispatch → snackbar/toast
 * FUNCTIONS: notifyError, notifyHint
 * CRITICAL:
 *  - Only UI layer imports this
 *  - Services/validators return AppError/UiHint; they never call notify
 *  - Snackbar-first: default to snackbar unless messageKey explicitly says toast
 * ====================================================================
 */

import type { AppError, UiHint, UiSeverity } from '$lib/shared/types/app-error';
import { getMessage } from '$lib/shared/ui/message-catalog';
import { showSnackbar } from '$lib/features/ui/snackbar.store';
import { toast } from '$lib/shared/toast';

// 🔍 SEARCH: "ui channel policy" - decides toast vs snackbar
function dispatch(channel: 'snackbar' | 'toast', severity: UiSeverity, text: string) {
	if (channel === 'toast') {
		// Use existing toast system
		switch (severity) {
			case 'error':
				toast.error(text);
				break;
			case 'warning':
				toast.warn(text);
				break;
			case 'success':
				toast.success(text);
				break;
			case 'info':
			default:
				toast.info(text);
				break;
		}
	} else {
		// Use snackbar system (snackbar-first policy)
		showSnackbar({
			message: text,
			kind: severity,
			timeoutMs: severity === 'error' ? 6000 : severity === 'warning' ? 5000 : 3500
		});
	}
}

// 🔍 SEARCH: "notifyHint" - show user message from hint
export function notifyHint(hint: UiHint | { messageKey: string; params?: Record<string, string | number | boolean | null | undefined> }) {
	// If hint doesn't have channel/severity, getMessage will provide them from catalog
	const msg = getMessage(hint as UiHint);
	dispatch(msg.channel === 'toast' ? 'toast' : 'snackbar', msg.severity, msg.text);
}

// 🔍 SEARCH: "notifyError" - show user message from AppError
export function notifyError(error: AppError, fallback?: UiHint) {
	const hint: UiHint =
		error.ui ??
		fallback ?? {
			channel: 'snackbar',
			severity: 'error',
			messageKey: 'common.action_failed',
			params: {}
		};

	notifyHint(hint);
}
