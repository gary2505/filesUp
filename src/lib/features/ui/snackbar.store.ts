// src/lib/ui/snackbar/snackbar.store.ts
import { writable, get } from 'svelte/store';

export type SnackbarKind = 'info' | 'success' | 'warning' | 'error';

export interface SnackbarOptions {
	message: string;
	kind?: SnackbarKind;
	actionLabel?: string;
	timeoutMs?: number; // 0 or undefined => default; <0 => no auto-hide
	onAction?: () => void | Promise<void>;
}

export interface SnackbarState extends SnackbarOptions {
	id: number;
}

const current = writable<SnackbarState | null>(null);

let idCounter = 1;
let queue: SnackbarState[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let actionLock = false; // ensure onAction fires only once per snackbar

const DEFAULT_TIMEOUT = 3500;
const MAX_QUEUE_CAPACITY = 100;

function startTimer(snack: SnackbarState) {
	// <=0 means "no auto-hide"
	const ms = snack.timeoutMs ?? DEFAULT_TIMEOUT;
	if (ms <= 0) return;

	clearTimer();
	timer = setTimeout(() => {
		dismiss(snack.id);
	}, ms);
}

function clearTimer() {
	if (timer != null) {
		clearTimeout(timer);
		timer = null;
	}
}

function showNextFromQueue() {
	clearTimer();
	actionLock = false;

	const next = queue.shift() ?? null;
	current.set(next);
	if (next) startTimer(next);
}

export function showSnackbar(opts: SnackbarOptions) {
	const base: SnackbarState = {
		id: idCounter++,
		kind: opts.kind ?? 'info',
		timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT,
		message: opts.message,
		actionLabel: opts.actionLabel,
		onAction: opts.onAction
	};

	const $current = get(current);
	if (!$current) {
		current.set(base);
		actionLock = false;
		startTimer(base);
	} else {
		if (queue.length >= MAX_QUEUE_CAPACITY) {
			queue.shift();
		}
		queue.push(base);
	}
}

/**
 * Dismiss current snackbar (or a specific one by id).
 */
export function dismiss(id?: number) {
	const $current = get(current);
	if (!$current) return;
	if (id != null && id !== $current.id) return; // ignore stale dismiss

	showNextFromQueue();
}

/**
 * Call from UI when user clicks "Undo" (or any primary action).
 * Fires at most once, then closes the snackbar.
 */
export async function performSnackbarAction() {
	const $current = get(current);
	if (!$current || actionLock) return;

	actionLock = true;
	try {
		await $current.onAction?.();
	} catch (err) {
		console.error('[Snackbar] action callback failed', err);
	} finally {
		dismiss($current.id);
	}
}

/**
 * Subscribe in components:
 *   import { snackbarStore } from '...';
 *   $: snackbar = $snackbarStore.current;
 */
export const snackbarStore = {
	current,
	show: showSnackbar,
	dismiss,
	performAction: performSnackbarAction
};
