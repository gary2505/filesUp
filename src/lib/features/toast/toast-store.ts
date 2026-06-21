import { writable } from 'svelte/store';

export interface ToastMessage {
	id: string;
	type: 'success' | 'error' | 'warning' | 'info';
	message: string;
	duration?: number;
}

const toasts = writable<ToastMessage[]>([]);
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

let toastId = 0;

export function addToast(type: ToastMessage['type'], message: string, duration = 3000) {
	const id = `toast-${++toastId}`;
	const toast: ToastMessage = { id, type, message, duration };

	toasts.update((list) => [...list, toast]);

	if (duration > 0) {
		const timerId = setTimeout(() => {
			removeToast(id);
		}, duration);
		toastTimers.set(id, timerId);
	}

	return id;
}

export function removeToast(id: string) {
	const timerId = toastTimers.get(id);
	if (timerId) {
		clearTimeout(timerId);
		toastTimers.delete(id);
	}
	toasts.update((list) => list.filter((toast) => toast.id !== id));
}

export function clearToasts() {
	for (const timerId of toastTimers.values()) {
		clearTimeout(timerId);
	}
	toastTimers.clear();
	toasts.set([]);
}

export const toastStore = toasts;
