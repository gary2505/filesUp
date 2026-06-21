<!--
FILE: src/lib/P3/Preview/drawing/workspace-grid.svelte
USED BY: P3-preview.svelte
PURPOSE: Grid overlay rendered on top of the image in image-pixel coordinates.
TRIGGER: Visible when drawingController.gridVisible === true.
-->
<script lang="ts">
	interface Props {
		/** Natural image width in pixels */
		natW: number;
		/** Natural image height in pixels */
		natH: number;
		/** Grid cell size in image pixels */
		gridSize: number;
		/** Major line every N cells */
		majorEvery: number;
		/** Show minor grid lines */
		showMinor: boolean;
		/** Current zoom level */
		zoom: number;
		/** Minor grid color (hex/rgb/css color) */
		minorColor?: string;
		/** Major grid color (hex/rgb/css color) */
		majorColor?: string;
		/** Minor line width in px */
		minorLineWidth?: number;
		/** Minor line style */
		minorLineType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
		/** Minor line opacity 0..100 */
		minorOpacity?: number;
		/** Major line width in px */
		majorLineWidth?: number;
		/** Major line style */
		majorLineType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
		/** Major line opacity 0..100 */
		majorOpacity?: number;
		/** Center line width in px (0 disables center lines) */
		centerLineWidth?: number;
		/** Center line style */
		centerLineType?: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom';
		/** Center line color */
		centerLineColor?: string;
		/** Center line opacity 0..100 */
		centerLineOpacity?: number;
		/** Grid offset in image pixels */
		offsetX?: number;
		/** Grid offset in image pixels */
		offsetY?: number;
		/** Isometric grid family selection */
		gridType?: 'square' | 'trixels' | 'ramp-right' | 'ramp-left' | 'ramp-forward' | 'shards';
	}

	let {
		natW,
		natH,
		gridSize,
		majorEvery,
		showMinor,
		zoom,
		minorColor = '#7f8799',
		majorColor = '#7f8799',
		minorLineWidth = 1,
		minorLineType = 'dotted',
		minorOpacity = 100,
		majorLineWidth = 1,
		majorLineType = 'solid',
		majorOpacity = 100,
		centerLineWidth = 0,
		centerLineType = 'center',
		centerLineColor = '#7f8799',
		centerLineOpacity = 100,
		offsetX = 0,
		offsetY = 0,
		gridType = 'square'
	}: Props = $props();

	const cellScreenPx = $derived(gridSize * zoom);

	// Skip drawing minor lines if they'd be < 4px apart on screen
	const shouldShowMinor = $derived(showMinor && cellScreenPx >= 4);
	// Skip major lines if they'd be < 4px apart on screen
	const shouldShowMajor = $derived(cellScreenPx * majorEvery >= 4);
	const isSquareGrid = $derived(gridType === 'square');

	function mod(value: number, base: number): number {
		if (!Number.isFinite(value) || !Number.isFinite(base) || base === 0) return 0;
		const r = value % base;
		return r < 0 ? r + base : r;
	}

	function toRgba(hexOrCss: string, alpha: number): string {
		const raw = (hexOrCss || '').trim();
		if (raw.startsWith('#')) {
			const c = raw.slice(1);
			if (c.length === 3) {
				const r = parseInt(c[0] + c[0], 16) || 0;
				const g = parseInt(c[1] + c[1], 16) || 0;
				const b = parseInt(c[2] + c[2], 16) || 0;
				return `rgba(${r}, ${g}, ${b}, ${alpha})`;
			}
			if (c.length >= 6) {
				const r = parseInt(c.slice(0, 2), 16) || 0;
				const g = parseInt(c.slice(2, 4), 16) || 0;
				const b = parseInt(c.slice(4, 6), 16) || 0;
				return `rgba(${r}, ${g}, ${b}, ${alpha})`;
			}
		}
		return raw;
	}

	function isMajorIndex(index: number): boolean {
		const safeMajor = Math.max(1, Math.round(majorEvery || 1));
		return mod(index, safeMajor) === 0;
	}

	function buildMinorLines(): string {
		if (!shouldShowMinor || !shouldShowMajor || !isSquareGrid) return '';
		const parts: string[] = [];
		const safeGrid = Math.max(1, gridSize);
		const kxStart = Math.floor((0 - offsetX) / safeGrid) - 1;
		const kxEnd = Math.ceil((natW - offsetX) / safeGrid) + 1;
		for (let k = kxStart; k <= kxEnd; k++) {
			if (isMajorIndex(k)) continue;
			const x = offsetX + k * safeGrid;
			if (x <= 0 || x >= natW) continue;
			parts.push(`M${x} 0V${natH}`);
		}
		const kyStart = Math.floor((0 - offsetY) / safeGrid) - 1;
		const kyEnd = Math.ceil((natH - offsetY) / safeGrid) + 1;
		for (let k = kyStart; k <= kyEnd; k++) {
			if (isMajorIndex(k)) continue;
			const y = offsetY + k * safeGrid;
			if (y <= 0 || y >= natH) continue;
			parts.push(`M0 ${y}H${natW}`);
		}
		return parts.join('');
	}

	function buildMajorLines(): string {
		if (!shouldShowMajor || !isSquareGrid) return '';
		const parts: string[] = [];
		const safeGrid = Math.max(1, gridSize);
		const kxStart = Math.floor((0 - offsetX) / safeGrid) - 1;
		const kxEnd = Math.ceil((natW - offsetX) / safeGrid) + 1;
		for (let k = kxStart; k <= kxEnd; k++) {
			if (!isMajorIndex(k)) continue;
			const x = offsetX + k * safeGrid;
			if (x <= 0 || x >= natW) continue;
			parts.push(`M${x} 0V${natH}`);
		}
		const kyStart = Math.floor((0 - offsetY) / safeGrid) - 1;
		const kyEnd = Math.ceil((natH - offsetY) / safeGrid) + 1;
		for (let k = kyStart; k <= kyEnd; k++) {
			if (!isMajorIndex(k)) continue;
			const y = offsetY + k * safeGrid;
			if (y <= 0 || y >= natH) continue;
			parts.push(`M0 ${y}H${natW}`);
		}
		return parts.join('');
	}

	function clipLineBySlope(m: number, b: number): [number, number, number, number] | null {
		const pts: Array<{ x: number; y: number }> = [];
		const pushIfInside = (x: number, y: number): void => {
			if (x >= 0 && x <= natW && y >= 0 && y <= natH) pts.push({ x, y });
		};

		pushIfInside(0, b);
		pushIfInside(natW, m * natW + b);
		if (Math.abs(m) > 1e-6) {
			pushIfInside(-b / m, 0);
			pushIfInside((natH - b) / m, natH);
		}

		if (pts.length < 2) return null;
		for (let i = 0; i < pts.length; i++) {
			for (let j = i + 1; j < pts.length; j++) {
				const a = pts[i];
				const c = pts[j];
				if (Math.hypot(a.x - c.x, a.y - c.y) > 1e-3) return [a.x, a.y, c.x, c.y];
			}
		}
		return null;
	}

	function buildIsoFamilies(): Array<{ slope: number; spacing: number }> {
		const rt3 = Math.sqrt(3);
		switch (gridType) {
			case 'ramp-right':
				return [{ slope: 0, spacing: gridSize }, { slope: -rt3, spacing: gridSize }];
			case 'ramp-left':
				return [{ slope: 0, spacing: gridSize }, { slope: rt3, spacing: gridSize }];
			case 'ramp-forward':
				return [{ slope: rt3, spacing: gridSize }, { slope: -rt3, spacing: gridSize }];
			case 'shards':
				return [{ slope: rt3, spacing: gridSize }];
			case 'trixels':
			default:
				return [{ slope: 0, spacing: gridSize }, { slope: rt3, spacing: gridSize }, { slope: -rt3, spacing: gridSize }];
		}
	}

	function buildIsoPath(includeMajor: boolean): string {
		if (isSquareGrid) return '';
		if (!shouldShowMajor) return '';
		if (!includeMajor && !shouldShowMinor) return '';
		const paths: string[] = [];
		const safeGrid = Math.max(1, gridSize);
		for (const fam of buildIsoFamilies()) {
			if (Math.abs(fam.slope) < 1e-6) {
				const kStart = Math.floor((0 - offsetY) / safeGrid) - 2;
				const kEnd = Math.ceil((natH - offsetY) / safeGrid) + 2;
				for (let k = kStart; k <= kEnd; k++) {
					const isMajor = isMajorIndex(k);
					if (includeMajor !== isMajor) continue;
					const y = offsetY + k * safeGrid;
					if (y <= 0 || y >= natH) continue;
					paths.push(`M0 ${y}H${natW}`);
				}
				continue;
			}

			const spacingB = fam.spacing * Math.sqrt(1 + fam.slope * fam.slope);
			const bBase = offsetY - fam.slope * offsetX;
			const bValues = [0, natH, -fam.slope * natW, natH - fam.slope * natW];
			const bMin = Math.min(...bValues);
			const bMax = Math.max(...bValues);
			const kStart = Math.floor((bMin - bBase) / spacingB) - 2;
			const kEnd = Math.ceil((bMax - bBase) / spacingB) + 2;

			for (let k = kStart; k <= kEnd; k++) {
				const isMajor = isMajorIndex(k);
				if (includeMajor !== isMajor) continue;
				const b = bBase + k * spacingB;
				const seg = clipLineBySlope(fam.slope, b);
				if (!seg) continue;
				paths.push(`M${seg[0]} ${seg[1]}L${seg[2]} ${seg[3]}`);
			}
		}
		return paths.join('');
	}

	const minorPath = $derived(buildMinorLines());
	const majorPath = $derived(buildMajorLines());
	const isoMinorPath = $derived(buildIsoPath(false));
	const isoMajorPath = $derived(buildIsoPath(true));
	const minorStroke = $derived(toRgba(minorColor, 1));
	const majorStroke = $derived(toRgba(majorColor, 1));
	const minorStrokeWidth = $derived(Math.max(0.5, Math.min(8, Number.isFinite(minorLineWidth) ? minorLineWidth : 1)));
	const majorStrokeWidth = $derived(Math.max(0.5, Math.min(8, Number.isFinite(majorLineWidth) ? majorLineWidth : 1)));
	const minorStrokeOpacity = $derived(Math.max(0, Math.min(1, (Number.isFinite(minorOpacity) ? minorOpacity : 100) / 100)));
	const majorStrokeOpacity = $derived(Math.max(0, Math.min(1, (Number.isFinite(majorOpacity) ? majorOpacity : 100) / 100)));
	function lineDash(type: 'solid' | 'dashed' | 'dash-dot' | 'dotted' | 'center' | 'phantom' | undefined): string | undefined {
		switch (type) {
			case 'dashed': return '6 4';
			case 'dash-dot': return '8 3 1.5 3';
			case 'dotted': return '1.2 2.4';
			case 'center': return '10 3 2 3';
			case 'phantom': return '10 3 2 3 2 3';
			default: return undefined;
		}
	}
	const minorDash = $derived(lineDash(minorLineType));
	const majorDash = $derived(lineDash(majorLineType));
	const centerDash = $derived(lineDash(centerLineType));
	const centerPath = $derived(`M${natW / 2} 0V${natH}M0 ${natH / 2}H${natW}`);
	const centerStroke = $derived(toRgba(centerLineColor, 1));
	const centerStrokeWidth = $derived(Math.max(0, Math.min(8, Number.isFinite(centerLineWidth) ? centerLineWidth : 0)));
	const centerStrokeOpacity = $derived(Math.max(0, Math.min(1, (Number.isFinite(centerLineOpacity) ? centerLineOpacity : 100) / 100)));
</script>

{#if natW > 0 && natH > 0}
	<svg
		class="absolute inset-0 w-full h-full z-[28] pointer-events-none"
		viewBox={`0 0 ${natW} ${natH}`}
		preserveAspectRatio="none"
	>
		{#if minorPath || isoMinorPath}
			<path
				d={isSquareGrid ? minorPath : isoMinorPath}
				fill="none"
				stroke={minorStroke}
				stroke-width={minorStrokeWidth}
				stroke-opacity={minorStrokeOpacity}
				stroke-dasharray={minorDash}
				vector-effect="non-scaling-stroke"
			/>
		{/if}
		{#if majorPath || isoMajorPath}
			<path
				d={isSquareGrid ? majorPath : isoMajorPath}
				fill="none"
				stroke={majorStroke}
				stroke-width={majorStrokeWidth}
				stroke-opacity={majorStrokeOpacity}
				stroke-dasharray={majorDash}
				vector-effect="non-scaling-stroke"
			/>
		{/if}
		{#if centerStrokeWidth > 0}
			<path
				d={centerPath}
				fill="none"
				stroke={centerStroke}
				stroke-width={centerStrokeWidth}
				stroke-opacity={centerStrokeOpacity}
				stroke-dasharray={centerDash}
				vector-effect="non-scaling-stroke"
			/>
		{/if}
	</svg>
{/if}
