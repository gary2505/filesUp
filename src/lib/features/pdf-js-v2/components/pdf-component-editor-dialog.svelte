<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-component-editor-dialog.svelte
PURPOSE: Dialog to create or edit a component (grouped multi-shape preset).
CRITICAL:
  1) Min 2 children required — Save blocked otherwise.
  2) BoundingBox auto-computed from children union + 8 px padding.
  3) Child list: Add from registry, Remove, reorder via Up/Down.
  4) Each child: sourceObjectKey picker, W/H inputs, relativeX/Y inputs, appearance color.
  5) Live SVG preview of assembled component.
  6) Escape closes without saving.
====================================================================
-->
<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import PdfShapeSvgRenderer from './pdf-shape-svg-renderer.svelte';
	import type { PdfComponent, PdfPresetChild, PdfPresetAppearance } from '../presets/pdf-preset-types';
	import { validateComponent } from '../presets/pdf-preset-types';
	import { getRegistryByTool } from '../presets/pdf-shape-registry';
	import type { PdfRegistryObject } from '../presets/pdf-preset-types';

	interface Props {
		component: PdfComponent;
		activeTool: string;
		onsave: (c: PdfComponent) => void;
		oncancel: () => void;
	}

	let { component, activeTool, onsave, oncancel }: Props = $props();

	const PAD = 8;

	// Working copy
	let draft = $state<PdfComponent>(
		component.id ? structuredClone(component) : {
			...component,
			id: crypto.randomUUID(),
			name: 'New Component',
			children: [],
		}
	);

	let error = $state('');
	// 🕐 CHANGED: 2026-06-12 00:00 — support add-child entries for shape + text + arrow
	// 🔍 SEARCH: "pdf component editor add tool options" - merge registry options across shape/text/arrow
	// CRITICAL for next agent: keep keys unique; dropdown must offer text + arrow even when activeTool is shape.
	const addChildRegistry = $derived.by(() => {
		const merged = new Map<string, PdfRegistryObject>();
		const preferredTools = [activeTool, 'shape', 'text', 'arrow'];
		for (const tool of preferredTools) {
			for (const obj of getRegistryByTool(tool)) {
				if (!merged.has(obj.key)) merged.set(obj.key, obj);
			}
		}
		return Array.from(merged.values());
	});
	let selectedChildId = $state<string | null>(draft.children[0]?.childId ?? null);

	// 🕐 CHANGED: 2026-06-12 00:00 — draggable component editor dialog
	// 🔍 SEARCH: "pdf component editor drag" - floating dialog drag state + viewport clamp
	// CRITICAL for next agent: drag is header-only and clamped so dialog remains accessible.
	let dialogEl = $state<HTMLDivElement | null>(null);
	let popX = $state(0);
	let popY = $state(0);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;
	let didPosition = false;

	function clamp(n: number, lo: number, hi: number): number {
		return Math.max(lo, Math.min(hi, n));
	}

	function clampToViewport(x: number, y: number): { x: number; y: number } {
		const w = dialogEl?.getBoundingClientRect().width ?? 480;
		const h = dialogEl?.getBoundingClientRect().height ?? 640;
		return {
			x: clamp(x, 8, Math.max(8, window.innerWidth - w - 8)),
			y: clamp(y, 8, Math.max(8, window.innerHeight - h - 8)),
		};
	}

	function onHeaderPointerDown(e: PointerEvent): void {
		if (!dialogEl) return;
		dragging = true;
		const r = dialogEl.getBoundingClientRect();
		dragOffX = e.clientX - r.left;
		dragOffY = e.clientY - r.top;
		dialogEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function onWindowPointerMove(e: PointerEvent): void {
		if (!dragging) return;
		const next = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
		popX = next.x;
		popY = next.y;
		e.preventDefault();
	}

	function onWindowPointerUp(): void {
		dragging = false;
	}

	$effect(() => {
		if (!dialogEl || didPosition) return;
		didPosition = true;
		requestAnimationFrame(() => {
			const rect = dialogEl?.getBoundingClientRect();
			const w = rect?.width ?? 480;
			const h = rect?.height ?? 640;
			const centered = clampToViewport(Math.round((window.innerWidth - w) / 2), Math.round((window.innerHeight - h) / 2));
			popX = centered.x;
			popY = centered.y;
			dialogEl?.focus();
		});
	});

	// Auto-compute bounding box from children
	function recomputeBBox(): void {
		if (!draft.children.length) { draft.boundingBox = { width: 120, height: 80 }; return; }
		let maxX = 0, maxY = 0;
		for (const ch of draft.children) {
			maxX = Math.max(maxX, ch.relativeX + ch.width);
			maxY = Math.max(maxY, ch.relativeY + ch.height);
		}
		draft.boundingBox = { width: maxX + PAD, height: maxY + PAD };
	}

	function defaultAppearance(): PdfPresetAppearance {
		return { fillColor: '#FFFFFF', strokeColor: '#374151', strokeWidth: 1, strokeStyle: 'solid', opacity: 1, cornerRadius: 4, shadow: { enabled: false, color: '#00000055', offsetX: 2, offsetY: 2, blur: 4 } };
	}

	// ── Add child ────────────────────────────────────────────────────────────
	function addChild(key: string): void {
		const reg = addChildRegistry.find(r => r.key === key);
		if (!reg) return;
		const child: PdfPresetChild = {
			childId: crypto.randomUUID(),
			sourceObjectKey: key,
			relativeX: draft.children.length * 10,
			relativeY: 0,
			width: 80,
			height: 40,
			appearance: defaultAppearance(),
		};
		draft.children = [...draft.children, child];
		selectedChildId = child.childId;
		recomputeBBox();
	}

	// ── Remove child ─────────────────────────────────────────────────────────
	function removeChild(id: string): void {
		draft.children = draft.children.filter(c => c.childId !== id);
		if (selectedChildId === id) selectedChildId = draft.children[0]?.childId ?? null;
		recomputeBBox();
	}

	// ── Move up/down ─────────────────────────────────────────────────────────
	function moveChild(id: string, dir: -1 | 1): void {
		const i = draft.children.findIndex(c => c.childId === id);
		if (i < 0) return;
		const j = i + dir;
		if (j < 0 || j >= draft.children.length) return;
		const copy = [...draft.children];
		[copy[i], copy[j]] = [copy[j], copy[i]];
		draft.children = copy;
	}

	// ── Update selected child field ──────────────────────────────────────────
	function patchChild(id: string, patch: Partial<PdfPresetChild>): void {
		draft.children = draft.children.map(c => c.childId === id ? { ...c, ...patch } : c);
		recomputeBBox();
	}

	function patchChildAppearance(id: string, patch: Partial<PdfPresetAppearance>): void {
		draft.children = draft.children.map(c =>
			c.childId === id ? { ...c, appearance: { ...c.appearance, ...patch } } : c
		);
	}

	const selectedChild = $derived(draft.children.find(c => c.childId === selectedChildId) ?? null);

	// ── Preview item for SVG renderer ────────────────────────────────────────
	const previewComp = $derived<PdfComponent>({
		...draft,
		boundingBox: draft.boundingBox,
	});

	// ── Save ─────────────────────────────────────────────────────────────────
	function save(): void {
		error = '';
		if (draft.children.length < 2) { error = 'A component needs at least 2 children.'; return; }
		if (!draft.name.trim()) { error = 'Name is required.'; return; }
		recomputeBBox();
		if (!validateComponent(draft)) { error = 'Invalid component data.'; return; }
		onsave(structuredClone(draft));
	}

	function onKeydown(e: KeyboardEvent): void {
		if (e.key === 'Escape') { e.stopPropagation(); oncancel(); }
	}

	onMount(() => { document.addEventListener('keydown', onKeydown, true); });
	onDestroy(() => { document.removeEventListener('keydown', onKeydown, true); });
</script>

<svelte:window onpointermove={onWindowPointerMove} onpointerup={onWindowPointerUp} />

<!-- 🔍 SEARCH: "pdf-component-editor-dialog" - create/edit grouped component -->
<!-- Backdrop -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="fixed inset-0 z-[8000] bg-black/40"
	onmousedown={(e) => { if (e.target === e.currentTarget) oncancel(); }}
>
	<div
		bind:this={dialogEl}
		class="fixed bg-base-100 border border-base-300 rounded-lg shadow-2xl w-[480px] max-h-[90vh] overflow-y-auto flex flex-col"
		style="left:{popX}px; top:{popY}px;"
		role="dialog"
		aria-label="Component Editor"
		tabindex="-1"
	>

		<!-- Header -->
		<div class="px-4 py-3 border-b border-base-300/70 flex items-center justify-between shrink-0 cursor-grab active:cursor-grabbing select-none" onpointerdown={onHeaderPointerDown}>
			<h3 class="text-sm font-semibold">{component.id ? 'Edit Component' : 'Create Component'}</h3>
			<button type="button" class="btn btn-ghost btn-xs p-0 w-6 h-6 min-h-6 rounded-[4px]" onclick={oncancel} onpointerdown={(e) => e.stopPropagation()} aria-label="Close">
				<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
			</button>
		</div>

		<div class="px-4 py-3 space-y-3 flex-1">
			<!-- Name -->
			<div class="flex items-center gap-2">
				<label class="text-[11px] opacity-75 shrink-0" for="comp-name">Name</label>
				<input id="comp-name" type="text" class="input input-sm input-bordered flex-1 text-[12px]" value={draft.name} oninput={(e) => { draft.name = (e.target as HTMLInputElement).value; }} />
			</div>

			<!-- Two-column layout -->
			<div class="flex gap-3">
				<!-- Left: child list -->
				<div class="flex-1 space-y-1.5">
					<div class="text-[11px] font-semibold opacity-70">Children</div>

					{#each draft.children as child, i (child.childId)}
						<div
							class="flex items-center gap-1.5 p-1.5 rounded-[4px] border cursor-pointer transition-colors
								{selectedChildId === child.childId ? 'border-primary/50 bg-primary/8' : 'border-base-300/60 hover:bg-base-200/60'}"
							role="button"
							tabindex="0"
							onclick={() => { selectedChildId = child.childId; }}
							onkeydown={(e) => { if (e.key === 'Enter') selectedChildId = child.childId; }}
						>
							<span class="text-[10px] opacity-50 w-3">{i + 1}</span>
							<span class="text-[11px] flex-1 truncate">{child.sourceObjectKey.split('.').pop() ?? child.sourceObjectKey}</span>
							<button type="button" class="btn btn-ghost btn-xs p-0 w-4 h-4 min-h-4 opacity-40 hover:opacity-100" onclick={(e) => { e.stopPropagation(); moveChild(child.childId, -1); }} disabled={i === 0} aria-label="Move up">↑</button>
							<button type="button" class="btn btn-ghost btn-xs p-0 w-4 h-4 min-h-4 opacity-40 hover:opacity-100" onclick={(e) => { e.stopPropagation(); moveChild(child.childId, 1); }} disabled={i === draft.children.length - 1} aria-label="Move down">↓</button>
							<button type="button" class="btn btn-ghost btn-xs p-0 w-4 h-4 min-h-4 text-error/70 hover:text-error" onclick={(e) => { e.stopPropagation(); removeChild(child.childId); }} aria-label="Remove">×</button>
						</div>
					{/each}

					<!-- Add child dropdown -->
					<select class="select select-xs select-bordered w-full text-[11px] mt-1" onchange={(e) => { const v = (e.target as HTMLSelectElement).value; if (v) { addChild(v); (e.target as HTMLSelectElement).value = ''; } }}>
						<option value="">+ Add item…</option>
						{#each addChildRegistry as obj (obj.id + ':' + obj.key)}
							<option value={obj.key}>{obj.label} ({obj.tool})</option>
						{/each}
					</select>
				</div>

				<!-- Right: selected child properties -->
				<div class="w-[180px] space-y-1.5">
					<div class="text-[11px] font-semibold opacity-70">Properties</div>
					{#if selectedChild}
						<div class="space-y-1">
							<div class="grid grid-cols-2 gap-1">
								<div>
									<label class="text-[10px] opacity-50" for="ch-x">X</label>
									<input id="ch-x" type="number" min="0" class="input input-xs input-bordered w-full" value={selectedChild.relativeX} oninput={(e) => { patchChild(selectedChild.childId, { relativeX: Number((e.target as HTMLInputElement).value) }); }} />
								</div>
								<div>
									<label class="text-[10px] opacity-50" for="ch-y">Y</label>
									<input id="ch-y" type="number" min="0" class="input input-xs input-bordered w-full" value={selectedChild.relativeY} oninput={(e) => { patchChild(selectedChild.childId, { relativeY: Number((e.target as HTMLInputElement).value) }); }} />
								</div>
								<div>
									<label class="text-[10px] opacity-50" for="ch-w">W</label>
									<input id="ch-w" type="number" min="1" class="input input-xs input-bordered w-full" value={selectedChild.width} oninput={(e) => { patchChild(selectedChild.childId, { width: Math.max(1, Number((e.target as HTMLInputElement).value)) }); }} />
								</div>
								<div>
									<label class="text-[10px] opacity-50" for="ch-h">H</label>
									<input id="ch-h" type="number" min="1" class="input input-xs input-bordered w-full" value={selectedChild.height} oninput={(e) => { patchChild(selectedChild.childId, { height: Math.max(1, Number((e.target as HTMLInputElement).value)) }); }} />
								</div>
							</div>
							<!-- Fill/stroke -->
							<div class="flex items-center gap-1.5 mt-1">
								<span class="text-[10px] opacity-50 w-10">Fill</span>
								<input type="color" class="w-8 h-6 rounded cursor-pointer border border-base-300" value={selectedChild.appearance.fillColor === 'none' || selectedChild.appearance.fillColor === 'transparent' ? '#ffffff' : selectedChild.appearance.fillColor} oninput={(e) => { patchChildAppearance(selectedChild.childId, { fillColor: (e.target as HTMLInputElement).value }); }} />
							</div>
							<div class="flex items-center gap-1.5">
								<span class="text-[10px] opacity-50 w-10">Stroke</span>
								<input type="color" class="w-8 h-6 rounded cursor-pointer border border-base-300" value={selectedChild.appearance.strokeColor === 'none' ? '#000000' : selectedChild.appearance.strokeColor} oninput={(e) => { patchChildAppearance(selectedChild.childId, { strokeColor: (e.target as HTMLInputElement).value }); }} />
							</div>
							<div class="flex items-center gap-1.5">
								<span class="text-[10px] opacity-50 w-10">Width</span>
								<input type="number" min="0" max="20" class="input input-xs input-bordered w-14" value={selectedChild.appearance.strokeWidth} oninput={(e) => { patchChildAppearance(selectedChild.childId, { strokeWidth: Number((e.target as HTMLInputElement).value) }); }} />
							</div>
						</div>
					{:else}
						<p class="text-[11px] opacity-40 italic">Select a child</p>
					{/if}
				</div>
			</div>

			<!-- Preview -->
			<div class="border-t border-base-300/60 pt-2">
				<div class="text-[11px] font-semibold opacity-70 mb-1">Preview</div>
				<div class="flex justify-center bg-base-200/40 rounded p-2">
					<PdfShapeSvgRenderer item={previewComp} size={80} />
				</div>
				<p class="text-[10px] opacity-40 text-center mt-1">BBox: {draft.boundingBox.width}×{draft.boundingBox.height}</p>
			</div>

			{#if error}
				<p class="text-[11px] text-error">{error}</p>
			{/if}
		</div>

		<!-- Footer -->
		<div class="px-4 py-3 border-t border-base-300/70 flex justify-end gap-2 shrink-0">
			<button type="button" class="btn btn-sm btn-ghost" onclick={oncancel}>Cancel</button>
			<button type="button" class="btn btn-sm btn-primary" onclick={save}>Save</button>
		</div>
	</div>
</div>
