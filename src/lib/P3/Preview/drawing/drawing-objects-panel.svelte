<!--
FILE: src/lib/P3/Preview/drawing/drawing-objects-panel.svelte
USED BY: P3-preview.svelte
PURPOSE: Objects/Layers panel — progressive disclosure: shows flat object list by default,
         reveals full layer tree only when user adds a second layer.
TRIGGER: Rendered while draw mode is active.
EVENT FLOW: click item → select | eye/lock → toggle | + Add Layer → switch to layer mode.
CRITICAL:
- "Objects first, Layers only when needed" — default single-layer shows simple list.
- Multi-layer reveals layer headers with expand/collapse, visibility, lock, reorder.
- Lock submenu (triangle icon) with multiple lock modes.
- "More" context menu: Rename / Duplicate / Merge Down / Delete / Flatten All.
====================================================================
-->
<script lang="ts">
	import type { DrawingController } from './drawing-controller.svelte';
	import type { DocumentLayer, LockMode } from './document-model';
	import type { DrawingItem } from './drawing-model';

	interface Props {
		controller: DrawingController;
		anchorEl?: HTMLImageElement | null;
		initialX?: number;
		initialY?: number;
		onOpenStyleTab?: (() => void) | null;
		onPositionChange?: ((pos: { x: number; y: number; w: number; h: number }) => void) | null;
	}

	let { controller, anchorEl = null, initialX = 0, initialY = 0, onOpenStyleTab = null, onPositionChange = null }: Props = $props();

	// ── Panel position ───────────────────────────────────────────────
	let panelEl: HTMLDivElement | null = $state(null);
	let panelX = $state(0);
	let panelY = $state(12);
	let positionedFromAnchor = $state(false);
	let dragging = $state(false);
	let dragOffX = 0;
	let dragOffY = 0;
	let collapsed = $state(false);

	// ── Inline layer rename ──────────────────────────────────────────
	let renamingLayerId = $state<string | null>(null);
	let renameValue = $state('');

	// ── Lock submenu state ───────────────────────────────────────────
	let lockMenuLayerId = $state<string | null>(null);	let lmX = $state(0);
	let lmY = $state(0);
	let lmDragging = $state(false);
	let lmDragOffX = 0;
	let lmDragOffY = 0;
	// ── More menu state ──────────────────────────────────────────────
	let moreMenuLayerId = $state<string | null>(null);
	let moreMenuX = $state(0);
	let moreMenuY = $state(0);
	let moreMenuDragging = $state(false);
	let moreDragOffX = 0;
	let moreDragOffY = 0;

	// ── Base Image pseudo-layer state ────────────────────────────────
	let baseImageVisible = $state(true);
	let baseImageLocked = $state<LockMode>(false);
	let baseImageExpanded = $state(false);
	let lockMenuBaseImage = $state(false);

	// ── Container offset (backdrop-filter breaks position:fixed) ───
	let lmContainerEl: HTMLElement | null = null;

	function getLmContainerOffset(): { x: number; y: number } {
		if (!lmContainerEl) lmContainerEl = document.querySelector('.draw-objects-panel');
		if (lmContainerEl) {
			const r = lmContainerEl.getBoundingClientRect();
			return { x: r.left, y: r.top };
		}
		return { x: 0, y: 0 };
	}

	function positionLmNear(e: MouseEvent | PointerEvent): void {
		const btn = ((e.currentTarget ?? e.target) as HTMLElement).closest('.relative.grid') as HTMLElement | null;
		if (!btn) return;
		const rect = btn.getBoundingClientRect();
		const off = getLmContainerOffset();
		lmX = Math.max(4, Math.min(rect.left - 180, window.innerWidth - 200)) - off.x;
		lmY = Math.max(4, Math.min(rect.top, window.innerHeight - 250)) - off.y;
	}

	function lmGripDown(e: PointerEvent): void {
		lmDragging = true;
		lmDragOffX = e.clientX - lmX;
		lmDragOffY = e.clientY - lmY;
		(e.currentTarget as HTMLElement).closest('.lm-popup')?.setPointerCapture?.(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function lmPointerMove(e: PointerEvent): void {
		if (!lmDragging) return;
		lmX = e.clientX - lmDragOffX;
		lmY = e.clientY - lmDragOffY;
		e.preventDefault();
	}

	function lmPointerUp(): void {
		lmDragging = false;
	}

	/** Svelte action: focus element on mount (avoids autofocus a11y warning). */
	function focusOnMount(node: HTMLElement): void {
		node.focus();
	}

	function clamp(n: number, lo: number, hi: number): number {
		return Math.max(lo, Math.min(hi, n));
	}

	function clampToViewport(x: number, y: number): { x: number; y: number } {
		const rect = panelEl?.getBoundingClientRect();
		const w = rect?.width ?? 200;
		const h = rect?.height ?? 200;
		const margin = 4;
		return {
			x: clamp(x, margin, window.innerWidth - w - margin),
			y: clamp(y, margin, window.innerHeight - h - margin)
		};
	}

	function emitPanelPosition(): void {
		if (!onPositionChange || !panelEl) return;
		const r = panelEl.getBoundingClientRect();
		onPositionChange({ x: r.left, y: r.top, w: r.width, h: r.height });
	}

	function placeNearImageRight(): void {
		if (!anchorEl || positionedFromAnchor) return;
		if (initialX > 0 && initialY > 0) {
			const next = clampToViewport(initialX, initialY);
			panelX = next.x;
			panelY = next.y;
			positionedFromAnchor = true;
			queueMicrotask(() => emitPanelPosition());
			return;
		}
		const r = anchorEl.getBoundingClientRect();
		if (r.width <= 0 || r.height <= 0) return;
		const targetX = r.right - 208;
		const targetY = r.top + 28;
		const next = clampToViewport(targetX, targetY);
		panelX = next.x;
		panelY = next.y;
		positionedFromAnchor = true;
		queueMicrotask(() => emitPanelPosition());
	}

	function onGripPointerDown(e: PointerEvent): void {
		if (!panelEl) return;
		dragging = true;
		const rect = panelEl.getBoundingClientRect();
		dragOffX = e.clientX - rect.left;
		dragOffY = e.clientY - rect.top;
		panelEl.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
		positionedFromAnchor = true;
	}

	function onPanelPointerMove(e: PointerEvent): void {
		if (!dragging) return;
		const next = clampToViewport(e.clientX - dragOffX, e.clientY - dragOffY);
		panelX = next.x;
		panelY = next.y;
		emitPanelPosition();
		e.preventDefault();
		e.stopPropagation();
	}

	function onPanelPointerUp(e: PointerEvent): void {
		if (!dragging) return;
		dragging = false;
		emitPanelPosition();
		e.preventDefault();
		e.stopPropagation();
	}

	$effect(() => {
		if (!anchorEl) return;
		placeNearImageRight();
	});

	$effect(() => {
		if (initialX <= 0 || initialY <= 0) return;
		const next = clampToViewport(initialX, initialY);
		const moved = panelX !== next.x || panelY !== next.y;
		if (moved) {
			panelX = next.x;
			panelY = next.y;
		}
		if (!positionedFromAnchor) positionedFromAnchor = true;
		if (moved) queueMicrotask(() => emitPanelPosition());
	});

	$effect(() => {
		if (!panelEl) return;
		emitPanelPosition();
	});

	// Auto-expand single layer so items show by default (once)
	let autoExpandedLayerId = '';
	$effect(() => {
		if (controller.layers.length === 1) {
			const id = controller.layers[0].id;
			if (id !== autoExpandedLayerId) {
				autoExpandedLayerId = id;
				expandedLayers = new Set([...expandedLayers, id]);
			}
		}
	});

	$effect(() => {
		if (controller.selectedItemIds.length === 0) return;
		const next = new Set(expandedLayers);
		let changed = false;
		for (const itemId of controller.selectedItemIds) {
			const layer = controller.getLayerForItem(itemId);
			if (layer && !next.has(layer.id)) {
				next.add(layer.id);
				changed = true;
			}
		}
		if (changed) expandedLayers = next;
	});

	// ── Escape + outside-click closes submenus ───────────────
	$effect(() => {
		const anyOpen = !!(moreMenuLayerId || lockMenuLayerId || lockMenuBaseImage || ctxMenuItemId);
		if (!anyOpen) return;
		function onKeyDown(e: KeyboardEvent): void {
			if (e.key === 'Escape') closeAllMenus();
		}
		function onPointerDown(e: PointerEvent): void {
			const t = e.target as HTMLElement;
			if (t.closest('.lm-popup') || t.closest('.more-menu-popup') || t.closest('.more-menu-toggle') || t.closest('.item-ctx-menu')) return;
			closeAllMenus();
		}
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('pointerdown', onPointerDown, true);
		return () => {
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('pointerdown', onPointerDown, true);
		};
	});

	// ── Layer mode: auto-switch when >1 layer ────────────────────────
	let isMultiLayer = $derived(controller.layers.length > 1);

	// ── Layer drag-to-reorder ────────────────────────────────────────
	let layerDragId = $state<string | null>(null);
	let layerDragOverId = $state<string | null>(null);
	let layerDragOverPos = $state<'above' | 'below'>('below');

	function onLayerGripDown(e: PointerEvent, layerId: string): void {
		e.stopPropagation();
		e.preventDefault();
		layerDragId = layerId;
		layerDragOverId = null;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function onLayerDragMove(e: PointerEvent): void {
		if (!layerDragId) return;
		// Pointer is captured on the grip span; use elementFromPoint to find the hovered row
		const el = document.elementFromPoint(e.clientX, e.clientY);
		const rowEl = el?.closest('[data-layer-id]') as HTMLElement | null;
		if (!rowEl) { layerDragOverId = null; return; }
		const hoveredLayerId = rowEl.dataset.layerId!;
		if (hoveredLayerId === layerDragId) { layerDragOverId = null; return; }
		const rect = rowEl.getBoundingClientRect();
		layerDragOverId = hoveredLayerId;
		layerDragOverPos = e.clientY < rect.top + rect.height / 2 ? 'above' : 'below';
	}

	function onLayerDragUp(e: PointerEvent): void {
		if (!layerDragId || !layerDragOverId || layerDragId === layerDragOverId) {
			layerDragId = null;
			layerDragOverId = null;
			return;
		}
		// sortedLayers is highest order first; convert to newOrder index in sorted array
		const fromSortedIdx = sortedLayers.findIndex(l => l.id === layerDragId);
		let toSortedIdx = sortedLayers.findIndex(l => l.id === layerDragOverId);
		if (layerDragOverPos === 'below') toSortedIdx++;
		if (fromSortedIdx < toSortedIdx) toSortedIdx--;
		// sortedLayers is descending order, so newOrder = (layers.length - 1 - toSortedIdx)
		const newOrder = controller.layers.length - 1 - toSortedIdx;
		controller.reorderLayer(layerDragId, newOrder);
		layerDragId = null;
		layerDragOverId = null;
	}

	// Track which layers are expanded in the tree view
	let expandedLayers = $state<Set<string>>(new Set());

	function toggleLayerExpand(id: string): void {
		const next = new Set(expandedLayers);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		expandedLayers = next;
	}

	// ── Sorted layers (top = highest order) ──────────────────────────
	let sortedLayers = $derived(
		[...controller.layers].sort((a, b) => b.order - a.order)
	);

	// ── Item type icons ──────────────────────────────────────────────
	function itemIcon(type: string): string {
		switch (type) {
			case 'line':    return '╱';
			case 'arrow':   return '→';
			case 'rect':    return '▭';
			case 'ellipse': return '◯';
			case 'text':    return 'T';
			case 'stroke':  return '〰';
			case 'pen':     return '✎';
			case 'polygon': return '⬡';
			case 'arc':     return '⌒';
			case 'pie':     return '◔';
			case 'ruler':   return '📏';
			case 'measure': return '📐';
			case 'blur':    return '▦';
			case 'bezier':  return '∿';
			case 'mask':    return '◩';
			case 'heal-region': return '⊕';
			case 'clone':   return '⎘';
			case 'gradient': return '▧';
			case 'group':   return '⊞';
			case 'smudge-stroke': return '☁';
			default:        return '•';
		}
	}

	function itemLabel(item: DrawingItem, idx: number): string {
		const base = item.type.charAt(0).toUpperCase() + item.type.slice(1).replace(/-/g, ' ');
		return `${base} ${idx + 1}`;
	}

	function toPickerHex(color: string): string {
		const c = (color ?? '').trim();
		if (/^#[0-9a-fA-F]{6}$/.test(c)) return c;
		if (/^#[0-9a-fA-F]{8}$/.test(c)) return c.slice(0, 7);
		if (/^#[0-9a-fA-F]{3}$/.test(c)) {
			const r = c[1];
			const g = c[2];
			const b = c[3];
			return `#${r}${r}${g}${g}${b}${b}`;
		}
		const rgb = c.match(/^rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
		if (rgb) {
			const r = Number(rgb[1]).toString(16).padStart(2, '0');
			const g = Number(rgb[2]).toString(16).padStart(2, '0');
			const b = Number(rgb[3]).toString(16).padStart(2, '0');
			return `#${r}${g}${b}`;
		}
		return '#3b82f6';
	}

	function setItemColor(itemId: string, color: string, layer: DocumentLayer | undefined): void {
		if (!layer || !!layer.locked) return;
		controller.setItemColor(itemId, color);
	}

	function supportsItemColor(item: DrawingItem): item is Exclude<DrawingItem, { type: 'group' }> {
		return item.type !== 'group';
	}

	function getItemColor(item: DrawingItem): string {
		return supportsItemColor(item) ? item.color : '#94a3b8';
	}

	function onItemClick(id: string, e: MouseEvent): void {
		const layer = controller.getLayerForItem(id);
		if (layer && !layer.locked) controller.setActiveLayer(layer.id);
		if (e.shiftKey) {
			if (controller.selectedItemIds.includes(id)) {
				controller.selectedItemIds = controller.selectedItemIds.filter(i => i !== id);
			} else {
				controller.selectedItemIds = [...controller.selectedItemIds, id];
			}
		} else {
			controller.selectedItemIds = [id];
		}
	}

	function layerHasSelectedObject(layerId: string): boolean {
		if (controller.selectedItemIds.length === 0) return false;
		const layer = controller.layers.find((l) => l.id === layerId);
		if (!layer) return false;
		const idSet = new Set(controller.selectedItemIds);
		return layer.items.some((item) => idSet.has(item.id));
	}

	function onLayerClick(id: string): void {
		controller.setActiveLayer(id);
	}

	function handleAddLayer(): void {
		const newId = controller.addLayer();
		expandedLayers = new Set([...expandedLayers, newId]);
	}

	function startRename(layerId: string, currentName: string): void {
		renamingLayerId = layerId;
		renameValue = currentName;
	}

	function commitRename(): void {
		if (renamingLayerId && renameValue.trim()) {
			controller.renameLayer(renamingLayerId, renameValue.trim());
		}
		renamingLayerId = null;
	}

	function cancelRename(): void {
		renamingLayerId = null;
	}

	function closeAllMenus(): void {
		lockMenuLayerId = null;
		moreMenuLayerId = null;
		lockMenuBaseImage = false;
		ctxMenuItemId = null;
	}

	// ── Item context menu state ──────────────────────────────────────
	let ctxMenuItemId = $state<string | null>(null);
	let ctxMenuX = $state(0);
	let ctxMenuY = $state(0);
	let ctxMenuLayerId = $state<string | null>(null);
	let ctxSubFlip = $state(false); // flip Move-to-Layer submenu to left when no right space

	function onItemContextMenu(e: MouseEvent, itemId: string, layerId: string | null): void {
		e.preventDefault();
		e.stopPropagation();
		controller.selectedItemIds = [itemId];
		const off = getLmContainerOffset();
		ctxMenuX = e.clientX - off.x;
		ctxMenuY = e.clientY - off.y;
		ctxMenuItemId = itemId;
		ctxMenuLayerId = layerId;
		lockMenuLayerId = null;
		moreMenuLayerId = null;
	}

	function closeCtxMenu(): void { ctxMenuItemId = null; }

	// ── Lock mode helpers ────────────────────────────────────────────
	const LOCK_MODES: { id: LockMode; label: string; tip: string }[] = [
		{ id: false, label: 'Unlocked', tip: 'Layer is fully editable.' },
		{ id: 'full', label: 'Full lock', tip: 'Locked. This layer\'s contents and properties can\'t be edited.' },
		{ id: 'transparent-pixels', label: 'Transparent pixels', tip: 'Transparent pixels locked. Edits apply only to existing opaque pixels.' },
		{ id: 'image-pixels', label: 'Image pixels', tip: 'Image pixels locked. Painting tools can\'t change this layer.' },
		{ id: 'position', label: 'Position', tip: 'Position locked. This layer can\'t be moved on the canvas.' },
		{ id: 'group-inherited', label: 'Inherited from group', tip: 'Locked by parent group.' },
		{ id: 'background', label: 'Background layer', tip: 'Background layer. Opacity and stacking position are restricted until converted to a normal layer.' },
	];
	/** Modes shown in ext menu — excludes Unlocked (use main icon click to unlock). */
	const LOCK_MENU_MODES = LOCK_MODES.filter(m => m.id !== false && m.id !== 'background' && m.id !== 'group-inherited');

	/** Tiny badge character for lock modes beyond 'full'. */
	function lockBadge(mode: LockMode): string {
		if (mode === 'transparent-pixels') return '2';
		if (mode === 'image-pixels') return '3';
		if (mode === 'position') return '4';
		return '';
	}
	function lockLabel(mode: LockMode): string {
		return LOCK_MODES.find(m => m.id === mode)?.label ?? 'Unlocked';
	}

	function lockTip(mode: LockMode): string {
		return LOCK_MODES.find(m => m.id === mode)?.tip ?? '';
	}

	function setLockMode(layerId: string, mode: LockMode): void {
		const layer = controller.layers.find(l => l.id === layerId);
		controller.setLayerLockMode(layerId, layer?.locked === mode ? false : mode);
		lockMenuLayerId = null;
	}

	function toggleLockMenu(layerId: string, e: MouseEvent | PointerEvent): void {
		e.stopPropagation();
		e.preventDefault();
		moreMenuLayerId = null;
		if (lockMenuLayerId === layerId) { lockMenuLayerId = null; return; }
		lockMenuLayerId = layerId;
		positionLmNear(e);
	}

	function openMoreMenu(layerId: string, e: MouseEvent): void {
		e.stopPropagation();
		lockMenuLayerId = null;
		if (moreMenuLayerId === layerId) { moreMenuLayerId = null; return; }
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const off = getLmContainerOffset();
		moreMenuX = Math.max(4, Math.min(window.innerWidth - 160, rect.left - 100)) - off.x;
		moreMenuY = Math.max(4, Math.min(window.innerHeight - 250, rect.top - 220)) - off.y;
		moreMenuLayerId = layerId;
		moreMenuDragging = false;
	}

	function onMoreGripDown(e: PointerEvent): void {
		const el = (e.currentTarget as HTMLElement).closest('.more-menu-popup') as HTMLElement | null;
		if (!el) return;
		moreMenuDragging = true;
		moreDragOffX = e.clientX - moreMenuX;
		moreDragOffY = e.clientY - moreMenuY;
		el.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}

	function onMorePointerMove(e: PointerEvent): void {
		if (!moreMenuDragging) return;
		moreMenuX = e.clientX - moreDragOffX;
		moreMenuY = e.clientY - moreDragOffY;
		e.preventDefault();
	}

	function onMorePointerUp(): void {
		moreMenuDragging = false;
	}
</script>

<div
	bind:this={panelEl}
	class="draw-objects-panel fixed z-40 card bg-base-200/95 shadow-lg border-2 border-base-300 backdrop-blur-sm select-none rounded-[4px] font-sans"
	style={`left:${panelX}px; top:${panelY}px; width: 220px;`}
	onpointermove={onPanelPointerMove}
	onpointerup={onPanelPointerUp}
	role="complementary"
	aria-label="Objects panel"
	tabindex="-1"
>
	<!-- Header: drag grip + title + collapse -->
	<div class="flex items-center justify-between px-1.5 pt-1 pb-0.5 border-b border-base-300/50">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="cursor-grab active:cursor-grabbing flex items-center gap-1 flex-1 select-none"
			onpointerdown={onGripPointerDown}
		>
			<span class="text-[10px] opacity-50">⠿</span>
			<!-- 🔍 SEARCH: "inspector tab css" | "selection state" - keep Style/Structure strip visually identical to style popup and main app tabs -->
			<!-- CRITICAL for next agent: -->
			<!-- 1) Use the same class pattern as src/lib/features/tabs/tab-bar.svelte main tabs. -->
			<!-- 2) Style remains clickable here, Structure/Layers remains active+disabled here. -->
			<!-- 3) do-not-break rule: changing classes must be mirrored in style-popup header tabs. -->
			<div class="flex items-end gap-1" onpointerdown={(e) => e.stopPropagation()}>
				<button
					type="button"
					class="tab-btn fu-tab-btn fu-tab-btn-inactive"
					onclick={() => onOpenStyleTab?.()}
					aria-label="Style tab"
				>
					Style
				</button>
				<button
					type="button"
					class="tab-btn fu-tab-btn fu-tab-btn-active"
					disabled
					aria-label="Structure tab"
				>
					{isMultiLayer ? 'Layers' : 'Structure'}
				</button>
			</div>
		</div>
		<button
			class="btn btn-ghost btn-xs w-5 h-5 min-h-5 p-0 opacity-50 hover:opacity-100"
			title={collapsed ? 'Expand panel' : 'Collapse panel'}
			onclick={() => (collapsed = !collapsed)}
		>
			<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor"
				stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
				{#if collapsed}
					<polyline points="6 9 12 15 18 9" />
				{:else}
					<polyline points="18 15 12 9 6 15" />
				{/if}
			</svg>
		</button>
	</div>

	{#if !collapsed}
		<div class="px-1 pb-1 max-h-[300px] overflow-y-auto">
			{#if !isMultiLayer}
				<!-- ═══════════════ Simple Objects mode ═══════════════ -->
				{@const layer = controller.layers[0]}
				{@const items = [...controller.items].reverse()}
				<!-- Single layer header -->
				{#if layer}
					<!-- 🔍 SEARCH: "structure row gray states" | "menu parity row classes" -->
					<!-- CRITICAL for next agent: -->
					<!-- 1) Keep Structure/Layers rows aligned with tools extension menu: hover:bg-base-200 and selected bg-base-200 font-semibold. -->
					<!-- 2) Focus state must be a deeper gray (bg-base-300) so selected vs focused remain visually distinct. -->
					<!-- 3) Do not reintroduce primary-tint row backgrounds for list selection in this panel. -->
					<div class={`group flex items-center gap-0.5 px-1 py-0.5 rounded text-[11px] bg-base-200 border-l-2 border-base-content/30 transition-colors focus-within:bg-base-300 ${layerHasSelectedObject(layer.id) ? 'ring-1 ring-base-content/20' : ''}`}>
						<button class="w-3 h-3 p-0 opacity-50 hover:opacity-100 shrink-0 bg-transparent border-none cursor-pointer"
							onclick={() => toggleLayerExpand(layer.id)}
							title={expandedLayers.has(layer.id) ? 'Collapse' : 'Expand'}>
							<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor"
								stroke-width="3" stroke-linecap="round" aria-hidden="true">
								{#if expandedLayers.has(layer.id)}<polyline points="6 9 12 15 18 9" />{:else}<polyline points="9 6 15 12 9 18" />{/if}
							</svg>
						</button>
						<!-- Visibility -->
						<button class="w-4 h-4 p-0 opacity-40 hover:opacity-100 shrink-0 bg-transparent border-none cursor-pointer"
							title={layer.visible ? 'Hide layer' : 'Show layer'}
							onclick={(e) => { e.stopPropagation(); controller.toggleLayerVisibility(layer.id); }}>
							{#if layer.visible}
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
							{:else}
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
							{/if}
						</button>
						<span class="truncate flex-1 font-medium" class:opacity-40={!layer.visible}>{layer.name}</span>
						<!-- Delete layer -->
						{#if controller.layers.length > 1}
							<button class="w-6 h-6 p-1 shrink-0 opacity-40 hover:!opacity-100 hover:!text-error bg-transparent border-none cursor-pointer"
								title="Delete"
								onclick={(e) => { e.stopPropagation(); controller.removeLayer(layer.id); }}>
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1.5 14a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
							</button>
						{/if}
						<!-- Lock (end of row) -->
						<div class="relative grid shrink-0">
						<button class="w-5 h-5 p-0 bg-transparent border-none cursor-pointer relative lock-icon-btn"
							title={layer.locked ? lockTip(layer.locked) : 'Unlocked — click to lock'}
							onclick={(e) => { e.stopPropagation(); controller.toggleLayerLock(layer.id); }}>
							{#if layer.locked}
								<svg class="w-3.5 h-3.5 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
								{#if lockBadge(layer.locked)}
									<span class="absolute -right-0.5 -bottom-0.5 text-[7px] font-bold leading-none text-base-content/70">{lockBadge(layer.locked)}</span>
								{/if}
							{:else}
								<svg class="w-3.5 h-3.5 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></svg>
								{/if}
							</button>
							<!-- tiny triangle to open lock submenu -->
							<div
								role="button" tabindex="-1" aria-label="Lock options"
								class="absolute -right-0.5 bottom-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
								onclick={(e) => toggleLockMenu(layer.id, e)}
								onkeydown={(e) => { if (e.key === 'Enter') { lockMenuLayerId = lockMenuLayerId === layer.id ? null : layer.id; } }}
							>
								<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
							</div>
							<!-- Lock submenu popup -->
							{#if lockMenuLayerId === layer.id}
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class="lm-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[170px] select-none"
									style={`left:${lmX}px; top:${lmY}px;`}
									onpointermove={lmPointerMove} onpointerup={lmPointerUp}>
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={lmGripDown}>
										<span class="text-[10px] font-medium opacity-60">Lock Mode</span>
										<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); lockMenuLayerId = null; }} aria-label="Close">
											<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
										</button>
									</div>
									<div class="py-1">
									{#each LOCK_MENU_MODES as lm}
										<button
											class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left {layer.locked === lm.id ? 'bg-base-200 font-semibold' : ''}"
											title={lm.tip}
											onclick={() => setLockMode(layer.id, lm.id)}>
											<span class="w-3 text-center">{layer.locked === lm.id ? '✓' : ''}</span>
											<span>{lm.label}</span>
										</button>
									{/each}
									</div>
								</div>
							{/if}
						</div>
					</div>
				{/if}
				{#if expandedLayers.has(layer.id)}
					{#if items.length === 0}
						<div class="text-[10px] opacity-40 text-center py-3">No objects yet</div>
					{:else}
						{#each items as item, i (item.id)}
							{@const realIdx = items.length - 1 - i}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div class={`group w-full flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-left truncate transition-colors
									${controller.selectedItemIds.includes(item.id) ? 'fu-list-row-selected' : 'fu-list-row-hover'}
									fu-list-row-focus
									${layer.locked ? 'opacity-40' : ''}`}
								oncontextmenu={(e) => onItemContextMenu(e, item.id, layer.id)}>
								<button class="flex items-center gap-1 flex-1 truncate bg-transparent border-none p-0 cursor-pointer text-inherit focus-visible:outline-none focus-visible:bg-base-300 focus-visible:rounded-[3px]"
									onclick={(e) => onItemClick(item.id, e)}
									title={itemLabel(item, realIdx)}
									disabled={!!layer.locked}
								>
									<span class="w-3 text-center shrink-0 opacity-60">{itemIcon(item.type)}</span>
									<span class="truncate flex-1">{itemLabel(item, realIdx)}</span>
								</button>
								<label class="relative w-3 h-3 shrink-0 rounded-full border border-base-content/30"
									style={`background:${getItemColor(item)};`}
									title={!supportsItemColor(item) ? 'Color is not editable for this object type' : (layer.locked ? 'Layer is locked' : 'Change object color')}>
									<input
										type="color"
										class="absolute inset-0 opacity-0 cursor-pointer"
										value={toPickerHex(getItemColor(item))}
										onclick={(e) => e.stopPropagation()}
										oninput={(e) => {
											e.stopPropagation();
											setItemColor(item.id, (e.target as HTMLInputElement).value, layer);
										}}
										disabled={!!layer.locked || !supportsItemColor(item)}
									/>
								</label>
								<button class="w-6 h-6 p-0.5 shrink-0 opacity-40 hover:!opacity-100 hover:!text-error bg-transparent border-none cursor-pointer text-[11px] font-semibold leading-none"
									title="Delete"
									disabled={!!layer.locked}
									onpointerdown={(e) => e.stopPropagation()}
									onclick={(e) => { e.stopPropagation(); controller.selectedItemIds = [item.id]; controller.deleteSelected(); }}>
									✕
								</button>
							</div>
						{/each}
					{/if}
				{/if}
			{:else}
				<!-- ═══════════════ Multi-layer mode ═══════════════ -->
				{#each sortedLayers as layer (layer.id)}
					{@const isActive = layer.id === controller.activeLayerId}
					{@const isExpanded = expandedLayers.has(layer.id)}
					{@const isDragOver = layerDragOverId === layer.id}
					<!-- Drop indicator above -->
					{#if isDragOver && layerDragOverPos === 'above'}
						<div class="h-0.5 bg-primary rounded mx-1 pointer-events-none"></div>
					{/if}
					<!-- Layer header row -->
					<div
							class={`group flex items-center gap-0.5 px-1 py-0.5 rounded text-[11px] transition-colors cursor-pointer
							${isActive ? 'fu-list-row-selected border-l-2 border-base-content/30' : 'fu-list-row-hover border-l-2 border-transparent'}
							${layerHasSelectedObject(layer.id) && !isActive ? 'ring-1 ring-base-content/20 bg-base-200/80' : ''}
							focus-visible:bg-base-300 focus-visible:border-l-base-content/40 focus-visible:outline-none
							${layerDragId === layer.id ? 'opacity-40' : ''}`}
						data-layer-id={layer.id}
						role="button" tabindex="0"
						onclick={() => onLayerClick(layer.id)}
						onkeydown={(e) => { if (e.key === 'Enter') onLayerClick(layer.id); }}
					>
						<!-- Drag grip -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<!-- svelte-ignore a11y_interactive_supports_focus -->
						<span role="button" aria-label="Drag to reorder layer" class="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-30 cursor-grab active:cursor-grabbing select-none text-[10px] flex items-center justify-center"
							onpointerdown={(e) => onLayerGripDown(e, layer.id)}
							onpointermove={onLayerDragMove}
							onpointerup={onLayerDragUp}
							title="Drag to reorder">⠿</span>
						<!-- Expand/collapse -->
						<button class="w-3 h-3 p-0 opacity-50 hover:opacity-100 shrink-0 bg-transparent border-none cursor-pointer"
							onclick={(e) => { e.stopPropagation(); toggleLayerExpand(layer.id); }}
							title={isExpanded ? 'Collapse' : 'Expand'}>
							<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor"
								stroke-width="3" stroke-linecap="round" aria-hidden="true">
								{#if isExpanded}<polyline points="6 9 12 15 18 9" />{:else}<polyline points="9 6 15 12 9 18" />{/if}
							</svg>
						</button>
						<!-- Visibility -->
						<button class="w-4 h-4 p-0 opacity-40 hover:opacity-100 shrink-0 bg-transparent border-none cursor-pointer"
							title={layer.visible ? 'Hide layer' : 'Show layer'}
							onclick={(e) => { e.stopPropagation(); controller.toggleLayerVisibility(layer.id); }}>
							{#if layer.visible}
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
							{:else}
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
							{/if}
						</button>
						<!-- Layer name (double-click to rename) -->
						{#if renamingLayerId === layer.id}
							<input
								class="text-[11px] font-medium bg-base-200 border border-base-300 rounded px-0.5 w-full min-w-0 outline-none"
								value={renameValue}
								oninput={(e) => { renameValue = (e.target as HTMLInputElement).value; }}
								onblur={commitRename}
								onkeydown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') cancelRename(); e.stopPropagation(); }}
								onfocus={(e) => (e.target as HTMLInputElement).select()}
								use:focusOnMount
							/>
						{:else}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<span
								class="truncate flex-1 font-medium"
								class:opacity-40={!layer.visible}
								ondblclick={(e) => { e.stopPropagation(); startRename(layer.id, layer.name); }}
							>
								{layer.name}
							</span>
						{/if}
						<!-- Delete layer -->
						{#if controller.layers.length > 1}
							<button class="w-6 h-6 p-1 shrink-0 opacity-40 hover:!opacity-100 hover:!text-error bg-transparent border-none cursor-pointer"
								title="Delete"
								onclick={(e) => { e.stopPropagation(); controller.removeLayer(layer.id); }}>
								<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1.5 14a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
							</button>
						{/if}
						<!-- Lock (end of row) -->
						<div class="relative grid shrink-0">
						<button class="w-5 h-5 p-0 bg-transparent border-none cursor-pointer relative lock-icon-btn"
							title={layer.locked ? lockTip(layer.locked) : 'Unlocked — click to lock'}
							onclick={(e) => { e.stopPropagation(); controller.toggleLayerLock(layer.id); }}>
							{#if layer.locked}
								<svg class="w-3.5 h-3.5 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
								{#if lockBadge(layer.locked)}
									<span class="absolute -right-0.5 -bottom-0.5 text-[7px] font-bold leading-none text-base-content/70">{lockBadge(layer.locked)}</span>
								{/if}
							{:else}
								<svg class="w-3.5 h-3.5 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></svg>
								{/if}
							</button>
							<!-- tiny triangle to open lock mode submenu -->
							<div
								role="button" tabindex="-1" aria-label="Lock options"
								class="absolute -right-0.5 bottom-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
								onclick={(e) => toggleLockMenu(layer.id, e)}
								onkeydown={(e) => { if (e.key === 'Enter') { lockMenuLayerId = lockMenuLayerId === layer.id ? null : layer.id; } }}
							>
								<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
							</div>
							<!-- Lock submenu popup -->
							{#if lockMenuLayerId === layer.id}
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class="lm-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[170px] select-none"
									style={`left:${lmX}px; top:${lmY}px;`}
									onpointermove={lmPointerMove} onpointerup={lmPointerUp}>
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={lmGripDown}>
										<span class="text-[10px] font-medium opacity-60">Lock Mode</span>
										<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); lockMenuLayerId = null; }} aria-label="Close">
											<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
										</button>
									</div>
									<div class="py-1">
									{#each LOCK_MENU_MODES as lm}
										<button
											class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left {layer.locked === lm.id ? 'bg-base-200 font-semibold' : ''}"
											title={lm.tip}
											onclick={() => setLockMode(layer.id, lm.id)}>
											<span class="w-3 text-center">{layer.locked === lm.id ? '✓' : ''}</span>
											<span>{lm.label}</span>
										</button>
									{/each}
									</div>
								</div>
							{/if}
						</div>
					</div>
					<!-- Layer items (expanded) -->
					{#if isExpanded}
						{@const layerItems = [...layer.items].reverse()}
						{#if layerItems.length === 0}
							<div class="text-[9px] opacity-30 text-center py-1 pl-5">Empty</div>
						{:else}
							{#each layerItems as item, i (item.id)}
								{@const realIdx = layerItems.length - 1 - i}
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class={`group w-full flex items-center gap-1 pl-5 pr-1.5 py-0.5 rounded text-[11px] text-left truncate transition-colors
										${controller.selectedItemIds.includes(item.id) ? 'fu-list-row-selected' : 'fu-list-row-hover'}
										fu-list-row-focus
										${!layer.visible || layer.locked ? 'opacity-40' : ''}`}
									oncontextmenu={(e) => onItemContextMenu(e, item.id, layer.id)}>
									<button class="flex items-center gap-1 flex-1 truncate bg-transparent border-none p-0 cursor-pointer text-inherit focus-visible:outline-none focus-visible:bg-base-300 focus-visible:rounded-[3px]"
										onclick={(e) => onItemClick(item.id, e)}
										title={itemLabel(item, realIdx)}
										disabled={!!layer.locked}
									>
										<span class="w-3 text-center shrink-0 opacity-60">{itemIcon(item.type)}</span>
										<span class="truncate flex-1">{itemLabel(item, realIdx)}</span>
									</button>
									<label class="relative w-3 h-3 shrink-0 rounded-full border border-base-content/30"
										style={`background:${getItemColor(item)};`}
										title={!supportsItemColor(item) ? 'Color is not editable for this object type' : (layer.locked ? 'Layer is locked' : 'Change object color')}>
										<input
											type="color"
											class="absolute inset-0 opacity-0 cursor-pointer"
											value={toPickerHex(getItemColor(item))}
											onclick={(e) => e.stopPropagation()}
											oninput={(e) => {
												e.stopPropagation();
												setItemColor(item.id, (e.target as HTMLInputElement).value, layer);
											}}
											disabled={!!layer.locked || !supportsItemColor(item)}
										/>
									</label>
									{#if !layer.locked}
										<button class="w-6 h-6 p-0.5 shrink-0 opacity-40 hover:!opacity-100 hover:!text-error bg-transparent border-none cursor-pointer text-[11px] font-semibold leading-none"
											title="Delete"
											onpointerdown={(e) => e.stopPropagation()}
											onclick={(e) => { e.stopPropagation(); controller.selectedItemIds = [item.id]; controller.deleteSelected(); }}>
											✕
										</button>
									{/if}
								</div>
							{/each}
						{/if}
					{/if}
				{/each}
				{#if layerDragOverId === sortedLayers[sortedLayers.length - 1]?.id && layerDragOverPos === 'below'}
					<div class="h-0.5 bg-primary rounded mx-1 pointer-events-none"></div>
				{/if}
				<!-- Base Image pseudo-layer (always at bottom) -->
				<div class="group fu-list-row-hover flex items-center gap-0.5 px-1 py-0.5 rounded text-[11px] transition-colors border-l-2 border-l-transparent mt-0.5 border-t border-t-base-300/30 pt-1">
					<!-- Chevron -->
					<button class="w-3 h-3 p-0 opacity-50 hover:opacity-100 shrink-0 bg-transparent border-none cursor-pointer"
						onclick={() => { baseImageExpanded = !baseImageExpanded; }}
						title={baseImageExpanded ? 'Collapse' : 'Expand'}>
						<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor"
							stroke-width="3" stroke-linecap="round" aria-hidden="true">
							{#if baseImageExpanded}<polyline points="6 9 12 15 18 9" />{:else}<polyline points="9 6 15 12 9 18" />{/if}
						</svg>
					</button>
					<!-- Visibility -->
					<button class="w-4 h-4 p-0 opacity-40 hover:opacity-100 shrink-0 bg-transparent border-none cursor-pointer"
						title={baseImageVisible ? 'Hide base image' : 'Show base image'}
						onclick={() => { baseImageVisible = !baseImageVisible; }}>
						{#if baseImageVisible}
							<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
						{:else}
							<svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
						{/if}
					</button>
					<!-- Name -->
					<span class="truncate flex-1 font-medium italic" class:opacity-40={!baseImageVisible}>Base Image</span>
					<!-- Lock (end of row) -->
					<div class="relative grid shrink-0">
						<button class="w-5 h-5 p-0 bg-transparent border-none cursor-pointer relative lock-icon-btn"
						title={baseImageLocked ? lockTip(baseImageLocked) : 'Unlocked'}
						onclick={() => { baseImageLocked = baseImageLocked ? false : 'full'; }}>
						{#if baseImageLocked}
							<svg class="w-3.5 h-3.5 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
							{#if lockBadge(baseImageLocked)}
								<span class="absolute -right-0.5 -bottom-0.5 text-[7px] font-bold leading-none text-base-content/70">{lockBadge(baseImageLocked)}</span>
							{/if}
						{:else}
							<svg class="w-3.5 h-3.5 opacity-70" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></svg>
							{/if}
						</button>
						<!-- tiny triangle to open lock submenu -->
						<div
							role="button" tabindex="-1" aria-label="Lock options"
							class="absolute -right-0.5 bottom-0 w-4 h-4 flex items-end justify-end cursor-pointer outline-none focus:outline-none"
							onclick={(e) => { e.stopPropagation(); if (lockMenuBaseImage) { lockMenuBaseImage = false; return; } lockMenuBaseImage = true; positionLmNear(e); }}
							onkeydown={(e) => { if (e.key === 'Enter') { lockMenuBaseImage = !lockMenuBaseImage; } }}
						>
							<svg viewBox="0 0 6 6" class="w-2 h-2 text-base-content/40 hover:text-base-content/80 transition-colors" fill="currentColor"><polygon points="6,0 6,6 0,6"/></svg>
						</div>
						{#if lockMenuBaseImage}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div class="lm-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[170px] select-none"
								style={`left:${lmX}px; top:${lmY}px;`}
								onpointermove={lmPointerMove} onpointerup={lmPointerUp}>
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div class="flex items-center justify-between px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing" onpointerdown={lmGripDown}>
									<span class="text-[10px] font-medium opacity-60">Lock Mode</span>
									<button class="btn btn-ghost btn-xs w-4 h-4 min-h-4 p-0 opacity-50 hover:opacity-100" onpointerdown={(e) => { e.stopPropagation(); lockMenuBaseImage = false; }} aria-label="Close">
										<svg class="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
									</button>
								</div>
								<div class="py-1">
							{#each LOCK_MENU_MODES as lm}
									<button
										class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left {baseImageLocked === lm.id ? 'bg-base-200 font-semibold' : ''}"
										title={lm.tip}
										onclick={() => { baseImageLocked = baseImageLocked === lm.id ? false : lm.id; lockMenuBaseImage = false; }}>
										<span class="w-3 text-center">{baseImageLocked === lm.id ? '✓' : ''}</span>
										<span>{lm.label}</span>
									</button>
								{/each}
								</div>
							</div>
						{/if}
					</div>
				</div>
			{/if}
		</div>

		<!-- Footer actions -->
		<div class="flex items-center gap-0.5 px-1.5 py-1 border-t border-base-300/50">
			<button
				class="btn btn-ghost btn-xs text-[10px] h-5 min-h-5 px-1.5 flex-1"
				onclick={handleAddLayer}
				title="Add new layer (Ctrl+Shift+N)"
			>
				+ Layer
			</button>
			{#if isMultiLayer}
				<button
					class="more-menu-toggle btn btn-ghost btn-xs text-[10px] h-5 min-h-5 px-1.5 opacity-60"
					onclick={(e) => openMoreMenu(controller.activeLayerId, e)}
					title="More layer actions"
				>⋮ More</button>
			{/if}
		</div>
	{/if}

	<!-- More menu popup (fixed, draggable) -->
	{#if moreMenuLayerId}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="more-menu-popup fixed z-[50] bg-base-100 border border-base-300 rounded shadow-lg min-w-[140px] select-none"
			style={`left:${moreMenuX}px; top:${moreMenuY}px;`}
			onpointermove={onMorePointerMove}
			onpointerup={onMorePointerUp}
		>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="flex items-center gap-1 px-2 py-0.5 border-b border-base-300/50 cursor-grab active:cursor-grabbing"
				onpointerdown={onMoreGripDown}
			>
				<span class="text-[10px] opacity-40">⠿</span>
				<span class="text-[9px] opacity-40 font-medium">More</span>
			</div>
			<div class="py-1">
				<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left"
					onclick={() => { const id = moreMenuLayerId!; moreMenuLayerId = null; const l = controller.layers.find(x => x.id === id); if (l) startRename(id, l.name); }}>
					Rename
				</button>
				<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left"
					onclick={() => { const id = moreMenuLayerId!; moreMenuLayerId = null; controller.duplicateLayer(id); }}>
					Duplicate
				</button>
				<div class="my-0.5 border-t border-base-300/50"></div>
				<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left"
					onclick={() => { moreMenuLayerId = null; controller.mergeActiveLayerDown(); }}
					title="Merge active layer down (Ctrl+E)">
					Merge Down
				</button>
				<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left"
					onclick={() => { moreMenuLayerId = null; controller.flattenAllLayers(); }}
					title="Flatten all layers (Ctrl+Shift+E)">
					Flatten All
				</button>
				<div class="my-0.5 border-t border-base-300/50"></div>
				<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left text-error"
					onclick={() => { const id = moreMenuLayerId!; moreMenuLayerId = null; controller.removeLayer(id); }}
					disabled={controller.layers.length <= 1}
					title="Delete active layer (Ctrl+Shift+Backspace)">
					Delete
				</button>
			</div>
		</div>
	{/if}

	<!-- ═══════════════ Item context menu ═══════════════ -->
	{#if ctxMenuItemId}
		{@const ctxLayer = controller.layers.find(l => l.id === ctxMenuLayerId)}
		{@const ctxItems = ctxLayer?.items ?? []}
		{@const ctxIdx = ctxItems.findIndex(it => it.id === ctxMenuItemId)}
		{@const ctxAlone = ctxItems.length <= 1}
		{@const ctxAtFront = ctxIdx === ctxItems.length - 1}
		{@const ctxAtBack = ctxIdx === 0}
		<div class="item-ctx-menu absolute bg-base-100 border border-base-300 rounded shadow-lg py-1 z-[50] min-w-[140px]"
			style="left:{ctxMenuX}px;top:{ctxMenuY}px">
			<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] text-left
					{ctxAlone || ctxAtFront ? 'opacity-35 cursor-not-allowed' : 'hover:bg-base-200'}"
				disabled={ctxAlone || ctxAtFront}
				onclick={() => { closeCtxMenu(); controller.bringForward(); }}>
				Bring Forward
			</button>
			<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] text-left
					{ctxAlone || ctxAtBack ? 'opacity-35 cursor-not-allowed' : 'hover:bg-base-200'}"
				disabled={ctxAlone || ctxAtBack}
				onclick={() => { closeCtxMenu(); controller.sendBackward(); }}>
				Send Backward
			</button>
			<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] text-left
					{ctxAlone || ctxAtFront ? 'opacity-35 cursor-not-allowed' : 'hover:bg-base-200'}"
				disabled={ctxAlone || ctxAtFront}
				onclick={() => { closeCtxMenu(); controller.bringToFront(); }}>
				Bring to Front
			</button>
			<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] text-left
					{ctxAlone || ctxAtBack ? 'opacity-35 cursor-not-allowed' : 'hover:bg-base-200'}"
				disabled={ctxAlone || ctxAtBack}
				onclick={() => { closeCtxMenu(); controller.sendToBack(); }}>
				Send to Back
			</button>
			{#if isMultiLayer}
				<div class="my-0.5 border-t border-base-300/50"></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="relative group/move"
					onmouseenter={(e) => {
						const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
						ctxSubFlip = rect.right + 128 > window.innerWidth;
					}}>
					<button class="flex items-center justify-between w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left">
						{#if ctxSubFlip}<span class="opacity-50">◂</span>{/if}
						Move to Layer
						{#if !ctxSubFlip}<span class="opacity-50">▸</span>{/if}
					</button>
					<div class="hidden group-hover/move:block absolute {ctxSubFlip ? 'right-full' : 'left-full'} top-0 bg-base-100 border border-base-300 rounded shadow-lg py-1 min-w-[120px]">
						{#each sortedLayers as target (target.id)}
							{#if target.id !== ctxMenuLayerId}
								<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left truncate"
									onclick={() => { controller.moveItemsToLayer([...controller.selectedItemIds], target.id); closeCtxMenu(); }}>
									{target.name}
								</button>
							{/if}
						{/each}
					</div>
				</div>
			{/if}
			<div class="my-0.5 border-t border-base-300/50"></div>
			<button class="flex items-center gap-1.5 w-full px-2 py-1 text-[10px] hover:bg-base-200 text-left text-error"
				onclick={() => { closeCtxMenu(); controller.deleteSelected(); }}>
				Delete
			</button>
		</div>
	{/if}
</div>

<style>
	.lock-icon-btn:hover {
		animation: shake 0.4s ease-in-out;
	}
	@keyframes shake {
		0%, 100% { transform: rotate(0deg); }
		20% { transform: rotate(-12deg); }
		40% { transform: rotate(10deg); }
		60% { transform: rotate(-8deg); }
		80% { transform: rotate(5deg); }
	}
</style>
