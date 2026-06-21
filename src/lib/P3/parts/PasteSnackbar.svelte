<!--
  PasteSnackbar.svelte - Windows 11-style copy/paste progress snackbar
  Matches DeleteSnackbar design with 2-phase flow (copying → completed)
-->
<script lang="ts">
	import { pasteSnackbar } from './pasteSnackbarStore';
	import { fade, scale } from 'svelte/transition';
	import { quintOut } from 'svelte/easing';
	import {
		appSettings,
		updateShowCopyPasteSnackbar,
		updateShowCutPasteSnackbar
	} from '$lib/features/settings/settings-store';
	// Note: Removed llog spam - visibility is logged once in pasteSnackbarStore.begin()

	// Draggable state
	let isDragging = $state(false);
	let dragOffsetX = 0;
	let dragOffsetY = 0;
	let positionX = $state(0);
	let positionY = $state(0);
	let isCancelling = $state(false); // Track cancel button state

	function handleDragStart(e: MouseEvent) {
		isDragging = true;
		// If position is still default (0,0), get actual position from element
		if (positionX === 0 && positionY === 0) {
			const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
			positionX = rect.left;
			positionY = rect.top;
		}
		dragOffsetX = e.clientX - positionX;
		dragOffsetY = e.clientY - positionY;
		document.body.style.cursor = 'grabbing';
	}

	function handleDragMove(e: MouseEvent) {
		if (!isDragging) return;
		positionX = e.clientX - dragOffsetX;
		positionY = e.clientY - dragOffsetY;
	}

	function handleDragEnd() {
		isDragging = false;
		document.body.style.cursor = '';
	}

	// Extract derived stores from the exported object
	const titleText = pasteSnackbar.titleText;
	const subtitleText = pasteSnackbar.subtitleText;
	const subtitleParts = pasteSnackbar.subtitleParts;
	const displayNumber = pasteSnackbar.displayNumber;
	const progressAnimated = pasteSnackbar.progress;
	const timeRemainingText = pasteSnackbar.timeRemainingText;

	// Reactive check for which setting to use based on mode
	let isCopyMode = $derived($pasteSnackbar.mode === 'Copy');
	let currentSettingValue = $derived(isCopyMode
		? $appSettings.showCopyPasteSnackbar
		: $appSettings.showCutPasteSnackbar);

	async function handleDontShowAgain() {
		if (isCopyMode) {
			await updateShowCopyPasteSnackbar(false);
		} else {
			await updateShowCutPasteSnackbar(false);
		}
		pasteSnackbar.hide();
	}

	async function handleCancel() {
		if (isCancelling) return; // Prevent double-click
		isCancelling = true;

		const state = $pasteSnackbar;
		if (state.onCancel) {
			try {
				await state.onCancel();
			} catch (err) {
				console.error('[PasteSnackbar] Cancel failed:', err);
				isCancelling = false; // Re-enable on error
			}
		}
	}

	async function handleUndo() {
		const state = $pasteSnackbar;
		if (state.onUndo) {
			try {
				await state.onUndo();
			} catch (err) {
				console.error('[PasteSnackbar] Undo failed:', err);
			}
		}
		pasteSnackbar.hide();
	}

	function handleClose() {
		pasteSnackbar.hide();
	}
</script>

<svelte:window onmousemove={handleDragMove} onmouseup={handleDragEnd} />

{#if $pasteSnackbar.visible}
	<div
		class="fixed z-[91] {positionX === 0 && positionY === 0 ? 'bottom-6 left-1/2' : ''}"
		style={positionX === 0 && positionY === 0
			? 'transform: translateX(-50%);'
			: `left: ${positionX}px; top: ${positionY}px;`}
			transition:fade={{ duration: 200 }}
		role="dialog"
		aria-label="Paste progress"
	>
		<!-- Tier 1: Compact card -->
		{#if $pasteSnackbar.tier === 1}
			<div
				id={$pasteSnackbar.canUndo
					? 'After-Cut-Paste-Snackbar-Tier1-Compact-Undo'
					: 'After-Paste-Snackbar-Tier1-Compact'}
				class="card bg-base-200 shadow-2xl flex flex-col gap-2 px-5 py-4 w-80"
				in:scale={{ duration: 300, easing: quintOut, start: 0.9 }}
			>
				<div class="flex flex-row items-center gap-4">
					<div class="flex-1 min-w-0">
						<div class="font-semibold text-sm leading-tight">
							{$titleText}
						</div>
					</div>

					{#if $pasteSnackbar.phase === 'completed'}
						<button class="btn btn-ghost btn-sm btn-circle" onclick={handleClose} aria-label="Close">
							<svg
								xmlns="http://www.w3.org/2000/svg"
								class="h-4 w-4"
								fill="none"
								viewBox="0 0 24 24"
								stroke="currentColor"
								stroke-width="2"
							>
								<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
							</svg>
						</button>
						{#if $pasteSnackbar.canUndo}
							<button class="btn btn-primary btn-sm" onclick={handleUndo}> Undo </button>
						{/if}
					{/if}
				</div>

				{#if $pasteSnackbar.phase === 'completed'}
					<label class="label cursor-pointer gap-2 justify-start py-0">
						<input
							type="checkbox"
							class="checkbox checkbox-xs"
							checked={!currentSettingValue}
							onchange={handleDontShowAgain}
						/>
						<span class="label-text text-xs opacity-70">Do not show it again</span>
					</label>
				{/if}
			</div>
		{:else}
			<!-- Tier 2/3: Dialog-style with title bar and animated counter (match delete snackbar sizing) -->
			<div
				id="Paste-Snackbar-Tier23-Progress"
				class="card bg-base-200 shadow-2xl w-[28rem] transition-all duration-300 ease-out"
				style="min-height: 150px;"
				in:scale={{ duration: 300, easing: quintOut, start: 0.9 }}
			>
				<!-- Title Bar -->
				<div
					class="bg-base-300 px-4 py-2 border-b border-base-content/10"
					style="cursor: {isDragging ? 'grabbing' : 'grab'}; user-select: none;"
					onmousedown={handleDragStart}
					role="button"
					tabindex="0"
					aria-label="Drag to move"
				>
					<h3 class="font-semibold text-sm">
						{$pasteSnackbar.phase === 'completed' ? 'Complete' : $titleText}
					</h3>
				</div>

				<!-- Content -->
				<div class="px-4 py-3" style="user-select: text;">
					<div class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
						<!-- Animated counter row (copying phase) -->
						{#if $pasteSnackbar.phase === 'copying'}
							<div class="col-span-2 flex items-center justify-start gap-3 py-2 px-4">
								<!-- Copy icon (fixed width) -->
								<div class="flex-shrink-0 w-24">
									<svg
										xmlns="http://www.w3.org/2000/svg"
										class="w-20 h-20 text-primary opacity-70"
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										stroke-width="1.5"
									>
										<path
											stroke-linecap="round"
											stroke-linejoin="round"
											d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
										/>
									</svg>
								</div>

								<!-- Animated subtitle with counter -->
								<div class="flex flex-col gap-1">
									<!-- Counter: 9,465 / 19,190 with uniform font size -->
									<div class="font-medium text-2xl flex items-baseline gap-1 tabular-nums">
										<span class="transition-all duration-300">
											{$subtitleParts.number.toLocaleString()}
										</span>
										<span class="text-2xl">{$subtitleParts.suffix}</span>
									</div>
									<!-- Time remaining - always show line -->
									<div class="text-sm opacity-70">
										Time remaining: {$timeRemainingText || 'Calculating...'}
									</div>
									<!-- Subtitle: From source → destination -->
									<div class="text-sm opacity-70">
										{$subtitleText.line2}
									</div>
								</div>
							</div>
						{:else if $pasteSnackbar.phase === 'completed'}
							<!-- Completed state -->
							<div class="col-span-2 flex items-center justify-start gap-3 py-2 px-4">
								<div class="flex-shrink-0 w-24">
									<svg
										xmlns="http://www.w3.org/2000/svg"
										class="w-20 h-20 text-primary opacity-70"
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										stroke-width="1.5"
									>
										<path
											stroke-linecap="round"
											stroke-linejoin="round"
											d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
										/>
									</svg>
								</div>

								<div class="font-semibold text-base leading-relaxed">
									{$subtitleText.line1}
									<div class="text-sm opacity-70 mt-1">
										{$subtitleText.line2}
									</div>
								</div>
							</div>
						{/if}

						<!-- "Do not show again" checkbox (completed phase only) -->
						{#if $pasteSnackbar.phase === 'completed'}
							<div class="col-span-2 flex items-center gap-2 mt-2 px-2">
								<label class="label cursor-pointer gap-2 justify-start flex-1">
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										checked={!currentSettingValue}
										onchange={handleDontShowAgain}
									/>
									<span class="label-text text-xs opacity-70">Do not show it again</span>
								</label>
							</div>
						{/if}

						<!-- Actions row -->
						<div></div>
						<div class="flex justify-end gap-2 mt-2">
							{#if $pasteSnackbar.phase === 'copying'}
								<button
									type="button"
									class="btn btn-sm btn-ghost"
									class:btn-disabled={isCancelling}
									disabled={isCancelling}
									onclick={handleCancel}
									title="Cancel the operation"
								>
									{isCancelling ? 'Cancelling...' : 'Cancel'}
								</button>
							{:else if $pasteSnackbar.phase === 'completed'}
								{#if $pasteSnackbar.canUndo}
									<button type="button" class="btn btn-sm btn-primary" onclick={handleUndo}>
										Undo
									</button>
								{/if}
							{:else}
								<button
									type="button"
									class="btn btn-sm btn-ghost btn-circle"
									onclick={handleClose}
									aria-label="Close"
								>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										class="h-4 w-4"
										fill="none"
										viewBox="0 0 24 24"
										stroke="currentColor"
										stroke-width="2"
									>
										<path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
									</svg>
								</button>
							{/if}
						</div>
					</div>
				</div>
			</div>
		{/if}
	</div>
{/if}


