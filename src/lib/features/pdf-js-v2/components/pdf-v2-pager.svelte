<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-pager.svelte
USED BY: pdf-v2-workspace.svelte (as a snippet passed into dock zones)
PURPOSE: Draggable pager widget — prev / page-input / next. Dockable anywhere.
CRITICAL: draggable=true wrapper; input must set draggable=false to avoid stealing drag.
-->
<script lang="ts">
	import { llog } from '$lib/system/logging/llog';

	interface Props {
		currentPage: number;
		numPages: number;
		onPagePrev: () => void;
		onPageNext: () => void;
		onPageInput: (page: number) => void;
		onDragStart?: (x: number, y: number) => void;
		onDragEnd?: () => void;
	}

	let { currentPage, numPages, onPagePrev, onPageNext, onPageInput, onDragStart, onDragEnd }: Props =
		$props();

	let pageInputVal = $state('');
	let pageInputFocus = $state(false);

	$effect(() => {
		if (!pageInputFocus) pageInputVal = String(currentPage);
	});

	function handlePageSubmit() {
		const n = parseInt(pageInputVal, 10);
		if (Number.isFinite(n) && n >= 1 && n <= numPages) {
			onPageInput(n);
		} else {
			pageInputVal = String(currentPage);
		}
		pageInputFocus = false;
	}
</script>

<!-- 🔍 SEARCH: "pdf-v2 pager widget" - draggable pager; drag handle on outer div -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="flex items-center gap-0.5 text-xs select-none"
>
	<!-- CRITICAL: grip is sole drag initiator — HTML5 draggable unreliable with buttons inside -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<span
		class="opacity-30 hover:opacity-60 cursor-grab active:cursor-grabbing px-0.5 flex items-center"
		title="Drag to reposition"
		onmousedown={(e) => { e.preventDefault(); llog('V2P','DG','grip','mousedown fired'); onDragStart?.(e.clientX, e.clientY); }}
	>
		<svg class="w-3 h-3" viewBox="0 0 12 12" fill="currentColor">
			<circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" />
			<circle cx="4" cy="6" r="1" /><circle cx="8" cy="6" r="1" />
			<circle cx="4" cy="9" r="1" /><circle cx="8" cy="9" r="1" />
		</svg>
	</span>
	<button
		class="btn btn-xs btn-ghost rounded px-1.5 disabled:opacity-30"
		onclick={onPagePrev}
		disabled={currentPage <= 1}
		title="Previous page (←)"
		aria-label="Previous page"
	>
		<svg class="w-3.5 h-3.5" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2">
			<polyline points="9,2 4,7 9,12" />
		</svg>
	</button>

	<input
		class="input input-xs w-12 text-center tabular-nums px-1 bg-base-100 border border-base-300 rounded"
		style="cursor:text"
		type="text"
		inputmode="numeric"
		pattern="[0-9]*"
		value={pageInputFocus ? pageInputVal : currentPage}
		onfocus={() => { pageInputFocus = true; pageInputVal = String(currentPage); }}
		oninput={(e) => (pageInputVal = (e.target as HTMLInputElement).value)}
		onblur={handlePageSubmit}
		onkeydown={(e) => {
			if (e.key === 'Enter') handlePageSubmit();
			if (e.key === 'Escape') { pageInputFocus = false; pageInputVal = String(currentPage); }
		}}
		onpointerdown={(e) => e.stopPropagation()}
		aria-label="Current page"
	/>

	<span class="opacity-50 px-1 tabular-nums">/ {numPages}</span>

	<button
		class="btn btn-xs btn-ghost rounded px-1.5 disabled:opacity-30"
		onclick={onPageNext}
		disabled={currentPage >= numPages}
		title="Next page (→)"
		aria-label="Next page"
	>
		<svg class="w-3.5 h-3.5" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2">
			<polyline points="5,2 10,7 5,12" />
		</svg>
	</button>
</div>
