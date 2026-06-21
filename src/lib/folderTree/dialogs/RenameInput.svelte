<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { validateName } from '$lib/services/file-ops.service';
	import type { ValidationResult } from '$lib/services/file-ops.service';
	import type { NameKind } from '$lib/shared/namePolicy';

	let {
		value = $bindable(''),
		originalName = '',
		placeholder = 'Enter name...',
		autoFocus = true,
		autoSelect = true,
		showValidation = true,
		maxLength = 255,
		disabled = false,
		size = 'sm',
		kind = 'file',
		onsubmit,
		oncancel,
		onchange,
	}: {
		value: string;
		originalName: string;
		placeholder: string;
		autoFocus: boolean;
		autoSelect: boolean;
		showValidation: boolean;
		maxLength: number;
		disabled: boolean;
		size: 'sm' | 'md' | 'lg';
		kind: NameKind;
		onsubmit?: (detail: { value: string; validation: ValidationResult }) => void;
		oncancel?: () => void;
		onchange?: (detail: { value: string; validation: ValidationResult }) => void;
	} = $props();

	let inputElement: HTMLInputElement | null = null;
	let validation = $state<ValidationResult>(untrack(() => validateName(value, kind)));

	$effect(() => { validation = validateName(value, kind); });
	let firstError = $derived(validation.issues.find((issue) => issue.severity === 'error') ?? null);

	async function focusField() {
		if (!autoFocus) return;
		await tick();
		if (!inputElement) return;

		inputElement.focus();

		if (!autoSelect) {
			inputElement.select();
			return;
		}

		const source = originalName || value;
		if (kind === 'file') {
			const dot = source.lastIndexOf('.');
			const end = dot > 0 ? dot : source.length;
			inputElement.setSelectionRange(0, end);
		} else {
			inputElement.select();
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			attemptSubmit();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			handleCancel();
		}
	}

	function attemptSubmit() {
		if (disabled) return;

		const next = validateName(value, kind);
		validation = next;

		if (!next.ok) {
			inputElement?.focus();
			return;
		}

		onsubmit?.({ value: next.normalized, validation: next });
	}

	function handleSubmit() {
		attemptSubmit();
	}

	function handleCancel() {
		if (disabled) return;
		value = originalName;
		oncancel?.();
	}

	function handleInput(event: Event) {
		if (disabled) return;
		const target = event.target as HTMLInputElement;
		value = target.value;
		const next = validateName(value, kind);
		validation = next;
		onchange?.({ value, validation: next });
	}

	function handleBlur() {
		// No-op for now; keep hook for future use
	}

	$effect(() => {
		if (inputElement && autoFocus) {
			focusField();
		}
	});

	let sizeClass = $derived({
		sm: 'input-sm text-xs',
		md: 'input-md text-sm',
		lg: 'input-lg text-base'
	}[size]);

	let validationClass = $derived(
		showValidation && value !== originalName
			? validation.ok
				? 'input-success'
				: 'input-error'
			: ''
	);

	const titleMessage = () => {
		if (!validation.ok) {
			return firstError?.message ?? 'Name is invalid.';
		}
		return 'Press Enter to confirm, Esc to cancel';
	};
</script>

<div class="relative inline-block w-full">
	<!-- Main input -->
	<input
		bind:this={inputElement}
		bind:value
		{placeholder}
		{disabled}
		maxlength={maxLength}
		class="input input-bordered w-full {sizeClass} {validationClass} font-mono"
		class:input-disabled={disabled}
		onkeydown={handleKeydown}
		oninput={handleInput}
		onblur={handleBlur}
		title={titleMessage()}
	/>

	<!-- Validation feedback -->
	{#if showValidation && value && value !== originalName}
		<div class="absolute right-2 top-1/2 transform -translate-y-1/2 pointer-events-none">
			{#if validation.ok}
				<svg class="w-4 h-4 text-success" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M5 13l4 4L19 7"
					/>
				</svg>
			{:else}
				<svg class="w-4 h-4 text-error" fill="none" stroke="currentColor" viewBox="0 0 24 24">
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M6 18L18 6M6 6l12 12"
					/>
				</svg>
			{/if}
		</div>
	{/if}

	<!-- Error message -->
	{#if showValidation && !validation.ok && value && value !== originalName}
		<div class="mt-1 text-xs text-error">
			{firstError?.message}
		</div>
	{/if}
</div>

<!-- Action buttons (optional) -->
{#if $$slots.actions}
	<div class="flex items-center gap-1 mt-2">
		<!-- svelte-ignore slot_element_deprecated -->
		<slot name="actions" {validation} {value} {handleSubmit} {handleCancel} />
	</div>
{/if}

<style>
	.input-disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
