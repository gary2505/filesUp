<!--
FILE: src/lib/features/pdf-js-v2/components/pdf-v2-zoom.svelte
USED BY: pdf-v2-workspace.svelte (as a snippet passed into dock zones)
PURPOSE: Dockable zoom widget — grip + (−) / % / (+). Firefox-style zoom dropdown.
CRITICAL: grip onmousedown triggers drag; buttons must not interfere.
-->
<script lang="ts">
	import { llog } from '$lib/system/logging/llog';

	type ZoomSpecial = 'auto' | 'page-fit' | 'page-width';
	type ZoomSetValue = number | ZoomSpecial;

	interface Props {
		zoom: number;
		onZoomIn: () => void;
		onZoomOut: () => void;
		onZoomSet: (z: ZoomSetValue) => void;
		onDragStart?: (x: number, y: number) => void;
	}

	let { zoom, onZoomIn, onZoomOut, onZoomSet, onDragStart }: Props = $props();

	// 🔍 SEARCH: "pdf-v2 zoom presets" - Firefox-style preset list with special modes
	type PresetItem =
		| { kind: 'special'; value: ZoomSpecial; label: string }
		| { kind: 'percent'; value: number; label: string }
		| { kind: 'separator' };

	const ZOOM_PRESETS: PresetItem[] = [
		{ kind: 'special', value: 'auto',       label: 'Auto Zoom'   },
		{ kind: 'special', value: 'page-width', label: 'Page Width'  },
		{ kind: 'special', value: 'page-fit',   label: 'Page Fit'    },
		{ kind: 'special', value: 'auto',       label: 'Actual Size' }, // resolved to 1.0 in workspace
		{ kind: 'separator' },
		{ kind: 'percent', value: 0.25, label: '25%'  },
		{ kind: 'percent', value: 0.50, label: '50%'  },
		{ kind: 'percent', value: 0.75, label: '75%'  },
		{ kind: 'percent', value: 1.00, label: '100%' },
		{ kind: 'percent', value: 1.25, label: '125%' },
		{ kind: 'percent', value: 1.50, label: '150%' },
		{ kind: 'percent', value: 2.00, label: '200%' },
		{ kind: 'percent', value: 3.00, label: '300%' },
		{ kind: 'percent', value: 4.00, label: '400%' },
		{ kind: 'percent', value: 5.00, label: '500%' },
	];

	let showZoomMenu = $state(false);

	function pct(z: number) {
		return Math.round(z * 100) + '%';
	}

	function selectPreset(item: PresetItem) {
		if (item.kind === 'separator') return;
		if (item.kind === 'percent') {
			onZoomSet(item.value);
		} else {
			// 'Actual Size' is a special label mapped to 1.0
			if (item.label === 'Actual Size') {
				onZoomSet(1.0);
			} else {
				onZoomSet(item.value);
			}
		}
		showZoomMenu = false;
	}
</script>

<!-- 🔍 SEARCH: "pdf-v2 zoom widget" - dockable zoom widget; grip is the drag initiator -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex items-center gap-0 text-xs select-none">
	<!-- CRITICAL: grip is sole drag initiator — same pattern as pager -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<span
		class="opacity-30 hover:opacity-60 cursor-grab active:cursor-grabbing px-0.5 flex items-center"
		title="Drag zoom to reposition"
		onmousedown={(e) => { e.preventDefault(); llog('V2Z','DG','grip','mousedown fired'); onDragStart?.(e.clientX, e.clientY); }}
	>
		<svg class="w-3 h-3" viewBox="0 0 12 12" fill="currentColor">
			<circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" />
			<circle cx="4" cy="6" r="1" /><circle cx="8" cy="6" r="1" />
			<circle cx="4" cy="9" r="1" /><circle cx="8" cy="9" r="1" />
		</svg>
	</span>

	<!-- Zoom buttons -->
	<div class="flex items-stretch rounded border border-transparent hover:border-base-content/20 transition-colors relative">
		<button
			class="btn btn-xs btn-ghost rounded-l px-2 border-r border-base-content/20 disabled:opacity-30"
			onclick={onZoomOut}
			disabled={zoom <= 0.25}
			title="Zoom out (−)"
			aria-label="Zoom out"
		>
			<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2">
				<line x1="3" y1="8" x2="13" y2="8" />
			</svg>
		</button>

		<button
			class="btn btn-xs btn-ghost rounded-none px-3 min-w-[64px] tabular-nums"
			onclick={() => (showZoomMenu = !showZoomMenu)}
			title="Zoom presets"
		>
			{pct(zoom)}
			<svg class="w-2.5 h-2.5 ml-1 opacity-50" viewBox="0 0 10 6" fill="none" stroke="currentColor" stroke-width="1.8">
				<polyline points="1,1 5,5 9,1" />
			</svg>
		</button>

		<button
			class="btn btn-xs btn-ghost rounded-r px-2 border-l border-base-content/20 disabled:opacity-30"
			onclick={onZoomIn}
			disabled={zoom >= 5.0}
			title="Zoom in (+)"
			aria-label="Zoom in"
		>
			<svg class="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2">
				<line x1="3" y1="8" x2="13" y2="8" />
				<line x1="8" y1="3" x2="8" y2="13" />
			</svg>
		</button>

		{#if showZoomMenu}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="absolute top-full left-0 mt-1 z-50 bg-base-100 border border-base-300 rounded-md shadow-lg min-w-[130px] py-1"
				onpointerdown={(e) => e.stopPropagation()}
			>
				{#each ZOOM_PRESETS as item, i (i)}
					{#if item.kind === 'separator'}
						<div class="my-1 border-t border-base-content/10"></div>
					{:else if item.kind === 'special'}
						<button
							class="w-full text-left px-3 py-1 hover:bg-base-200 text-xs"
							onclick={() => selectPreset(item)}
						>
							{item.label}
						</button>
					{:else}
						<button
							class="w-full text-left px-3 py-1 hover:bg-base-200 text-xs tabular-nums
								{Math.abs(zoom - item.value) < 0.005 ? 'font-semibold text-primary' : ''}"
							onclick={() => selectPreset(item)}
						>
							{item.label}
						</button>
					{/if}
				{/each}
			</div>
		{/if}
	</div>
</div>

<svelte:window onpointerdown={() => { if (showZoomMenu) showZoomMenu = false; }} />
