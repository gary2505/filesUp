// src/lib/stores/openDocs.ts
import { writable, derived } from 'svelte/store';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export interface OpenDoc {
	id: string;
	path: string;
	title: string;
	state: 'windowed' | 'shelved';
}

export const openDocs = writable<OpenDoc[]>([]);
export const currentPreviewPath = writable<string | null>(null);
export const quickLookPath = writable<string | null>(null);

export const windowedDocs = derived(openDocs, ($d) => $d.filter((x) => x.state === 'windowed'));
export const shelvedDocs = derived(openDocs, ($d) => $d.filter((x) => x.state === 'shelved'));

// ——— Security Functions ———
function isValidFilePath(path: string): boolean {
	// Basic security checks for file paths
	if (!path || typeof path !== 'string') return false;

	// Reject paths with dangerous patterns
	const dangerousPatterns = [
		/\.\./, // Parent directory traversal
		/^\/\/[^\/]/, // UNC paths starting with //
		/^[a-zA-Z]:\\$/, // Root drive access (C:\)
		/[<>"|?*]/, // Invalid filename characters
		/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i // Windows reserved names
	];

	return !dangerousPatterns.some((pattern) => pattern.test(path));
}

function validateAndSanitizePath(path: string): string | null {
	if (!isValidFilePath(path)) {
		console.error('[OpenDocs] Invalid file path rejected:', path);
		return null;
	}

	// Additional sanitization could go here
	return path;
}

// ——— Helpers ———
function titleFromPath(path: string): string {
	const slash = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
	return slash >= 0 ? path.slice(slash + 1) : path;
}

export function openPreview(path: string) {
	const validPath = validateAndSanitizePath(path);
	if (!validPath) return;

	currentPreviewPath.set(validPath);
}

export function openWindowed(path: string) {
	const validPath = validateAndSanitizePath(path);
	if (!validPath) return;

	const id = crypto.randomUUID();
	openDocs.update((docs) => [
		...docs,
		{ id, path: validPath, title: titleFromPath(validPath), state: 'windowed' as const }
	]);
	return id;
}

export function openInNewNativeWindow(path: string) {
	const validPath = validateAndSanitizePath(path);
	if (!validPath) return Promise.reject('Invalid file path');

	// This calls the Rust command to spawn a separate webview window and returns its label
	return (async () => {
		const label: string = await safeInvoke<string>(
			'open_doc_window',
			{ path: validPath },
			() => '',
			new CancelToken()
		);
		return label;
	})();
}

export function shelveDoc(id: string) {
	openDocs.update((docs) =>
		docs.map((d) => (d.id === id ? { ...d, state: 'shelved' as const } : d))
	);
}

export function restoreDoc(id: string) {
	openDocs.update((docs) =>
		docs.map((d) => (d.id === id ? { ...d, state: 'windowed' as const } : d))
	);
}

export function closeDoc(id: string) {
	openDocs.update((docs) => docs.filter((d) => d.id !== id));
}

export function closeAll() {
	openDocs.set([]);
}

export function reopenLastClosed() {
	// implement via separate MRU stack if desired
}

export async function openExternally(path: string) {
	const validPath = validateAndSanitizePath(path);
	if (!validPath) return;

	await safeInvoke<void>('open_in_os', { path: validPath }, () => {}, new CancelToken());
}

export function showQuickLook(path: string) {
	const validPath = validateAndSanitizePath(path);
	if (!validPath) return;

	quickLookPath.set(validPath);
}

export function hideQuickLook() {
	quickLookPath.set(null);
}
