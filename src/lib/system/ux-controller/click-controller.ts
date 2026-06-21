/**
====================================================================
FILE: src/lib/system/ux-controller/click-controller.ts
LINES: ~159
USED BY: src/lib/system/ux-controller/dblclick-adaptive.ts, src/lib/system/ux-controller/controllerPerNodeClick.ts | TreeRow.svelte (folder expand/navigate)
PURPOSE: Unified single vs double-click disambiguation with adaptive timing (250-400ms), last-only behavior via AbortController, handles race conditions for clicks
TRIGGER: Imported by adaptive wrapper or component handlers; onClick/onDoubleClick DOM events trigger the controller
EVENT FLOW: Click → forbidRapidRepeat check → setTimeout(delayMs) → run(single) OR doubleClick fires → abortCurrent → run(double)
FUNCTIONS: createClickController(handlers, opts) [export], internal: run(), abortCurrent(), onClick handler, onDoubleClick handler
CRITICAL:
- Adaptive delay learns from double-click intervals (3 samples, 250-400ms range, ⏱️ logs available)
- AbortController cancels stale click handlers - prevents race when user double-clicks
- Last-only pending queue: new click while busy stores only latest action (discards intermediate)
====================================================================
*/
/**
 * Unified click controller for Svelte/DOM components.
 *click-controller debounces single clicks, 
 cancels outdated ones, protects against spam, 
 and guarantees that only the final valid click
  action runs — giving clean,
  race-free single/double-click behavior
 * Features:
 * - Single vs Double disambiguation (single is delayed, canceled if double occurs)
 * - Mutex flag to avoid re-entrancy (no concurrent runs)
 * - "Last-only" behavior: new action cancels the previous via AbortController
 * - Pure TS, no external deps
 */

import { createDebugLogger } from '$lib/system';
import { adaptiveClickTiming } from '$lib/system/ux-controller/action-gate';
import { runExclusive } from '$lib/system/ux-controller/race-ops';

const debug = createDebugLogger('ClickController');

export type ClickKind = 'single' | 'double';

export type ClickHandlers = {
	onSingle: (ev: MouseEvent, ctx: { signal: AbortSignal }) => void | Promise<void>;
	onDouble: (ev: MouseEvent, ctx: { signal: AbortSignal }) => void | Promise<void>;
};

export type ClickControllerOptions = {
	/** Delay before firing single-click (ms). If not set, uses adaptive timing. */
	delayMs?: number;
};

export const MIN_DOUBLE_CLICK_INTERVAL_MS = 30;
export const DEFAULT_DOUBLE_CLICK_THRESHOLD_MS = 400;

export interface ClickStreakInput {
	previousStreak: number;
	intervalMs: number;
	isSameTarget: boolean;
	isNearTarget?: boolean;
	minIntervalMs?: number;
	maxIntervalMs?: number;
	maxStreak?: number;
}

// 🔍 SEARCH: "click streak resolver" - shared single/double/triple click disambiguation helper
// CRITICAL: 1) Sequential clicks require interval window + same/near target. 2) Non-sequential resets to streak=1.
export function resolveClickStreak(input: ClickStreakInput): number {
	const minIntervalMs = input.minIntervalMs ?? MIN_DOUBLE_CLICK_INTERVAL_MS;
	const maxIntervalMs = input.maxIntervalMs ?? DEFAULT_DOUBLE_CLICK_THRESHOLD_MS;
	const maxStreak = input.maxStreak ?? 3;
	const near = input.isNearTarget ?? false;
	const sequential =
		input.intervalMs > minIntervalMs &&
		input.intervalMs < maxIntervalMs &&
		(input.isSameTarget || near);
	if (!sequential) return 1;
	return Math.min(maxStreak, Math.max(1, input.previousStreak) + 1);
}

export function createClickController(handlers: ClickHandlers, opts: ClickControllerOptions = {}) {
	// Use adaptive delay unless explicitly overridden
	// CRITICAL: Delay must be >= DOUBLE_CLICK_THRESHOLD to prevent single firing before second click arrives
	const DOUBLE_CLICK_THRESHOLD = DEFAULT_DOUBLE_CLICK_THRESHOLD_MS; // ms - max time between clicks for double-click
	const getDelayMs = () => {
		const adaptiveDelay = opts.delayMs ?? adaptiveClickTiming.getDelay();
		// Ensure delay is at least the double-click threshold
		return Math.max(adaptiveDelay, DOUBLE_CLICK_THRESHOLD);
	};

	let singleTimer: number | null = null;
	let busy = false; // simple mutex
	let currentAbort: AbortController | null = null; // cancels the currently running action
	let pending: { kind: ClickKind; ev: MouseEvent } | null = null; // store only the last pending action

	// 🔍 SEARCH: "manual double-click detection" - tracks clicks for reliable double-click detection
	let lastClickTime = 0;
	let lastClickTarget: EventTarget | null = null;
	let suppressNativeDblUntil = 0;
	let suppressNativeDblTarget: EventTarget | null = null;
	let clickStreak = 0;

	function abortCurrent() {
		if (currentAbort) {
			currentAbort.abort();
			currentAbort = null;
		}
	}

	async function run(kind: ClickKind, ev: MouseEvent) {
		// consume pending (last-only behavior)
		pending = null;

		// cancel any previous action
		abortCurrent();
		currentAbort = new AbortController();
		const signal = currentAbort.signal;

		const target = ev.target as HTMLElement;
		const operation = `${kind}-click:${target.tagName}`;

		debug.debug('ui', 'clickExecution', `Executing ${kind} click`, {
			target: target.tagName,
			className: target.className
		});

		busy = true;
		try {
			await runExclusive(operation, 'ui', kind, async () => {
				if (kind === 'single') {
					await handlers.onSingle(ev, { signal });
				} else {
					await handlers.onDouble(ev, { signal });
				}
			});

			debug.debug('ui', 'clickComplete', `${kind} click completed`, {
				target: target.tagName
			});
		} finally {
			busy = false;
			currentAbort = null;

			// If something landed while we were busy, execute only the latest (pending)
			if (pending) {
				// Ensure previous is fully canceled (no-ops if null)
				abortCurrent();
				// Defer to next tick to avoid deep recursion
				setTimeout(() => {
					const next = pending!;
					pending = null;
					void run(next.kind, next.ev);
				}, 0);
			}
		}
	}

	const onClick = (ev: MouseEvent) => {
		const target = ev.target as HTMLElement;
		const now = Date.now();

		// 🔍 SEARCH: "manual double-click detection" - detect rapid clicks as double-click
		const timeSinceLastClick = now - lastClickTime;
		const isSameTarget = lastClickTarget === ev.target;
		clickStreak = resolveClickStreak({
			previousStreak: clickStreak,
			intervalMs: timeSinceLastClick,
			isSameTarget,
			maxIntervalMs: DOUBLE_CLICK_THRESHOLD,
			maxStreak: 2
		});
		const isDoubleClick = clickStreak >= 2;

		if (isDoubleClick) {
			// console.log('[ClickController] ✅ MANUAL DOUBLE-CLICK DETECTED!', {
			//   intervalMs: timeSinceLastClick,
			//   target: target.tagName
			// });

			debug.info('ui', 'doubleClickDetected', 'Manual double-click detected', {
				intervalMs: timeSinceLastClick,
				target: target.tagName,
				threshold: DOUBLE_CLICK_THRESHOLD
			});

			// Record interval directly for adaptive learning (bypasses internal timing)
			adaptiveClickTiming.learnInterval(timeSinceLastClick);

			// Suppress the follow-up DOM "dblclick" event for this same gesture
			suppressNativeDblUntil = now + DOUBLE_CLICK_THRESHOLD;
			suppressNativeDblTarget = ev.target;

			// Update tracking for next click
			lastClickTime = now;
			lastClickTarget = null; // Reset target to avoid triple-click
			clickStreak = 0;

			// Cancel any pending single-click
			if (singleTimer != null) {
				clearTimeout(singleTimer);
				singleTimer = null;
			}

			// Execute double-click immediately
			pending = { kind: 'double', ev };
			abortCurrent();

			if (!busy) {
				const p = pending;
				pending = null;
				if (p) void run(p.kind, p.ev);
			}
			return;
		}

		// Record this click for NEXT comparison (BEFORE calling recordFirstClick)
		lastClickTime = now;
		lastClickTarget = ev.target;

		// Block rapid clicks (uses adaptive threshold) - BUT ALLOW IF POTENTIAL DOUBLE-CLICK
		const rapidThreshold = adaptiveClickTiming.getRapidThreshold();
		if (timeSinceLastClick > 0 && timeSinceLastClick < rapidThreshold && !isSameTarget) {
			// Silent: blocked rapid click on different target
			debug.warn('overhead', 'rapidClick', 'Click blocked - too rapid', {
				target: target.tagName,
				className: target.className
			});
			return;
		}

		// Record first click for adaptive timing learning
		adaptiveClickTiming.recordFirstClick();

		const delayMs = getDelayMs();
		const stats = adaptiveClickTiming.getStats();

		// console.log('[ClickController] ⏱️ Single-click scheduled:', {
		//   delayMs,
		//   doubleClickThreshold: DOUBLE_CLICK_THRESHOLD,
		//   target: target.tagName
		// });

		debug.debug('ui', 'click', 'Single click detected', {
			target: target.tagName,
			className: target.className,
			delayMs,
			adaptiveStats: stats
		});

		if (singleTimer != null) clearTimeout(singleTimer);
		singleTimer = window.setTimeout(() => {
			singleTimer = null;
			if (busy) {
				// push as last-only pending
				pending = { kind: 'single', ev };
			} else {
				void run('single', ev);
			}
		}, delayMs);
	};

	const onDoubleClick = (ev: MouseEvent) => {
		const now = Date.now();
		if (now <= suppressNativeDblUntil && suppressNativeDblTarget === ev.target) {
			return;
		}

		const target = ev.target as HTMLElement;

		// Silent: DOM dblclick event fired (already detected manually)

		// Record double-click timing for adaptive learning
		adaptiveClickTiming.recordDoubleClick();

		debug.debug('ui', 'doubleClick', 'Double click detected', {
			target: target.tagName,
			className: target.className,
			adaptiveDelay: adaptiveClickTiming.getDelay()
		});

		// Double-click wins: cancel any scheduled single
		if (singleTimer != null) {
			clearTimeout(singleTimer);
			singleTimer = null;
		}

		// Mark as last pending
		pending = { kind: 'double', ev };

		// Cancel current work so double can run ASAP
		abortCurrent();

		if (!busy) {
			const p = pending;
			pending = null;
			if (p) void run(p.kind, p.ev);
		}
	};

	return {
		onClick,
		onDoubleClick,
		isBusy: () => busy
	};
}
