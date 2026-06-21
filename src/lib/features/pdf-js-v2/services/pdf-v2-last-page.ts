// FILE: src/lib/features/pdf-js-v2/services/pdf-v2-last-page.ts
// USED BY: pdf-v2-workspace.svelte
// PURPOSE: Persist and restore last-read page per PDF file via pdf module session.

import { pdf } from '$lib/settings/registry';

function fileKey(filePath: string): string {
	return filePath.split(/[\\/]/).pop() ?? filePath;
}

export async function saveLastPage(filePath: string, page: number): Promise<void> {
	try {
		const sf = await pdf.loadSession();
		const map = (sf.v2LastPages as Record<string, number>) ?? {};
		pdf.saveSession({ v2LastPages: { ...map, [fileKey(filePath)]: page } });
	} catch {
		// ignore storage errors
	}
}

export async function loadLastPage(filePath: string): Promise<number> {
	try {
		const sf = await pdf.loadSession();
		const map = (sf.v2LastPages as Record<string, number>) ?? {};
		const n = map?.[fileKey(filePath)];
		return typeof n === 'number' && Number.isFinite(n) && n >= 1 ? n : 1;
	} catch {
		return 1;
	}
}
