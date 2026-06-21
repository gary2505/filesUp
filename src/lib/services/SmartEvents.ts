/**
 * Used by: Not actively used (referenced in settings.extended.ts)
 * Purpose: Debounces rapid user UI events (view/sort/size/group changes, navigation) and cancels previous GPS operations to prevent race conditions
 * Trigger: User rapidly changes view modes, sort options, or navigates
 * Event Flow: User event → cancel previous GPS operation → clear old debounce timer → start new timer (default 100ms) → execute callback with opId → GPS tracks operation
 * Functions: SmartEvents.handleEvent(evt, exec), clear() - cleanup timers
 */

// src/lib/events/SmartEvents.ts
// Debounced user event handling with GPS cancel orchestration
import { gps } from '$lib/system/GPS';
import type { Panel } from '$lib/system/GPS';

export type UserEvent =
	| { type: 'change-view'; panel: Panel; viewMode: string; debounceMs?: number }
	| { type: 'change-sort'; panel: Panel; sortBy: string; debounceMs?: number }
	| { type: 'change-size'; panel: Panel; size: string; debounceMs?: number }
	| { type: 'change-group'; panel: Panel; groupBy: string; debounceMs?: number }
	| { type: 'navigate'; panel: Panel; path: string; debounceMs?: number };

export class SmartEvents {
	private timers = new Map<string, number>();
	private lastOpId = new Map<string, string>();

	handleEvent(evt: UserEvent, exec: (opId: string) => void) {
		const key = `${evt.panel}.${evt.type}`;

		// Cancel previous operation for this event type
		const prev = this.lastOpId.get(key);
		if (prev) {
			gps.cancelProcess(prev);
		}

		// Clear existing debounce timer
		const old = this.timers.get(key);
		if (old) {
			window.clearTimeout(old);
		}

		// Start new debounce timer
		const ms = evt.debounceMs ?? 100;
		const id = window.setTimeout(() => {
			const opId = `${evt.type}:${Date.now()}`;
			this.lastOpId.set(key, opId);
			exec(opId);
		}, ms);

		this.timers.set(key, id as unknown as number);
	}

	// Clear all timers (cleanup on unmount)
	clear() {
		for (const timer of this.timers.values()) {
			window.clearTimeout(timer);
		}
		this.timers.clear();
		this.lastOpId.clear();
	}
}

// Global singleton
export const smartEvents = new SmartEvents();
