<!--
FILE: src/lib/P3/Preview/drawing/workspace-guides.svelte
USED BY: P3-preview.svelte
PURPOSE: Renders guide lines (committed + draft) over the image as an SVG overlay.
TRIGGER: Mounted when rulers are visible and guides exist or a draft guide is active.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { DrawingController } from './drawing-controller.svelte';

	interface Props {
		natW: number;
		natH: number;
		zoom: number;
		controller: DrawingController;
	}

	let { natW, natH, zoom, controller }: Props = $props();

	let guidesSvgEl: SVGSVGElement | null = $state(null);
	let hoverGuideIndex = $state<number | null>(null);
	let selectedGuideIndex = $state<number | null>(null);
	let keyMoveGuideHint = $state<{ index: number; axis: 'x' | 'y'; pos: number } | null>(null);
	let guideMenu = $state<{ index: number; x: number; y: number } | null>(null);
	let isGuideMenuDragging = $state(false);
	let guideMenuDragStartX = $state(0);
	let guideMenuDragStartY = $state(0);
	let guideMenuStartX = $state(0);
	let guideMenuStartY = $state(0);
	let isAltDown = $state(false);
	let suppressGuideHitTargets = $state(false);
	let keyMoveGuideHintTimer: ReturnType<typeof setTimeout> | null = null;

	let dragGuide = $state<{
		index: number;
		axis: 'x' | 'y';
		startPos: number;
		moved: boolean;
		outside: boolean;
	} | null>(null);

	function lineDash(type: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom'): string | undefined {
		switch (type) {
			case 'dashed': return '6 4';
			case 'dash-dot': return '8 3 1.5 3';
			case 'dotted': return '1.2 2.4';
			case 'center': return '10 3 2 3';
			case 'phantom': return '10 3 2 3 2 3';
			default: return undefined;
		}
	}

	function clampPos(axis: 'x' | 'y', pos: number): number {
		const max = axis === 'x' ? natW : natH;
		return Math.max(0, Math.min(max, Math.round(pos)));
	}

	function pointerToGuidePos(axis: 'x' | 'y', e: PointerEvent): number {
		if (!guidesSvgEl) return 0;
		const rect = guidesSvgEl.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return 0;
		if (axis === 'x') {
			return ((e.clientX - rect.left) / rect.width) * natW;
		}
		return ((e.clientY - rect.top) / rect.height) * natH;
	}

	function eventInsideCanvas(e: PointerEvent): boolean {
		if (!guidesSvgEl) return false;
		const r = guidesSvgEl.getBoundingClientRect();
		return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
	}

	function updateGuideHitSuppression(e: PointerEvent): void {
		if (!guidesSvgEl || dragGuide || !eventInsideCanvas(e)) {
			suppressGuideHitTargets = false;
			return;
		}
		const point = controller.mapClientToLocal(e.clientX, e.clientY, guidesSvgEl.getBoundingClientRect());
		const guideAwareController = controller as DrawingController & {
			shouldGuidePointerYieldToDrawing(point: { x: number; y: number }): boolean;
		};
		suppressGuideHitTargets = guideAwareController.shouldGuidePointerYieldToDrawing(point);
		if (suppressGuideHitTargets) hoverGuideIndex = null;
	}

	function closeGuideMenu(): void {
		guideMenu = null;
		isGuideMenuDragging = false;
	}

	function setSelectedGuide(index: number | null): void {
		selectedGuideIndex = index;
		controller.setSelectedGuideIndex(index);
		if (index === null) keyMoveGuideHint = null;
	}

	function showKeyMoveGuideHint(index: number, axis: 'x' | 'y', pos: number): void {
		keyMoveGuideHint = { index, axis, pos };
		if (keyMoveGuideHintTimer) clearTimeout(keyMoveGuideHintTimer);
		keyMoveGuideHintTimer = setTimeout(() => {
			keyMoveGuideHint = null;
			keyMoveGuideHintTimer = null;
		}, 900);
	}

	function isEditableTarget(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el) return false;
		if (el.isContentEditable) return true;
		const tag = el.tagName;
		return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
	}

	function onGuidesKeydown(e: KeyboardEvent): void {
		if (selectedGuideIndex === null) return;
		if (isEditableTarget(e.target)) return;
		const guide = controller.guides[selectedGuideIndex];
		if (!guide) return;

		if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			e.stopPropagation();
			deleteGuide(selectedGuideIndex);
			return;
		}

		if (guide.locked) return;

		const step = e.shiftKey ? 10 : 1;
		let delta = 0;
		if (guide.axis === 'x') {
			if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') delta = -step;
			if (e.key === 'ArrowRight' || e.key === 'ArrowDown') delta = step;
		} else {
			if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') delta = -step;
			if (e.key === 'ArrowDown' || e.key === 'ArrowRight') delta = step;
		}
		if (delta === 0) return;

		e.preventDefault();
		e.stopPropagation();
		const nextPos = clampPos(guide.axis, guide.pos + delta);
		controller.setGuidePosition(selectedGuideIndex, nextPos);
		showKeyMoveGuideHint(selectedGuideIndex, guide.axis, nextPos);
	}

	function stopGuideDrag(): void {
		dragGuide = null;
		window.removeEventListener('pointermove', onGuideDragMove);
		window.removeEventListener('pointerup', onGuideDragEnd);
		window.removeEventListener('pointercancel', onGuideDragEnd);
	}

	function onGuideDragMove(e: PointerEvent): void {
		const dg = dragGuide;
		if (!dg) return;
		const posRaw = pointerToGuidePos(dg.axis, e);
		const posSnap = controller.softSnapGuidePos(posRaw, zoom, e.altKey);
		const pos = clampPos(dg.axis, posSnap);
		const moved = dg.moved || Math.abs(pos - dg.startPos) >= 1;
		const outside = !eventInsideCanvas(e);
		dragGuide = { ...dg, moved, outside };
		if (!controller.guides[dg.index]?.locked) {
			controller.setGuidePosition(dg.index, pos);
		}
		keyMoveGuideHint = null;
	}

	function onGuideDragEnd(): void {
		const dg = dragGuide;
		if (!dg) return;
		if (dg.moved && dg.outside) {
			controller.removeGuide(dg.index);
			if (selectedGuideIndex === dg.index) selectedGuideIndex = null;
			else if (selectedGuideIndex !== null && selectedGuideIndex > dg.index) selectedGuideIndex -= 1;
		} else {
			setSelectedGuide(dg.index);
		}
		stopGuideDrag();
	}

	function startGuideDrag(index: number, axis: 'x' | 'y', e: PointerEvent): void {
		if (e.button !== 0) return;
		e.preventDefault();
		e.stopPropagation();
		suppressGuideHitTargets = false;
		closeGuideMenu();
		setSelectedGuide(index);
		const posRaw = pointerToGuidePos(axis, e);
		const pos = clampPos(axis, controller.softSnapGuidePos(posRaw, zoom, e.altKey));
		dragGuide = { index, axis, startPos: pos, moved: false, outside: false };
		if (!controller.guides[index]?.locked) controller.setGuidePosition(index, pos);
		window.addEventListener('pointermove', onGuideDragMove);
		window.addEventListener('pointerup', onGuideDragEnd);
		window.addEventListener('pointercancel', onGuideDragEnd);
	}

	function onGuideContextMenu(index: number, e: MouseEvent): void {
		e.preventDefault();
		e.stopPropagation();
		setSelectedGuide(index);
		guideMenu = { index, x: e.clientX, y: e.clientY };
	}

	function onGuideMenuHeaderPointerDown(e: PointerEvent): void {
		if (!guideMenu || e.button !== 0) return;
		const targetEl = e.target as HTMLElement | null;
		if (targetEl?.closest('[data-guide-menu-close="1"]')) return;
		isGuideMenuDragging = true;
		guideMenuDragStartX = e.clientX;
		guideMenuDragStartY = e.clientY;
		guideMenuStartX = guideMenu.x;
		guideMenuStartY = guideMenu.y;
		e.preventDefault();
	}

	function onGuideMenuPointerMove(e: PointerEvent): void {
		if (isGuideMenuDragging && guideMenu) {
			guideMenu = {
				...guideMenu,
				x: guideMenuStartX + (e.clientX - guideMenuDragStartX),
				y: guideMenuStartY + (e.clientY - guideMenuDragStartY)
			};
		}
		updateGuideHitSuppression(e);
	}

	function onGuideMenuPointerUp(): void {
		if (isGuideMenuDragging) isGuideMenuDragging = false;
	}

	function onWindowKeydown(e: KeyboardEvent): void {
		if (e.key === 'Alt') isAltDown = true;

		if (guideMenu && e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			closeGuideMenu();
			return;
		}

		onGuidesKeydown(e);
	}

	function onWindowKeyup(e: KeyboardEvent): void {
		if (e.key === 'Alt') isAltDown = false;
	}

	function onWindowBlur(): void {
		isAltDown = false;
		suppressGuideHitTargets = false;
	}

	function deleteGuide(index: number): void {
		controller.removeGuide(index);
		if (selectedGuideIndex === index) setSelectedGuide(null);
		else if (selectedGuideIndex !== null && selectedGuideIndex > index) setSelectedGuide(selectedGuideIndex - 1);
		closeGuideMenu();
	}

	function toggleGuideLock(index: number): void {
		controller.toggleGuideLock(index);
		closeGuideMenu();
	}

	function duplicateGuide(index: number): void {
		const dupIndex = controller.duplicateGuide(index, 8);
		if (dupIndex >= 0) setSelectedGuide(dupIndex);
		closeGuideMenu();
	}

	const activeGuideDistances = $derived.by(() => {
		let axis: 'x' | 'y' | null = null;
		let guideIndex: number | null = null;

		if (dragGuide) {
			axis = dragGuide.axis;
			guideIndex = dragGuide.index;
		} else if (isAltDown && selectedGuideIndex !== null) {
			const selected = controller.guides[selectedGuideIndex];
			if (selected) {
				axis = selected.axis;
				guideIndex = selectedGuideIndex;
			}
		}

		if (axis === null || guideIndex === null) return null;
		const guide = controller.guides[guideIndex];
		if (!guide) return null;
		const currentPos = guide.pos;
		const all = controller.guides
			.map((g, i) => ({ ...g, i }))
			.filter((g) => g.axis === axis && g.i !== guideIndex)
			.map((g) => g.pos)
			.sort((a, b) => a - b);

		const max = axis === 'x' ? natW : natH;
		let leftRef = 0;
		for (const p of all) {
			if (p < currentPos) leftRef = p;
			else break;
		}
		let rightRef = max;
		for (let i = all.length - 1; i >= 0; i--) {
			if (all[i] > currentPos) rightRef = all[i];
			else break;
		}

		const left = Math.max(0, Math.round(currentPos - leftRef));
		const right = Math.max(0, Math.round(rightRef - currentPos));
		return {
			axis,
			pos: currentPos,
			leftRef,
			rightRef,
			label: `${left} / ${right}`
		};
	});

	const guideGapChip = $derived.by(() => {
		const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
		const pxToNat = (px: number) => px / z;
		if (!activeGuideDistances || natW <= 0 || natH <= 0) return null;

		const margin = pxToNat(6);
		if (activeGuideDistances.axis === 'x') {
			const y = Math.max(pxToNat(30), Math.min(natH - pxToNat(18), pxToNat(34)));
			const nearRightEdge = (natW - activeGuideDistances.pos) <= pxToNat(300);
			const xBase = nearRightEdge
				? activeGuideDistances.pos - pxToNat(8)
				: activeGuideDistances.pos + pxToNat(8);
			const xNat = Math.max(margin, Math.min(natW - margin, xBase));
			const yNat = Math.max(margin, Math.min(natH - margin, y + pxToNat(8)));
			return {
				leftPct: (xNat / natW) * 100,
				topPct: (yNat / natH) * 100,
				label: activeGuideDistances.label,
				transform: nearRightEdge ? 'translateX(-100%)' : 'none'
			};
		}

		const x = Math.max(pxToNat(30), Math.min(natW - pxToNat(18), pxToNat(34)));
		const aboveY = activeGuideDistances.pos - pxToNat(36);
		const belowY = activeGuideDistances.pos + pxToNat(8);
		const placeBelow = activeGuideDistances.pos <= pxToNat(50);
		const xNat = Math.max(margin, Math.min(natW - margin, x + pxToNat(10)));
		const yNat = Math.max(margin, Math.min(natH - margin, placeBelow ? belowY : aboveY));
		return {
			leftPct: (xNat / natW) * 100,
			topPct: (yNat / natH) * 100,
			label: activeGuideDistances.label,
			transform: 'none'
		};
	});

	const keyMoveGuideChip = $derived.by(() => {
		const hint = keyMoveGuideHint;
		if (!hint || natW <= 0 || natH <= 0) return null;
		const guide = controller.guides[hint.index];
		if (!guide || guide.axis !== hint.axis) return null;
		const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
		const pxToNat = (px: number) => px / z;
		const axisLabel = hint.axis === 'x' ? 'X' : 'Y';

		if (hint.axis === 'x') {
			const nearRightEdge = (natW - guide.pos) <= pxToNat(220);
			const xNat = guide.pos;
			const yNat = Math.max(pxToNat(26), Math.min(natH - pxToNat(14), pxToNat(34)));
			return {
				leftPct: (xNat / natW) * 100,
				topPct: (yNat / natH) * 100,
				label: `${axisLabel}: ${Math.round(guide.pos)} px`,
				transform: nearRightEdge ? 'translateX(-100%)' : 'translateX(6px)'
			};
		}

		const nearTop = guide.pos <= pxToNat(56);
		const xNat = Math.max(pxToNat(26), Math.min(natW - pxToNat(14), pxToNat(36)));
		const yNat = guide.pos;
		return {
			leftPct: (xNat / natW) * 100,
			topPct: (yNat / natH) * 100,
			label: `${axisLabel}: ${Math.round(guide.pos)} px`,
			transform: nearTop ? 'translateY(8px)' : 'translateY(-20px)'
		};
	});

	onDestroy(() => {
		stopGuideDrag();
		if (keyMoveGuideHintTimer) clearTimeout(keyMoveGuideHintTimer);
		controller.setSelectedGuideIndex(null);
	});
</script>

{#if natW > 0 && natH > 0 && (controller.guides.length > 0 || controller.draftGuide)}
<svg
	bind:this={guidesSvgEl}
	class="absolute inset-0 z-[31] pointer-events-none"
	style="width:100%;height:100%;"
	viewBox="0 0 {natW} {natH}"
	preserveAspectRatio="none"
>
	{#each controller.guides as guide, index}
		{@const isHover = hoverGuideIndex === index}
		{@const isSelected = selectedGuideIndex === index}
		{@const locked = !!guide.locked}
		{#if guide.axis === 'x'}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<line
				x1={guide.pos} y1={0}
				x2={guide.pos} y2={natH}
				stroke="transparent"
				stroke-width={Math.max(10, Math.min(30, (controller.guidesLineWidth || 1) + 10))}
				vector-effect="non-scaling-stroke"
				style={`cursor:${locked ? 'not-allowed' : 'col-resize'}; pointer-events: ${suppressGuideHitTargets ? 'none' : 'stroke'};`}
				onpointerdown={(e) => startGuideDrag(index, 'x', e)}
				onpointerenter={(e) => { hoverGuideIndex = index; updateGuideHitSuppression(e); }}
				onpointermove={updateGuideHitSuppression}
				onpointerleave={() => { if (hoverGuideIndex === index) hoverGuideIndex = null; }}
				oncontextmenu={(e) => onGuideContextMenu(index, e)}
			/>
			{#if isHover || isSelected}
				<line
					x1={guide.pos} y1={0}
					x2={guide.pos} y2={natH}
					stroke={locked ? '#ef4444' : '#22d3ee'}
					stroke-width={isSelected ? 3 : 2}
					stroke-opacity={isSelected ? 0.35 : 0.22}
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			<line
				x1={guide.pos} y1={0}
				x2={guide.pos} y2={natH}
				stroke={isSelected ? (locked ? '#ef4444' : '#22d3ee') : controller.guidesLineColor}
				stroke-width={Math.max(0.5, Math.min(8, Number.isFinite(controller.guidesLineWidth) ? controller.guidesLineWidth : 1))}
				stroke-opacity={isSelected ? 0.95 : Math.max(0, Math.min(1, (controller.guidesLineOpacity ?? 100) / 100))}
				stroke-dasharray={lineDash(controller.guidesLineType)}
				vector-effect="non-scaling-stroke"
			/>
		{:else}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<line
				x1={0} y1={guide.pos}
				x2={natW} y2={guide.pos}
				stroke="transparent"
				stroke-width={Math.max(10, Math.min(30, (controller.guidesLineWidth || 1) + 10))}
				vector-effect="non-scaling-stroke"
				style={`cursor:${locked ? 'not-allowed' : 'row-resize'}; pointer-events: ${suppressGuideHitTargets ? 'none' : 'stroke'};`}
				onpointerdown={(e) => startGuideDrag(index, 'y', e)}
				onpointerenter={(e) => { hoverGuideIndex = index; updateGuideHitSuppression(e); }}
				onpointermove={updateGuideHitSuppression}
				onpointerleave={() => { if (hoverGuideIndex === index) hoverGuideIndex = null; }}
				oncontextmenu={(e) => onGuideContextMenu(index, e)}
			/>
			{#if isHover || isSelected}
				<line
					x1={0} y1={guide.pos}
					x2={natW} y2={guide.pos}
					stroke={locked ? '#ef4444' : '#22d3ee'}
					stroke-width={isSelected ? 3 : 2}
					stroke-opacity={isSelected ? 0.35 : 0.22}
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			<line
				x1={0} y1={guide.pos}
				x2={natW} y2={guide.pos}
				stroke={isSelected ? (locked ? '#ef4444' : '#22d3ee') : controller.guidesLineColor}
				stroke-width={Math.max(0.5, Math.min(8, Number.isFinite(controller.guidesLineWidth) ? controller.guidesLineWidth : 1))}
				stroke-opacity={isSelected ? 0.95 : Math.max(0, Math.min(1, (controller.guidesLineOpacity ?? 100) / 100))}
				stroke-dasharray={lineDash(controller.guidesLineType)}
				vector-effect="non-scaling-stroke"
			/>
		{/if}
	{/each}

	{#if activeGuideDistances}
		{#if activeGuideDistances.axis === 'x'}
			{@const y = Math.max(30, Math.min(natH - 18, 34))}
			<line x1={activeGuideDistances.leftRef} y1={y} x2={activeGuideDistances.pos} y2={y} stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" />
			<line x1={activeGuideDistances.pos} y1={y} x2={activeGuideDistances.rightRef} y2={y} stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" />
			<line x1={activeGuideDistances.leftRef} y1={y - 4} x2={activeGuideDistances.leftRef} y2={y + 4} stroke="#f59e0b" stroke-width="1.2" vector-effect="non-scaling-stroke" />
			<line x1={activeGuideDistances.pos} y1={y - 5} x2={activeGuideDistances.pos} y2={y + 5} stroke="#f59e0b" stroke-width="1.2" vector-effect="non-scaling-stroke" />
			<line x1={activeGuideDistances.rightRef} y1={y - 4} x2={activeGuideDistances.rightRef} y2={y + 4} stroke="#f59e0b" stroke-width="1.2" vector-effect="non-scaling-stroke" />
		{:else}
			{@const x = Math.max(30, Math.min(natW - 18, 34))}
			<line x1={x} y1={activeGuideDistances.leftRef} x2={x} y2={activeGuideDistances.pos} stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" />
			<line x1={x} y1={activeGuideDistances.pos} x2={x} y2={activeGuideDistances.rightRef} stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" />
			<line x1={x - 4} y1={activeGuideDistances.leftRef} x2={x + 4} y2={activeGuideDistances.leftRef} stroke="#f59e0b" stroke-width="1.2" vector-effect="non-scaling-stroke" />
			<line x1={x - 5} y1={activeGuideDistances.pos} x2={x + 5} y2={activeGuideDistances.pos} stroke="#f59e0b" stroke-width="1.2" vector-effect="non-scaling-stroke" />
			<line x1={x - 4} y1={activeGuideDistances.rightRef} x2={x + 4} y2={activeGuideDistances.rightRef} stroke="#f59e0b" stroke-width="1.2" vector-effect="non-scaling-stroke" />
		{/if}
	{/if}

	{#if controller.draftGuide}
		{#if controller.draftGuide.axis === 'x'}
			<line
				x1={controller.draftGuide.pos} y1={0}
				x2={controller.draftGuide.pos} y2={natH}
				stroke="#00d4ff"
				stroke-width="1"
				stroke-dasharray="4 4"
				vector-effect="non-scaling-stroke"
			/>
		{:else}
			<line
				x1={0} y1={controller.draftGuide.pos}
				x2={natW} y2={controller.draftGuide.pos}
				stroke="#00d4ff"
				stroke-width="1"
				stroke-dasharray="4 4"
				vector-effect="non-scaling-stroke"
			/>
		{/if}
	{/if}
</svg>
	{#if guideGapChip}
		<div
			class="absolute pointer-events-none z-[33] rounded bg-base-300/90 px-1.5 py-0 text-[10px] leading-4 font-mono shadow-sm ring-1 ring-base-content/10 select-none whitespace-nowrap"
			style={`left:${guideGapChip.leftPct}%; top:${guideGapChip.topPct}%; max-width:calc(100% - 12px); transform:${guideGapChip.transform};`}
		>
			{guideGapChip.label}
		</div>
	{/if}
	{#if keyMoveGuideChip}
		<div
			class="absolute pointer-events-none z-[34] rounded bg-primary/85 text-primary-content px-1.5 py-0 text-[10px] leading-4 font-mono shadow-sm ring-1 ring-primary/30 select-none whitespace-nowrap"
			style={`left:${keyMoveGuideChip.leftPct}%; top:${keyMoveGuideChip.topPct}%; transform:${keyMoveGuideChip.transform};`}
		>
			{keyMoveGuideChip.label}
		</div>
	{/if}
{/if}

{#if guideMenu !== null}
	{@const menuIndex = guideMenu.index}
	{@const menuX = guideMenu.x}
	{@const menuY = guideMenu.y}
	{@const menuGuide = controller.guides[menuIndex]}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="absolute z-[60] min-w-[180px] rounded border border-base-300 bg-base-100 shadow-lg py-1 text-xs"
		style={`left:${menuX}px; top:${menuY}px;`}
		onpointerdown={(e) => e.stopPropagation()}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="px-2 py-1 border-b border-base-300/70 flex items-center justify-between cursor-move select-none"
			onpointerdown={onGuideMenuHeaderPointerDown}
		>
			<span class="font-semibold">Guide</span>
			<button
				class="btn btn-ghost btn-xs btn-circle"
				data-guide-menu-close="1"
				title="Close"
				aria-label="Close guide menu"
				onclick={() => closeGuideMenu()}
			>✕</button>
		</div>
		<button class="w-full text-left px-2 py-1 hover:bg-base-200" onclick={() => deleteGuide(menuIndex)}>Delete</button>
		<button class="w-full text-left px-2 py-1 hover:bg-base-200" onclick={() => toggleGuideLock(menuIndex)}>
			{menuGuide?.locked ? '🔒 Unlock' : '🔓 Lock'}
		</button>
		<button class="w-full text-left px-2 py-1 hover:bg-base-200" onclick={() => duplicateGuide(menuIndex)}>Duplicate</button>
	</div>
{/if}

<svelte:window
	onpointerdown={() => closeGuideMenu()}
	onpointermove={onGuideMenuPointerMove}
	onpointerup={onGuideMenuPointerUp}
	onpointercancel={onGuideMenuPointerUp}
	onkeydown={onWindowKeydown}
	onkeyup={onWindowKeyup}
	onblur={onWindowBlur}
/>
