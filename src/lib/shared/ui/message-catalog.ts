/**
 * FILE: src/lib/shared/ui/message-catalog.ts
 * USED BY: src/lib/shared/ui/notify.ts
 * PURPOSE: Single source of truth for user-facing message keys + default channel (snackbar-first).
 * TRIGGER: Import by notify.ts, called when user message needs to be shown
 * EVENT FLOW: UI calls notifyHint → getMessage → tWithFallback → i18n → translated text
 * FUNCTIONS: getMessage
 * CRITICAL:
 *  - Prefer snackbar for almost everything
 *  - Leave toast only for "app-level / boot / fatal / no-context" cases
 *  - All text comes from i18n, not hardcoded strings
 * ====================================================================
 */

import type { UiHint, UiSeverity, UiChannel } from '$lib/shared/types/app-error';
import { tWithFallback } from '$lib/features/languages/i18n';

type MsgDef = {
	channel: UiChannel;
	severity: UiSeverity;
	i18nKey: string;
};

// 🔍 SEARCH: "message catalog" - all user-facing message definitions
const M: Record<string, MsgDef> = {
	// ✅ TOAST - keep only for global/fatal errors when UI might not be mounted
	'boot.safety_net': {
		channel: 'toast',
		severity: 'error',
		i18nKey: 'errors.boot.safety_net'
	},

	// ✅ SNACKBAR - all normal operations (snackbar-first policy)
	'clipboard.paste.no_target': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.clipboard.paste_no_target'
	},
	'clipboard.paste.recursive_error': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.clipboard.paste_recursive_error'
	},
	'common.action_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.common.action_failed'
	},
	'zip.create_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.zip.create_failed'
	},
	'dragdrop.failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.dragdrop.failed'
	},
	'rename.empty': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'errors.rename.empty'
	},
	'rename.no_parent': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.rename.no_parent'
	},
	'rename.failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.rename.failed'
	},
	'rename.unique_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.rename.unique_failed'
	},
	'preview.open_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.preview.open_failed'
	},
	'file.open_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.file.open_failed'
	},
	'folder.expand_none': {
		channel: 'snackbar',
		severity: 'info',
		i18nKey: 'errors.folder.expand_none'
	},
	'pinned.load_timeout': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'errors.pinned.load_timeout'
	},
	'pinned.load_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.pinned.load_failed'
	},
	'pinned.update_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.pinned.update_failed'
	},
	'folder.create_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.folder.create_failed'
	},
	'compare.copy_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.compare.copy_failed'
	},
	'compare.move_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.compare.move_failed'
	},
	'compare.delete_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.compare.delete_failed'
	},
	'compare.sync_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.compare.sync_failed'
	},
	'settings.timeout': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'errors.settings.timeout'
	},
	'pinned.panel.load_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.pinned.panel.load_failed'
	},
	'pinned.panel.path_not_found': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.pinned.panel.path_not_found'
	},
	'pinned.panel.cannot_access': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.pinned.panel.cannot_access'
	},
	'p23.copy.not_allowed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'errors.p23.copy.not_allowed'
	},
	'p23.copy.failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.p23.copy.failed'
	},
	'p23.move.not_allowed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'errors.p23.move.not_allowed'
	},
	'p23.move.failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.p23.move.failed'
	},
	'delete.failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.delete.failed'
	},
	'delete.item_already_deleted': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'errors.delete.item_already_deleted'
	},

	// ✅ WARNINGS - user-visible operation failures (migrated from console.warn)
	'delete.partial_failed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'warnings.delete.partial_failed'
	},
	'delete.some_failed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'warnings.delete.some_failed'
	},
	'delete.redo_partial': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'warnings.delete.redo_partial'
	},
	'paste.disk_check_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'warnings.paste.disk_check_failed'
	},
	'paste.copy_no_selection': {
		channel: 'snackbar',
		severity: 'info',
		i18nKey: 'warnings.paste.copy_no_selection'
	},
	'paste.cut_no_selection': {
		channel: 'snackbar',
		severity: 'info',
		i18nKey: 'warnings.paste.cut_no_selection'
	},
	'folder.expand_failed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'warnings.folder.expand_failed'
	},
	'drives.load_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'warnings.drives.load_failed'
	},
	'folder.subfolders_failed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'warnings.folder.subfolders_failed'
	},
	'folder.list_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'warnings.folder.list_failed'
	},
	'folder.refresh_after_create_failed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'warnings.folder.refresh_after_create_failed'
	},
	'compare.disk_check_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'warnings.compare.disk_check_failed'
	},
	'compare.scan_failed': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'warnings.compare.scan_failed'
	},
	'compare.not_enough_space': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'warnings.compare.not_enough_space'
	},
	'compare.same_folder_copy': {
		channel: 'snackbar',
		severity: 'info',
		i18nKey: 'warnings.compare.same_folder_copy'
	},
	'preview.editor_failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'warnings.preview.editor_failed'
	},

	// ✂️ CROP TOOL
	'crop.saved': {
		channel: 'snackbar',
		severity: 'success',
		i18nKey: 'crop.saved'
	},
	'crop.saved_copy': {
		channel: 'snackbar',
		severity: 'success',
		i18nKey: 'crop.saved_copy'
	},
	'crop.no_space_for_backup': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'crop.no_space_for_backup'
	},
	'crop.failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'crop.failed'
	},
	'crop.locked': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'crop.locked'
	},
	'crop.animated_not_supported': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'crop.animated_not_supported'
	},

	// 🔄 ROTATE TOOL
	'rotate.saved': {
		channel: 'snackbar',
		severity: 'success',
		i18nKey: 'rotate.saved'
	},
	'rotate.no_space_for_backup': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'rotate.no_space_for_backup'
	},
	'rotate.failed': {
		channel: 'snackbar',
		severity: 'error',
		i18nKey: 'rotate.failed'
	},
	'rotate.animated_not_supported': {
		channel: 'snackbar',
		severity: 'warning',
		i18nKey: 'rotate.animated_not_supported'
	}
};

// 🔍 SEARCH: "getMessage" - translates messageKey to localized text
export function getMessage(hint: UiHint): {
	channel: UiChannel;
	severity: UiSeverity;
	text: string;
} {
	const def = M[hint.messageKey] ?? {
		channel: 'snackbar',
		severity: hint.severity ?? 'error',
		i18nKey: hint.messageKey // fallback: use key as i18nKey
	};

	// Get translated text from i18n system
	let text = tWithFallback(def.i18nKey);

	// Handle parameter interpolation if params provided
	if (hint.params) {
		// Simple string replacement: {paramName} → value
		Object.entries(hint.params).forEach(([key, value]) => {
			const placeholder = `{${key}}`;
			text = text.replace(new RegExp(placeholder, 'g'), String(value ?? ''));
		});
	}

	return {
		channel: def.channel,
		severity: def.severity,
		text
	};
}
