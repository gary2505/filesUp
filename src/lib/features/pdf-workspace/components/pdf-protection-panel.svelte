<script lang="ts">
	import type { PdfProtectionPermissionsPreset } from '../services/pdf-commands';

	interface PermissionPresetOption {
		value: PdfProtectionPermissionsPreset;
		label: string;
		description: string;
	}

	interface Props {
		busy?: boolean;
		saveDisabled?: boolean;
		userPassword: string;
		confirmPassword: string;
		useCustomOwnerPassword: boolean;
		ownerPassword: string;
		permissionsPreset: PdfProtectionPermissionsPreset;
		errorMessage?: string;
		sourceSummary?: string;
		presetSummary?: string;
		sourceIsEncrypted?: boolean;
		onUserPasswordChange: (value: string) => void;
		onConfirmPasswordChange: (value: string) => void;
		onToggleCustomOwnerPassword: (value: boolean) => void;
		onOwnerPasswordChange: (value: string) => void;
		onPermissionsPresetChange: (value: PdfProtectionPermissionsPreset) => void;
		onCancel: () => void;
		onSave: () => void;
	}

	const PERMISSION_PRESETS: PermissionPresetOption[] = [
		{
			value: 'read-only',
			label: 'Read only',
			description: 'Open + print only'
		},
		{
			value: 'review',
			label: 'Review',
			description: 'Print, copy, comment, fill'
		},
		{
			value: 'editable',
			label: 'Editable',
			description: 'All common permissions'
		}
	] as const;

	let {
		busy = false,
		saveDisabled = false,
		userPassword,
		confirmPassword,
		useCustomOwnerPassword,
		ownerPassword,
		permissionsPreset,
		errorMessage = '',
		sourceSummary = '',
		presetSummary = '',
		sourceIsEncrypted = false,
		onUserPasswordChange,
		onConfirmPasswordChange,
		onToggleCustomOwnerPassword,
		onOwnerPasswordChange,
		onPermissionsPresetChange,
		onCancel,
		onSave
	}: Props = $props();
</script>

<div class="border-b border-info/30 bg-info/10 px-3 py-3">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div class="min-w-0 flex-1">
			<div class="text-sm font-semibold text-info-content">Protect PDF copy</div>
			<div class="text-xs opacity-70">Set passwords and choose what the saved copy should allow.</div>
			{#if sourceSummary}
				<div class="mt-1 text-[11px] opacity-65">{sourceSummary}</div>
			{/if}
		</div>
		<div class="flex items-center gap-2">
			<button class="btn btn-xs btn-primary" onclick={onSave} disabled={busy || saveDisabled}>Save protected copy</button>
			<button class="btn btn-xs btn-ghost" onclick={onCancel} disabled={busy}>Cancel</button>
		</div>
	</div>

	{#if presetSummary || sourceIsEncrypted}
		<div class={`mt-3 rounded border px-3 py-2 text-[11px] ${sourceIsEncrypted ? 'border-warning/40 bg-warning/10 text-warning-content' : 'border-base-300/70 bg-base-100/70 opacity-80'}`}>
			{#if sourceIsEncrypted}
				<div class="font-medium">This source PDF is already encrypted.</div>
				<div class="mt-1">Unlock it or save a plain copy first before creating a new protected copy.</div>
			{:else if presetSummary}
				{presetSummary}
			{/if}
		</div>
	{/if}

	<div class="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
		<div class="grid gap-3 sm:grid-cols-2">
			<label class="form-control gap-1">
				<span class="label-text text-xs font-medium">Open password</span>
				<input
					class="input input-sm input-bordered"
					type="password"
					value={userPassword}
					oninput={(event) => onUserPasswordChange((event.currentTarget as HTMLInputElement).value)}
					placeholder="Required"
					disabled={busy}
				/>
			</label>

			<label class="form-control gap-1">
				<span class="label-text text-xs font-medium">Confirm password</span>
				<input
					class="input input-sm input-bordered"
					type="password"
					value={confirmPassword}
					oninput={(event) => onConfirmPasswordChange((event.currentTarget as HTMLInputElement).value)}
					placeholder="Repeat password"
					disabled={busy}
				/>
			</label>

			<div class="sm:col-span-2 flex flex-col gap-2">
				<label class="label cursor-pointer justify-start gap-2 px-0">
					<input
						class="checkbox checkbox-sm"
						type="checkbox"
						checked={useCustomOwnerPassword}
						onchange={(event) => onToggleCustomOwnerPassword((event.currentTarget as HTMLInputElement).checked)}
						disabled={busy}
					/>
					<span class="label-text text-xs">Use custom owner password</span>
				</label>

				{#if useCustomOwnerPassword}
					<label class="form-control gap-1">
						<span class="label-text text-xs font-medium">Owner password</span>
						<input
							class="input input-sm input-bordered"
							type="password"
							value={ownerPassword}
							oninput={(event) => onOwnerPasswordChange((event.currentTarget as HTMLInputElement).value)}
							placeholder="Optional but recommended"
							disabled={busy}
						/>
					</label>
				{:else}
					<div class="rounded border border-base-300/70 bg-base-100/70 px-3 py-2 text-[11px] opacity-70">
						Owner password will be auto-generated for the saved copy.
					</div>
				{/if}
			</div>
		</div>

		<div class="grid gap-2">
			<div class="text-xs font-medium uppercase tracking-wide opacity-70">Permission preset</div>
			<div class="grid gap-2">
				{#each PERMISSION_PRESETS as preset}
					<button
						class={`rounded-lg border px-3 py-2 text-left transition-colors ${permissionsPreset === preset.value ? 'border-primary bg-primary/10' : 'border-base-300 bg-base-100'}`}
						onclick={() => onPermissionsPresetChange(preset.value)}
						disabled={busy}
					>
						<div class="text-sm font-medium">{preset.label}</div>
						<div class="text-[11px] opacity-70">{preset.description}</div>
					</button>
				{/each}
			</div>
		</div>
	</div>

	{#if errorMessage}
		<div class="mt-3 rounded border border-error/40 bg-error/10 px-3 py-2 text-xs text-error-content">
			{errorMessage}
		</div>
	{/if}
</div>