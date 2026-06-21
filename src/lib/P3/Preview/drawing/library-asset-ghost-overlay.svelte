<script lang="ts">
	import type {
		ArrowItem,
		DrawingItem,
		MeasureItem,
		RectItem,
		StrokeItem
	} from './drawing-model';
	import { penToSvgPath } from './tools/tool-pen';
	import { polygonPathD, polygonPoints } from './tools/tool-polygon';
	import { arcToSvgPath, pieToSvgPath } from './tools/tool-arc';
	import { buildMeasureLayoutPx, isDimensionMeasureItem } from './tools/tool-measure';

	interface Props {
		items: DrawingItem[];
		svgW: number;
		svgH: number;
		docToScreenScale: number;
		previewColor?: string;
	}

	let { items, svgW, svgH, docToScreenScale, previewColor = '#3b82f6' }: Props = $props();

	type FlatPreviewItem = Exclude<DrawingItem, { type: 'group' }>;

	function toPxX(x: number): number {
		return Math.max(0, Math.min(svgW, x * svgW));
	}

	function toPxY(y: number): number {
		return Math.max(0, Math.min(svgH, y * svgH));
	}

	function strokePx(width: number): number {
		const safe = Number.isFinite(width) ? width : 1;
		return Math.max(0.8, safe * docToScreenScale);
	}

	function ghostOpacity(itemOpacity: number | undefined, multiplier = 0.42): number {
		const base = Number.isFinite(itemOpacity) ? Math.max(0, Math.min(1, itemOpacity ?? 1)) : 1;
		return Math.max(0.2, Math.min(0.72, base * multiplier));
	}

	function dashArray(dash: string | undefined, w: number): string | undefined {
		if (!dash || dash === 'solid' || dash === 'revision') return undefined;
		if (dash === 'dashed') return `${w * 4} ${w * 2}`;
		if (dash === 'dotted') return `${w} ${w * 2}`;
		if (dash === 'dash-dot') return `${w * 4} ${w * 2} ${w} ${w * 2}`;
		if (dash === 'center') return `${w * 8} ${w * 2} ${w} ${w * 2}`;
		if (dash === 'phantom') return `${w * 8} ${w * 2} ${w} ${w * 2} ${w} ${w * 2}`;
		if (dash === 'hidden') return `${w * 2} ${w * 2}`;
		if (dash === 'break') return `${w * 6} ${w * 2} ${w * 6}`;
		return undefined;
	}

	function lineCap(shape?: 'flat' | 'round'): 'butt' | 'round' {
		return shape === 'round' ? 'round' : 'butt';
	}

	function rectCornerRadiusPx(item: RectItem, rw: number, rh: number): number {
		const ratio = Math.max(0, Math.min(0.5, item.cornerRadius ?? 0));
		return Math.min(rw, rh) * ratio;
	}

	function pointsPath(points: Array<{ x: number; y: number }>, cornerRadius = 0): string {
		if (points.length === 0) return '';
		if (points.length === 1) return `M ${toPxX(points[0].x)} ${toPxY(points[0].y)}`;
		if (cornerRadius <= 0) {
			return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${toPxX(p.x)} ${toPxY(p.y)}`).join(' ');
		}
		const pxPoints = points.map((p) => ({ x: toPxX(p.x), y: toPxY(p.y) }));
		const len = pxPoints.length;
		let d = '';
		for (let i = 0; i < len; i++) {
			const prev = pxPoints[(i - 1 + len) % len];
			const curr = pxPoints[i];
			const next = pxPoints[(i + 1) % len];
			const inDx = curr.x - prev.x;
			const inDy = curr.y - prev.y;
			const outDx = next.x - curr.x;
			const outDy = next.y - curr.y;
			const inLen = Math.hypot(inDx, inDy) || 1;
			const outLen = Math.hypot(outDx, outDy) || 1;
			const r = Math.min(cornerRadius * Math.min(svgW, svgH), inLen * 0.5, outLen * 0.5);
			const sx = curr.x - (inDx / inLen) * r;
			const sy = curr.y - (inDy / inLen) * r;
			const ex = curr.x + (outDx / outLen) * r;
			const ey = curr.y + (outDy / outLen) * r;
			if (i === 0) d += `M ${sx} ${sy}`;
			else d += ` L ${sx} ${sy}`;
			d += ` Q ${curr.x} ${curr.y} ${ex} ${ey}`;
		}
		return `${d} Z`;
	}

	function toPath(stroke: StrokeItem): string {
		if (!stroke.points.length) return '';
		let d = `M ${toPxX(stroke.points[0].x)} ${toPxY(stroke.points[0].y)}`;
		for (let i = 1; i < stroke.points.length; i++) {
			d += ` L ${toPxX(stroke.points[i].x)} ${toPxY(stroke.points[i].y)}`;
		}
		if (stroke.closed && stroke.points.length > 2) d += ' Z';
		return d;
	}

	function toPointsPath(points: Array<{ x: number; y: number }>, closed = false): string {
		if (!points.length) return '';
		let d = `M ${toPxX(points[0].x)} ${toPxY(points[0].y)}`;
		for (let i = 1; i < points.length; i++) {
			d += ` L ${toPxX(points[i].x)} ${toPxY(points[i].y)}`;
		}
		if (closed && points.length > 2) d += ' Z';
		return d;
	}

	function wallLines(item: { x1: number; y1: number; x2: number; y2: number; thickness: number }) {
		const dx = item.x2 - item.x1;
		const dy = item.y2 - item.y1;
		const len = Math.hypot(dx, dy);
		if (len < 0.000001) return null;
		const nx = -dy / len;
		const ny = dx / len;
		const half = Math.max(0.0005, item.thickness * 0.5);
		return {
			a1x: toPxX(item.x1 + nx * half),
			a1y: toPxY(item.y1 + ny * half),
			a2x: toPxX(item.x2 + nx * half),
			a2y: toPxY(item.y2 + ny * half),
			b1x: toPxX(item.x1 - nx * half),
			b1y: toPxY(item.y1 - ny * half),
			b2x: toPxX(item.x2 - nx * half),
			b2y: toPxY(item.y2 - ny * half),
			c1x: toPxX(item.x1),
			c1y: toPxY(item.y1),
			c2x: toPxX(item.x2),
			c2y: toPxY(item.y2)
		};
	}

	function flattenItems(input: DrawingItem[]): FlatPreviewItem[] {
		const out: FlatPreviewItem[] = [];
		for (const item of input) {
			if (item.type === 'group') out.push(...flattenItems(item.children));
			else out.push(item);
		}
		return out;
	}

	const flatItems = $derived(flattenItems(items));

	function measureLine(item: MeasureItem): { x1: number; y1: number; x2: number; y2: number } {
		return {
			x1: toPxX(item.x1),
			y1: toPxY(item.y1),
			x2: toPxX(item.x2),
			y2: toPxY(item.y2)
		};
	}

	function previewStroke(item: FlatPreviewItem): string {
		return previewColor || item.color || '#3b82f6';
	}
</script>

<defs>
	{#each flatItems.filter((item): item is ArrowItem => item.type === 'arrow') as arrowItem (arrowItem.id)}
		<marker id={`ghost-arrow-${arrowItem.id}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
			<path d="M 0 0 L 10 5 L 0 10 z" fill={previewStroke(arrowItem)} fill-opacity={ghostOpacity(arrowItem.opacity, 0.55)}></path>
		</marker>
	{/each}
</defs>

{#each flatItems as item (item.id)}
	{#if item.type === 'stroke'}
		<path d={toPath(item)} fill="none" stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap="round" stroke-linejoin="round" />
	{:else if item.type === 'pen'}
		<path d={penToSvgPath(item.points, svgW, svgH)} fill="none" stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap="round" stroke-linejoin="round" />
	{:else if item.type === 'line' || item.type === 'ruler'}
		<line x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap={item.type === 'line' ? lineCap(item.endShape) : 'round'} stroke-dasharray={item.type === 'line' ? dashArray(item.dash, strokePx(item.width)) : undefined} />
	{:else if item.type === 'measure'}
		{#if isDimensionMeasureItem(item)}
			{@const layout = buildMeasureLayoutPx(item, svgW, svgH, Math.max(1, strokePx(item.width)))}
			{@const tickDx = layout.tickDirPx.x * layout.tickHalfPx}
			{@const tickDy = layout.tickDirPx.y * layout.tickHalfPx}
			<line x1={layout.anchorStartPx.x} y1={layout.anchorStartPx.y} x2={layout.extensionStartOuterPx.x} y2={layout.extensionStartOuterPx.y} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width="1" />
			<line x1={layout.dimensionStartPx.x} y1={layout.dimensionStartPx.y} x2={layout.dimensionEndPx.x} y2={layout.dimensionEndPx.y} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width="1" />
			<line x1={layout.anchorEndPx.x} y1={layout.anchorEndPx.y} x2={layout.extensionEndOuterPx.x} y2={layout.extensionEndOuterPx.y} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width="1" />
			<line x1={layout.dimensionStartPx.x - tickDx} y1={layout.dimensionStartPx.y - tickDy} x2={layout.dimensionStartPx.x + tickDx} y2={layout.dimensionStartPx.y + tickDy} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width="1" />
			<line x1={layout.dimensionEndPx.x - tickDx} y1={layout.dimensionEndPx.y - tickDy} x2={layout.dimensionEndPx.x + tickDx} y2={layout.dimensionEndPx.y + tickDy} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width="1" />
		{:else}
			{@const m = measureLine(item)}
			<line x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap="round" stroke-dasharray="5 4" />
		{/if}
	{:else if item.type === 'wall'}
		{@const wl = wallLines(item)}
		{#if wl}
			<polygon points={`${wl.a1x},${wl.a1y} ${wl.a2x},${wl.a2y} ${wl.b2x},${wl.b2y} ${wl.b1x},${wl.b1y}`} fill={previewStroke(item)} fill-opacity="0.08" stroke="none" />
			<line x1={wl.a1x} y1={wl.a1y} x2={wl.a2x} y2={wl.a2y} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={Math.max(1.2, strokePx(item.width) * 0.55)} stroke-linecap="round" stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
			<line x1={wl.b1x} y1={wl.b1y} x2={wl.b2x} y2={wl.b2y} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={Math.max(1.2, strokePx(item.width) * 0.55)} stroke-linecap="round" stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
			{#if item.showCenterline}
				<line x1={wl.c1x} y1={wl.c1y} x2={wl.c2x} y2={wl.c2y} stroke={previewStroke(item)} stroke-opacity="0.4" stroke-width="1" stroke-dasharray="5 3" />
			{/if}
		{/if}
	{:else if item.type === 'arrow'}
		<line x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap="round" marker-end={item.arrowHead ? `url(#ghost-arrow-${item.id})` : undefined} marker-start={item.startHead ? `url(#ghost-arrow-${item.id})` : undefined} />
	{:else if item.type === 'rect'}
		{@const rw = item.w * svgW}
		{@const rh = item.h * svgH}
		{@const rr = rectCornerRadiusPx(item, rw, rh)}
		<rect x={toPxX(item.x)} y={toPxY(item.y)} width={rw} height={rh} rx={rr} ry={rr} fill={previewStroke(item)} fill-opacity={item.filled ? 0.08 : 0.02} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} transform={item.rotation ? `rotate(${item.rotation},${toPxX(item.x + item.w / 2)},${toPxY(item.y + item.h / 2)})` : undefined} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
	{:else if item.type === 'ellipse'}
		<ellipse cx={toPxX(item.cx)} cy={toPxY(item.cy)} rx={item.rx * svgW} ry={item.ry * svgH} fill={previewStroke(item)} fill-opacity={item.filled ? 0.08 : 0.02} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
	{:else if item.type === 'polygon'}
		{#if Array.isArray(item.points) && item.points.length >= 2}
			<path d={pointsPath(item.points, item.cornerRadius ?? 0)} fill={previewStroke(item)} fill-opacity={item.filled ? 0.08 : 0.02} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
		{:else if (item.cornerRadius ?? 0) > 0}
			<path d={polygonPathD(item.cx, item.cy, item.r, item.sides, item.rotation, svgW, svgH, item.cornerRadius ?? 0)} fill={previewStroke(item)} fill-opacity={item.filled ? 0.08 : 0.02} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
		{:else}
			<polygon points={polygonPoints(item.cx, item.cy, item.r, item.sides, item.rotation, svgW, svgH)} fill={previewStroke(item)} fill-opacity={item.filled ? 0.08 : 0.02} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-dasharray={dashArray(item.dash, strokePx(item.width))} />
		{/if}
	{:else if item.type === 'arc'}
		<path d={arcToSvgPath(item, svgW, svgH)} fill="none" stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap="round" />
	{:else if item.type === 'pie'}
		<path d={pieToSvgPath(item, svgW, svgH)} fill={previewStroke(item)} fill-opacity={item.filled ? 0.08 : 0.02} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} />
	{:else if item.type === 'bezier'}
		<path d={`M ${toPxX(item.x1)} ${toPxY(item.y1)} C ${toPxX(item.cp1x)} ${toPxY(item.cp1y)} ${toPxX(item.cp2x)} ${toPxY(item.cp2y)} ${toPxX(item.x2)} ${toPxY(item.y2)}`} fill="none" stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap="round" />
	{:else if item.type === 'text'}
		<text x={toPxX(item.x)} y={toPxY(item.y)} fill={previewStroke(item)} fill-opacity={ghostOpacity(item.opacity, 0.7)} font-size={Math.max(10, item.fontSize * docToScreenScale)} font-family="system-ui, sans-serif" dominant-baseline="hanging">{item.text}</text>
	{:else if item.type === 'clone'}
		<line x1={toPxX(item.srcX)} y1={toPxY(item.srcY)} x2={toPxX(item.dstX)} y2={toPxY(item.dstY)} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-dasharray="4 3" />
		<circle cx={toPxX(item.srcX)} cy={toPxY(item.srcY)} r={Math.max(4, item.radius * Math.min(svgW, svgH))} fill="none" stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width="1.2" />
		<circle cx={toPxX(item.dstX)} cy={toPxY(item.dstY)} r={Math.max(4, item.radius * Math.min(svgW, svgH))} fill="none" stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width="1.2" />
	{:else if item.type === 'blur' || item.type === 'heal-region'}
		<rect x={toPxX(item.x)} y={toPxY(item.y)} width={item.w * svgW} height={item.h * svgH} fill={previewStroke(item)} fill-opacity="0.06" stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-dasharray="4 3" />
	{:else if item.type === 'mask' || item.type === 'smudge-stroke'}
		<path d={toPointsPath(item.points, item.type === 'mask')} fill={item.type === 'mask' ? previewStroke(item) : 'none'} fill-opacity={item.type === 'mask' ? 0.05 : undefined} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={strokePx(item.width)} stroke-linecap="round" stroke-linejoin="round" />
	{:else if item.type === 'gradient'}
		<line x1={toPxX(item.x1)} y1={toPxY(item.y1)} x2={toPxX(item.x2)} y2={toPxY(item.y2)} stroke={previewStroke(item)} stroke-opacity={ghostOpacity(item.opacity)} stroke-width={Math.max(2, strokePx(item.width))} stroke-dasharray="7 4" stroke-linecap="round" />
	{/if}
{/each}
