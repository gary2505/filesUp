 import { clamp01, type BitmapEraseClipMode, type BitmapEraseClipPart, type BitmapEraseOp, type PointN } from '../drawing-model';

export interface ApplyBitmapEraseOptions {
	supportsTransparency?: boolean;
	backgroundColor?: string;
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function toFinite(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizePoint(value: unknown): PointN | null {
	if (!value || typeof value !== 'object') return null;
	const rec = value as Record<string, unknown>;
	const x = clamp01(toFinite(rec.x, NaN));
	const y = clamp01(toFinite(rec.y, NaN));
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	return { x, y };
}

function normalizeClipMode(value: unknown): BitmapEraseClipMode | undefined {
	if (
		value === 'rect' ||
		value === 'ellipse' ||
		value === 'lasso' ||
		value === 'polygon' ||
		value === 'wand'
	) {
		return value;
	}
	return undefined;
}

function normalizeClipPart(value: unknown): BitmapEraseClipPart | null {
	if (!value || typeof value !== 'object') return null;
	const rec = value as Record<string, unknown>;
	const minX = clamp01(toFinite(rec.minX, NaN));
	const minY = clamp01(toFinite(rec.minY, NaN));
	const maxX = clamp01(toFinite(rec.maxX, NaN));
	const maxY = clamp01(toFinite(rec.maxY, NaN));
	if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) return null;
	if (maxX - minX < 0.0005 || maxY - minY < 0.0005) return null;
	return { minX, minY, maxX, maxY };
}

function normalizeClipParts(value: unknown): BitmapEraseClipPart[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const clipParts = value
		.map((part) => normalizeClipPart(part))
		.filter((part): part is BitmapEraseClipPart => !!part);
	return clipParts.length > 0 ? clipParts : undefined;
}

function normalizeStrokeOp(value: Record<string, unknown>): BitmapEraseOp | null {
	const rawPoints = Array.isArray(value.points) ? value.points : [];
	const points = rawPoints
		.map((point) => normalizePoint(point))
		.filter((point): point is PointN => !!point);
	if (points.length === 0) return null;
	const clipMode = normalizeClipMode(value.clipMode);
	const clipParts = normalizeClipParts(value.clipParts);
	// 🔍 SEARCH: "bitmap op width clamp" | "history commit" - preserves document-space eraser widths from snapshots/projects
	// CRITICAL for next agent:
	// 1) Bitmap stroke op width is image/document-space units, not legacy screen px.
	// 2) Do not clamp to 99, otherwise restored large-image eraser strokes become too small.
	// 3) do-not-break rule: keep lower bound >= 1 for deterministic replay.
	return {
		kind: 'stroke',
		points,
		width: clamp(Math.round(toFinite(value.width, 12)), 1, 4096),
		hardness: clamp(toFinite(value.hardness, 0.85), 0.05, 1),
		opacity: clamp(toFinite(value.opacity, 1), 0.01, 1),
		...(clipMode ? { clipMode } : {}),
		...(clipParts ? { clipParts } : {})
	};
}

function normalizeMagicOp(value: Record<string, unknown>): BitmapEraseOp | null {
	const x = clamp01(toFinite(value.x, NaN));
	const y = clamp01(toFinite(value.y, NaN));
	if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
	const clipMode = normalizeClipMode(value.clipMode);
	const clipParts = normalizeClipParts(value.clipParts);
	return {
		kind: 'magic',
		x,
		y,
		tolerance: clamp(Math.round(toFinite(value.tolerance, 64)), 0, 255),
		contiguous: value.contiguous !== false,
		opacity: clamp(toFinite(value.opacity, 1), 0.01, 1),
		...(clipMode ? { clipMode } : {}),
		...(clipParts ? { clipParts } : {})
	};
}

export function normalizeBitmapEraseOps(value: unknown): BitmapEraseOp[] {
	if (!Array.isArray(value)) return [];
	const out: BitmapEraseOp[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== 'object') continue;
		const rec = entry as Record<string, unknown>;
		if (rec.kind === 'stroke') {
			const normalized = normalizeStrokeOp(rec);
			if (normalized) out.push(normalized);
			continue;
		}
		if (rec.kind === 'magic') {
			const normalized = normalizeMagicOp(rec);
			if (normalized) out.push(normalized);
		}
	}
	return out;
}

// 🔍 SEARCH: "selection state" | "hit test order" - geometry predicate shared by stroke/magic erase clipping
// CRITICAL for next agent:
// 1) Polygon mode intentionally mirrors ellipse-style bounds clipping (current area-selection behavior).
// 2) Clip coordinates are normalized [0..1], never screen pixels.
// 3) do-not-break rule: keep this predicate aligned with controller area-selection hit logic.
function pointInsideClipPart(x: number, y: number, part: BitmapEraseClipPart, mode: BitmapEraseClipMode): boolean {
	if (mode === 'ellipse' || mode === 'polygon') {
		const cx = (part.minX + part.maxX) * 0.5;
		const cy = (part.minY + part.maxY) * 0.5;
		const rx = Math.max(0.000001, (part.maxX - part.minX) * 0.5);
		const ry = Math.max(0.000001, (part.maxY - part.minY) * 0.5);
		const nx = (x - cx) / rx;
		const ny = (y - cy) / ry;
		return (nx * nx + ny * ny) <= 1;
	}
	return x >= part.minX && x <= part.maxX && y >= part.minY && y <= part.maxY;
}

function pointInsideAnyClip(x: number, y: number, mode: BitmapEraseClipMode | undefined, clipParts: BitmapEraseClipPart[] | undefined): boolean {
	if (!clipParts || clipParts.length === 0) return true;
	const effectiveMode = mode ?? 'rect';
	return clipParts.some((part) => pointInsideClipPart(x, y, part, effectiveMode));
}

function pixelInsideAnyClip(x: number, y: number, width: number, height: number, mode: BitmapEraseClipMode | undefined, clipParts: BitmapEraseClipPart[] | undefined): boolean {
	if (!clipParts || clipParts.length === 0) return true;
	const normX = width <= 1 ? 0 : (x / (width - 1));
	const normY = height <= 1 ? 0 : (y / (height - 1));
	return pointInsideAnyClip(normX, normY, mode, clipParts);
}

function applyClipPath(ctx: CanvasRenderingContext2D, width: number, height: number, mode: BitmapEraseClipMode, clipParts: BitmapEraseClipPart[]): void {
	ctx.beginPath();
	for (const part of clipParts) {
		const minX = clamp01(part.minX) * width;
		const minY = clamp01(part.minY) * height;
		const w = Math.max(0.0001, (part.maxX - part.minX) * width);
		const h = Math.max(0.0001, (part.maxY - part.minY) * height);
		if (mode === 'ellipse' || mode === 'polygon') {
			ctx.ellipse(minX + (w * 0.5), minY + (h * 0.5), w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
			continue;
		}
		ctx.rect(minX, minY, w, h);
	}
}

function withClipMask(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	mode: BitmapEraseClipMode | undefined,
	clipParts: BitmapEraseClipPart[] | undefined,
	render: () => boolean
): boolean {
	if (!clipParts || clipParts.length === 0) return render();
	ctx.save();
	applyClipPath(ctx, width, height, mode ?? 'rect', clipParts);
	ctx.clip();
	try {
		return render();
	} finally {
		ctx.restore();
	}
}

function resolveOpaqueBackgroundColor(color: string | undefined): string {
	if (!color) return '#ffffff';
	const raw = color.trim();
	if (!raw || raw.toLowerCase() === 'transparent') return '#ffffff';

	if (raw.startsWith('#')) {
		let hex = raw.slice(1);
		if (hex.length === 3 || hex.length === 4) {
			hex = hex.slice(0, 3).split('').map((ch) => ch + ch).join('');
		}
		if (hex.length === 8) hex = hex.slice(0, 6);
		if (hex.length === 6) return `#${hex}`;
	}

	const rgbMatch = raw.match(/^rgba?\(([^)]+)\)$/i);
	if (rgbMatch) {
		const parts = rgbMatch[1].split(',').map((v) => Number.parseFloat(v.trim()));
		if (parts.length >= 3) {
			const r = clamp(Math.round(parts[0] ?? 0), 0, 255);
			const g = clamp(Math.round(parts[1] ?? 0), 0, 255);
			const b = clamp(Math.round(parts[2] ?? 0), 0, 255);
			return `rgb(${r}, ${g}, ${b})`;
		}
	}

	return raw;
}

// 🔍 SEARCH: "selection state" | "history commit" - fills erased transparent holes when target format has no alpha channel
// CRITICAL for next agent:
// 1) Use destination-over so existing non-transparent pixels remain untouched.
// 2) Keep fallback color opaque (alpha stripped) to avoid semi-transparent artifacts.
// 3) do-not-break rule: only run this when caller explicitly reports no transparency support.
function applyNonTransparentFallback(ctx: CanvasRenderingContext2D, width: number, height: number, backgroundColor: string | undefined): void {
	ctx.save();
	ctx.globalCompositeOperation = 'destination-over';
	ctx.fillStyle = resolveOpaqueBackgroundColor(backgroundColor);
	ctx.fillRect(0, 0, width, height);
	ctx.restore();
}

function pointToPixel(point: PointN, width: number, height: number): { x: number; y: number } {
	return {
		x: clamp01(point.x) * Math.max(1, width - 1),
		y: clamp01(point.y) * Math.max(1, height - 1)
	};
}

function eraseStamp(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, hardness: number, opacity: number): void {
	const safeRadius = Math.max(0.75, radius);
	const safeHardness = clamp(hardness, 0.05, 1);
	const safeOpacity = clamp(opacity, 0.01, 1);
	if (safeHardness >= 0.98) {
		ctx.fillStyle = `rgba(0, 0, 0, ${safeOpacity})`;
		ctx.beginPath();
		ctx.arc(x, y, safeRadius, 0, Math.PI * 2);
		ctx.fill();
		return;
	}

	const innerRadius = Math.max(0.5, safeRadius * safeHardness);
	const gradient = ctx.createRadialGradient(x, y, innerRadius, x, y, safeRadius);
	const edgeStop = clamp(innerRadius / safeRadius, 0.05, 0.95);
	gradient.addColorStop(0, `rgba(0, 0, 0, ${safeOpacity})`);
	gradient.addColorStop(edgeStop, `rgba(0, 0, 0, ${safeOpacity * 0.7})`);
	gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
	ctx.fillStyle = gradient;
	ctx.beginPath();
	ctx.arc(x, y, safeRadius, 0, Math.PI * 2);
	ctx.fill();
}

function eraseStrokeOp(ctx: CanvasRenderingContext2D, width: number, height: number, op: Extract<BitmapEraseOp, { kind: 'stroke' }>): boolean {
	if (op.points.length === 0) return false;
	const baseRadius = Math.max(0.85, Math.max(1, op.width) * 0.5);
	const hardnessScale = 0.75 + (1 - clamp(op.hardness, 0.05, 1)) * 0.6;
	const opacityScale = 0.75 + clamp(op.opacity, 0.01, 1) * 0.5;
	const radius = Math.max(0.85, baseRadius * hardnessScale * opacityScale);

	ctx.save();
	ctx.globalCompositeOperation = 'destination-out';

	let changed = false;
	const first = pointToPixel(op.points[0], width, height);
	eraseStamp(ctx, first.x, first.y, radius, op.hardness, op.opacity);
	changed = true;

	for (let i = 1; i < op.points.length; i++) {
		const a = pointToPixel(op.points[i - 1], width, height);
		const b = pointToPixel(op.points[i], width, height);
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const distance = Math.hypot(dx, dy);
		const steps = Math.max(1, Math.ceil(distance / Math.max(0.75, radius * 0.33)));
		for (let step = 1; step <= steps; step++) {
			const t = step / steps;
			eraseStamp(ctx, a.x + dx * t, a.y + dy * t, radius, op.hardness, op.opacity);
		}
		changed = true;
	}

	ctx.restore();
	return changed;
}

function colorDistanceRgba(
	aR: number,
	aG: number,
	aB: number,
	aA: number,
	bR: number,
	bG: number,
	bB: number,
	bA: number
): number {
	const dr = aR - bR;
	const dg = aG - bG;
	const db = aB - bB;
	const da = (aA - bA) * 0.7;
	return Math.sqrt(dr * dr + dg * dg + db * db + da * da);
}

function eraseMagicOp(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	op: Extract<BitmapEraseOp, { kind: 'magic' }>,
	clipMode?: BitmapEraseClipMode,
	clipParts?: BitmapEraseClipPart[]
): boolean {
	const safeW = Math.max(1, Math.round(width));
	const safeH = Math.max(1, Math.round(height));
	const seedX = Math.max(0, Math.min(safeW - 1, Math.round(clamp01(op.x) * (safeW - 1))));
	const seedY = Math.max(0, Math.min(safeH - 1, Math.round(clamp01(op.y) * (safeH - 1))));
	if (!pixelInsideAnyClip(seedX, seedY, safeW, safeH, clipMode, clipParts)) return false;
	const imageData = ctx.getImageData(0, 0, safeW, safeH);
	const data = imageData.data;
	const tolerance = clamp(op.tolerance, 0, 255);
	const eraseOpacity = clamp(op.opacity, 0.01, 1);
	const eraseFactor = 1 - eraseOpacity;

	const seedIndex = (seedY * safeW + seedX) * 4;
	const targetR = data[seedIndex] ?? 0;
	const targetG = data[seedIndex + 1] ?? 0;
	const targetB = data[seedIndex + 2] ?? 0;
	const targetA = data[seedIndex + 3] ?? 0;

	let changed = false;

	const applyEraseAt = (idx: number): void => {
		const alpha = data[idx + 3] ?? 0;
		const nextAlpha = eraseOpacity >= 0.995 ? 0 : Math.max(0, Math.round(alpha * eraseFactor));
		if (nextAlpha === alpha) return;
		data[idx + 3] = nextAlpha;
		changed = true;
	};

	const matchesTargetAt = (idx: number): boolean => {
		const r = data[idx] ?? 0;
		const g = data[idx + 1] ?? 0;
		const b = data[idx + 2] ?? 0;
		const a = data[idx + 3] ?? 0;
		return colorDistanceRgba(targetR, targetG, targetB, targetA, r, g, b, a) <= tolerance;
	};

	if (!op.contiguous) {
		for (let y = 0; y < safeH; y++) {
			for (let x = 0; x < safeW; x++) {
				if (!pixelInsideAnyClip(x, y, safeW, safeH, clipMode, clipParts)) continue;
				const idx = (y * safeW + x) * 4;
				if (!matchesTargetAt(idx)) continue;
				applyEraseAt(idx);
			}
		}
		if (changed) ctx.putImageData(imageData, 0, 0);
		return changed;
	}

	const visited = new Uint8Array(safeW * safeH);
	const queueX: number[] = [seedX];
	const queueY: number[] = [seedY];
	visited[seedY * safeW + seedX] = 1;

	while (queueX.length > 0) {
		const x = queueX.shift();
		const y = queueY.shift();
		if (x == null || y == null) break;
		if (!pixelInsideAnyClip(x, y, safeW, safeH, clipMode, clipParts)) continue;
		const idx = (y * safeW + x) * 4;
		if (!matchesTargetAt(idx)) continue;
		applyEraseAt(idx);

		const neighbors = [
			{x: x - 1, y},
			{x: x + 1, y},
			{x, y: y - 1},
			{x, y: y + 1}
		];
		for (const next of neighbors) {
			if (next.x < 0 || next.y < 0 || next.x >= safeW || next.y >= safeH) continue;
			if (!pixelInsideAnyClip(next.x, next.y, safeW, safeH, clipMode, clipParts)) continue;
			const vi = next.y * safeW + next.x;
			if (visited[vi]) continue;
			visited[vi] = 1;
			queueX.push(next.x);
			queueY.push(next.y);
		}
	}

	if (changed) ctx.putImageData(imageData, 0, 0);
	return changed;
}

// 🔍 SEARCH: "history commit" | "hit test order" - central op application pipeline used by live preview + save export
// CRITICAL for next agent:
// 1) Selection clips must be honored for both stroke and magic ops.
// 2) Keep op order deterministic to preserve undo/export parity.
// 3) do-not-break rule: non-alpha fallback runs once after all erase ops.
export function applyBitmapEraseOpsToContext(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	ops: BitmapEraseOp[],
	options: ApplyBitmapEraseOptions = {}
): boolean {
	if (!ops.length) return false;
	let changed = false;
	for (const op of ops) {
		if (op.kind === 'stroke') {
			changed = withClipMask(
				ctx,
				width,
				height,
				op.clipMode,
				op.clipParts,
				() => eraseStrokeOp(ctx, width, height, op)
			) || changed;
			continue;
		}
		changed = eraseMagicOp(ctx, width, height, op, op.clipMode, op.clipParts) || changed;
	}
	if (changed && options.supportsTransparency === false) {
		applyNonTransparentFallback(ctx, width, height, options.backgroundColor);
	}
	return changed;
}
