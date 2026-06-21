/**
====================================================================
FILE: src/lib/system/logging/llog.ts
LINES: 25
USED BY: operationLock.ts, deleteWorkflow.ts, folderTreePanelClipboard.ts
PURPOSE: Frontend bridge to Rust debug bundle (llog.md)
TRIGGER: Called from UI code to log events for AI agent debugging
EVENT FLOW: UI → //llog() → invoke('log_frontend_event') → Rust → llog.md
FUNCTIONS: llog
CRITICAL:
- Async but fire-and-forget (don't await in hot paths)
- Silently fails if Tauri not available
====================================================================
*/

import { invoke } from '@tauri-apps/api/core';

/**
 * Log frontend event to llog.md for AI agent debugging
 * Format: <ms>|<component>|<event>|<context>|<note>
 */
export function llog(
	component: string,
	event: string,
	context: string = '',
	note: string = ''
): void {
	// 🔍 SEARCH: "frontend llog bridge"
	// CRITICAL for next agent:
	// 1) fire-and-forget only — never await from UI click/render paths
	// 2) swallow failures so browser-only/unit-test environments do not break
	// 3) Rust command signature is log_frontend_event(component, event, context, note)
	if (typeof window === 'undefined') return;
	void invoke('log_frontend_event', { component, event, context, note }).catch(() => {});
}

/** Truncate llog.md — call at the start of a new debug session (e.g. new PDF load). */
export function clearLlog(): void {
	if (typeof window === 'undefined') return;
	void invoke('clear_debug_log').catch(() => {});
}
