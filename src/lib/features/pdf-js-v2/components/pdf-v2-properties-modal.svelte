<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-properties-modal.svelte
PURPOSE: Draggable PDF Properties dialog — shows file info + PDF metadata from pdf.js + Rust.
         Modeled after Save Copy modal (same drag, Esc, X close).
USED BY: pdf-v2-thumbnails.svelte
-->
<script lang="ts">
import { invoke } from '@tauri-apps/api/core';
import { llog } from '$lib/system/logging/llog';
import type { PDFDocumentProxy } from '../services/pdf-v2-loader';

// 🔍 SEARCH: "pdf-v2 properties modal props"
interface Props {
	filePath: string;
	numPages: number;
	pdf: PDFDocumentProxy;
	onclose?: () => void;
}

let { filePath, numPages, pdf, onclose }: Props = $props();

// ── Drag ──────────────────────────────────────────────────────────────────────
let dialogX = $state(0);
let dialogY = $state(0);
let backdropEl = $state<HTMLDivElement | null>(null);
let _dragging = false;
let _offX = 0;
let _offY = 0;
function handleDragDown(e: PointerEvent) {
	_dragging = true;
	_offX = e.clientX - dialogX;
	_offY = e.clientY - dialogY;
	(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	e.preventDefault();
}
function handleDragMove(e: PointerEvent) {
	if (_dragging) { dialogX = e.clientX - _offX; dialogY = e.clientY - _offY; }
}
function handleDragUp() { _dragging = false; }

// ── Data ──────────────────────────────────────────────────────────────────────
interface PropsData {
	fileName: string;
	fileSizeFormatted: string;
	fileSizeBytes: string;
	title: string;
	author: string;
	subject: string;
	keywords: string;
	creationDate: string;
	modDate: string;
	creator: string;
	producer: string;
	pdfVersion: string;
	pageCount: number;
	pageSize: string;
}

let data = $state<PropsData | null>(null);
let loadError = $state<string | null>(null);

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} bytes`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
	const mb = bytes / (1024 * 1024);
	return `${mb.toFixed(2)} MB (${bytes.toLocaleString()} bytes)`;
}

// 🔍 SEARCH: "pdf-v2 properties parse date" - converts PDF date string D:YYYYMMDDHHmmSSOHH'mm' to readable format
function parsePdfDate(raw: string | undefined | null): string {
	if (!raw) return '—';
	// Strip D: prefix
	const s = raw.replace(/^D:/, '');
	// Extract parts: YYYYMMDDHHMMSS
	const year  = s.substring(0, 4);
	const month = s.substring(4, 6);
	const day   = s.substring(6, 8);
	const hour  = s.substring(8, 10)  || '00';
	const min   = s.substring(10, 12) || '00';
	const sec   = s.substring(12, 14) || '00';
	if (!year || !month || !day) return raw;
	try {
		const isoish = `${year}-${month}-${day}T${hour}:${min}:${sec}`;
		const d = new Date(isoish);
		if (isNaN(d.getTime())) return raw;
		return d.toLocaleString();
	} catch {
		return raw;
	}
}

// 🔍 SEARCH: "pdf-v2 properties page size" - converts pdf.js viewport points to inches with named paper size
function describePageSize(widthPt: number, heightPt: number): string {
	const wIn = widthPt / 72;
	const hIn = heightPt / 72;
	const wRound = Math.round(wIn * 100) / 100;
	const hRound = Math.round(hIn * 100) / 100;
	const orient = hIn >= wIn ? 'portrait' : 'landscape';

	// Named paper sizes (tolerance ±0.05 in)
	const eps = 0.05;
	function near(a: number, b: number) { return Math.abs(a - b) < eps; }
	let named = '';
	if (near(wIn, 8.5) && near(hIn, 11))   named = 'Letter';
	else if (near(wIn, 11) && near(hIn, 8.5)) named = 'Letter';
	else if (near(wIn, 8.5) && near(hIn, 14)) named = 'Legal';
	else if (near(wIn, 14) && near(hIn, 8.5)) named = 'Legal';
	else if (near(wIn, 11) && near(hIn, 17)) named = 'Tabloid';
	else if (near(wIn, 8.27) && near(hIn, 11.69)) named = 'A4';
	else if (near(wIn, 11.69) && near(hIn, 16.54)) named = 'A3';
	else if (near(wIn, 5.83) && near(hIn, 8.27))   named = 'A5';

	const dims = `${wRound} × ${hRound} in`;
	if (named) return `${dims} (${named}, ${orient})`;
	return `${dims} (${orient})`;
}

// 🔍 SEARCH: "pdf-v2 properties load" - loads file info from Rust + metadata + page size from pdf.js
// CRITICAL for next agent:
// 1) pdf.js getMetadata() returns Info dict with Title/Author/etc; may be empty for simple PDFs.
// 2) Page size from getViewport({scale:1}) is in points; convert to inches for display.
// 3) Rust pdf_get_info gives accurate file size bytes.
async function loadProperties() {
	loadError = null;
	data = null;
	try {
		const fileName = filePath.split(/[\\/]/).pop() ?? filePath;

		// File info from Rust
		const info = await invoke<{ path: string; page_count: number; file_size_bytes: number; version: string; is_encrypted: boolean }>('pdf_get_info', { path: filePath });

		// PDF metadata from pdf.js
		let pdfMeta: Record<string, string | undefined> = {};
		try {
			const meta = await (pdf as any).getMetadata();
			if (meta?.info) pdfMeta = meta.info as Record<string, string | undefined>;
		} catch { /* metadata may be absent */ }

		// Page size from first page
		let pageSize = '—';
		try {
			const page = await pdf.getPage(1);
			const vp = page.getViewport({ scale: 1 });
			pageSize = describePageSize(vp.width, vp.height);
			page.cleanup();
		} catch { /* page size unavailable */ }

		data = {
			fileName,
			fileSizeFormatted: formatBytes(info.file_size_bytes),
			fileSizeBytes: info.file_size_bytes.toLocaleString(),
			title:        (pdfMeta['Title']        as string) || '—',
			author:       (pdfMeta['Author']       as string) || '—',
			subject:      (pdfMeta['Subject']      as string) || '—',
			keywords:     (pdfMeta['Keywords']     as string) || '—',
			creationDate: parsePdfDate(pdfMeta['CreationDate'] as string),
			modDate:      parsePdfDate(pdfMeta['ModDate']      as string),
			creator:      (pdfMeta['Creator']      as string) || '—',
			producer:     (pdfMeta['Producer']     as string) || '—',
			pdfVersion:   (pdfMeta['PDFFormatVersion'] as string) || info.version || '—',
			pageCount:    info.page_count,
			pageSize,
		};
		llog('PRO', 'PROPS_OK', filePath, `pages=${info.page_count} size=${info.file_size_bytes}`);
	} catch (e: any) {
		loadError = e?.message ?? 'Could not load properties';
		llog('PRO', 'PROPS_ERR', filePath, loadError ?? '');
	}
}

// ── Init ──────────────────────────────────────────────────────────────────────
$effect(() => {
	dialogX = Math.round(window.innerWidth  / 2 - 210);
	dialogY = Math.round(window.innerHeight / 2 - 280);
	setTimeout(() => backdropEl?.focus(), 0);
	void loadProperties();
});

function handleClose() { onclose?.(); }
</script>

<!-- 🔍 SEARCH: "pdf-v2 properties drag window" - pointermove/up on window so drag works outside dialog bounds -->
<!-- CRITICAL for next agent: Escape is handled on the backdrop div (NOT here) so stopPropagation -->
<!-- blocks the P3-preview svelte:window keydown from also firing and closing the whole PDF doc. -->
<svelte:window
	onpointermove={handleDragMove}
	onpointerup={handleDragUp}
/>

<!-- 🔍 SEARCH: "pdf-v2 properties modal backdrop" | "popup close guard" -->
<!-- CRITICAL for next agent:
     1) Escape is caught HERE on the backdrop (tabindex=-1, focused on mount) so stopPropagation
        stops the event before it reaches window — preventing P3-preview from also closing the doc.
     2) Do NOT move Escape back to svelte:window or the close-doc bug returns.
     3) Backdrop must keep tabindex=-1 and focus() on mount for keyboard to work. -->
<div
	bind:this={backdropEl}
	class="fixed inset-0 z-[800] bg-black/40 outline-none"
	role="dialog"
	aria-modal="true"
	tabindex="-1"
	onclick={handleClose}
	onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); handleClose(); } }}
>
	<!-- 🔍 SEARCH: "pdf-v2 properties dialog" - stopPropagation prevents backdrop click from closing when clicking inside -->
	<div
		class="bg-base-100 border border-base-300 rounded-xl shadow-2xl w-[420px] max-w-[95vw] flex flex-col absolute"
		style="left:{dialogX}px; top:{dialogY}px;"
		onclick={(e) => e.stopPropagation()}
		role="presentation"
	>
		<!-- Header (drag handle) -->
		<div
			role="heading"
			aria-level={2}
			class="px-4 pt-3 pb-2 font-semibold text-base border-b border-base-300 flex items-center justify-between cursor-move select-none"
			onpointerdown={handleDragDown}
		>
			<span>Properties</span>
			<button
				class="btn btn-ghost btn-xs btn-circle -mr-1"
				onclick={handleClose}
				onpointerdown={(e) => e.stopPropagation()}
				aria-label="Close"
			>
				<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
				</svg>
			</button>
		</div>

		<!-- Body -->
		<div class="px-4 py-3 flex flex-col gap-3 overflow-y-auto max-h-[70vh]">
			{#if loadError}
				<p class="text-xs text-error">{loadError}</p>
			{:else if !data}
				<div class="flex items-center justify-center py-8">
					<span class="loading loading-spinner loading-sm opacity-50"></span>
				</div>
			{:else}
				<!-- File section -->
				<section class="flex flex-col gap-1.5">
					<table class="w-full text-sm">
						<tbody>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium w-[40%]">File name</td>
								<td class="py-1.5 break-all text-base-content">{data.fileName}</td>
							</tr>
							<tr>
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">File size</td>
								<td class="py-1.5 text-base-content">{data.fileSizeFormatted}</td>
							</tr>
						</tbody>
					</table>
				</section>

				<!-- PDF Metadata section -->
				<section class="flex flex-col gap-1.5">
					<h3 class="text-[10px] font-semibold uppercase tracking-wider text-base-content/40">Document</h3>
					<table class="w-full text-sm">
						<tbody>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium w-[40%]">Title</td>
								<td class="py-1.5 break-all text-base-content">{data.title}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Author</td>
								<td class="py-1.5 text-base-content">{data.author}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Subject</td>
								<td class="py-1.5 text-base-content">{data.subject}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Keywords</td>
								<td class="py-1.5 break-all text-base-content">{data.keywords}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Creation Date</td>
								<td class="py-1.5 text-base-content">{data.creationDate}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Modification Date</td>
								<td class="py-1.5 text-base-content">{data.modDate}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Creator</td>
								<td class="py-1.5 text-base-content">{data.creator}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">PDF Producer</td>
								<td class="py-1.5 text-base-content">{data.producer}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">PDF Version</td>
								<td class="py-1.5 text-base-content">{data.pdfVersion}</td>
							</tr>
							<tr class="border-b border-base-200">
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Page Count</td>
								<td class="py-1.5 text-base-content">{data.pageCount}</td>
							</tr>
							<tr>
								<td class="py-1.5 pr-3 text-base-content/55 font-medium">Page Size</td>
								<td class="py-1.5 text-base-content">{data.pageSize}</td>
							</tr>
						</tbody>
					</table>
				</section>
			{/if}
		</div>

		<!-- Footer -->
		<div class="flex justify-end px-4 pb-4 pt-2 border-t border-base-300">
			<button class="btn btn-sm btn-primary" onclick={handleClose}>Close</button>
		</div>
	</div>
</div>
