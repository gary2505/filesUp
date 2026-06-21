<!--
  FILE: src/lib/P3/Preview/straighten-ruler.svelte
  Horizontal angle ruler for fine straighten adjustments: -45°..+45°.

  Interaction:
    • Pointer drag (left↔right maps to ±45°)
    • ArrowLeft / ArrowRight keys  → ±0.1°  (Shift → ±1°)
    • 0 key → reset to 0°
    • Reset button appears when angle ≠ 0

  USED BY: P3-preview.svelte (shown below image when transform.straightenOpen)
-->
<script lang="ts">
	interface Props {
		angle:    number;
		onchange: (deg: number) => void;
		onclose?: () => void;
	}

	const { angle, onchange, onclose }: Props = $props();

	// ─── Config ──────────────────────────────────────────────────────────────

	const MIN = -45, MAX = 45;
	/** Pixels needed to traverse the full ±45° range */
	const TOTAL_PX = 400;
	const DEG_PER_PX = (MAX - MIN) / TOTAL_PX;   // 0.225 deg/px

	// ─── Ticks ───────────────────────────────────────────────────────────────
	// Build tick list once (not reactive – static geometry)
	const TICK_STEP = 1;
	const ticks: { deg: number; major: boolean; labeled: boolean }[] = [];
	for (let d = MIN; d <= MAX; d += TICK_STEP) {
		const major   = d % 5 === 0;
		const labeled = d % 10 === 0;
		ticks.push({ deg: d, major, labeled });
	}

	// ─── Ruler pixel width ───────────────────────────────────────────────────
	const rulerWidth = TOTAL_PX;
	/** Convert a degree value to an x-offset within the ruler */
	function degToX(d: number): number {
		return ((d - MIN) / (MAX - MIN)) * rulerWidth;
	}

	// ─── Drag state ──────────────────────────────────────────────────────────
	let sliderEl: HTMLDivElement | null = $state(null);
	let dragging   = $state(false);
	let dragStartX = 0;
	let dragStartAngle = 0;

	// Auto-focus the slider whenever this component is rendered
	$effect(() => {
		sliderEl?.focus();
	});

	function pDown(e: PointerEvent) {
		dragging       = true;
		dragStartX     = e.clientX;
		dragStartAngle = angle;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function pMove(e: PointerEvent) {
		if (!dragging) return;
		const delta = (e.clientX - dragStartX) * DEG_PER_PX;
		const next  = Math.max(MIN, Math.min(MAX, dragStartAngle + delta));
		onchange(Math.round(next * 10) / 10);  // 0.1° resolution
	}

	function pUp(e: PointerEvent) {
		dragging = false;
		(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
	}

	// ─── Keyboard ────────────────────────────────────────────────────────────
	function onKeydown(e: KeyboardEvent) {
		const step = e.shiftKey ? 1 : 0.1;
		if      (e.key === 'ArrowLeft')  { e.preventDefault(); e.stopPropagation(); onchange(Math.max(MIN, Math.round((angle - step) * 10) / 10)); }
		else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); onchange(Math.min(MAX, Math.round((angle + step) * 10) / 10)); }
		else if (e.key === '0')          { e.preventDefault(); e.stopPropagation(); onchange(0); }
		else if (e.key === 'Escape')     { e.preventDefault(); e.stopPropagation(); onclose?.(); }
	}

	// ─── Derived display ─────────────────────────────────────────────────────
	const displayAngle = $derived(
		angle === 0 ? '0°' :
		angle  > 0  ? `+${angle.toFixed(1)}°` :
		              `${angle.toFixed(1)}°`
	);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="flex flex-col items-center gap-1.5 py-2 select-none"
	role="group"
	aria-label="Straighten ruler"
	data-rotate-companion
>
	<!-- Label row -->
	<div class="flex items-center gap-3 text-xs text-base-content/70">
		<span>Straighten</span>
		<span class="font-mono font-semibold text-base-content w-14 text-center">{displayAngle}</span>
		{#if angle !== 0}
			<button
				class="btn btn-ghost btn-xs"
				onclick={() => onchange(0)}
				aria-label="Reset angle"
			>Reset</button>
		{/if}
	</div>

	<!-- Ruler track -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="relative cursor-ew-resize overflow-hidden rounded bg-base-300 border border-base-content/10"
		style="width:{rulerWidth}px; height:48px;"
		tabindex="0"
		role="slider"
		aria-valuemin={MIN}
		aria-valuemax={MAX}
		aria-valuenow={angle}
		aria-label="Straighten angle"
		bind:this={sliderEl}
		onpointerdown={pDown}
		onpointermove={pMove}
		onpointerup={pUp}
		onkeydown={onKeydown}
	>
		<!-- Tick marks (SVG) -->
		<svg class="absolute inset-0" width={rulerWidth} height="48" aria-hidden="true">
			{#each ticks as t}
				{@const x = degToX(t.deg)}
				{@const isZero = t.deg === 0}
				<!-- tick line -->
				<line
					x1={x} y1={48}
					x2={x} y2={t.major ? (isZero ? 12 : 24) : 36}
					stroke={isZero ? 'oklch(var(--p))' : 'oklch(var(--bc)/0.4)'}
					stroke-width={isZero ? 2 : 1}
				/>
				{#if t.labeled}
					<text
						x={x} y={10}
						text-anchor="middle"
						font-size="8"
						fill={isZero ? 'oklch(var(--p))' : 'oklch(var(--bc)/0.5)'}
					>{t.deg}</text>
				{/if}
			{/each}
		</svg>

		<!-- Current-angle indicator line (centred viewport) -->
		<div
			class="absolute top-0 bottom-0 w-0.5 bg-primary pointer-events-none"
			style="left:{degToX(angle) - 1}px;"
		></div>
	</div>

	<p class="text-[10px] text-base-content/40">Drag or ← → keys (Shift for 1°) • 0 to reset</p>
</div>
