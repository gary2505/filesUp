<!-- ZipProgressPanel.svelte -->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { ZipProgressPayload } from './zipBridge';
	import { onZipProgress, cancelZipJob, startZipJob } from './zipBridge';

	let { jobId, sources = [] as string[], destZip = '', includeParent = true, autoStart = true,
	ondone,
	oncanceled,
	onerror,
	onprogress,
}: {
		jobId: string;
		sources: string[];
		destZip: string;
		includeParent: boolean;
		autoStart: boolean;
		ondone?: (detail: { destZip: string }) => void;
		oncanceled?: (detail: {}) => void;
		onerror?: (detail: { message?: string | null }) => void;
		onprogress?: (detail: ZipProgressPayload) => void;
} = $props();

	let unlisten: (() => void) | null = null;

	let phase: ZipProgressPayload['phase'] = $state('scanning');
	let message: string | null | undefined = $state(null);
	let bytesDone = $state(0);
	let bytesTotal = $state(0);
	let filesDone = $state(0);
	let filesTotal = $state(0);
	let pct = $state(0);

	function computePct() {
		if (bytesTotal > 0) pct = Math.min(100, Math.floor((bytesDone / bytesTotal) * 100));
		else if (phase === 'done') pct = 100;
		else pct = 0;
	}

	async function subscribe() {
		if (unlisten) return;
		try {
			unlisten = await onZipProgress(jobId, (p) => {
				console.log('[ZIP Progress]', p);
				phase = p.phase;
				message = p.message;
				bytesDone = p.bytesDone || 0;
				bytesTotal = p.bytesTotal || 0;
				filesDone = p.filesDone || 0;
				filesTotal = p.filesTotal || 0;
				computePct();
				onprogress?.(p);

				if (phase === 'done') {
					console.log('[ZIP] Complete!');
					ondone?.({ destZip });
				} else if (phase === 'canceled') {
					console.log('[ZIP] Canceled');
					oncanceled?.({});
				} else if (phase === 'error') {
					console.error('[ZIP] Error:', message);
					onerror?.({ message });
				}
			});
		} catch (err) {
			console.error('[ZIP] Subscribe error:', err);
			onerror?.({ message: String(err) });
		}
	}

	export async function start() {
		try {
			console.log('[ZIP] Starting job:', { jobId, sources, destZip, includeParent });
			await subscribe();
			await startZipJob({ jobId, sources, destZip, includeParent });
			console.log('[ZIP] Job started successfully');
		} catch (err) {
			console.error('[ZIP] Start error:', err);
			onerror?.({ message: String(err) });
		}
	}

	export async function cancel() {
		try {
			await cancelZipJob(jobId);
		} catch {}
	}

	onMount(async () => {
		if (autoStart) await start();
		else await subscribe();
	});

	onDestroy(() => {
		if (unlisten) {
			try {
				unlisten();
			} catch {}
			unlisten = null;
		}
	});
</script>

<div class="w-full max-w-xl rounded-2xl border border-base-300/70 bg-base-100 shadow-lg p-4">
	<div class="flex items-center justify-between mb-2">
		<div class="font-medium">
			Create archive
			<span class="opacity-60 ml-1 text-sm">{phase}</span>
		</div>
		<button class="btn btn-ghost btn-xs" title="Close" onclick={() => oncanceled?.({})}
			>×</button
		>
	</div>

	<div class="text-sm mb-3 break-all opacity-80">
		<div><span class="font-medium">To:</span> {destZip}</div>
		<div class="mt-0.5"><span class="font-medium">From:</span> {sources.join(', ')}</div>
	</div>

	<progress class="progress progress-primary w-full" value={pct} max="100"></progress>

	<div class="flex items-center justify-between mt-2 text-sm">
		<div class="opacity-80">
			{filesDone}/{filesTotal} files
			{#if bytesTotal > 0}
				&nbsp;•&nbsp; {Math.floor(bytesDone / 1024 / 1024)} / {Math.floor(bytesTotal / 1024 / 1024)} MB
			{/if}
		</div>
		<div class="font-medium">{pct}%</div>
	</div>

	{#if message}
		<div class="mt-2 text-warning">{message}</div>
	{/if}

	<div class="mt-3 flex gap-2 justify-end">
		<button class="btn btn-outline btn-sm" onclick={cancel}>Cancel</button>
	</div>
</div>
