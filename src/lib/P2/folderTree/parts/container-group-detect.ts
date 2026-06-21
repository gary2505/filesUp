import { GROUP_EXTENSIONS } from '$lib/shared/filesGroup';
import type { FileGroup } from '$lib/shared/core-types';

export function guessContainerGroup(pathname: string, itemNames: string[] = []): FileGroup {
	const base = basename(pathname).toLowerCase();
	const alias: Record<string, FileGroup> = {
		pictures: 'pictures',
		photos: 'pictures',
		images: 'pictures',
		downloads: 'other',
		desktop: 'other',
		documents: 'docs',
		docs: 'docs',
		music: 'songs',
		songs: 'songs',
		video: 'video',
		videos: 'video',
		code: 'code',
		projects: 'code',
		src: 'code'
	};
	if (alias[base]) return alias[base];

	const votes: Partial<Record<FileGroup, number>> = {};
	for (const name of itemNames) {
		const ext = extOf(name);
		for (const [g, list] of Object.entries(GROUP_EXTENSIONS)) {
			if (list.includes(ext)) {
				votes[g as FileGroup] = (votes[g as FileGroup] ?? 0) + 1;
				break;
			}
		}
	}
	const best = Object.entries(votes).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
	return (best?.[0] as FileGroup) || 'other';
}

export function extOf(name: string): string {
	const i = name.lastIndexOf('.');
	return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function basename(p: string): string {
	if (!p) return '';
	return p.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '';
}
