<script lang="ts">
		import type { NameKind } from '$lib/shared/namePolicy';
	import { validateName } from '$lib/services/file-ops.service';
	import type { NameValidationResult } from '$lib/shared/namePolicy';
	import { untrack } from 'svelte';

	let { initialName = 'Newfile.txt', kind = 'file', oncommit, oncancel }: {
		initialName?: string; kind?: NameKind;
		oncommit?: (detail: { newName: string }) => void;
		oncancel?: () => void;
	} = $props();

	let value = $state(untrack(() => initialName));
	let validation = $derived(validateName(value, kind));

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			attemptCommit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			oncancel?.();
		}
	}

	function attemptCommit() {
		if (!validation.ok) {
			const msg =
				validation.issues.find((i) => i.severity === 'error')?.message ??
				'This name is not allowed on this system.';
			window.alert(msg); // Replace with DaisyUI modal if you want
			return;
		}
		oncommit?.({ newName: validation.normalized });
	}
</script>

<div class="flex items-center gap-2">
	<!-- svelte-ignore a11y_autofocus -->
	<input
		class="input input-sm w-full transition-all duration-150 ease-out focus:scale-[1.02] focus:ring focus:ring-primary/30"
		bind:value
		onkeydown={handleKeydown}
		autofocus
	/>

	<!-- You can hide buttons if you want pure keyboard UX -->
	<button class="btn btn-xs btn-ghost" type="button" onclick={attemptCommit}> OK </button>
	<button class="btn btn-xs btn-ghost" type="button" onclick={() => oncancel?.()}>
		Cancel
	</button>
</div>
