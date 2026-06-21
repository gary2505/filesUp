<script lang="ts">
	import type { SmartGuideLine } from './smart-guides-math';

	interface Props {
		guides: SmartGuideLine[];
		svgW: number;
		svgH: number;
	}

	let { guides, svgW, svgH }: Props = $props();

	function toPxX(x: number): number {
		return Math.max(0, Math.min(svgW, x * svgW));
	}

	function toPxY(y: number): number {
		return Math.max(0, Math.min(svgH, y * svgH));
	}
</script>

{#if guides.length > 0 && svgW > 0 && svgH > 0}
	<g pointer-events="none" class="smart-guides-overlay">
		{#each guides as guide, i (`sg-${guide.axis}-${i}-${guide.reason}`)}
			{#if guide.axis === 'x'}
				<line
					x1={toPxX(guide.value)}
					y1={toPxY(guide.spanStart)}
					x2={toPxX(guide.value)}
					y2={toPxY(guide.spanEnd)}
					class="smart-guide-line"
				/>
			{:else}
				<line
					x1={toPxX(guide.spanStart)}
					y1={toPxY(guide.value)}
					x2={toPxX(guide.spanEnd)}
					y2={toPxY(guide.value)}
					class="smart-guide-line"
				/>
			{/if}
		{/each}
	</g>
{/if}

<style>
	.smart-guide-line {
		stroke: #00d4ff;
		stroke-width: 1;
		stroke-opacity: 0.92;
		stroke-dasharray: 4 3;
		filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.55));
	}
</style>
