<script lang="ts">
	/**
	 * DeleteSnackbar.svelte
	 *
	 * Single unified snackbar for delete operations:
	 * - Tier 1: Compact, instant (no animation)
	 * - Tier 2/3: Expanded dialog with title bar, table layout, percentage
	 */

	import {
		deleteSnackbar,
		numberFontClass,
		displayNumber,
		titleText,
		subtitleText,
		subtitleParts
	} from '$lib/folderTree/parts/deleteSnackbarStore';
	import { fade, scale } from 'svelte/transition';
	import { quintOut } from 'svelte/easing';
	import { appSettings } from '$lib/features/settings/settings-store';
	import { saveSettings } from '$lib/features/settings/settings';
	import { get } from 'svelte/store';

	// ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ Simple local snackbarState for cancel button
	let cancelInProgressLocal = $state(false);

	let dontShowAgain = $state(false);

	// Save immediately when checkbox is checked
	async function handleDontShowAgainChange() {
		if (dontShowAgain) {
			const currentSettings = get(appSettings);
			const updated = await saveSettings({
				...currentSettings,
				showDeleteSnackbar: false
			});
			appSettings.set(updated);
		}
	}

	let snackbarState = $derived($deleteSnackbar);
	let currentNumber = $derived(Math.round($deleteSnackbar.currentItemsTarget));
	let fontClass = $derived($numberFontClass);
	let displayNum = $derived($displayNumber);

	let showCard = $derived(snackbarState.visible && snackbarState.phase !== 'idle');
	let isOperating = $derived(snackbarState.phase === 'preparing' || snackbarState.phase === 'deleting');
	let isCompleted = $derived(snackbarState.phase === 'completed');
	let isCancelled = $derived(snackbarState.phase === 'cancelled');
	let isError = $derived(snackbarState.phase === 'error');
	let isTooLarge = $derived(snackbarState.phase === 'too_large');
	let isRestoring = $derived(snackbarState.phase === 'restoring');

	// ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ Use derived stores (auto-reactive to phase)
	let dynamicTitle = $derived($titleText);
	let dynamicSubtitle = $derived($subtitleText);
	let subtitlePartsValue = $derived($subtitleParts);
	let animatedFontClass = $derived($numberFontClass);
	let animatedNumber = $derived($displayNumber);

	// Reset cancelInProgressLocal when snackbarState changes
	$effect(() => {
		if (isCancelled || isError || isCompleted || !snackbarState.visible) {
			// Reset when: cancelled, error, completed, or dialog hidden
			cancelInProgressLocal = false;
		}
	});

	// ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ Also reset when a NEW operation starts (not resuming from cancel snackbarState)
	// This handles the case where user clicks Delete again after cancelling
	let lastPhase: string = 'idle';
	$effect(() => {
		if (snackbarState.phase === 'preparing' && lastPhase !== 'preparing' && lastPhase !== 'deleting') {
			// New operation starting from idle/completed/cancelled snackbarState
			cancelInProgressLocal = false;
		}
		lastPhase = snackbarState.phase;
	});

	// Compute percentage (only when totalItems is known)
	// Progress: 0% at start (all items remaining) ÃƒÂ¢Ã¢â‚¬Â Ã¢â‚¬â„¢ 100% at end (0 items remaining)
	let hasKnownTotal = $derived(snackbarState.totalItems > 0);
	let percentage = $derived(
		hasKnownTotal && snackbarState.totalItems > 0
			? Math.round(((snackbarState.totalItems - currentNumber) / snackbarState.totalItems) * 100)
			: 0
	);

	// Format file size
	function formatSize(bytes: number): string {
		if (bytes === 0) return '0 KB';
		if (bytes < 1024) return '1 KB';
		if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
		if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
		return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
	}

	// Primary button action (Cancel during preparing/deleting)
	async function handlePrimaryClick() {
		if (isOperating && snackbarState.onCancel) {
			cancelInProgressLocal = true; // ÃƒÂ¢Ã¢â‚¬Â Ã‚Â Disable button instantly
			await snackbarState.onCancel();
			// cancelInProgressLocal stays true until dialog transitions to cancelled/error snackbarState
		} else if (!snackbarState.canUndo) {
			deleteSnackbar.hide();
		}
	}

	// ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ Undo handler with proper error handling and timeout
	async function handleUndoClick() {
		if (!snackbarState.onUndo) return;

		// Show restoring snackbarState (in progress)
		deleteSnackbar.showRestoring();

		const UNDO_TIMEOUT = 30000; // 30 seconds timeout
		const startTime = Date.now();

		try {
			// Race between undo operation and timeout
			const undoPromise = snackbarState.onUndo();
			const timeoutPromise = new Promise((_, reject) =>
				setTimeout(() => reject(new Error('TIMEOUT')), UNDO_TIMEOUT)
			);

			await Promise.race([undoPromise, timeoutPromise]);

			// Success - for Tier 2/3, restoring snackbarState already shows completion message
			// Show completion for minimum 1s, then auto-hide after 3s total
			const elapsed = Date.now() - startTime;
			if (elapsed < 1000) {
				await new Promise((resolve) => setTimeout(resolve, 1000 - elapsed));
			}

			// ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ For Tier 2/3: Auto-hide after 3 seconds (completion message is visible)
			// ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ For Tier 1: Hide immediately (item reappears instantly via overlay)
			if (snackbarState.tier === 1) {
				deleteSnackbar.hide();
			} else {
				// Tier 2/3: Show completion message for 3 seconds, then hide
				await new Promise((resolve) => setTimeout(resolve, 3000));
				deleteSnackbar.hide();
			}
		} catch (error) {
			console.error('[DeleteSnackbar] Undo failed:', error);

			const errorMsg =
				error instanceof Error && error.message === 'TIMEOUT'
					? 'Undo timed out. Restore the items from the Recycle Bin.'
					: 'Undo unavailable. Restore the items from the Recycle Bin.';

			deleteSnackbar.error(errorMsg);
		}
	}

	function handleSecondaryClick() {
		if (isTooLarge && snackbarState.onCancel) {
			snackbarState.onCancel();
		}
	}

	function getPrimaryLabel(): string {
		const label = isTooLarge ? 'Delete Permanently' : isOperating ? 'Cancel' : 'Close';

		return label;
	}

	function getTitle(): string {
		if (isTooLarge) return 'ÃƒÂ¢Ã…Â¡Ã‚Â ÃƒÂ¯Ã‚Â¸Ã‚Â File too large for Recycle Bin';

		if (snackbarState.phase === 'preparing') {
			return 'Preparing to move items to TrashÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦';
		}

		if (snackbarState.phase === 'deleting') {
			return 'Deleting items to TrashÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦';
		}

		if (snackbarState.phase === 'completed') {
			const count = snackbarState.totalItems;
			const size = formatSize(snackbarState.sizeBytes || 0);
			return `ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â Moved ${count} item${count === 1 ? '' : 's'} (${size}) to Trash`;
		}

		return 'Deleting to Recycle Bin';
	}

	function getStatusMessage(): string {
		let message = '';

		if (isTooLarge) {
			message = 'Must be deleted permanently.';
		} else if (snackbarState.phase === 'preparing') {
			message = 'Preparing items…';
		} else if (snackbarState.phase === 'deleting') {
			message = 'Deleting items…';
		} else if (snackbarState.phase === 'completed') {
			const count = snackbarState.totalItems;
			if (snackbarState.permanentDelete) {
				message = count === 1 ? '✖️ Deleted forever' : `✖️ Deleted ${count} items forever`;
			} else {
				// Show filename for single file, count for multiple
				if (count === 1 && snackbarState.firstFileName) {
					message = `🗑️ "${snackbarState.firstFileName}" moved to Trash`;
				} else {
					message = count === 1 ? '🗑️ Moved to Trash' : `🗑️ ${count} items moved to Trash`;
				}
			}
		} else if (snackbarState.phase === 'cancelled') {
			message = 'Delete cancelled';
		} else if (snackbarState.phase === 'error') {
			message = '❌ Delete failed';
		}

		return message;
	}

	function getItemsInfo(): string {
		if (isTooLarge) {
			return ''; // Show nothing for too large
		}
		const size = formatSize(snackbarState.sizeBytes || 0);
		if (currentNumber > 0) {
			return `Found ${currentNumber.toLocaleString()} items (${size})`;
		}
		return '';
	}

	// Compute card width based on tier and phase (keep consistent for Tier 2/3)
	let cardWidth = $derived(
		((isOperating || isCompleted || isCancelled || isRestoring) && snackbarState.tier > 1) || isTooLarge
			? 'w-[28rem]'
			: 'w-80'
	);
</script>

{#if showCard}
	<div
		class="fixed bottom-6 left-1/2 z-[91]"
		style="transform: translateX(-50%);"
		transition:fade={{ duration: 200 }}
	>
		<!-- Tier 1: Compact simple card (only for completed) -->
		{#if snackbarState.tier === 1}
			<div
				id="After-Delete-Snackbar-Tier1-Compact-Undo"
				class="
          card bg-base-200 shadow-2xl
          flex flex-col gap-3
          px-5 py-4
          {cardWidth}
        "
				style="min-height: 100px;"
				in:scale={{ duration: 300, easing: quintOut, start: 0.9 }}
			>
				<!-- Top row: Message + Button -->
				<div class="flex flex-row items-center gap-4">
					<!-- Message -->
					<div class="flex-1 min-w-0">
						<div class="font-semibold text-sm leading-tight">
							{getStatusMessage()}
						</div>
						{#if isCompleted && snackbarState.partialFailureCount && snackbarState.partialFailureCount > 0}
							<div class="text-xs opacity-80 mt-1 text-warning">
								ÃƒÂ¢Ã…Â¡Ã‚Â ÃƒÂ¯Ã‚Â¸Ã‚Â {snackbarState.partialFailureCount} file{snackbarState.partialFailureCount === 1 ? '' : 's'} couldn't
								be deleted
							</div>
						{/if}
					</div>

					<!-- Action Button: Tier 1 always shows in completed snackbarState -->
					{#if snackbarState.canUndo}
						<button type="button" class="btn btn-sm btn-primary" onclick={handleUndoClick}>
							Undo
						</button>
					{:else}
						<button
							type="button"
							class="btn btn-sm btn-ghost"
							onclick={() => deleteSnackbar.hide()}
						>
							Close
						</button>
					{/if}
				</div>

				<!-- Bottom row: "Don't show again" checkbox (only when completed with undo) -->
				{#if isCompleted && snackbarState.canUndo}
					<label class="flex items-center gap-2 text-xs opacity-70 cursor-pointer">
						<input
							type="checkbox"
							class="checkbox checkbox-xs"
							bind:checked={dontShowAgain}
							onchange={handleDontShowAgainChange}
						/>
						<span>Don't show this again</span>
					</label>
				{/if}
			</div>
		{:else}
			<!-- Tier 2/3: Dialog-style with title bar and table -->
			<div
				id="Delete-Snackbar-Tier23-Progress"
				class="
          card bg-base-200 shadow-2xl
          {cardWidth}
        "
				style="min-height: 180px;"
				in:scale={{ duration: 300, easing: quintOut, start: 0.9 }}
			>
				<!-- Title Bar -->
				<div class="bg-base-300 px-4 py-2 border-b border-base-content/10">
					<h3 class="font-semibold text-sm">
						{isCompleted ? 'Complete' : isCancelled ? 'Cancellation' : dynamicTitle}
					</h3>
				</div>

				<!-- Content: Table Layout -->
				<div class="px-4 py-3">
					<div class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
						<!-- Row 1: Animated subtitle with big numbers + trash icon -->
						{#if isOperating && dynamicSubtitle}
							<div class="col-span-2 flex items-center justify-start gap-3 py-2 px-4">
								<!-- ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â TRASH BIN ICON (fixed width to prevent shifting) -->
								<div
									class="text-3xl md:text-4xl leading-none select-none opacity-70 flex-shrink-0 w-12"
									aria-hidden="true"
								>
									ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â
								</div>

								<!-- Subtitle with font scaling ONLY on the number -->
								<div class="font-medium text-base flex items-baseline gap-2">
									<span>{subtitlePartsValue.prefix}</span>
									<span
										class="{animatedFontClass} transition-all duration-300 tabular-nums inline-block text-center"
										style="min-width: 5.5rem;"
									>
										{subtitlePartsValue.number.toLocaleString()}
									</span>
									<span>{subtitlePartsValue.suffix}</span>
								</div>
							</div>
						{:else}
							<!-- Completed snackbarState for Tier 2/3: Show success message with size/items -->
							{#if isCompleted}
								<div class="col-span-2 flex items-center justify-start gap-3 py-2 px-4">
									<!-- ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â TRASH BIN ICON (fixed width, same as preparing/deleting) -->
									<div
										class="text-3xl md:text-4xl leading-none select-none opacity-70 flex-shrink-0 w-12"
										aria-hidden="true"
									>
										ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â
									</div>

									<!-- Success message -->
									<div class="font-semibold text-base leading-relaxed">
										{#if snackbarState.permanentDelete}
											Permanently deleted {snackbarState.totalItems.toLocaleString()} file{snackbarState.totalItems ===
											1
												? ''
												: 's'} ({formatSize(snackbarState.sizeBytes || 0)})
										{:else}
											Moved {snackbarState.totalItems.toLocaleString()} file{snackbarState.totalItems === 1
												? ''
												: 's'} ({formatSize(snackbarState.sizeBytes || 0)}) to Trash
											{#if snackbarState.sourcePathPreview}
												<div class="text-sm opacity-70 mt-1">
													from {snackbarState.sourcePathPreview.split('\\').pop()}
												</div>
											{/if}
										{/if}
										{#if snackbarState.partialFailureCount && snackbarState.partialFailureCount > 0}
											<div class="text-sm opacity-80 mt-2 text-warning">
												ÃƒÂ¢Ã…Â¡Ã‚Â ÃƒÂ¯Ã‚Â¸Ã‚Â {snackbarState.partialFailureCount} file{snackbarState.partialFailureCount === 1
													? ''
													: 's'} couldn't be deleted (locked or in use)
											</div>
										{/if}
									</div>
								</div>
							{:else if isRestoring}
								<!-- ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ Restoring completed snackbarState: Show success message (Tier 2/3 only) -->
								<div class="col-span-2 flex items-center justify-start gap-3 py-2 px-4">
									<!-- ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â TRASH BIN ICON (matching other phases) -->
									<div
										class="text-3xl md:text-4xl leading-none select-none opacity-70 flex-shrink-0 w-12"
										aria-hidden="true"
									>
										ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â
									</div>

									<!-- Restore completion message -->
									<div class="font-semibold text-base leading-relaxed">
										{#if snackbarState.totalItems === 1}
											<!-- Variant A: Single item - show name -->
											{snackbarState.firstFileName || 'Item'} was successfully restored from the Recycle Bin
										{:else}
											<!-- Variant B: Multiple items - show count -->
											{snackbarState.totalItems.toLocaleString()} items were successfully restored from the Recycle
											Bin
										{/if}
									</div>
								</div>
							{:else if isCancelled}
								<!-- Cancelled snackbarState: Show details -->
								<div class="col-span-2 py-4">
									<div class="flex items-center justify-start gap-3 px-4">
										<!-- ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â TRASH BIN ICON (matching other phases) -->
										<div
											class="text-3xl md:text-4xl leading-none select-none opacity-70 flex-shrink-0 w-12"
											aria-hidden="true"
										>
											ÃƒÂ°Ã…Â¸Ã¢â‚¬â€Ã¢â‚¬ËœÃƒÂ¯Ã‚Â¸Ã‚Â
										</div>

										<div class="font-semibold text-base leading-relaxed">
											Deletion cancelled for {snackbarState.sourcePathPreview
												? snackbarState.sourcePathPreview.split('\\').pop()
												: 'selected items'}
											<div class="text-sm opacity-70 mt-2">
												{#if snackbarState.currentItemsTarget === 0}
													<!-- All items were moved before cancel could stop it -->
													All {snackbarState.totalItems.toLocaleString()} files were moved to Trash
												{:else if snackbarState.currentItemsTarget < snackbarState.totalItems}
													<!-- Partial deletion: Show accurate count from backend -->
													{(snackbarState.totalItems - snackbarState.currentItemsTarget).toLocaleString()} of {snackbarState.totalItems.toLocaleString()}
													files moved to Trash
												{:else}
													<!-- Cancelled before any deletion -->
													No files were moved to Trash
												{/if}
											</div>
										</div>
									</div>
								</div>
							{:else}
								<!-- Row 1: Status message | Path (for error/too_large) -->
								<div class="flex items-center gap-2">
									<span class="font-medium">{getStatusMessage()}</span>
								</div>
								<div class="text-xs opacity-60 truncate max-w-[10rem] text-right font-mono">
									{#if snackbarState.sourcePathPreview}
										from {snackbarState.sourcePathPreview}
									{/if}
								</div>

								<!-- Row 2: Items info | (empty) -->
								<div class="col-span-2 text-xs opacity-70">
									{getItemsInfo()}
								</div>
							{/if}
						{/if}

						<!-- Row 3: Buttons -->
						<div></div>
						<div class="flex justify-end gap-2 mt-2">
							<!-- Tier 2/3 Button Logic -->

							<!-- 1ÃƒÂ¯Ã‚Â¸Ã‚ÂÃƒÂ¢Ã†â€™Ã‚Â£ Preparing: Show [Cancel] | Deleting: Hide (can't stop Windows Shell) -->
							{#if snackbarState.phase === 'preparing'}
								{#if !cancelInProgressLocal}
									<button type="button" class="btn btn-sm btn-ghost" onclick={handlePrimaryClick}>
										Cancel
									</button>
								{:else}
									<button type="button" class="btn btn-sm btn-disabled" disabled>
										<span class="loading loading-spinner loading-xs mr-1"></span>
										Cancelling...
									</button>
								{/if}
							{:else if snackbarState.phase === 'deleting'}
								<!-- ÃƒÂ¢Ã…â€œÃ¢â‚¬Â¦ No button during deleting (Windows Shell can't be interrupted) -->
								<div class="text-xs opacity-50 italic">Cannot cancel during deletion</div>

								<!-- 2ÃƒÂ¯Ã‚Â¸Ã‚ÂÃƒÂ¢Ã†â€™Ã‚Â£ Cancelled: Show [Cancel] [Undo] -->
							{:else if isCancelled}
								<!-- Always show Cancel button to close dialog -->
								<button
									type="button"
									class="btn btn-sm btn-ghost"
									onclick={() => deleteSnackbar.hide()}
								>
									Cancel
								</button>

								<!-- Show Undo if items were deleted -->
								{#if snackbarState.canUndo}
									<button type="button" class="btn btn-sm btn-primary" onclick={handleUndoClick}>
										Undo
									</button>
								{/if}

								<!-- 3ÃƒÂ¯Ã‚Â¸Ã‚ÂÃƒÂ¢Ã†â€™Ã‚Â£ Completed: Show [Undo] -->
							{:else if isCompleted}
								{#if snackbarState.canUndo}
									<button type="button" class="btn btn-sm btn-primary" onclick={handleUndoClick}>
										Undo
									</button>
								{/if}

								<!-- 4ÃƒÂ¯Ã‚Â¸Ã‚ÂÃƒÂ¢Ã†â€™Ã‚Â£ Restoring completed: Show [Close] -->
							{:else if isRestoring}
								<button
									type="button"
									class="btn btn-sm btn-ghost"
									onclick={() => deleteSnackbar.hide()}
								>
									Close
								</button>

								<!-- 5ÃƒÂ¯Ã‚Â¸Ã‚ÂÃƒÂ¢Ã†â€™Ã‚Â£ Other states (error, too_large): Show primary action -->
							{:else}
								<button
									type="button"
									class="
                    btn btn-sm
                    {isTooLarge ? 'btn-error' : 'btn-ghost'}
                  "
									onclick={handlePrimaryClick}
								>
									{getPrimaryLabel()}
								</button>
							{/if}
						</div>
					</div>
				</div>
			</div>
		{/if}
	</div>
{/if}


