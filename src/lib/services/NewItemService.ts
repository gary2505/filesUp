// src/lib/services/NewItemService.ts
import { invoke } from '@tauri-apps/api/core';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';
import { notifyHint } from '$lib/shared/ui/notify';
import { validateName } from '$lib/services/file-ops.service';
import type { NameKind } from '$lib/shared/namePolicy';
import { get } from 'svelte/store';
import { appSettings } from '$lib/features/settings/settings-store';

export type PlatformKind = 'windows' | 'macos' | 'linux' | 'other';

let cachedPlatform: PlatformKind | null = null;

export function detectPlatform(): PlatformKind {
	if (cachedPlatform) return cachedPlatform;
	if (typeof navigator === 'undefined') {
		cachedPlatform = 'other';
		return cachedPlatform;
	}

	const ua = navigator.userAgent.toLowerCase();
	if (ua.includes('windows')) {
		cachedPlatform = 'windows';
	} else if (ua.includes('mac os') || ua.includes('macos') || ua.includes('darwin')) {
		cachedPlatform = 'macos';
	} else if (ua.includes('linux')) {
		cachedPlatform = 'linux';
	} else {
		cachedPlatform = 'other';
	}
	return cachedPlatform;
}

export function resetPlatformCache(): void {
	cachedPlatform = null;
}

export interface DirEntry {
	name: string;
	path?: string;
	kind?: 'file' | 'folder' | 'dir' | 'symlink' | 'other';
	isFile?: boolean;
	isFolder?: boolean;
	is_directory?: boolean;
	ext?: string | null;
	[extra: string]: unknown;
}

export interface NewItemCreateResult {
	success: boolean;
	path?: string;
	name?: string;
	errorMessage?: string;
}

const WINDOWS_DRIVE_REGEX = /^[a-z]:$/i;

function normalizeForPlatform(value: string, platform: PlatformKind): string {
	return platform === 'windows' ? value.toLowerCase() : value;
}

function joinPath(parentPath: string, segment: string): string {
	if (!parentPath) return segment;

	if (WINDOWS_DRIVE_REGEX.test(parentPath)) {
		return `${parentPath}\\${segment}`;
	}

	const usesBackslash = parentPath.includes('\\') && !parentPath.includes('/');
	const separator = usesBackslash ? '\\' : '/';

	if (parentPath.endsWith(separator)) {
		return `${parentPath}${segment}`;
	}

	return `${parentPath}${separator}${segment}`;
}

function isFileEntry(entry: DirEntry): boolean {
	if (typeof entry.isFile === 'boolean') return entry.isFile;
	if (typeof entry.isFolder === 'boolean') return !entry.isFolder;
	if (typeof entry.is_directory === 'boolean') return !entry.is_directory;
	if (typeof entry.kind === 'string') return entry.kind === 'file';
	return true;
}

function buildExistingNames(entries: DirEntry[], platform: PlatformKind): Set<string> {
	const set = new Set<string>();
	for (const entry of entries) {
		if (!entry?.name) continue;
		set.add(normalizeForPlatform(entry.name, platform));
	}
	return set;
}

export function nextFolderName(existingNames: Set<string>, platform: PlatformKind): string {
	const base = 'Newfolder';
	const has = (candidate: string) => existingNames.has(normalizeForPlatform(candidate, platform));

	if (!has(base)) return base;

	// Get rename pattern from settings
	const settings = get(appSettings);
	const pattern = settings.pasteRenamePattern || 'os-default';

	let index = 2;
	while (true) {
		let candidate: string;
		switch (pattern) {
			case 'name-n':
				// Windows default: "Newfolder (2)" with space
				candidate = `${base} (${index})`;
				break;
			case 'name-copy-n':
				candidate = `${base}Copy${index}`;
				break;
			case 'name-paren-n':
				candidate = `${base}${index}`;
				break;
			case 'name-padded-n':
				candidate = `${base} ${String(index).padStart(3, '0')}`;
				break;
			case 'name-dash-n':
				candidate = `${base} - ${index}`;
				break;
			case 'os-default':
			default:
				// OS default: Windows uses space "(N)", Mac/Linux uses different
				candidate = platform === 'windows' ? `${base} (${index})` : `${base}${index}`;
				break;
		}
		if (!has(candidate)) return candidate;
		index += 1;
	}
}

export function suggestExtensionForFolder(entries: DirEntry[]): string | null {
	const counts = new Map<string, number>();

	for (const entry of entries) {
		if (!isFileEntry(entry)) continue;
		const name = entry.name ?? '';
		const dot = name.lastIndexOf('.');
		if (dot <= 0 || dot === name.length - 1) continue;
		const ext = name.slice(dot).toLowerCase();
		counts.set(ext, (counts.get(ext) ?? 0) + 1);
	}

	if (!counts.size) return null;

	let topExt = '';
	let topCount = 0;
	let total = 0;

	for (const [ext, count] of counts.entries()) {
		total += count;
		if (count > topCount) {
			topExt = ext;
			topCount = count;
		}
	}

	const MIN_COUNT = 3;
	const MIN_RATIO = 0.4;
	const ratio = topCount / (total || 1);

	if (topCount >= MIN_COUNT && ratio >= MIN_RATIO) {
		return topExt;
	}

	return null;
}

export interface NewFileNameOptions {
	entries: DirEntry[];
	platform?: PlatformKind;
	fallbackExt?: string;
}

export function computeNewFileName(opts: NewFileNameOptions): string {
	const platform = opts.platform ?? detectPlatform();
	const entries = opts.entries ?? [];
	const fallbackExt = opts.fallbackExt ?? '.txt';

	const existing = buildExistingNames(entries, platform);
	const suggestedExt = suggestExtensionForFolder(entries);
	const extension = (suggestedExt ?? fallbackExt).startsWith('.')
		? (suggestedExt ?? fallbackExt)
		: `.${suggestedExt ?? fallbackExt}`;

	const base = 'Newfile';
	const has = (candidate: string) => existing.has(normalizeForPlatform(candidate, platform));

	const first = `${base}${extension}`;
	if (!has(first)) return first;

	let index = 2;
	while (true) {
		const candidate =
			platform === 'windows' ? `${base}(${index})${extension}` : `${base}${index}${extension}`;
		if (!has(candidate)) return candidate;
		index += 1;
	}
}

async function fetchDirectoryEntries(parentPath: string): Promise<DirEntry[]> {
	if (!parentPath) return [];
	try {
		const items = await invoke<Array<Record<string, unknown>>>('list_dir', { path: parentPath });
		if (!Array.isArray(items)) return [];
		return items.map(
			(item) =>
				({
					name: String(item?.name ?? ''),
					path: typeof item?.path === 'string' ? (item.path as string) : undefined,
					kind: typeof item?.kind === 'string' ? (item.kind as DirEntry['kind']) : undefined,
					isFile: item?.kind === 'file' || item?.is_directory === false,
					isFolder: item?.kind === 'folder' || item?.is_directory === true,
					is_directory:
						typeof item?.is_directory === 'boolean' ? (item.is_directory as boolean) : undefined,
					ext: typeof item?.ext === 'string' ? (item.ext as string) : null
				}) satisfies DirEntry
		);
	} catch (error) {
		console.warn('[NewItemService] Failed to list directory entries:', parentPath, error);
		const { showWarningFolderListFailed } = await import('$lib/features/ui/warning-modals');
		showWarningFolderListFailed(parentPath, error);
		return [];
	}
}

function extractFirstError(validation: ReturnType<typeof validateName>): string {
	const issue = validation.issues.find((item) => item.severity === 'error');
	return issue?.message ?? 'This name is not allowed on this system.';
}

async function ensureEntries(parentPath: string, entries?: DirEntry[]): Promise<DirEntry[]> {
	if (entries && entries.length) return entries;
	return fetchDirectoryEntries(parentPath);
}

export async function createFolderOnDisk(
	parentPath: string,
	name: string
): Promise<NewItemCreateResult> {
	if (!parentPath) {
		return { success: false, errorMessage: 'Select a folder first.' };
	}

	const validation = validateName(name, 'folder' satisfies NameKind);
	if (!validation.ok) {
		return { success: false, errorMessage: extractFirstError(validation) };
	}

	const normalized = validation.normalized;
	const folderPath = joinPath(parentPath, normalized);

	try {
		await safeInvoke<void>('create_directory', { path: folderPath }, () => {}, new CancelToken());
		return { success: true, path: folderPath, name: normalized };
	} catch (error: unknown) {
		console.error('[NewItemService] Failed to create folder:', error);
		const message = error instanceof Error ? error.message : String(error ?? '');
		return {
			success: false,
			errorMessage: message.includes('exists')
				? 'An item with that name already exists.'
				: 'Could not create folder.'
		};
	}
}

export async function createFileOnDisk(
	parentPath: string,
	name: string
): Promise<NewItemCreateResult> {
	if (!parentPath) {
		return { success: false, errorMessage: 'Select a folder first.' };
	}

	const validation = validateName(name, 'file' satisfies NameKind);
	if (!validation.ok) {
		return { success: false, errorMessage: extractFirstError(validation) };
	}

	const normalized = validation.normalized;
	const filePath = joinPath(parentPath, normalized);

	try {
		await safeInvoke<void>(
			'write_file_content',
			{ path: filePath, content: '' },
			() => {},
			new CancelToken()
		);
		return { success: true, path: filePath, name: normalized };
	} catch (error: unknown) {
		console.error('[NewItemService] Failed to create file:', error);
		const message = error instanceof Error ? error.message : String(error ?? '');
		return {
			success: false,
			errorMessage: message.includes('exists')
				? 'An item with that name already exists.'
				: 'Could not create file.'
		};
	}
}

export async function createNewFolderInstant(
	parentPath: string,
	entries?: DirEntry[]
): Promise<NewItemCreateResult> {
	const platform = detectPlatform();
	const list = await ensureEntries(parentPath, entries);
	const existing = buildExistingNames(list, platform);
	const candidate = nextFolderName(existing, platform);
	return createFolderOnDisk(parentPath, candidate);
}

export async function createNewFileInstant(
	parentPath: string,
	entries?: DirEntry[],
	fallbackExt = '.txt'
): Promise<NewItemCreateResult> {
	const platform = detectPlatform();
	const list = await ensureEntries(parentPath, entries);
	const candidate = computeNewFileName({ entries: list, platform, fallbackExt });
	return createFileOnDisk(parentPath, candidate);
}
