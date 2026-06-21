import { invoke } from '@tauri-apps/api/core';
import { listen, type Event } from '@tauri-apps/api/event';
import { safeInvoke, CancelToken } from '$lib/services/safeInvoke';

export type ZipStartOptions = {
	jobId: string;
	sources: string[];
	destZip: string;
	includeParent?: boolean;
};

export type ZipProgressPayload = {
	bytesDone: number;
	bytesTotal: number;
	filesDone: number;
	filesTotal: number;
	phase: 'scanning' | 'zipping' | 'done' | 'canceled' | 'error';
	message?: string | null;
};

export async function startZipJob(opts: ZipStartOptions): Promise<void> {
	await safeInvoke<void>(
		'zip_start',
		{
			jobId: opts.jobId,
			sources: opts.sources,
			destZip: opts.destZip,
			includeParent: opts.includeParent ?? false
		},
		() => {},
		new CancelToken()
	);
}

export async function cancelZipJob(jobId: string): Promise<void> {
	await safeInvoke<void>('zip_cancel', { jobId }, () => {}, new CancelToken());
}

/** Subscribe to this job's progress. Returns an unlisten function. */
export async function onZipProgress(
	jobId: string,
	handler: (p: ZipProgressPayload) => void
): Promise<() => void> {
	return await listen<ZipProgressPayload>(
		`zip-progress:${jobId}`,
		(e: Event<ZipProgressPayload>) => {
			handler(e.payload);
		}
	);
}
