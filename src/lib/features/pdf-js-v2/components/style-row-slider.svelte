<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/style-row-slider.svelte
PURPOSE: Reusable label + range slider + number input row for PDF style popups.
CRITICAL:
  1) oninput fires on both range and number change.
  2) pct drives the CSS gradient fill — must be 0–100.
  3) sliderClass defaults to 'popup-slider' (shape); pass 'line-popup-slider' etc. for other tools.
====================================================================
-->
<script lang="ts">
	interface Props {
		label: string;
		min: number;
		max: number;
		step?: number;
		value: number;
		pct: number;
		numWidth?: string;
		sliderClass?: string;
		oninput: (v: number) => void;
	}

	let {
		label,
		min,
		max,
		step = 1,
		value,
		pct,
		numWidth = 'w-10',
		sliderClass = 'popup-slider',
		oninput,
	}: Props = $props();
</script>

<!-- 🔍 SEARCH: "style-row-slider" - reusable slider row used by all PDF style popups -->
<div class="flex items-center gap-1">
	<span class="text-[11px] opacity-80 w-10 shrink-0">{label}</span>
	<input
		type="range"
		{min}
		{max}
		{step}
		class="{sliderClass} flex-1 min-w-0"
		style="--pct:{pct}%"
		{value}
		oninput={(e) => oninput(Number((e.target as HTMLInputElement).value))}
	/>
	<input
		type="number"
		{min}
		{max}
		{step}
		class="input input-xs {numWidth} text-center no-spin border-none rounded-[4px] bg-base-100 px-0 text-[11px] shrink-0"
		{value}
		oninput={(e) => oninput(Number((e.target as HTMLInputElement).value))}
	/>
</div>
