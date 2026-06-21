<!--
FILE: src/lib/P3/Preview/drawing/drawing-3d-view-control.svelte
USED BY: src/lib/P3/Preview/drawing/drawing-canvas.svelte
PURPOSE: Compact 3D camera popover with spatial view presets + utility actions.
TRIGGER: Rendered while draw overlay is active in 3D viewing mode.
EVENT FLOW: button click → controller camera/gizmo methods → 3D camera state updates.
FUNCTIONS: set3DViewPreset, toggle3DProjection, reset camera, gizmo nudges/rotations
CRITICAL:
- Keep [data-3d-ui] on root so canvas navigation guard ignores UI interactions.
- Utility controls (Iso/Reset + projection toggle) stay visually separate from direction cluster.
- Spatial order must remain human-oriented with Front as center anchor.
====================================================================
-->
<script lang="ts">
	import type { DrawingController } from './drawing-controller.svelte';

	interface Props {
		controller: DrawingController;
	}

	let { controller }: Props = $props();

	const selected3DBodyCount = $derived(controller.workspaceSelection3D.bodyIds.length);
	type CameraPresetButton = Parameters<DrawingController['set3DCameraPreset']>[0];

	// 🔍 SEARCH: "camera preset bridge type" | "front center layout"
	// CRITICAL for next agent:
	// 1) Keep requested UI layout presets (left/back/bottom included) available in this component.
	// 2) Bridge through controller param type to avoid transient type narrowing issues in Svelte diagnostics.
	// 3) do-not-break rule: do not remap these labels to different camera views.
	function set3DViewPreset(preset: CameraPresetButton): void {
		controller.set3DCameraPreset(preset);
	}

	function isPresetActive(preset: CameraPresetButton): boolean {
		return controller.workspaceCamera3D.preset === preset;
	}

	function toggle3DProjection(): void {
		controller.set3DCameraProjection(
			controller.workspaceCamera3D.projection === 'perspective' ? 'isometric' : 'perspective'
		);
	}

	function nudge3DGizmo(axis: 'x' | 'y' | 'z', delta: number): void {
		controller.nudge3DBodySelection(axis, delta);
	}

	function rotate3DGizmo(axis: 'x' | 'y' | 'z', delta: number): void {
		controller.rotate3DBodySelection(axis, delta);
	}
</script>

<div
	data-3d-ui
	class="absolute right-2 top-2 z-[68] inline-flex w-max flex-col items-start rounded-lg border border-base-300/70 bg-base-100/92 p-2 shadow-lg backdrop-blur"
	role="group"
	aria-label="3D camera controls"
	onpointerdown={(e) => e.stopPropagation()}
	onpointermove={(e) => e.stopPropagation()}
	onpointerup={(e) => e.stopPropagation()}
	onpointercancel={(e) => e.stopPropagation()}
	onwheel={(e) => e.stopPropagation()}
>
	<div class="mb-1 text-[10px] font-semibold uppercase tracking-wide opacity-70">3D View</div>

	<!-- 🔍 SEARCH: "3d view spatial order" | "front center layout" -->
	<!-- CRITICAL for next agent:
	1) Keep Front centered as anchor for beginner spatial recognition.
	2) Keep Top/Bottom vertical opposites and Left/Right horizontal opposites.
	3) do-not-break rule: Iso + Reset are utility controls, not directional anchors. -->
	<div class="mb-1.5 flex w-full items-center justify-between gap-1.5">
		<div
			class="grid h-6 w-6 place-items-center rounded border border-base-300/70 bg-base-200/60"
			title="View helper"
			aria-label="View helper cube"
		>
			<div class="h-3 w-3 rounded-[2px] border border-base-content/45 bg-base-100/80"></div>
		</div>
		<button
			class="btn btn-ghost btn-xs h-6 min-h-6 px-1.5 text-[10px]"
			onclick={toggle3DProjection}
			title="Toggle projection"
		>
			{controller.workspaceCamera3D.projection === 'perspective' ? 'Ortho' : 'Persp'}
		</button>
	</div>

	<!-- 🔍 SEARCH: "3d icon cluster compact" | "popover size hug content" -->
	<!-- CRITICAL for next agent:
	1) Keep directional grid as inline/w-max so panel width is driven by icon cluster, not stretched columns.
	2) Keep compact button sizing (6x6) + tight gaps for dense layout.
	3) do-not-break rule: preserve button order and preset mapping exactly. -->
	<div class="inline-grid w-max grid-cols-3 gap-0.5">
		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" class:btn-primary={isPresetActive('iso')} onclick={() => set3DViewPreset('iso')} title="Iso">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M12 3 20 7.5 12 12 4 7.5 12 3Z" />
				<path d="M4 7.5V16.5L12 21V12" />
				<path d="M20 7.5V16.5L12 21" />
			</svg>
		</button>
		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" class:btn-primary={isPresetActive('top')} onclick={() => set3DViewPreset('top')} title="Top">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M12 5V19" />
				<path d="M6 11L12 5L18 11" />
			</svg>
		</button>
		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" onclick={() => controller.reset3DCamera()} title="Reset">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M20 11a8 8 0 1 0 2.3 5.7" />
				<path d="M20 4V11H13" />
			</svg>
		</button>

		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" class:btn-primary={isPresetActive('left')} onclick={() => set3DViewPreset('left')} title="Left">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M19 12H5" />
				<path d="M11 6L5 12L11 18" />
			</svg>
		</button>
		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" class:btn-primary={isPresetActive('front')} onclick={() => set3DViewPreset('front')} title="Front">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<rect x="5" y="5" width="14" height="14" rx="2" />
				<circle cx="12" cy="12" r="2.5" />
			</svg>
		</button>
		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" class:btn-primary={isPresetActive('right')} onclick={() => set3DViewPreset('right')} title="Right">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M5 12H19" />
				<path d="M13 6L19 12L13 18" />
			</svg>
		</button>

		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" class:btn-primary={isPresetActive('back')} onclick={() => set3DViewPreset('back')} title="Back">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M6 12H18" />
				<path d="M12 7L17 12L12 17" />
				<path d="M12 7L7 12L12 17" />
			</svg>
		</button>
		<button class="btn btn-xs h-6 w-6 min-h-6 min-w-6 p-0" class:btn-primary={isPresetActive('bottom')} onclick={() => set3DViewPreset('bottom')} title="Bottom">
			<svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M12 5V19" />
				<path d="M6 13L12 19L18 13" />
			</svg>
		</button>
		<div></div>
	</div>

	{#if selected3DBodyCount > 0}
		<div class="mt-2 border-t border-base-300/60 pt-2">
			<div class="mb-1 text-[10px] font-semibold uppercase tracking-wide opacity-70">Gizmo ({selected3DBodyCount})</div>
			<div class="grid grid-cols-3 gap-1">
				<button class="btn btn-xs" onclick={() => nudge3DGizmo('x', -10)} title="Move -X">X-</button>
				<button class="btn btn-xs" onclick={() => nudge3DGizmo('y', -10)} title="Move -Y">Y-</button>
				<button class="btn btn-xs" onclick={() => nudge3DGizmo('z', -10)} title="Move -Z">Z-</button>
				<button class="btn btn-xs" onclick={() => nudge3DGizmo('x', 10)} title="Move +X">X+</button>
				<button class="btn btn-xs" onclick={() => nudge3DGizmo('y', 10)} title="Move +Y">Y+</button>
				<button class="btn btn-xs" onclick={() => nudge3DGizmo('z', 10)} title="Move +Z">Z+</button>
			</div>
			<div class="mt-1 grid grid-cols-3 gap-1">
				<button class="btn btn-xs" onclick={() => rotate3DGizmo('x', -15)} title="Rotate -X">Rx-</button>
				<button class="btn btn-xs" onclick={() => rotate3DGizmo('y', -15)} title="Rotate -Y">Ry-</button>
				<button class="btn btn-xs" onclick={() => rotate3DGizmo('z', -15)} title="Rotate -Z">Rz-</button>
				<button class="btn btn-xs" onclick={() => rotate3DGizmo('x', 15)} title="Rotate +X">Rx+</button>
				<button class="btn btn-xs" onclick={() => rotate3DGizmo('y', 15)} title="Rotate +Y">Ry+</button>
				<button class="btn btn-xs" onclick={() => rotate3DGizmo('z', 15)} title="Rotate +Z">Rz+</button>
			</div>
			<div class="mt-1 flex justify-end">
				<button class="btn btn-xs" onclick={() => controller.reset3DBodySelectionTransform()} title="Reset selected body transforms">Reset Gizmo</button>
			</div>
		</div>
	{/if}

	<div class="mt-1 max-w-[104px] text-[9px] leading-tight opacity-65">Drag orbit · Shift pan · Wheel zoom · Double-click focus</div>
</div>
