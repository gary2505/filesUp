import type { DrawingItem, GradientItem, StrokeItem } from './drawing-model';
import type { FilesUpDocument } from './document-model';
import { getRenderableDocumentLayers } from './document-serialize';
import { penToSvgPath } from './tools/tool-pen';
import { polygonPathD, polygonPoints } from './tools/tool-polygon';
import { arcToSvgPath, pieToSvgPath } from './tools/tool-arc';
import { buildMeasureLayoutPx, isDimensionMeasureItem } from './tools/tool-measure';

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function toPxX(x: number, width: number): number {
	return Math.max(0, Math.min(width, x * width));
}

function toPxY(y: number, height: number): number {
	return Math.max(0, Math.min(height, y * height));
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

function revisionPath(x1: number, y1: number, x2: number, y2: number, w: number): string {
	const len = Math.hypot(x2 - x1, y2 - y1);
	if (len < 1) return `M ${x1} ${y1} L ${x2} ${y2}`;
	const bumpR = Math.max(w * 2.5, 4);
	const n = Math.max(1, Math.round(len / (bumpR * 2)));
	const chord = len / n;
	const r = chord / 2;
	const ux = (x2 - x1) / len;
	const uy = (y2 - y1) / len;
	let d = `M ${x1.toFixed(2)} ${y1.toFixed(2)}`;
	for (let i = 0; i < n; i++) {
		const ex = x1 + ux * chord * (i + 1);
		const ey = y1 + uy * chord * (i + 1);
		d += ` A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
	}
	return d;
}

function lineCap(shape?: 'flat' | 'round'): 'butt' | 'round' {
	return shape === 'round' ? 'round' : 'butt';
}

function lineJoin(shape?: 'flat' | 'round'): 'miter' | 'round' {
	return shape === 'round' ? 'round' : 'miter';
}

function strokePath(stroke: StrokeItem, width: number, height: number): string {
	if (!stroke.points.length) return '';
	const [first, ...rest] = stroke.points;
	let d = `M ${toPxX(first.x, width)} ${toPxY(first.y, height)}`;
	for (const p of rest) d += ` L ${toPxX(p.x, width)} ${toPxY(p.y, height)}`;
	if (stroke.closed) d += ' Z';
	return d;
}

function linePath(item: Extract<DrawingItem, { type: 'line' }>, width: number, height: number): string {
	const points = Array.isArray(item.points) && item.points.length >= 2
		? item.points
		: [{ x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 }];
	if (points.length < 2) return '';
	const [first, ...rest] = points;
	let d = `M ${toPxX(first.x, width)} ${toPxY(first.y, height)}`;
	for (const point of rest) d += ` L ${toPxX(point.x, width)} ${toPxY(point.y, height)}`;
	return d;
}

function renderGradient(item: GradientItem, width: number, height: number): { defs: string; body: string } {
	const gradientId = `grad-${item.id}`;
	const clipId = `grad-clip-${item.id}`;
	const colorFrom = item.reverse ? item.colorTo : item.colorFrom;
	const colorTo = item.reverse ? item.colorFrom : item.colorTo;
	const clipDefs = item.clip
		? `<clipPath id="${clipId}"><rect x="${toPxX(item.clip.x, width)}" y="${toPxY(item.clip.y, height)}" width="${Math.max(1, item.clip.w * width)}" height="${Math.max(1, item.clip.h * height)}" /></clipPath>`
		: '';
	const clipAttr = item.clip ? ` clip-path="url(#${clipId})"` : '';
	if (item.gradientType === 'linear') {
		return {
			defs: `${clipDefs}<linearGradient id="${gradientId}" x1="${toPxX(item.x1, width)}" y1="${toPxY(item.y1, height)}" x2="${toPxX(item.x2, width)}" y2="${toPxY(item.y2, height)}" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="${escapeXml(colorFrom)}" stop-opacity="${item.opacity}" /><stop offset="100%" stop-color="${escapeXml(colorTo)}" stop-opacity="${item.opacity}" /></linearGradient>`,
			body: `<rect x="0" y="0" width="${width}" height="${height}" fill="url(#${gradientId})"${clipAttr} />`
		};
	}

	const radius = Math.hypot((item.x2 - item.x1) * width, (item.y2 - item.y1) * height);
	const cx = toPxX(item.x1, width);
	const cy = toPxY(item.y1, height);
	return {
		defs: `${clipDefs}<radialGradient id="${gradientId}" cx="${cx}" cy="${cy}" r="${radius}" fx="${cx}" fy="${cy}" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="${escapeXml(colorFrom)}" stop-opacity="${item.opacity}" /><stop offset="100%" stop-color="${escapeXml(colorTo)}" stop-opacity="${item.opacity}" /></radialGradient>`,
		body: `<rect x="0" y="0" width="${width}" height="${height}" fill="url(#${gradientId})"${clipAttr} />`
	};
}

function renderItem(item: DrawingItem, width: number, height: number, defs: string[]): string {
	if (item.type === 'group') {
		return `<g>${item.children.map((child) => renderItem(child, width, height, defs)).join('')}</g>`;
	}

	if (item.type === 'stroke') {
		const filter = item.hardness != null && item.hardness < 0.99
			? ` style="filter:blur(${((1 - item.hardness) * item.width * 0.5).toFixed(2)}px)"`
			: '';
		return `<path d="${strokePath(item, width, height)}" fill="none" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" stroke-linejoin="round" opacity="${item.opacity}"${filter} />`;
	}

	if (item.type === 'pen') {
		return `<path d="${penToSvgPath(item.points, width, height)}" fill="none" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" stroke-linejoin="round" opacity="${item.opacity}" />`;
	}

	if (item.type === 'line') {
		if (Array.isArray(item.points) && item.points.length >= 2) {
			const dash = dashArray(item.dash, item.width);
			return `<path d="${linePath(item, width, height)}" fill="none" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="${lineCap(item.endShape)}" stroke-linejoin="${lineJoin(item.endShape)}" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
		}
		if (item.dash === 'revision') {
			return `<path d="${revisionPath(toPxX(item.x1, width), toPxY(item.y1, height), toPxX(item.x2, width), toPxY(item.y2, height), item.width)}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="${lineCap(item.endShape)}" stroke-linejoin="round" fill="none" opacity="${item.opacity}" />`;
		}
		const dash = dashArray(item.dash, item.width);
		return `<line x1="${toPxX(item.x1, width)}" y1="${toPxY(item.y1, height)}" x2="${toPxX(item.x2, width)}" y2="${toPxY(item.y2, height)}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="${lineCap(item.endShape)}" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
	}

	if (item.type === 'wall') {
		const dx = item.x2 - item.x1;
		const dy = item.y2 - item.y1;
		const len = Math.hypot(dx, dy);
		if (len < 0.000001) return '';
		const nx = -dy / len;
		const ny = dx / len;
		const half = Math.max(0.0005, item.thickness * 0.5);
		const a1x = toPxX(item.x1 + nx * half, width);
		const a1y = toPxY(item.y1 + ny * half, height);
		const a2x = toPxX(item.x2 + nx * half, width);
		const a2y = toPxY(item.y2 + ny * half, height);
		const b1x = toPxX(item.x1 - nx * half, width);
		const b1y = toPxY(item.y1 - ny * half, height);
		const b2x = toPxX(item.x2 - nx * half, width);
		const b2y = toPxY(item.y2 - ny * half, height);
		const c1x = toPxX(item.x1, width);
		const c1y = toPxY(item.y1, height);
		const c2x = toPxX(item.x2, width);
		const c2y = toPxY(item.y2, height);
		const midX = toPxX((item.x1 + item.x2) * 0.5, width);
		const midY = toPxY((item.y1 + item.y2) * 0.5, height);
		const lenPx = Math.round(Math.hypot(dx * width, dy * height));
		const strokeW = Math.max(1.6, item.width * 0.55);
		const dash = dashArray(item.dash, item.width);
		const centerline = item.showCenterline
			? `<line x1="${c1x}" y1="${c1y}" x2="${c2x}" y2="${c2y}" stroke="${escapeXml(item.color)}" stroke-width="1" stroke-dasharray="5 3" opacity="${Math.max(0.25, item.opacity * 0.55)}" />`
			: '';
		const label = item.lengthLabel
			? `<text x="${midX}" y="${midY - 8}" text-anchor="middle" dominant-baseline="middle" fill="${escapeXml(item.color)}" font-size="10" font-family="monospace" opacity="${Math.max(0.75, item.opacity)}">${lenPx}px</text>`
			: '';
		return `<line x1="${a1x}" y1="${a1y}" x2="${a2x}" y2="${a2y}" stroke="${escapeXml(item.color)}" stroke-width="${strokeW}" stroke-linecap="round" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} /><line x1="${b1x}" y1="${b1y}" x2="${b2x}" y2="${b2y}" stroke="${escapeXml(item.color)}" stroke-width="${strokeW}" stroke-linecap="round" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} />${centerline}${label}`;
	}

	if (item.type === 'arrow') {
		const markerId = `arrow-${item.id}`;
		defs.push(`<marker id="${markerId}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${escapeXml(item.color)}" /></marker>`);
		return `<line x1="${toPxX(item.x1, width)}" y1="${toPxY(item.y1, height)}" x2="${toPxX(item.x2, width)}" y2="${toPxY(item.y2, height)}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" opacity="${item.opacity}"${item.arrowHead ? ` marker-end="url(#${markerId})"` : ''}${item.startHead ? ` marker-start="url(#${markerId})"` : ''} />`;
	}

	if (item.type === 'rect') {
		const x = toPxX(item.x, width);
		const y = toPxY(item.y, height);
		const w = item.w * width;
		const h = item.h * height;
		const fill = item.filled ? item.fillColor || 'transparent' : 'transparent';
		const rotation = item.rotation ? ` transform="rotate(${item.rotation},${toPxX(item.x + item.w / 2, width)},${toPxY(item.y + item.h / 2, height)})"` : '';
		const dash = dashArray(item.dash, item.width);
		return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${escapeXml(fill)}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" opacity="${item.opacity}"${rotation}${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
	}

	if (item.type === 'ellipse') {
		const fill = item.filled ? item.fillColor || 'transparent' : 'transparent';
		const dash = dashArray(item.dash, item.width);
		return `<ellipse cx="${toPxX(item.cx, width)}" cy="${toPxY(item.cy, height)}" rx="${item.rx * width}" ry="${item.ry * height}" fill="${escapeXml(fill)}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
	}

	if (item.type === 'text') {
		const bg = item.background
			? `<rect x="${toPxX(item.x, width) - 4}" y="${toPxY(item.y, height) - 3}" width="${Math.max(20, (item.text?.length ?? 1) * item.fontSize * 0.55 + 12)}" height="${item.fontSize * 1.4 + 8}" rx="3" fill="${escapeXml(item.bgColor || 'rgba(255,255,255,0.75)')}" stroke="${escapeXml(item.color)}" stroke-width="1" opacity="${item.opacity}" />`
			: '';
		return `${bg}<text x="${toPxX(item.x, width)}" y="${toPxY(item.y, height)}" fill="${escapeXml(item.color)}" font-size="${item.fontSize}" opacity="${item.opacity}" dominant-baseline="hanging">${escapeXml(item.text)}</text>`;
	}

	if (item.type === 'polygon') {
		if (Array.isArray(item.points) && item.points.length >= 3) {
			const d = `M ${item.points.map((p) => `${toPxX(p.x, width)} ${toPxY(p.y, height)}`).join(' L ')} Z`;
			const dash = dashArray(item.dash, item.width);
			return `<path d="${d}" fill="${escapeXml(item.filled ? item.fillColor || 'transparent' : 'transparent')}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
		}
		if ((item.cornerRadius ?? 0) > 0) {
			const dash = dashArray(item.dash, item.width);
			return `<path d="${polygonPathD(item.cx, item.cy, item.r, item.sides, item.rotation, width, height, item.cornerRadius ?? 0)}" fill="${escapeXml(item.filled ? item.fillColor || 'transparent' : 'transparent')}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
		}
		const dash = dashArray(item.dash, item.width);
		return `<polygon points="${polygonPoints(item.cx, item.cy, item.r, item.sides, item.rotation, width, height)}" fill="${escapeXml(item.filled ? item.fillColor || 'transparent' : 'transparent')}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" opacity="${item.opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
	}

	if (item.type === 'arc') {
		return `<path d="${arcToSvgPath(item, width, height)}" fill="none" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" opacity="${item.opacity}" />`;
	}

	if (item.type === 'pie') {
		return `<path d="${pieToSvgPath(item, width, height)}" fill="${escapeXml(item.filled ? item.fillColor || item.color : 'transparent')}" fill-opacity="${item.filled ? 0.35 : 0}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" opacity="${item.opacity}" />`;
	}

	if (item.type === 'ruler' || item.type === 'measure') {
		const x1 = toPxX(item.x1, width);
		const y1 = toPxY(item.y1, height);
		const x2 = toPxX(item.x2, width);
		const y2 = toPxY(item.y2, height);
		const midX = (x1 + x2) / 2;
		const midY = (y1 + y2) / 2;
		const dist = Math.round(Math.hypot((item.x2 - item.x1) * width, (item.y2 - item.y1) * height));
		if (item.type === 'measure') {
			if (isDimensionMeasureItem(item)) {
				// 🔍 SEARCH: "dimension svg slash tick" | "dimension export flat caps" - exported Dimension markup must match the live drafting renderer.
				// CRITICAL for next agent:
				// 1) Export uses the same 1px stroke + diagonal slash tick geometry as the canvas overlay.
				// 2) Keep label centered at layout.labelPx and outside the line on the active offset side.
				// 3) do-not-break rule: plain Measure export stays on the legacy dashed path below.
				const dimensionStroke = 1;
				const layout = buildMeasureLayoutPx(item, width, height, dimensionStroke);
				const tickDx = layout.tickDirPx.x * layout.tickHalfPx;
				const tickDy = layout.tickDirPx.y * layout.tickHalfPx;
				return `<line x1="${layout.anchorStartPx.x}" y1="${layout.anchorStartPx.y}" x2="${layout.extensionStartOuterPx.x}" y2="${layout.extensionStartOuterPx.y}" stroke="${escapeXml(item.color)}" stroke-width="${dimensionStroke}" stroke-linecap="butt" opacity="${item.opacity}" /><line x1="${layout.anchorEndPx.x}" y1="${layout.anchorEndPx.y}" x2="${layout.extensionEndOuterPx.x}" y2="${layout.extensionEndOuterPx.y}" stroke="${escapeXml(item.color)}" stroke-width="${dimensionStroke}" stroke-linecap="butt" opacity="${item.opacity}" /><line x1="${layout.dimensionStartPx.x}" y1="${layout.dimensionStartPx.y}" x2="${layout.dimensionEndPx.x}" y2="${layout.dimensionEndPx.y}" stroke="${escapeXml(item.color)}" stroke-width="${dimensionStroke}" stroke-linecap="butt" opacity="${item.opacity}" /><line x1="${layout.dimensionStartPx.x - tickDx}" y1="${layout.dimensionStartPx.y - tickDy}" x2="${layout.dimensionStartPx.x + tickDx}" y2="${layout.dimensionStartPx.y + tickDy}" stroke="${escapeXml(item.color)}" stroke-width="${dimensionStroke}" stroke-linecap="butt" opacity="${item.opacity}" /><line x1="${layout.dimensionEndPx.x - tickDx}" y1="${layout.dimensionEndPx.y - tickDy}" x2="${layout.dimensionEndPx.x + tickDx}" y2="${layout.dimensionEndPx.y + tickDy}" stroke="${escapeXml(item.color)}" stroke-width="${dimensionStroke}" stroke-linecap="butt" opacity="${item.opacity}" /><text x="${layout.labelPx.x}" y="${layout.labelPx.y}" text-anchor="middle" dominant-baseline="${layout.offsetPx < 0 ? 'auto' : 'hanging'}" fill="${escapeXml(item.color)}" font-size="11" font-family="monospace" opacity="${item.opacity}">${dist}px</text>`;
			}
			const radius = Math.max(3, item.width * 2);
			const dash = `${item.width * 5} ${item.width * 2}`;
			return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-dasharray="${dash}" stroke-linecap="round" opacity="${item.opacity}" /><circle cx="${x1}" cy="${y1}" r="${radius}" fill="${escapeXml(item.color)}" opacity="${item.opacity}" /><circle cx="${x2}" cy="${y2}" r="${radius}" fill="${escapeXml(item.color)}" opacity="${item.opacity}" /><text x="${midX}" y="${midY - (radius + 5)}" text-anchor="middle" dominant-baseline="middle" fill="${escapeXml(item.color)}" font-size="11" font-family="monospace" opacity="${item.opacity}">${dist}px</text>`;
		}
		const angle = Math.atan2(y2 - y1, x2 - x1);
		const cos = Math.cos(angle + Math.PI / 2);
		const sin = Math.sin(angle + Math.PI / 2);
		const tick = Math.max(6, item.width * 3);
		return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" opacity="${item.opacity}" /><line x1="${x1 - cos * tick}" y1="${y1 - sin * tick}" x2="${x1 + cos * tick}" y2="${y1 + sin * tick}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" opacity="${item.opacity}" /><line x1="${x2 - cos * tick}" y1="${y2 - sin * tick}" x2="${x2 + cos * tick}" y2="${y2 + sin * tick}" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" opacity="${item.opacity}" /><text x="${midX + cos * (tick + 4)}" y="${midY + sin * (tick + 4)}" text-anchor="middle" dominant-baseline="middle" fill="${escapeXml(item.color)}" font-size="11" font-family="monospace" opacity="${item.opacity}">${dist}px</text>`;
	}

	if (item.type === 'blur') {
		defs.push(`<filter id="blur-${item.id}" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${item.blurAmount}" /></filter>`);
		const x = toPxX(item.x, width);
		const y = toPxY(item.y, height);
		const w = item.w * width;
		const h = item.h * height;
		return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="rgba(100,116,139,0.45)" filter="url(#blur-${item.id})" opacity="${item.opacity}" /><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#64748b" stroke-width="1.5" stroke-dasharray="6 3" opacity="${item.opacity}" /><text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="middle" fill="#475569" font-size="11" font-family="monospace" opacity="${item.opacity}">Blur ×${item.blurAmount}</text>`;
	}

	if (item.type === 'bezier') {
		return `<path d="M ${toPxX(item.x1, width)} ${toPxY(item.y1, height)} C ${toPxX(item.cp1x, width)} ${toPxY(item.cp1y, height)} ${toPxX(item.cp2x, width)} ${toPxY(item.cp2y, height)} ${toPxX(item.x2, width)} ${toPxY(item.y2, height)}" fill="none" stroke="${escapeXml(item.color)}" stroke-width="${item.width}" stroke-linecap="round" opacity="${item.opacity}" />`;
	}

	if (item.type === 'mask') {
		const points = item.points.map((p) => `${toPxX(p.x, width)},${toPxY(p.y, height)}`).join(' ');
		return `<polygon points="${points}" fill="rgba(168,85,247,0.22)" stroke="#a855f7" stroke-width="1.5" stroke-dasharray="5 3" opacity="${item.opacity}" />`;
	}

	if (item.type === 'heal-region') {
		const x = toPxX(item.x, width);
		const y = toPxY(item.y, height);
		const w = item.w * width;
		const h = item.h * height;
		return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="rgba(34,197,94,0.20)" opacity="${item.opacity}" /><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#22c55e" stroke-width="1.5" stroke-dasharray="6 3" opacity="${item.opacity}" /><text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="middle" fill="#16a34a" font-size="11" font-family="monospace" opacity="${item.opacity}">Heal</text>`;
	}

	if (item.type === 'clone') {
		const sx = toPxX(item.srcX, width);
		const sy = toPxY(item.srcY, height);
		const dx = toPxX(item.dstX, width);
		const dy = toPxY(item.dstY, height);
		const radius = item.radius * width;
		return `<circle cx="${sx}" cy="${sy}" r="${radius}" fill="rgba(245,158,11,0.18)" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="5 3" opacity="${item.opacity}" /><circle cx="${dx}" cy="${dy}" r="${radius}" fill="rgba(245,158,11,0.30)" stroke="#f59e0b" stroke-width="1.5" opacity="${item.opacity}" /><line x1="${sx}" y1="${sy}" x2="${dx}" y2="${dy}" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="6 3" opacity="${item.opacity}" /><text x="${sx}" y="${sy - radius - 4}" text-anchor="middle" dominant-baseline="auto" fill="#b45309" font-size="10" font-family="monospace" opacity="${item.opacity}">src</text><text x="${dx}" y="${dy - radius - 4}" text-anchor="middle" dominant-baseline="auto" fill="#b45309" font-size="10" font-family="monospace" opacity="${item.opacity}">dst</text>`;
	}

	if (item.type === 'smudge-stroke') {
		const path = item.points.length > 1 ? `M ${item.points.map((p) => `${toPxX(p.x, width)} ${toPxY(p.y, height)}`).join(' L ')}` : '';
		return path ? `<path d="${path}" fill="none" stroke="rgba(236,72,153,0.55)" stroke-width="${item.width * 1.5}" stroke-linecap="round" stroke-linejoin="round" opacity="${item.opacity}" />` : '';
	}

	if (item.type === 'gradient') {
		const gradient = renderGradient(item, width, height);
		defs.push(gradient.defs);
		return gradient.body;
	}

	return '';
}

export function buildDrawingSvgMarkup(doc: FilesUpDocument, width: number, height: number): string {
	const defs: string[] = [];
	const body = getRenderableDocumentLayers(doc)
		.map((layer) => `<g data-layer-id="${escapeXml(layer.id)}" data-layer-name="${escapeXml(layer.name)}">${layer.items.map((item) => renderItem(item, width, height, defs)).join('')}</g>`)
		.join('');

	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body}</svg>`;
}