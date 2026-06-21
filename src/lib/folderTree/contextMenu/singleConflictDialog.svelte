<!--
  ════════════════════════════════════════════════════════════════════════════
  singleConflictDialog.svelte
  ════════════════════════════════════════════════════════════════════════════
  
  USED BY:
    - src/App.svelte (globally mounted, line 348)
  
  PURPOSE:
    Advanced conflict resolution dialog for file/folder paste operations.
    Displays side-by-side comparison of source and destination items with
    metadata (size, modified date, image dimensions, owner) and visual previews.
    Offers 4 resolution strategies: keep source, keep destination, keep both,
    or rename source.
  
  TRIGGER:
    - Called via `openConflictDialog(info)` from folderTreePanelClipboard.ts
    - Activated when paste operation detects a name conflict (item already
      exists at destination with same name)
    - Not shown for same-folder copy (auto-renames to "file (2).ext" instead)
  
  EVENT FLOW:
    1. User initiates paste → conflict detected
    2. `openConflictDialog(ConflictFacts)` called → updates conflictDialogStore
    3. Dialog appears with source vs destination comparison
    4. User selects decision:
       • "Keep source" → Replaces destination file
       • "Keep destination" → Skips paste, keeps existing file
       • "Keep both" → Auto-renames to "file (2).ext"
       • "Rename source…" → User enters custom name (default, auto-focused)
    5. User clicks Continue → Promise resolves with decision + optional name
    6. Dialog closes → Paste operation continues with chosen strategy
  
  FUNCTIONS:
    - focusAndSelectFilename() - Focus input, select filename without extension
    - formatSize(bytes) - Format file size as KB with 1 decimal
    - formatDate(ms) - Format timestamp as locale date string
    - pixels(facts) - Calculate image resolution (width × height)
    - glyphFor(facts) - Return emoji icon (📁 for folders, 📄 for files)
    - compareFacts(info) - Compare source vs destination metadata (newer, bigger, higher-res)
    - pickDefaultDecision(info) - Auto-select best choice based on metadata (unused, overridden to 'rename')
    - folderNameFrom(path) - Extract folder name from full path
    - suggestCopyName(name) - Generate "file (copy).ext" pattern
    - suggestKeepBothName(info) - Generate "file (2).ext" pattern
    - joinPath(dir, name) - Join directory and filename with correct separator
    - looksLikeImage(filename) - Check if extension is image type
    - canPreview(filename, facts) - Determine if image preview can be shown
    - toPreview(path) - Convert file path to Tauri asset URL for preview
    - updatePreviews(info) - Generate preview URLs for source and destination
    - submit() - Handle Continue button (resolve promise, close dialog)
    - cancel() - Handle Cancel button (reject promise, close dialog)
  
  NOTES:
    - Default choice is 'rename' (not smart-picked) for immediate rename workflow
    - Input auto-focuses on dialog open and when "Rename source" is clicked
    - Selection excludes file extension for easier filename editing
    - Image previews use Tauri's convertFileSrc for secure asset loading
    - Comparison badges highlight differences (newer, larger, higher resolution)
  ════════════════════════════════════════════════════════════════════════════
-->

<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import {
		conflictDialogStore,
		closeConflictDialog,
		type ConflictDecision,
		type ConflictFacts,
		type FileFacts,
		type ConflictDialogPayload
	} from './conflictService';

	// Draggable action
	function draggable(node: HTMLElement) {
		let isDragging = false;
		let startX = 0;
		let startY = 0;
		let initialX = 0;
		let initialY = 0;

		function handleMouseDown(e: MouseEvent) {
			// Only allow dragging from the modal-box itself (not from buttons/inputs)
			const target = e.target as HTMLElement;
			if (target.closest('button') || target.closest('input') || target.closest('label')) {
				return;
			}

			isDragging = true;
			startX = e.clientX;
			startY = e.clientY;

			const rect = node.getBoundingClientRect();
			initialX = rect.left;
			initialY = rect.top;

			node.style.position = 'fixed';
			node.style.left = `${initialX}px`;
			node.style.top = `${initialY}px`;
			node.style.margin = '0';

			e.preventDefault();
		}

		function handleMouseMove(e: MouseEvent) {
			if (!isDragging) return;

			const deltaX = e.clientX - startX;
			const deltaY = e.clientY - startY;

			node.style.left = `${initialX + deltaX}px`;
			node.style.top = `${initialY + deltaY}px`;
		}

		function handleMouseUp() {
			isDragging = false;
		}

		node.addEventListener('mousedown', handleMouseDown);
		window.addEventListener('mousemove', handleMouseMove);
		window.addEventListener('mouseup', handleMouseUp);

		return {
			destroy() {
				node.removeEventListener('mousedown', handleMouseDown);
				window.removeEventListener('mousemove', handleMouseMove);
				window.removeEventListener('mouseup', handleMouseUp);
			}
		};
	}

	// Component state
	let dlgPayload: ConflictDialogPayload | null = $state(null);
	let choice: ConflictDecision | null = $state(null);
	let renameValue = $state('');
	let renameInputElement: HTMLInputElement | null = $state(null);
	let srcPreview: string | null = $state(null);
	let dstPreview: string | null = $state(null);
	let convertFileSrcFn: ((path: string) => string) | null = null;

	if (typeof window !== 'undefined') {
		import('@tauri-apps/api/core')
			.then((mod: any) => {
				convertFileSrcFn = typeof mod.convertFileSrc === 'function' ? mod.convertFileSrc : null;
			})
			.catch((err) => {
				console.warn('[ConflictDialog] Failed to load convertFileSrc', err);
				convertFileSrcFn = null;
			});
	}

	const unsubscribe = conflictDialogStore.subscribe(async (value) => {
		dlgPayload = value;
		if (value) {
			// Use custom suggestedName for same-location dialog, otherwise fallback to suggested_name or auto-generate
			const suggested =
				value.info.suggestedName ||
				value.info.suggested_name ||
				suggestCopyName(value.info.filename);
			renameValue = suggested;
			choice = 'rename'; // ✅ Default to "Rename source"
			updatePreviews(value.info);

			// Focus and select filename (without extension) after DOM update
			await tick();
			focusAndSelectFilename();

			// 🔍 Debug CSS variables
			// CSS debug logging removed
		} else {
			choice = null;
			renameValue = '';
			srcPreview = null;
			dstPreview = null;
		}
	});
	onDestroy(unsubscribe);

	/**
	 * Focus the rename input and select only the filename (without extension)
	 */
	function focusAndSelectFilename() {
		if (!renameInputElement) return;

		renameInputElement.focus();

		// Find the last dot to separate filename from extension
		const lastDotIndex = renameValue.lastIndexOf('.');

		if (lastDotIndex > 0) {
			// Select only the filename part (before the extension)
			renameInputElement.setSelectionRange(0, lastDotIndex);
		} else {
			// No extension, select all
			renameInputElement.select();
		}
	}

	const sizeFormatter = new Intl.NumberFormat(undefined, {
		maximumFractionDigits: 1,
		minimumFractionDigits: 1
	});

	function formatSize(bytes: number | undefined) {
		if (!bytes || bytes <= 0) return '—';
		return `${sizeFormatter.format(bytes / 1024)} KB`;
	}

	function formatDate(ms: number | undefined) {
		if (!ms || ms <= 0) return '—';
		return new Date(ms).toLocaleString();
	}

	function pixels(facts: FileFacts | null | undefined) {
		if (!facts) return 0;
		const w = facts.width ?? 0;
		const h = facts.height ?? 0;
		return w * h;
	}

	function glyphFor(facts: FileFacts | null | undefined) {
		if (!facts) return '📄';
		return facts.is_dir ? '📁' : '📄';
	}

	function compareFacts(info: ConflictFacts) {
		const src = info.src;
		const dst = info.dst;
		const out = {
			srcNewer: false,
			dstNewer: false,
			srcBigger: false,
			dstBigger: false,
			srcHigherRes: false,
			dstHigherRes: false
		};

		if (src && dst) {
			if (src.modified_ms !== dst.modified_ms) {
				if (src.modified_ms > dst.modified_ms) out.srcNewer = true;
				else out.dstNewer = true;
			}
			if (src.size !== dst.size) {
				if (src.size > dst.size) out.srcBigger = true;
				else out.dstBigger = true;
			}
			const srcPixels = pixels(src);
			const dstPixels = pixels(dst);
			if (srcPixels !== dstPixels) {
				if (srcPixels > dstPixels) out.srcHigherRes = true;
				else out.dstHigherRes = true;
			}
		}

		return out;
	}

	function pickDefaultDecision(info: ConflictFacts): ConflictDecision {
		if (!info.exists || !info.dst) return 'keep_source';
		if (!info.src) return 'keep_destination';

		if (info.src.modified_ms !== info.dst.modified_ms) {
			return info.src.modified_ms > info.dst.modified_ms ? 'keep_source' : 'keep_destination';
		}
		if (info.src.size !== info.dst.size) {
			return info.src.size >= info.dst.size ? 'keep_source' : 'keep_destination';
		}
		const srcPixels = pixels(info.src);
		const dstPixels = pixels(info.dst);
		if (srcPixels !== dstPixels) {
			return srcPixels >= dstPixels ? 'keep_source' : 'keep_destination';
		}
		return 'keep_source';
	}

	function folderNameFrom(path: string | null | undefined): string {
		if (!path) return 'destination folder';
		const normalized = path.replace(/\\+/g, '/');
		const segments = normalized.split('/').filter(Boolean);
		return segments.at(-1) ?? path;
	}

	function suggestCopyName(name: string) {
		const dot = name.lastIndexOf('.');
		if (dot <= 0) return `${name} (copy)`;
		const base = name.slice(0, dot);
		const ext = name.slice(dot);
		return `${base} (copy)${ext}`;
	}

	function suggestKeepBothName(info: ConflictFacts) {
		return info.suggested_name || info.filename.replace(/\.(?=[^.]+$)/, ' (2).');
	}

	function joinPath(
		dir: string | null | undefined,
		name: string | null | undefined
	): string | null {
		if (!name) return null;
		if (!dir || dir.length === 0) return name;
		const hasSlash = /[\\/]$/.test(dir);
		const sep = dir.includes('\\') ? '\\' : '/';
		return hasSlash ? `${dir}${name}` : `${dir}${sep}${name}`;
	}

	const imageExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.tiff', '.avif']);

	function looksLikeImage(filename: string): boolean {
		const lower = filename.toLowerCase();
		for (const ext of imageExts) {
			if (lower.endsWith(ext)) return true;
		}
		return false;
	}

	function canPreview(filename: string, facts: FileFacts | null | undefined): boolean {
		if (!facts || facts.is_dir) return false;
		if ((facts.width ?? 0) > 0 && (facts.height ?? 0) > 0) return true;
		return looksLikeImage(filename);
	}

	function toPreview(path: string | null): string | null {
		if (!path) return null;
		if (!convertFileSrcFn) return null;
		try {
			return convertFileSrcFn(path);
		} catch (err) {
			console.warn('[ConflictDialog] Failed to build preview URL', err);
			return null;
		}
	}

	function updatePreviews(info: ConflictFacts) {
		const sourcePath = joinPath(info.src_folder, info.filename);
		const destPath = joinPath(info.dst_folder, info.filename);

		srcPreview = canPreview(info.filename, info.src) ? toPreview(sourcePath) : null;
		dstPreview = canPreview(info.filename, info.dst) ? toPreview(destPath) : null;
	}

	function submit() {
		if (!dlgPayload || !choice) return;
		const payload: { decision: ConflictDecision; name?: string } = { decision: choice };
		if (choice === 'keep_both') {
			payload.name = suggestKeepBothName(dlgPayload.info);
		} else if (choice === 'rename') {
			const trimmed = renameValue.trim();
			if (!trimmed) return;
			payload.name = trimmed;
		}
		dlgPayload.resolve(payload);
		closeConflictDialog();
	}

	async function cancel() {
		if (dlgPayload) {
			dlgPayload.reject(new Error('user-cancel'));
		}
		closeConflictDialog();

		// Clear clipboard state after cancel
		const { clearClipboard } = await import('$lib/features/clipboard/clipboard-panel');
		await clearClipboard();
	}

	let keepBothName = $derived(dlgPayload ? suggestKeepBothName((dlgPayload as ConflictDialogPayload).info) : '');
	let comparisons = $derived(dlgPayload ? compareFacts((dlgPayload as ConflictDialogPayload).info) : null);
	let destinationLabel = $derived(dlgPayload ? folderNameFrom((dlgPayload as ConflictDialogPayload).info.dst_folder) : 'destination folder');

	// Focus and select filename when user switches to 'rename' choice
	$effect(() => {
		if (choice === 'rename' && renameInputElement) {
			tick().then(() => focusAndSelectFilename());
		}
	});

	// logHoverStyle debug function removed
</script>

{#if dlgPayload}
	<div
		id="Popup-Name-Conflict"
		class="modal modal-open"
		role="dialog"
		aria-modal="true"
		tabindex="-1"
		onkeydown={(e) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				cancel();
			}
		}}
	>
		<div
			class="modal-box max-w-[28.8rem] max-h-[60vh] overflow-y-auto"
			style="cursor: move;"
			use:draggable
		>
			<h3 class="text-lg font-semibold">
				{dlgPayload.info.title || `Name conflict: ${dlgPayload.info.filename}`}
			</h3>

			{#if dlgPayload.info.message}
				<p class="mt-3 text-sm opacity-80 whitespace-pre-line">{dlgPayload.info.message}</p>
			{/if}

			{#if !dlgPayload.info.showOnlyRename}
				<div class="grid grid-cols-1 gap-2 mt-3 md:grid-cols-2">
					<div class="card bg-base-200">
						<div class="card-body p-2">
							<div class="flex items-start gap-2">
								<span
									class="mask mask-squircle bg-base-300 w-8 h-8 flex items-center justify-center text-xs overflow-hidden flex-shrink-0"
								>
									{#if srcPreview}
										<img
											src={srcPreview}
											alt={`Source preview of ${dlgPayload.info.filename}`}
											class="conflict-thumb"
											draggable="false"
										/>
									{:else}
										{glyphFor(dlgPayload.info.src)}
									{/if}
								</span>
								<div class="flex-1 min-w-0">
									<div class="flex items-start justify-between gap-2">
										<div class="flex-1 min-w-0">
											<div class="text-xs font-semibold">Source</div>
											<div class="mt-0.5 text-[10px] opacity-70 truncate">
												{dlgPayload.info.src_folder || 'unknown location'}
											</div>
										</div>
										<div class="flex flex-wrap justify-end gap-1 text-[10px] flex-shrink-0">
											{#if comparisons?.srcNewer}<span class="badge badge-success badge-xs"
													>Newer</span
												>{/if}
											{#if comparisons?.srcBigger}<span class="badge badge-success badge-xs"
													>Larger</span
												>{/if}
											{#if comparisons?.srcHigherRes}<span class="badge badge-success badge-xs"
													>Hi-res</span
												>{/if}
										</div>
									</div>
									<div class="mt-1 text-[10px] opacity-80 space-y-0.5">
										<div>
											{formatSize(dlgPayload.info.src?.size)} • {formatDate(dlgPayload.info.src?.modified_ms)}
										</div>
										{#if dlgPayload.info.src && !dlgPayload.info.src.is_dir && (dlgPayload.info.src.width ?? 0) > 0}
											<div>{dlgPayload.info.src.width}×{dlgPayload.info.src.height} px</div>
										{/if}
										{#if dlgPayload.info.src?.owner}
											<div>Owner: {dlgPayload.info.src.owner}</div>
										{/if}
									</div>
								</div>
							</div>
						</div>
					</div>
					<div class="card bg-base-200">
						<div class="card-body p-2">
							<div class="flex items-start gap-2">
								<span
									class="mask mask-squircle bg-base-300 w-8 h-8 flex items-center justify-center text-xs overflow-hidden flex-shrink-0"
								>
									{#if dstPreview}
										<img
											src={dstPreview}
											alt={`Destination preview of ${dlgPayload.info.filename}`}
											class="conflict-thumb"
											draggable="false"
										/>
									{:else}
										{glyphFor(dlgPayload.info.dst)}
									{/if}
								</span>
								<div class="flex-1 min-w-0">
									<div class="flex items-start justify-between gap-2">
										<div class="flex-1 min-w-0">
											<div class="text-xs font-semibold">Destination</div>
											<div class="mt-0.5 text-[10px] opacity-70 truncate">
												{dlgPayload.info.dst_folder}
											</div>
										</div>
										<div class="flex flex-wrap justify-end gap-1 text-[10px] flex-shrink-0">
											{#if comparisons?.dstNewer}<span class="badge badge-primary badge-xs"
													>Newer</span
												>{/if}
											{#if comparisons?.dstBigger}<span class="badge badge-primary badge-xs"
													>Larger</span
												>{/if}
											{#if comparisons?.dstHigherRes}<span class="badge badge-primary badge-xs"
													>Hi-res</span
												>{/if}
										</div>
									</div>
									<div class="mt-1 text-[10px] opacity-80 space-y-0.5">
										<div>
											{formatSize(dlgPayload.info.dst?.size)} • {formatDate(dlgPayload.info.dst?.modified_ms)}
										</div>
										{#if dlgPayload.info.dst && !dlgPayload.info.dst.is_dir && (dlgPayload.info.dst.width ?? 0) > 0}
											<div>{dlgPayload.info.dst.width}×{dlgPayload.info.dst.height} px</div>
										{/if}
										{#if dlgPayload.info.dst?.owner}
											<div>Owner: {dlgPayload.info.dst.owner}</div>
										{/if}
									</div>
								</div>
							</div>
						</div>
					</div>
				</div>
			{/if}

			{#if !dlgPayload.info.showOnlyRename}
				<div
					class="join join-vertical mt-2 w-full"
					role="radiogroup"
					aria-label="Conflict decision"
				>
					<label
						class="join-item btn btn-outline btn-sm conflict-choice justify-start gap-2 hover:text-base-content/80"
						class:btn-active={choice === 'keep_source'}
					>
						<input
							type="radio"
							class="radio radio-sm"
							name="decision"
							value="keep_source"
							bind:group={choice}
						/>
						<span
							><span class="opacity-80">Keep source</span>
							<span class="opacity-30">— Replace the file in destination.</span></span
						>
					</label>
					<label
						class="join-item btn btn-outline btn-sm conflict-choice justify-start gap-2 hover:text-base-content/80"
						class:btn-active={choice === 'keep_destination'}
					>
						<input
							type="radio"
							class="radio radio-sm"
							name="decision"
							value="keep_destination"
							bind:group={choice}
						/>
						<span
							><span class="opacity-80">Keep destination</span>
							<span class="opacity-30">— Skip copying this file.</span></span
						>
					</label>
					<label
						class="join-item btn btn-outline btn-sm conflict-choice justify-start gap-2 hover:text-base-content/80"
						class:btn-active={choice === 'keep_both'}
					>
						<input
							type="radio"
							class="radio radio-sm"
							name="decision"
							value="keep_both"
							bind:group={choice}
						/>
						<span
							><span class="opacity-80">Keep both</span>
							<span class="opacity-30">— New file will be named <code>{keepBothName}</code>.</span
							></span
						>
					</label>
					<label
						class="join-item btn btn-outline btn-sm conflict-choice justify-start gap-2 hover:text-base-content/80"
						class:btn-active={choice === 'rename'}
					>
						<input
							type="radio"
							class="radio radio-sm"
							name="decision"
							value="rename"
							bind:group={choice}
						/>
						<span><span class="opacity-80">Rename source…</span></span>
					</label>
				</div>
			{/if}

			<div class="mt-2 px-px" style="min-height: 4rem;">
				{#if choice === 'rename' || dlgPayload.info.showOnlyRename}
					<div class="text-sm mb-2 opacity-70">{dlgPayload.info.inputLabel || 'New name'}</div>
					<input
						id="conflict-rename"
						class="input input-sm w-full"
						style="border: 0px solid oklch(var(--b3) / 1);"
						bind:value={renameValue}
						bind:this={renameInputElement}
						placeholder="Enter a new file name"
						onkeydown={(e) => {
							if (e.key === 'Enter' && renameValue.trim()) {
								e.preventDefault();
								submit();
							}
						}}
					/>
				{/if}
			</div>

			<div class="modal-action">
				<button class="btn btn-sm" onclick={cancel}>Cancel</button>
				<button
					class="btn btn-sm btn-primary"
					disabled={!choice ||
						(choice === 'rename' && !renameValue.trim()) ||
						(dlgPayload.info.showOnlyRename && !renameValue.trim())}
					onclick={submit}>{dlgPayload.info.showOnlyRename ? 'Rename & Paste' : 'Continue'}</button
				>
			</div>
		</div>
		<button
			class="modal-backdrop"
			type="button"
			onclick={cancel}
			aria-label="Close conflict dialog"
		></button>
	</div>
{/if}

<style>
	.conflict-thumb {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	:global(.conflict-choice) {
		color: var(--bc);
		border-color: oklch(var(--b3) / 1) !important;
	}

	:global(.conflict-choice:hover) {
		color: var(--bc) !important;
		background-color: oklch(var(--b2) / 1) !important;
		border-color: oklch(var(--b3) / 1) !important;
	}

	:global(.conflict-choice.btn-active) {
		background-color: transparent !important;
		border-color: oklch(var(--b3) / 1) !important;
		color: var(--bc);
	}

	:global(.conflict-choice.btn-active:hover) {
		background-color: oklch(var(--b2) / 1) !important;
		border-color: oklch(var(--b3) / 1) !important;
		color: var(--bc) !important;
	}
</style>
