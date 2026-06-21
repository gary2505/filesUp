import { writable, get } from 'svelte/store';
import { appSettings } from '../settings/settings-store';
import { llog } from '$lib/system/logging/llog';

export type CenterToastKind = 'delete-confirm' | 'progress' | 'message';

export interface ToastAction {
	label: string;
	intent?: 'primary' | 'neutral' | 'danger';
	autofocus?: boolean;
	disabled?: boolean;
	title?: string;
	/** Return false to keep the toast open (e.g. validation failed) */
	onClick?: () => void | boolean | Promise<void | boolean>;
}

export interface DeleteCheckboxState {
	dontShowAgain: boolean;
	deleteForever: boolean;
}

export interface DeleteConfirmPayload {
	fileCount: number;
	folderCount: number;
	firstFileName: string | null;
	firstFolderName: string | null;
	childFiles?: number | null;
	childFolders?: number | null;
	maxNameChars?: number;
	totalItems: number;
	showDontShowAgain?: boolean; // ✅ Control "Don't show this again" checkbox visibility
	showDeleteForever?: boolean; // ✅ Control "Delete forever?" checkbox visibility
}

export interface ProgressPayload {
	jobId: string;
	phase: string;
	current: number;
	total: number;
	message?: string | null;
	cancellable?: boolean;
	undoable?: boolean;
}

export interface MessageMediaPayload {
	kind: 'icon' | 'thumbnail';
	url: string;
	alt?: string;
}

export interface MessagePayload {
	message: string;
	details?: string;
	/** Optional visual scale for this toast (1 = default, 0.7 = 30% smaller) */
	scale?: number;
	/** Optional max width override in pixels for this toast */
	maxWidthPx?: number;
	timeoutMs?: number;
	actions?: ToastAction[];
	media?: MessageMediaPayload;
	extraLine?: string;
	dismissible?: boolean;
	onDismiss?: () => void;
	/** Optional editable input shown between details and action buttons */
	input?: {
		/** Mutable ref — bind toast input here; caller reads value on action */
		valueRef: { value: string; error: string | null };
		placeholder?: string;
		/** Synchronous validation — return error string or null */
		validate?: (v: string) => string | null;
		/** Called on every keystroke — use to reset confirm/async state */
		onInput?: () => void;
		/** When true, auto-select the file extension in the input when a validation error appears */
		autoSelectExtension?: boolean;
	};
	/** Optional checkbox shown after input and before action buttons */
	checkbox?: {
		/** Mutable ref — bind checkbox state here; caller reads value on action */
		valueRef: { checked: boolean };
		label: string;
		title?: string;
	};
	/** Optional second checkbox shown after `checkbox` */
	secondaryCheckbox?: {
		valueRef: { checked: boolean };
		label: string;
		title?: string;
	};
}

type Deferred<T> = {
	resolve: (value: T) => void;
	reject: (reason?: any) => void;
};

interface BaseToastState {
	id: number;
	kind: CenterToastKind;
	createdAt: number;
}

interface DeleteConfirmToast extends BaseToastState {
	kind: 'delete-confirm';
	payload: DeleteConfirmPayload;
	checkboxes: DeleteCheckboxState;
	deferred: Deferred<DeleteCheckboxState & { confirmed: boolean }>;
}

interface ProgressToast extends BaseToastState {
	kind: 'progress';
	payload: ProgressPayload;
	actions: ToastAction[] | null;
	autoClose: boolean;
}

interface MessageToast extends BaseToastState {
	kind: 'message';
	payload: MessagePayload;
}

export type CenterToastInstance = DeleteConfirmToast | ProgressToast | MessageToast;
type DeleteConfirmSeed = Omit<DeleteConfirmToast, 'id' | 'createdAt'>;
type ProgressToastSeed = Omit<ProgressToast, 'id' | 'createdAt'>;
type MessageToastSeed = Omit<MessageToast, 'id' | 'createdAt'>;
type EnqueuePayload = DeleteConfirmSeed | ProgressToastSeed | MessageToastSeed;

interface StoreState {
	queue: CenterToastInstance[];
	current: CenterToastInstance | null;
	nextId: number;
}

const initialState: StoreState = {
	queue: [],
	current: null,
	nextId: 1
};

const store = writable<StoreState>(initialState);
const { subscribe } = store;

function mutate(fn: (state: StoreState) => StoreState): StoreState {
	let result: StoreState;
	store.update((state) => {
		result = fn(state);
		return result;
	});
	return result!;
}

function pump(next?: CenterToastInstance | null) {
	mutate((state) => {
		if (next) {
			return { ...state, current: next };
		}

		if (state.current) return state; // already showing something
		if (state.queue.length === 0) return state;
		const [head, ...rest] = state.queue;
		return { ...state, current: head, queue: rest };
	});
}

function enqueue(toast: EnqueuePayload): CenterToastInstance {
	let assigned: CenterToastInstance | null = null;
	mutate((state) => {
		const id = state.nextId;
		assigned = {
			...toast,
			id,
			createdAt: Date.now()
		} as CenterToastInstance;
		if (!state.current) {
			return {
				...state,
				current: assigned,
				nextId: id + 1
			};
		}
		return {
			...state,
			queue: [...state.queue, assigned!],
			nextId: id + 1
		};
	});
	pump();
	return assigned!;
}

function close(id: number) {
	mutate((state) => {
		if (state.current?.id === id) {
			return { ...state, current: null };
		}
		return { ...state, queue: state.queue.filter((t) => t.id !== id) };
	});
	pump();
}

function replaceCurrent(toast: CenterToastInstance | null) {
	mutate((state) => ({ ...state, current: toast }));
}

function reset() {
	store.set(initialState);
}

export const toastCenterStore = {
	subscribe,
	enqueue,
	close,
	pump,
	replaceCurrent,
	reset
};

export type DeleteConfirmResult = DeleteCheckboxState & { confirmed: boolean };

export function showDeleteConfirmToast(
	payload: DeleteConfirmPayload,
	defaults?: DeleteCheckboxState
): Promise<DeleteConfirmResult> {
	console.log('[ToastCenter] 🔔 showDeleteConfirmToast requested', payload);
	return new Promise<DeleteConfirmResult>((resolve, reject) => {
		const toast: DeleteConfirmSeed = {
			kind: 'delete-confirm',
			payload,
			checkboxes: defaults ? { ...defaults } : { dontShowAgain: false, deleteForever: false },
			deferred: { resolve, reject }
		};
		toastCenterStore.enqueue(toast);
	});
}

// To keep resolver references, maintain an in-memory map outside store state.
const resolverMap = new Map<number, DeleteConfirmToast['deferred']>();

function registerResolver(id: number, deferred: DeleteConfirmToast['deferred']) {
	resolverMap.set(id, deferred);
}

function getResolver(id: number) {
	return resolverMap.get(id);
}

function clearResolver(id: number) {
	resolverMap.delete(id);
}

export function notifyToastMounted(instance: CenterToastInstance) {
	if (instance.kind === 'delete-confirm') {
		console.log('[ToastCenter] 🔔 Delete confirm toast mounted', {
			id: instance.id,
			payload: instance.payload
		});
		registerResolver(instance.id, instance.deferred);
	}
}

export function completeDeleteConfirm(id: number, state: DeleteCheckboxState, confirmed: boolean) {
	console.log('[ToastCenter] 🔔 completeDeleteConfirm', { id, state, confirmed });
	const deferred = getResolver(id);
	clearResolver(id);
	toastCenterStore.replaceCurrent(null);
	toastCenterStore.pump();
	if (deferred) {
		console.log('[ToastCenter] 🔔 Resolving promise with', { ...state, confirmed });
		deferred.resolve({ ...state, confirmed });
	} else {
		console.error('[ToastCenter] ❌ No deferred found for id', id);
	}
}

export function cancelDeleteConfirm(
	id: number,
	state: DeleteCheckboxState = { dontShowAgain: false, deleteForever: false }
) {
	console.log('[ToastCenter] 🔔 cancelDeleteConfirm', { id, state });
	const deferred = getResolver(id);
	clearResolver(id);
	toastCenterStore.replaceCurrent(null);
	toastCenterStore.pump();
	if (deferred) {
		deferred.resolve({ ...state, confirmed: false });
	}
}

// Progress toast helpers --------------------------------------------------

export interface ProgressHandle {
	id: number;
	jobId: string;
	update: (patch: Partial<ProgressPayload> & { phase?: string }) => void;
	setActions: (actions: ToastAction[] | null) => void;
	complete: (message?: string) => void;
	fail: (message: string) => void;
	close: () => void;
}

export function showProgressToast(
	payload: ProgressPayload,
	actions: ToastAction[] | null = null
): ProgressHandle {
	const seed: ProgressToastSeed = {
		kind: 'progress',
		payload,
		actions,
		autoClose: false
	};
	const instance = toastCenterStore.enqueue(seed) as ProgressToast;

	const update = (patch: Partial<ProgressPayload>) => {
		mutate((state) => {
			if (state.current?.id === instance.id && state.current.kind === 'progress') {
				const nextPayload = { ...state.current.payload, ...patch };
				return { ...state, current: { ...state.current, payload: nextPayload } };
			}
			const nextQueue = state.queue.map((t) => {
				if (t.id === instance.id && t.kind === 'progress') {
					return { ...t, payload: { ...t.payload, ...patch } } as ProgressToast;
				}
				return t;
			});
			return { ...state, queue: nextQueue };
		});
	};

	const setActions = (actions: ToastAction[] | null) => {
		mutate((state) => {
			if (state.current?.id === instance.id && state.current.kind === 'progress') {
				return { ...state, current: { ...state.current, actions } };
			}
			const nextQueue = state.queue.map((t) => {
				if (t.id === instance.id && t.kind === 'progress') {
					return { ...t, actions } as ProgressToast;
				}
				return t;
			});
			return { ...state, queue: nextQueue };
		});
	};

	const close = () => {
		toastCenterStore.close(instance.id);
	};

	const complete = (message?: string) => {
		update({ phase: 'completed', message: message ?? 'Deletion complete.' });
		setActions(null);
		toastCenterStore.close(instance.id);
	};

	const fail = (message: string) => {
		update({ phase: 'error', message });
		setActions(null);
		toastCenterStore.close(instance.id);
	};

	return { id: instance.id, jobId: payload.jobId, update, setActions, close, complete, fail };
}

export function showMessageToast(payload: MessagePayload): number {
	const settings = get(appSettings);
	const timeoutMs = payload.timeoutMs ?? Math.max(0, (settings.toastDurationSeconds ?? 6) * 1000);
	// 🔍 SEARCH: "message toast default dismissible"
	// CRITICAL for next agent: timed center-message toasts default to dismissible=true so the same UX contract (X / Esc / outside click) applies even when callers omit dismissible.
	const effectivePayload: MessagePayload = {
		...payload,
		timeoutMs,
		dismissible: payload.dismissible ?? timeoutMs > 0
	};

	const seed: MessageToastSeed = {
		kind: 'message',
		payload: effectivePayload
	};
	const instance = toastCenterStore.enqueue(seed) as MessageToast;

	if (effectivePayload.timeoutMs && effectivePayload.timeoutMs > 0) {
		setTimeout(() => {
			toastCenterStore.close(instance.id);
		}, effectivePayload.timeoutMs);
	}

	return instance.id;
}
