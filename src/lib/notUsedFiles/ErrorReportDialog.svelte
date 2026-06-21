<!--
====================================================================
FILE: src/lib/notUsedFiles/ErrorReportDialog.svelte
LINES: ≤180
USED BY: src/lib/app/App.svelte
PURPOSE: Runtime bug-report modal that packages current logs/telemetry/operations and opens a mail draft for user submission.
TRIGGER: Opened by App global error handlers for recoverable runtime errors.
EVENT FLOW: Runtime catch → open=true + summary/details → user comment → bugReporter.toJson → mailto draft
FUNCTIONS: sendReport, closeDialog
CRITICAL:
  - Must not throw while handling errors; failures fallback to close-only behavior.
  - Payload can be large; body is trimmed to keep mailto usable.
====================================================================
-->

<script lang="ts">
	import { tick } from 'svelte';
	import { bugReporter } from '$lib/system/bug/bug-reporter';

	let {
		open = $bindable(false),
		errorSummary = '',
		errorDetails = ''
	}: { open?: boolean; errorSummary?: string; errorDetails?: string } = $props();

	let userComment = $state('');
	let payloadPreview = $state('');
	let building = $state(false);
	let dialogRef: HTMLDivElement | null = $state(null);
	let copied = $state(false);

	const MAX_MAIL_BODY = 18000;

	// 🔍 SEARCH: "report dialog payload preview" - precompute payload preview so user sees exactly what is being sent
	// Intent: Build report data lazily on open and avoid heavy work during normal app flow.
	$effect(() => {
		if (open) {
			building = true;
			try {
				payloadPreview = bugReporter.toJson(
					errorSummary || 'Runtime Error Report',
					errorDetails || 'No technical details provided'
				);
			} catch (error) {
				payloadPreview = `Failed to build payload: ${String(error)}`;
			}
			building = false;
			tick().then(() => dialogRef?.focus());
		} else {
			userComment = '';
			payloadPreview = '';
			building = false;
			copied = false;
		}
	});

	// 🔍 SEARCH: "report dialog send mailto" - compose safe mail body from summary/details/user input plus structured payload
	// Intent: Keep user flow one-click while preserving enough context for developer triage.
	function sendReport() {
		try {
			const payload = bugReporter.toJson(
				errorSummary || 'Runtime Error Report',
				[userComment || '(no user comment)', errorDetails || '(no details)'].join('\n\n')
			);
			const rawBody = [
				'FilesUP Runtime Error Report',
				'',
				`Summary: ${errorSummary || 'Runtime Error'}`,
				'',
				`User comment: ${userComment || '(none)'}`,
				'',
				'Technical details:',
				errorDetails || '(none)',
				'',
				'Structured payload:',
				payload
			].join('\n');

			const safeBody =
				rawBody.length > MAX_MAIL_BODY
					? `${rawBody.slice(0, MAX_MAIL_BODY)}\n\n[trimmed]`
					: rawBody;
			const subject = encodeURIComponent(`FilesUP Runtime Error: ${errorSummary || 'Unknown'}`);
			const body = encodeURIComponent(safeBody);
			window.open(`mailto:filesupSupport@gmail.com?subject=${subject}&body=${body}`);
		} catch (error) {
			console.warn('[ErrorReportDialog] sendReport failed:', error);
		} finally {
			closeDialog();
		}
	}

	function closeDialog() {
		open = false;
	}

	function handleBackdropClick(e: MouseEvent) {
		if (e.target === e.currentTarget) closeDialog();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') closeDialog();
	}

	async function copyToClipboard() {
		try {
			const text = [
				`Summary: ${errorSummary || 'Runtime Error'}`,
				'',
				'Technical details:',
				errorDetails || '(none)',
				'',
				'Payload:',
				payloadPreview
			].join('\n');
			await navigator.clipboard.writeText(text);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			console.warn('[ErrorReportDialog] clipboard copy failed');
		}
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
		role="none"
		onclick={handleBackdropClick}
	>
		<div
			class="bg-base-100 p-6 rounded shadow-lg w-[42rem] max-w-full outline-none relative"
			tabindex="-1"
			role="dialog"
			aria-modal="true"
			bind:this={dialogRef}
			onkeydown={handleKeydown}
		>
			<!-- X close button -->
			<button
				class="btn btn-sm btn-ghost btn-circle absolute top-2 right-2"
				onclick={closeDialog}
				aria-label="Close"
			>✕</button>

			<h2 class="font-bold text-lg mb-2">Report Runtime Error</h2>
			<div class="mb-2 text-sm text-error break-words">{errorSummary}</div>

			<textarea
				class="w-full h-20 mb-2 p-2 border rounded"
				placeholder="Optional: what were you doing when this happened?"
				bind:value={userComment}
				aria-label="User comment"
			></textarea>

			<details class="mb-2">
				<summary class="cursor-pointer text-info">Technical details</summary>
				<pre class="w-full max-h-28 overflow-auto p-2 font-mono text-xs border rounded mt-2"
					>{errorDetails || 'No details available'}</pre
				>
			</details>

			<details class="mb-2">
				<summary class="cursor-pointer text-info">Structured payload preview</summary>
				{#if building}
					<div class="text-xs opacity-70 p-2">Building payload...</div>
				{:else}
					<textarea
						class="w-full h-36 p-2 font-mono text-xs border rounded mt-2"
						readonly
						value={payloadPreview}
						aria-label="Structured payload preview"
					></textarea>
				{/if}
			</details>

			<div class="flex gap-2 justify-end items-center">
				<button
					class="btn btn-sm btn-ghost gap-1"
					onclick={copyToClipboard}
					title="Copy report to clipboard"
				>
					{#if copied}
						<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4 text-success" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd" /></svg>
						Copied
					{:else}
						<svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path d="M8 3a1 1 0 011-1h2a1 1 0 110 2H9a1 1 0 01-1-1z" /><path d="M6 3a2 2 0 00-2 2v11a2 2 0 002 2h8a2 2 0 002-2V5a2 2 0 00-2-2 3 3 0 01-3 3H9a3 3 0 01-3-3z" /></svg>
						Copy
					{/if}
				</button>
				<button class="btn btn-sm btn-primary" onclick={sendReport} disabled={building}
					>Send Report</button
				>
				<button class="btn btn-sm btn-ghost" onclick={closeDialog}>Dismiss</button>
			</div>
		</div>
	</div>
{/if}
