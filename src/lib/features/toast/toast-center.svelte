<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import ToastDeleteConfirm from '$lib/features/toast/toast-delete-confirm.svelte';
	import {
		type CenterToastInstance,
		type ToastAction,
		type DeleteCheckboxState,
		toastCenterStore,
		notifyToastMounted,
		cancelDeleteConfirm,
		completeDeleteConfirm
	} from '$lib/features/toast/toast-center-store';
	import { appSettings } from '$lib/features/settings/settings-store';

	let currentId: number | undefined;

	let current: CenterToastInstance | null = $state(null);
	let deleteState: DeleteCheckboxState = $state({ dontShowAgain: false, deleteForever: false });
	let inputValueRef: { value: string; error: string | null } | null = $state(null);
	let inputElement: HTMLInputElement | null = $state(null);

	let inputSyncError = $derived.by(() => {
		if (!current || current.kind !== 'message' || !current.payload.input || !inputValueRef) return null;
		return current.payload.input.validate?.(inputValueRef.value) ?? null;
	});

	let prevInputSyncError: string | null = null;
	$effect(() => {
		const err = inputSyncError;
		if (err && !prevInputSyncError && inputElement && current?.kind === 'message' && current.payload.input?.autoSelectExtension) {
			const val = inputElement.value;
			const dotIdx = val.lastIndexOf('.');
			if (dotIdx >= 0) {
				inputElement.focus();
				inputElement.setSelectionRange(dotIdx, val.length);
			}
		}
		prevInputSyncError = err;
	});

	// Drag state
	let dragOffset = $state({ x: 0, y: 0 });
	let isDragging = false;

	let toastPrefs = $state({
		position: 'center' as 'center' | 'bottom-right' | 'top-right' | 'bottom-left' | 'top-left',
		durationSeconds: 6,
		colorMode: 'manual' as 'accent' | 'manual',
		showProgressBar: true,
		showDeleteForever: true,
		showUndoButton: true
	});

	const unsubscribe = toastCenterStore.subscribe((state) => {
		current = state.current;
		currentId = current?.id;
		// Reset drag position when toast changes
		if (current) {
			dragOffset = { x: 0, y: 0 };
		}
		if (current?.kind === 'delete-confirm') {
			deleteState = { ...current.checkboxes };
			notifyToastMounted(current);
		}
		if (current?.kind === 'message' && current.payload.input) {
			inputValueRef = current.payload.input.valueRef;
		} else {
			inputValueRef = null;
		}
	});

	// Drag handlers
	function handleDragStart(e: MouseEvent) {
		isDragging = true;
		const startX = e.clientX - dragOffset.x;
		const startY = e.clientY - dragOffset.y;

		function handleMouseMove(e: MouseEvent) {
			if (!isDragging) return;
			dragOffset = { x: e.clientX - startX, y: e.clientY - startY };
		}

		function handleMouseUp() {
			isDragging = false;
			window.removeEventListener('mousemove', handleMouseMove);
			window.removeEventListener('mouseup', handleMouseUp);
		}

		window.addEventListener('mousemove', handleMouseMove);
		window.addEventListener('mouseup', handleMouseUp);
	}

	// âœ… Handle Esc key to close message toasts (delete-confirm has its own handler)
	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && current?.kind === 'message' && current.payload.dismissible) {
			event.preventDefault();
			current.payload.onDismiss?.();
			if (currentId !== undefined) {
				toastCenterStore.close(currentId);
			}
		}
	}

	function dismissCurrentMessageToast() {
		if (current?.kind !== 'message' || !current.payload.dismissible) return;

		current.payload.onDismiss?.();
		if (currentId !== undefined) {
			toastCenterStore.close(currentId);
		}
	}

	function handlePointerDown(event: PointerEvent) {
		if (current?.kind !== 'message' || !current.payload.dismissible) return;

		const target = event.target as HTMLElement | null;
		if (target?.closest('[data-toast-root="center-message-toast"]')) return;

		// 🔍 SEARCH: "center toast outside click dismiss"
		// CRITICAL for next agent: only dismiss message toasts here; delete-confirm and progress toasts keep their explicit workflow controls.
		dismissCurrentMessageToast();
	}

	$effect(() => {
		const settings = $appSettings;
		if (settings) {
			toastPrefs = {
				position: settings.toastPosition ?? 'center',
				durationSeconds: settings.toastDurationSeconds ?? 6,
				colorMode: settings.toastColorMode ?? 'manual',
				showProgressBar: settings.toastShowProgressBar ?? true,
				showDeleteForever: settings.toastShowDeleteForever ?? true,
				showUndoButton: settings.toastShowUndoButton ?? true
			};
		}
	});

	let positionClass = $derived.by(() => {
		switch (toastPrefs.position) {
			case 'bottom-right':
				return 'fixed inset-0 z-[91] pointer-events-none flex flex-col items-end justify-end gap-3 p-4';
			case 'top-right':
				return 'fixed inset-0 z-[91] pointer-events-none flex flex-col items-end justify-start gap-3 p-4 pt-6';
			case 'bottom-left':
				return 'fixed inset-0 z-[91] pointer-events-none flex flex-col items-start justify-end gap-3 p-4';
			case 'top-left':
				return 'fixed inset-0 z-[91] pointer-events-none flex flex-col items-start justify-start gap-3 p-4 pt-6';
			default:
				return 'fixed inset-0 z-[91] pointer-events-none grid place-items-center p-4';
		}
	});

	function surfaceClasses(kind: 'progress' | 'message'): string {
		const base = kind === 'progress' ? 'alert shadow-2xl' : 'alert shadow-xl flex flex-col gap-2';
		if (toastPrefs.colorMode === 'accent') {
			return `${base} bg-primary text-primary-content border border-primary/30`;
		}
		return `${base} bg-base-200 border border-base-content/10`;
	}

	function filterActions(actions: ToastAction[] | null | undefined): ToastAction[] {
		if (!actions || actions.length === 0) return [];
		if (toastPrefs.showUndoButton) return actions;
		return actions.filter((action) => action.label.trim().toLowerCase() !== 'undo');
	}

	function toastMaxWidthPx(toast: CenterToastInstance): number {
		if (toast.kind !== 'message') return 345;
		return Math.max(180, Math.round(toast.payload.maxWidthPx ?? 345));
	}

	onDestroy(() => {
		unsubscribe();
		if (typeof window !== 'undefined') {
			window.removeEventListener('keydown', handleKeydown);
			window.removeEventListener('pointerdown', handlePointerDown);
		}
	});

	// âœ… Attach keydown listener on mount
	if (typeof window !== 'undefined') {
		window.addEventListener('keydown', handleKeydown);
		window.addEventListener('pointerdown', handlePointerDown);
	}

	function handleDeleteUpdate(detail: { state: DeleteCheckboxState }) {
		deleteState = { ...detail.state };
	}

	function handleDeleteCancel(detail: { state: DeleteCheckboxState }) {
		if (!current) return;
		cancelDeleteConfirm(current.id, detail.state);
	}

	function handleDeleteConfirm(detail: { state: DeleteCheckboxState }) {
		if (!current) return;
		completeDeleteConfirm(current.id, detail.state, true);
	}

	function percentDone(p: { current: number; total: number }): number {
		if (!p.total) return 0;
		return Math.min(100, Math.round((p.current / p.total) * 100));
	}

	async function runAction(action: { onClick?: () => void | boolean | Promise<void | boolean> }) {
		try {
			const result = await action.onClick?.();
			if (result === false) return; // keep toast open (e.g. validation failed)
			// âœ… Close toast after action completes
			if (currentId !== undefined) {
				toastCenterStore.close(currentId);
			}
		} catch (error) {
			console.error('[ToastCenter] Action failed', error);
		}
	}

	function focusOnMount(node: HTMLElement, active: boolean) {
		async function applyFocus() {
			await tick();
			if (active) {
				node.focus();
			}
		}

		if (active) {
			applyFocus();
		}

		return {
			update(next: boolean) {
				active = next;
				if (active) {
					applyFocus();
				}
			}
		};
	}
</script>

{#if current}
	{#if current.kind === 'delete-confirm'}
		<ToastDeleteConfirm
			open={true}
			payload={current.payload}
			checkboxState={deleteState}
			showDeleteForeverToggle={current.payload.showDeleteForever ?? toastPrefs.showDeleteForever}
			showDontShowAgain={current.payload.showDontShowAgain ?? true}
			onupdate={handleDeleteUpdate}
			oncancel={handleDeleteCancel}
			onconfirm={handleDeleteConfirm}
		/>
	{:else}
		<div class={positionClass}>
			<div class="pointer-events-auto w-full" style={`max-width:${toastMaxWidthPx(current)}px;`}>
				{#if current.kind === 'progress'}
					<div class={surfaceClasses('progress')}>
						<div class="flex flex-col gap-4 w-full">
							<header class="flex justify-between items-center">
								<div>
									<p class="text-sm font-semibold capitalize">
										{current.payload.phase || 'Working'}
									</p>
									{#if current.payload.message}
										<p class="text-xs opacity-70 mt-1">{current.payload.message}</p>
									{/if}
								</div>
								<div class="text-sm font-medium">{percentDone(current.payload)}%</div>
							</header>
							{#if toastPrefs.showProgressBar}
								<progress
									class="progress progress-primary w-full"
									value={percentDone(current.payload)}
									max="100"
								></progress>
							{/if}
							<footer class="flex justify-between text-xs opacity-60">
								<span>{current.payload.current}/{current.payload.total}</span>
								<span>{current.payload.jobId.slice(0, 8)}</span>
							</footer>
							{#if current.actions}
								{#if filterActions(current.actions).length > 0}
									<div class="flex justify-end gap-2">
										{#each filterActions(current.actions) as action}
											<button
												class={`btn btn-sm ${
													action.intent === 'danger'
														? 'btn-error'
														: action.intent === 'primary'
															? 'btn-primary'
															: 'btn-ghost'
												}`}
												disabled={action.disabled}
												use:focusOnMount={!!action.autofocus}
												onclick={() => runAction(action)}
											>
												{action.label}
											</button>
										{/each}
									</div>
								{/if}
							{/if}
						</div>
					</div>
				{:else if current.kind === 'message'}
					{@const toastScale = Math.max(0.4, Math.min(1.5, current.payload.scale ?? 1))}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="{surfaceClasses('message')} select-text"
						data-toast-root="center-message-toast"
						style="transform: translate({dragOffset.x}px, {dragOffset.y}px) scale({toastScale}); transform-origin: center;"
					>
						<div class="relative">
							<!-- Draggable header area -->
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div class={current.payload.media ? 'flex items-start gap-3' : 'flex flex-col gap-2'}>
								{#if current.payload.media}
									<div class="toast-media">
										<img
											src={current.payload.media.url}
											alt={current.payload.media.alt ?? 'Preview'}
										/>
									</div>
								{/if}
								<div class={current.payload.media ? 'min-w-0 flex-1' : 'w-full'}>
									<div class="flex items-start gap-1">
										<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
										<p
											class="font-medium cursor-move select-none flex-1"
											onmousedown={handleDragStart}
											title="Drag to move"
										>
											{current.payload.message}
										</p>
										{#if current.payload.dismissible}
											<button
												class="btn btn-ghost btn-xs btn-circle shrink-0"
												onclick={dismissCurrentMessageToast}
												aria-label="Close"
											>
												<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
											</button>
										{/if}
									</div>
									{#if current.payload.details}
										<p class="text-sm opacity-70 mt-1 whitespace-pre-line">
											{current.payload.details}
										</p>
									{/if}								{#if current.payload.input && inputValueRef}
									{@const inputCfg = current.payload.input}
									{@const syncError = inputCfg.validate?.(inputValueRef.value) ?? null}
									{@const displayError = syncError ?? inputValueRef.error}
									<div class="mt-2 flex flex-col gap-0.5">
										<input										bind:this={inputElement}											type="text"
											class="input input-sm input-bordered w-full text-sm {displayError ? 'input-error' : ''}"
											placeholder={inputCfg.placeholder ?? ''}
											bind:value={inputValueRef.value}
										oninput={() => { if (inputValueRef) inputValueRef.error = null; inputCfg.onInput?.(); }}
										/>
										<p class="text-xs text-error min-h-[1.25rem]">{displayError ?? '\u00A0'}</p>
									</div>
								{/if}

								{#if current.payload.checkbox}
									{@const checkboxCfg = current.payload.checkbox}
									<div class="mt-2">
										<label class="flex items-center gap-2 cursor-pointer text-sm">
											<input
												type="checkbox"
												class="checkbox checkbox-sm"
												bind:checked={checkboxCfg.valueRef.checked}
												title={checkboxCfg.title}
											/>
											<span>{checkboxCfg.label}</span>
										</label>
									</div>
								{/if}

								{#if current.payload.secondaryCheckbox}
									{@const checkboxCfg = current.payload.secondaryCheckbox}
									<div class="mt-2">
										<label class="flex items-center gap-2 cursor-pointer text-sm">
											<input
												type="checkbox"
												class="checkbox checkbox-sm"
												bind:checked={checkboxCfg.valueRef.checked}
												title={checkboxCfg.title}
											/>
											<span>{checkboxCfg.label}</span>
										</label>
									</div>
								{/if}

								{#if current.payload.extraLine}
										<p class="text-xs opacity-60 mt-1">{current.payload.extraLine}</p>
									{/if}
								</div>
							</div>
						</div>
						{#if current.payload.actions}
							{#if filterActions(current.payload.actions).length > 0}
								<div class="flex justify-end gap-2">
									{#each filterActions(current.payload.actions) as action}
										<button
											class={`btn btn-sm ${
												action.intent === 'danger'
													? 'btn-error'
													: action.intent === 'primary'
														? 'btn-primary'
														: 'btn-ghost'
											}`}
											disabled={action.disabled || (action.intent === 'primary' && !!inputSyncError)}										title={action.title}											use:focusOnMount={!!action.autofocus}
											onclick={() => runAction(action)}
										>
											{action.label}
										</button>
									{/each}
								</div>
							{/if}
						{/if}
					</div>
				{/if}
			</div>
		</div>
	{/if}
{/if}

<style>
	.toast-media {
		width: 48px;
		height: 48px;
		flex-shrink: 0;
		border-radius: 0.5rem;
		overflow: hidden;
		background: oklch(var(--b3));
		display: grid;
		place-items: center;
	}

	.toast-media img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
</style>
