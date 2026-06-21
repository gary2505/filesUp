import { invoke } from '@tauri-apps/api/core';
import type { FilesUpDocument } from './document-model';
import { migrateDocument } from './document-migrations';

export const FILESUP_PROJECT_EXTENSION = 'flsup';

function cloneJson<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

function isAbsolutePath(path: string): boolean {
	return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\') || path.startsWith('/');
}

function splitPathSegments(path: string): string[] {
	return path.replace(/\\/g, '/').split('/').filter(Boolean);
}

export function isFilesUpProjectPath(path: string | null | undefined): boolean {
	return !!path && path.toLowerCase().endsWith(`.${FILESUP_PROJECT_EXTENSION}`);
}

export function getDefaultFilesUpProjectName(sourcePath: string | null | undefined): string {
	const fileName = sourcePath?.split(/[/\\]/).pop() ?? 'drawing';
	return `${fileName}.${FILESUP_PROJECT_EXTENSION}`;
}

export function resolveDocumentBaseContentPath(projectPath: string, sourcePath: string | null | undefined): string | null {
	if (!sourcePath) return null;
	if (isAbsolutePath(sourcePath)) return sourcePath;
	const lastSep = Math.max(projectPath.lastIndexOf('/'), projectPath.lastIndexOf('\\'));
	const parentPath = lastSep >= 0 ? projectPath.slice(0, lastSep) : '';
	if (!parentPath) return sourcePath;
	const projectSep = projectPath.includes('\\') ? '\\' : '/';
	return `${parentPath}${projectSep}${sourcePath.replace(/^[/\\]+/, '')}`;
}

export function resolveDocumentBaseContentCandidates(projectPath: string, sourcePath: string | null | undefined): string[] {
	if (!sourcePath) return [];

	const candidates: string[] = [];
	const seen = new Set<string>();
	const add = (p: string | null | undefined) => {
		if (!p) return;
		const key = p.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		candidates.push(p);
	};

	const resolved = resolveDocumentBaseContentPath(projectPath, sourcePath);
	add(resolved);

	const lastSep = Math.max(projectPath.lastIndexOf('/'), projectPath.lastIndexOf('\\'));
	const parentPath = lastSep >= 0 ? projectPath.slice(0, lastSep) : '';
	if (!parentPath) return candidates;

	const projectSep = projectPath.includes('\\') ? '\\' : '/';
	const sourceFileName = sourcePath.split(/[/\\]/).pop() ?? sourcePath;
	add(`${parentPath}${projectSep}${sourceFileName}`);

	if (isAbsolutePath(sourcePath)) {
		const relFromAbsolute = sourcePath
			.replace(/^[a-zA-Z]:[\\/]/, '')
			.replace(/^[/\\]+/, '');
		if (relFromAbsolute) {
			add(`${parentPath}${projectSep}${relFromAbsolute}`);
		}
	}

	return candidates;
}

export function getDocumentBaseContentSavePath(projectPath: string, sourcePath: string | null | undefined): string | null {
	if (!sourcePath) return null;
	if (!isAbsolutePath(sourcePath)) return sourcePath.replace(/^[/\\]+/, '');

	const normalizedProject = projectPath.replace(/\\/g, '/');
	const normalizedSource = sourcePath.replace(/\\/g, '/');
	const projectSegments = splitPathSegments(normalizedProject);
	const sourceSegments = splitPathSegments(normalizedSource);
	if (projectSegments.length === 0 || sourceSegments.length === 0) return sourcePath;

	const projectFileName = projectSegments[projectSegments.length - 1] ?? '';
	const projectDirSegments = normalizedProject.toLowerCase().endsWith(`/${projectFileName.toLowerCase()}`)
		? projectSegments.slice(0, -1)
		: projectSegments;

	const projectDrive = /^[a-zA-Z]:/.test(projectDirSegments[0] ?? '') ? projectDirSegments[0].toLowerCase() : null;
	const sourceDrive = /^[a-zA-Z]:/.test(sourceSegments[0] ?? '') ? sourceSegments[0].toLowerCase() : null;
	if (projectDrive !== sourceDrive) return sourcePath;

	let shared = 0;
	while (
		shared < projectDirSegments.length &&
		shared < sourceSegments.length &&
		projectDirSegments[shared].toLowerCase() === sourceSegments[shared].toLowerCase()
	) {
		shared += 1;
	}

	const relativeParts = [
		...projectDirSegments.slice(shared).map(() => '..'),
		...sourceSegments.slice(shared)
	];

	if (relativeParts.length === 0) return '.';
	return relativeParts.join('\\');
}

export function prepareFilesUpDocumentForSave(doc: FilesUpDocument): FilesUpDocument {
	const next = cloneJson(doc);
	const now = new Date().toISOString();
	next.metadata = {
		...next.metadata,
		createdAt: next.metadata?.createdAt ?? now,
		updatedAt: now,
		sourceFormat: next.metadata?.sourceFormat ?? 'flsup'
	};
	return next;
}

export function serializeFilesUpDocument(doc: FilesUpDocument): string {
	return JSON.stringify(prepareFilesUpDocumentForSave(doc), null, 2);
}

export function parseFilesUpDocument(raw: string): FilesUpDocument {
	return migrateDocument(JSON.parse(raw));
}

export async function loadFilesUpDocument(path: string): Promise<FilesUpDocument> {
	const raw = await invoke<string>('read_file_content', { path });
	return parseFilesUpDocument(raw);
}

export async function saveFilesUpDocument(path: string, doc: FilesUpDocument): Promise<void> {
	await invoke('write_text_file', {
		path,
		contents: serializeFilesUpDocument(doc)
	});
}