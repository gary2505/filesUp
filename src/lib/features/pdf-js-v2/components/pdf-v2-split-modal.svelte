<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-split-modal.svelte
PURPOSE: Draggable Split PDF modal — creates two PDF files split before a given page.
         Modeled after pdf-v2-save-button Save Copy modal (same drag, Esc, folder picker).
USED BY: pdf-v2-thumbnails.svelte
LAYOUT:
  Header: "Split PDF"  x
  Info text about what will be created
  Save copy as (file 1): [input].pdf
  Save copy as (file 2): [input].pdf
  Save to: [folder picker]
  Footer: [Create 2 PDF Files]  [Cancel]
-->
<script lang="ts">
import { invoke } from '@tauri-apps/api/core';
import { llog } from '$lib/system/logging/llog';
import { validatePortableName } from '$lib/shared/namePolicy';
import { showSnackbar } from '$lib/features/ui/snackbar.store';
import { pdf } from '$lib/settings/registry';

// 🔍 SEARCH: "pdf-v2 split modal props"
interface Props {
	filePath: string;
	/** The page at which to split: first PDF = pages 1..(splitPage-1), second = pages splitPage..numPages */
	splitPage: number;
	numPages: number;
	onclose?: () => void;
}

let { filePath, splitPage, numPages, onclose }: Props = $props();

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

// ── Source info ───────────────────────────────────────────────────────────────
let origName   = $derived(filePath.split(/[\\/]/).pop()?.replace(/\.pdf$/i, '') ?? 'document');
let sep        = $derived(filePath.includes('\\') ? '\\' : '/');
let origFolder = $derived(filePath.substring(0, Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))));
let lastBefore = $derived(splitPage - 1);   // last page of file 1
let firstAfter = $derived(splitPage);       // first page of file 2 (= splitPage)

// ── Name inputs ───────────────────────────────────────────────────────────────
// 🔍 SEARCH: "pdf-v2 split name inputs" - two editable filename stems; .pdf appended on save
let name1 = $state('');
let name2 = $state('');
let nameChecking = $state(false);

// 🔍 SEARCH: "pdf-v2 split name validation" - OS-level name check on both inputs
let nameValidation1 = $derived(validatePortableName(name1.trim() + '.pdf', 'file'));
let nameError1 = $derived(
	!name1.trim()          ? 'Name cannot be empty.' :
	!nameValidation1.ok    ? (nameValidation1.issues[0]?.message ?? 'Invalid name.') :
	null
);
let nameValidation2 = $derived(validatePortableName(name2.trim() + '.pdf', 'file'));
let nameError2 = $derived(
	!name2.trim()          ? 'Name cannot be empty.' :
	!nameValidation2.ok    ? (nameValidation2.issues[0]?.message ?? 'Invalid name.') :
	null
);

// ── Recent / known folders (mirrors Save Copy) ────────────────────────────────
// 🔍 SEARCH: "pdf-v2 split recent folders" - shared key with Save Copy so both see the same recent list
async function getRecentFolders(): Promise<string[]> {
	try {
		const sf = await pdf.loadSession();
		return ((sf.recentSaveFolders as string[]) ?? []).slice(0, 5);
	} catch { return []; }
}
async function addRecentFolder(folder: string) {
	const prev = (await getRecentFolders()).filter(f => f !== folder);
	pdf.saveSession({ recentSaveFolders: [folder, ...prev].slice(0, 5) });
}

let recentFolders = $state<string[]>([]);
let knownFolders  = $state<{ label: string; path: string }[]>([]);
let saveFolder    = $state('');
let folderListOpen = $state(false);

// 🔍 SEARCH: "pdf-v2 split known folders" - Desktop/Documents/Downloads via Tauri path API
async function loadKnownFolders() {
	try {
		const { desktopDir, documentDir, downloadDir } = await import('@tauri-apps/api/path');
		const results = await Promise.allSettled([desktopDir(), documentDir(), downloadDir()]);
		knownFolders = ([
			{ label: 'Desktop',   path: results[0].status === 'fulfilled' ? results[0].value : '' },
			{ label: 'Documents', path: results[1].status === 'fulfilled' ? results[1].value : '' },
			{ label: 'Downloads', path: results[2].status === 'fulfilled' ? results[2].value : '' },
		] as { label: string; path: string }[]).filter(f => !!f.path);
	} catch { knownFolders = []; }
}

function selectFolder(folder: string) { saveFolder = folder; folderListOpen = false; }

async function handleChooseFolder() {
	folderListOpen = false;
	try {
		const selected = await invoke<string | null>('pick_folder_dialog', { suggested_path: saveFolder || null });
		if (selected) saveFolder = selected;
	} catch (e) { llog('SPL', 'FOLDER_ERR', String(e), 'folder picker failed'); }
}

// ── Busy / error ──────────────────────────────────────────────────────────────
let isSaving  = $state(false);
let saveError = $state<string | null>(null);

// ── Init on mount ─────────────────────────────────────────────────────────────
// 🔍 SEARCH: "pdf-v2 split modal init" - sets derived names, folder, dialog position
// CRITICAL for next agent: runs once on mount; splitPage/numPages don't change while modal is open
$effect(() => {
	const base = origName;
	name1 = `${base}_pages-1-${lastBefore}`;
	name2 = `${base}_pages-${firstAfter}-${numPages}`;
	saveFolder = origFolder;
	void getRecentFolders().then((all) => { recentFolders = all.filter(f => f !== origFolder); });
	dialogX = Math.round(window.innerWidth  / 2 - 220);
	dialogY = Math.round(window.innerHeight / 2 - 230);
	setTimeout(() => backdropEl?.focus(), 0);
	void loadKnownFolders();
});

// ── Create action ─────────────────────────────────────────────────────────────
// 🔍 SEARCH: "pdf-v2 split create" - calls pdf_extract_pages twice with custom dest paths
// CRITICAL for next agent:
// 1) range1 = 1..(splitPage-1), range2 = splitPage..numPages
// 2) Uses pdf_extract_pages (not pdf_split) so custom dest paths are supported
// 3) Both files go to saveFolder; errors shown inline in modal footer
async function handleCreate() {
	if (isSaving || nameChecking) return;
	if (nameError1 || nameError2 || !saveFolder) return;

	const destPath1 = `${saveFolder}${sep}${name1.trim()}.pdf`;
	const destPath2 = `${saveFolder}${sep}${name2.trim()}.pdf`;
	const range1 = Array.from({ length: splitPage - 1 }, (_, i) => i + 1);
	const range2 = Array.from({ length: numPages - splitPage + 1 }, (_, i) => splitPage + i);

	isSaving = true;
	saveError = null;
	try {
		await invoke('pdf_extract_pages', { path: filePath, pageNumbers: range1, destPath: destPath1 });
		await invoke('pdf_extract_pages', { path: filePath, pageNumbers: range2, destPath: destPath2 });
		void addRecentFolder(saveFolder);
		llog('SPL', 'SPLIT_OK', filePath, `splitPage=${splitPage} f1=${destPath1} f2=${destPath2}`);
		showSnackbar({ message: 'Split into 2 PDF files', kind: 'success', timeoutMs: 3500 });
		onclose?.();
	} catch (e: any) {
		saveError = e?.message ?? 'Split failed';
		llog('SPL', 'SPLIT_ERR', filePath, saveError ?? '');
	} finally {
		isSaving = false;
	}
}

function handleCancel() { onclose?.(); }
</script>

<svelte:window
	onpointermove={handleDragMove}
	onpointerup={handleDragUp}
	onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); handleCancel(); } }}
/>

<!-- 🔍 SEARCH: "pdf-v2 split modal backdrop" -->
<div
	bind:this={backdropEl}
	class="fixed inset-0 z-[800] bg-black/40 outline-none"
	role="dialog"
	aria-modal="true"
	tabindex="-1"
>
	<div
		class="bg-base-100 border border-base-300 rounded-xl shadow-2xl w-[440px] max-w-[95vw] flex flex-col absolute"
		style="left:{dialogX}px; top:{dialogY}px;"
	>
		<!-- Header (drag handle) -->
		<div
			role="heading"
			aria-level={2}
			class="px-4 pt-3 pb-2 font-semibold text-base border-b border-base-300 flex items-center justify-between cursor-move select-none"
			onpointerdown={handleDragDown}
		>
			<span>Split PDF</span>
			<button
				class="btn btn-ghost btn-xs btn-circle -mr-1"
				onclick={handleCancel}
				onpointerdown={(e) => e.stopPropagation()}
				aria-label="Close"
			>
				<svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
					<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
				</svg>
			</button>
		</div>

		<div class="px-4 py-3 flex flex-col gap-3">
			<!-- Info text -->
			<p class="text-sm text-base-content/70 leading-relaxed">
				This will create two PDF files.<br>
				PDF 1: will include all pages before page <strong class="text-base-content">{splitPage}</strong>. PDF 2: all remaining pages.
			</p>

			<!-- Save copy as (file 1) -->
			<div class="flex flex-col gap-1">
				<label class="text-xs text-base-content/60 font-medium" for="sp-name1">
					Save copy as — pages 1–{lastBefore}:
				</label>
				<div class="relative flex items-center gap-1">
					<input
						id="sp-name1"
						type="text"
						class="input input-sm input-bordered flex-1 {nameError1 ? 'input-error' : ''}"
						bind:value={name1}
						disabled={nameChecking}
					/>
					<span class="text-xs text-base-content/40 shrink-0">.pdf</span>
				</div>
				{#if nameError1}
					<p class="text-xs text-error mt-0.5">{nameError1}</p>
				{/if}
			</div>

			<!-- Save copy as (file 2) -->
			<div class="flex flex-col gap-1">
				<label class="text-xs text-base-content/60 font-medium" for="sp-name2">
					Save copy as — pages {firstAfter}–{numPages}:
				</label>
				<div class="relative flex items-center gap-1">
					<input
						id="sp-name2"
						type="text"
						class="input input-sm input-bordered flex-1 {nameError2 ? 'input-error' : ''}"
						bind:value={name2}
						disabled={nameChecking}
					/>
					<span class="text-xs text-base-content/40 shrink-0">.pdf</span>
				</div>
				{#if nameError2}
					<p class="text-xs text-error mt-0.5">{nameError2}</p>
				{/if}
			</div>

			<!-- Save to folder -->
			<div class="flex flex-col gap-1 relative">
				<span class="text-xs text-base-content/60 font-medium">Save to</span>
				<button
					class="btn btn-sm btn-outline w-full justify-between"
					onclick={(e) => { e.stopPropagation(); folderListOpen = !folderListOpen; }}
				>
					<span class="truncate max-w-[320px] text-left">{saveFolder || 'Original folder'}</span>
					<svg class="w-3 h-3 shrink-0" viewBox="0 0 12 12" fill="currentColor">
						<path d="M2 4l4 4 4-4"/>
					</svg>
				</button>

				{#if folderListOpen}
				<div class="absolute top-full left-0 right-0 mt-1 z-10 bg-base-100 border border-base-300 rounded-lg shadow-xl py-1 max-h-60 overflow-y-auto">
					{#if recentFolders.length}
						<div class="px-3 py-1 text-[10px] text-base-content/40 uppercase tracking-wider">Recent</div>
						{#each recentFolders as f}
							<button
								class="w-full px-3 py-1.5 text-left text-xs hover:bg-base-200 truncate"
								onclick={() => selectFolder(f)}
							>{f}</button>
						{/each}
						<div class="my-1 border-t border-base-300"></div>
					{/if}
					<button class="w-full px-3 py-1.5 text-left text-xs hover:bg-base-200" onclick={() => selectFolder(origFolder)}>
						Original folder
					</button>
					{#if knownFolders.length}
						<div class="my-1 border-t border-base-300"></div>
						{#each knownFolders as kf}
							<button class="w-full px-3 py-1.5 text-left text-xs hover:bg-base-200" onclick={() => selectFolder(kf.path)}>
								{kf.label}
							</button>
						{/each}
					{/if}
					<div class="my-1 border-t border-base-300"></div>
					<button
						class="w-full px-3 py-1.5 text-left text-xs text-primary hover:bg-base-200 flex items-center gap-1"
						onclick={handleChooseFolder}
					>
						<svg class="w-3 h-3" fill="none" viewBox="0 0 16 16" stroke="currentColor">
							<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 3v10m-5-5h10"/>
						</svg>
						Choose folder…
					</button>
				</div>
				{/if}
			</div>
		</div>

		<!-- Footer -->
		<div class="flex flex-col gap-2 px-4 pb-4 pt-2 border-t border-base-300">
			{#if saveError}
				<p class="text-xs text-error">{saveError}</p>
			{/if}
			<div class="flex justify-end gap-2">
				<button class="btn btn-sm btn-ghost" onclick={handleCancel}>Cancel</button>
				<button
					class="btn btn-sm btn-primary"
					disabled={!!nameError1 || !!nameError2 || !saveFolder || isSaving || nameChecking}
					onclick={handleCreate}
				>
					{#if isSaving}
						<span class="loading loading-spinner loading-xs"></span>
					{/if}
					Create 2 PDF Files
				</button>
			</div>
		</div>
	</div>
</div>
