<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P3/compare/CompareDropdown.svelte
═══════════════════════════════════════════════════════════════════════════════

PURPOSE:
  Dropdown menu with all comparison options.
  - Comparison methods (Quick, Name, Size, Date, etc.)
  - Include/Exclude patterns
  - File type filters

USED BY:
  - src/lib/P3/compare/CompareButton.svelte

PATTERN:
  - Svelte 5 WITHOUT runes (traditional $: reactive)
  - DaisyUI form controls
  - z-index: 89

═══════════════════════════════════════════════════════════════════════════════
-->
<script lang="ts">
	import { untrack } from 'svelte';

	let { onstart, onclose }: { onstart?: () => void;
	onclose?: () => void; } = $props();
		import { compareOptions, updateOptions } from './store';

	// Bind to options store
	let options = $derived($compareOptions);

	// Local state for inputs
	let includePatterns = $state(untrack(() => options.includePatterns));
	let excludePatterns = $state(untrack(() => options.excludePatterns));

	// Update store when checkboxes change
	function updateOption(key: string, value: boolean) {
		updateOptions({ [key]: value });
	}

	function handleStart() {
		// Save pattern inputs
		updateOptions({
			includePatterns,
			excludePatterns
		});
		onstart?.();
	}

	function handleClose() {
		onclose?.();
	}
</script>

<div class="p-3 space-y-3 max-h-[80vh] overflow-y-auto">
	<!-- Header -->
	<div class="flex items-center justify-between">
		<h3 class="font-semibold text-sm">Compare Options</h3>
		<button class="btn btn-xs btn-ghost btn-circle" aria-label="Close" onclick={handleClose}>
			<svg
				xmlns="http://www.w3.org/2000/svg"
				class="h-4 w-4"
				fill="none"
				viewBox="0 0 24 24"
				stroke="currentColor"
			>
				<path
					stroke-linecap="round"
					stroke-linejoin="round"
					stroke-width="2"
					d="M6 18L18 6M6 6l12 12"
				/>
			</svg>
		</button>
	</div>

	<!-- Comparison Methods -->
	<div class="space-y-1">
		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.quick}
				onchange={(e) => updateOption('quick', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Quick</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.byName}
				onchange={(e) => updateOption('byName', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Compare by Name</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.bySize}
				onchange={(e) => updateOption('bySize', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Compare by Size</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.byDate}
				onchange={(e) => updateOption('byDate', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Compare by Date</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.matchCase}
				onchange={(e) => updateOption('matchCase', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Match Case [Aa|AA-aa]</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1 group">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.normalizeUnicode}
				onchange={(e) => updateOption('normalizeUnicode', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Normalize Unicode</span>
			<div
				class="tooltip tooltip-right"
				data-tip="Convert paths to standard Unicode form (NFC) before comparing"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					class="h-3 w-3 opacity-50"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
					/>
				</svg>
			</div>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1 group">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.ignoreTimezone}
				onchange={(e) => updateOption('ignoreTimezone', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Ignore timezone (UTC)</span>
			<div
				class="tooltip tooltip-right"
				data-tip="Ignore small time zone differences when comparing timestamps"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					class="h-3 w-3 opacity-50"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
					/>
				</svg>
			</div>
		</label>
	</div>

	<div class="divider my-1"></div>

	<!-- Deep Scan Options -->
	<div class="space-y-1">
		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.fullScan}
				onchange={(e) => updateOption('fullScan', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Full scan (slower)</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.verifyHash}
				onchange={(e) => updateOption('verifyHash', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Verify content (hash)</span>
		</label>
	</div>

	<div class="divider my-1"></div>

	<!-- Include Patterns -->
	<div class="space-y-1">
		<label class="label py-0" for="include-patterns">
			<span class="label-text text-xs font-medium">Select files to include:</span>
			<div
				class="tooltip tooltip-left"
				data-tip="Only compare files matching these patterns (comma-separated). Example: *.*, *.txt, *.docx"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					class="h-3 w-3 opacity-50"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
					/>
				</svg>
			</div>
		</label>
		<input
			id="include-patterns"
			type="text"
			class="input input-xs input-bordered w-full"
			placeholder="*.*, *.txt, *.docx"
			bind:value={includePatterns}
		/>
	</div>

	<div class="divider my-1"></div>

	<!-- Exclude Options -->
	<div class="space-y-1">
		<span class="label-text text-xs font-medium">Select files to exclude:</span>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.excludeBackup}
				onchange={(e) => updateOption('excludeBackup', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Backup files (*.bak, *~)</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.excludeOsMeta}
				onchange={(e) => updateOption('excludeOsMeta', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">OS metadata (Thumbs.db, .DS_Store)</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.excludeVcs}
				onchange={(e) => updateOption('excludeVcs', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Version control (.git, .svn)</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.hideBinary}
				onchange={(e) => updateOption('hideBinary', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Hide binary files</span>
		</label>

		<label class="label cursor-pointer justify-start gap-2 py-1">
			<input
				type="checkbox"
				class="checkbox checkbox-xs checkbox-primary"
				checked={options.hideMedia}
				onchange={(e) => updateOption('hideMedia', e.currentTarget.checked)}
			/>
			<span class="label-text text-xs">Hide media files</span>
		</label>
	</div>

	<!-- Additional Exclude Patterns -->
	<div class="space-y-1">
		<label class="label py-0" for="exclude-patterns">
			<span class="label-text text-xs font-medium">Additional exclude patterns:</span>
			<div
				class="tooltip tooltip-left"
				data-tip="Ignore files matching these patterns (comma-separated). Example: *.fds, *.hhh"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					class="h-3 w-3 opacity-50"
					fill="none"
					viewBox="0 0 24 24"
					stroke="currentColor"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						stroke-width="2"
						d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
					/>
				</svg>
			</div>
		</label>
		<input
			id="exclude-patterns"
			type="text"
			class="input input-xs input-bordered w-full"
			placeholder="*.fds, *.hhh"
			bind:value={excludePatterns}
		/>
	</div>

	<div class="divider my-1"></div>

	<!-- Action Buttons -->
	<div class="flex gap-2">
		<button class="btn btn-xs btn-ghost flex-1" onclick={handleClose}> Cancel </button>
		<button class="btn btn-xs btn-primary flex-1" onclick={handleStart}> Start Compare </button>
	</div>
</div>

<style>
	.divider {
		height: 1px;
		background: hsl(var(--bc) / 0.1);
	}
</style>
