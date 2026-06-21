<!--
====================================================================
FILE: src/lib/features/pdf-js-v2/components/pdf-shape-svg-renderer.svelte
PURPOSE: Renders a live inline SVG thumbnail for a preset or component.
CRITICAL:
  1) No {@html} for user text — always escape via escapeXml().
  2) All numeric inputs clamped before rendering.
  3) Unknown sourceObjectKey renders safe grey placeholder + "?" text.
  4) Shadow applied via <filter> feDropShadow — no external URLs.
====================================================================
-->
<script lang="ts">
	import type { PdfCarouselItem, PdfPreset, PdfComponent, PdfPresetAppearance, PdfPresetChild } from '../presets/pdf-preset-types';

	interface Props {
		item: PdfCarouselItem;
		size?: number;
		width?: number;
		height?: number;
	}

	// 🕐 CHANGED: 2026-06-11 — separate width/height for non-square tiles
	let { item, size = 36, width = size, height = size }: Props = $props();

	// 🔍 SEARCH: "pdf-svg-renderer escapeXml" - XSS guard for user text in SVG
	function escapeXml(s: string): string {
		return String(s ?? '')
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;')
			.replace(/'/g, '&#39;');
	}

	function clamp(v: number, lo: number, hi: number): number {
		return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
	}

	// Dasharray for strokeStyle
	const DASH_MAP: Record<string, string> = {
		solid:    '',
		dashed:   '6 3',
		'dash-dot': '6 2 1 2',
		dotted:   '1 3',
	};

	function dasharrayAttr(app: PdfPresetAppearance, sw: number): string {
		const d = DASH_MAP[app.strokeStyle] ?? '';
		if (!d) return '';
		const scale = clamp(sw, 1, 10);
		return d.split(' ').map(n => String(Number(n) * scale / 2)).join(' ');
	}

	// Filter id (unique per component mount to avoid conflicts)
	const filterId = `psf-${Math.random().toString(36).slice(2, 8)}`;

	// ── Polygon points helper ─────────────────────────────────────────────────
	function polygonPoints(cx: number, cy: number, rx: number, ry: number, sides = 6): string {
		const n = Math.max(3, Math.min(12, sides));
		const pts: string[] = [];
		for (let i = 0; i < n; i++) {
			const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
			pts.push(`${(cx + rx * Math.cos(angle)).toFixed(2)},${(cy + ry * Math.sin(angle)).toFixed(2)}`);
		}
		return pts.join(' ');
	}

	// ── Callout path ─────────────────────────────────────────────────────────
	function calloutPath(x: number, y: number, w: number, h: number, r = 6): string {
		const bx = x + w * 0.18, tx = x + w * 0.32, tip = x + w * 0.05;
		const body = h * 0.78, tailY = y + body;
		return `M${x + r},${y} h${w - 2 * r} q${r},0 ${r},${r} v${body - r} q0,${r} -${r},${r} H${tx} L${tip},${y + body + h * 0.22} L${bx},${tailY} H${x + r} q-${r},0 -${r},-${r} V${y + r} q0,-${r} ${r},-${r} Z`;
	}

	// 🕐 CHANGED: 2026-06-12 00:00 — honor preset geometry ratio in thumbnail rendering
	// 🔍 SEARCH: "pdf svg renderer geometry fit" - fit preset defaultWidth/defaultHeight into thumbnail viewport
	// CRITICAL for next agent: this must be ratio-preserving and centered so ratio slider edits are visible in the preview icon.
	function fitGeometryRect(p: PdfPreset, vw: number, vh: number, pad: number): { x: number; y: number; w: number; h: number } {
		const availW = Math.max(1, vw - pad * 2);
		const availH = Math.max(1, vh - pad * 2);
		const rawW = Math.max(1, Number(p.geometry?.defaultWidth) || availW);
		const rawH = Math.max(1, Number(p.geometry?.defaultHeight) || availH);
		const scale = Math.min(availW / rawW, availH / rawH);
		const w = Math.max(1, rawW * scale);
		const h = Math.max(1, rawH * scale);
		return {
			x: (vw - w) / 2,
			y: (vh - h) / 2,
			w,
			h,
		};
	}

	// ── Shape SVG content for a single preset ────────────────────────────────
	// Returns a string of SVG child elements (safe — no user HTML interpolated)
	function presetShape(p: PdfPreset, vw: number, vh: number): { path: string; usesFilter: boolean } {
		const app = p.appearance;
		const sw  = clamp(app.strokeWidth, 0, 20);
		const op  = clamp(app.opacity, 0, 1);
		const cr  = clamp(app.cornerRadius, 0, 40);
		const pad = sw / 2 + 2;
		const fill = app.fillColor === 'none' || app.fillColor === 'transparent' || app.fillColor === '#00000000' ? 'none' : app.fillColor;
		const stroke = app.strokeColor === 'none' || app.strokeColor === 'transparent' ? 'none' : app.strokeColor;
		const da = dasharrayAttr(app, sw);
		const filterRef = app.shadow.enabled ? `filter="url(#${filterId})"` : '';
		const baseAttrs = `fill="${fill}" stroke="${stroke}" stroke-width="${sw}" ${da ? `stroke-dasharray="${da}"` : ''} opacity="${op}" ${filterRef}`;
		const k = p.sourceObjectKey;
		const geom = fitGeometryRect(p, vw, vh, pad);
		let shape = '';

		if (k === 'basic.rectangle') {
			shape = `<rect x="${geom.x}" y="${geom.y}" width="${geom.w}" height="${geom.h}" rx="0" ${baseAttrs}/>`;
		} else if (k === 'basic.rounded-rectangle') {
			shape = `<rect x="${geom.x}" y="${geom.y}" width="${geom.w}" height="${geom.h}" rx="${cr || 6}" ${baseAttrs}/>`;
		} else if (k === 'basic.ellipse') {
			const rx = geom.w / 2, ry = geom.h / 2;
			shape = `<ellipse cx="${geom.x + geom.w / 2}" cy="${geom.y + geom.h / 2}" rx="${rx}" ry="${ry}" ${baseAttrs}/>`;
		} else if (k === 'basic.polygon') {
			shape = `<polygon points="${polygonPoints(geom.x + geom.w / 2, geom.y + geom.h / 2, geom.w / 2, geom.h / 2)}" ${baseAttrs}/>`;
		} else if (k === 'basic.callout') {
			shape = `<path d="${calloutPath(geom.x, geom.y, geom.w, geom.h, 5)}" ${baseAttrs}/>`;
		} else if (k === 'basic.line' || k === 'basic.dashed-line') {
			const y0 = vh / 2;
			shape = `<line x1="${pad}" y1="${y0}" x2="${vw - pad}" y2="${y0}" stroke="${stroke}" stroke-width="${sw || 2}" ${da ? `stroke-dasharray="${da}"` : ''} stroke-linecap="round" opacity="${op}"/>`;
		} else if (k === 'connector.arrow') {
			const y0 = vh / 2, x1 = pad, x2 = vw - pad - 6;
			shape = `<line x1="${x1}" y1="${y0}" x2="${x2}" y2="${y0}" stroke="${stroke}" stroke-width="${sw || 2}" stroke-linecap="round" opacity="${op}"/>
<path d="M${x2},${y0 - 5} L${vw - pad},${y0} L${x2},${y0 + 5}" fill="none" stroke="${stroke}" stroke-width="${sw || 2}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`;
		} else if (k === 'connector.double-arrow') {
			const y0 = vh / 2, x1 = pad + 6, x2 = vw - pad - 6;
			shape = `<line x1="${x1}" y1="${y0}" x2="${x2}" y2="${y0}" stroke="${stroke}" stroke-width="${sw || 2}" stroke-linecap="round" opacity="${op}"/>
<path d="M${x1},${y0 - 5} L${pad},${y0} L${x1},${y0 + 5}" fill="none" stroke="${stroke}" stroke-width="${sw || 2}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>
<path d="M${x2},${y0 - 5} L${vw - pad},${y0} L${x2},${y0 + 5}" fill="none" stroke="${stroke}" stroke-width="${sw || 2}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`;
		} else if (k === 'connector.curved-arrow') {
			const y0 = vh / 2, x1 = pad, x2 = vw - pad - 6;
			const cx1 = vw * 0.35, cy1 = pad, cx2 = vw * 0.65, cy2 = pad;
			shape = `<path d="M${x1},${y0} C${cx1},${cy1} ${cx2},${cy2} ${x2},${y0}" fill="none" stroke="${stroke}" stroke-width="${sw || 2}" stroke-linecap="round" opacity="${op}"/>
<path d="M${x2},${y0 - 5} L${vw - pad},${y0} L${x2},${y0 + 5}" fill="none" stroke="${stroke}" stroke-width="${sw || 2}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`;
		} else if (k === 'annotation.text-box') {
			const guideStroke = stroke === 'none' ? '#9CA3AF' : stroke;
			const guideText = stroke === 'none' ? '#374151' : stroke;
			shape = `<rect x="${pad}" y="${pad}" width="${vw - pad * 2}" height="${vh - pad * 2}" rx="2" fill="none" stroke="${guideStroke}" stroke-width="1" stroke-dasharray="3 2" opacity="${op}"/>
<text x="${vw / 2}" y="${vh / 2 + 4}" text-anchor="middle" font-size="9" fill="${guideText}" font-family="Arial" opacity="${op}">T</text>`;
		} else if (k === 'annotation.sticky-note') {
			const fold = 8;
			shape = `<path d="M${pad},${pad} h${vw - pad * 2 - fold} l${fold},${fold} v${vh - pad * 2 - fold} h-${vw - pad * 2} Z" fill="${fill === 'none' ? '#FEF9C3' : fill}" stroke="${stroke}" stroke-width="${sw || 1}" opacity="${op}"/>
<path d="M${vw - pad - fold},${pad} l${fold},${fold} h-${fold} Z" fill="${stroke || '#D97706'}" opacity="${op}"/>`;
		} else {
			// Unknown key — placeholder
			shape = `<rect x="${pad}" y="${pad}" width="${vw - pad * 2}" height="${vh - pad * 2}" rx="3" fill="#E5E7EB" stroke="#9CA3AF" stroke-width="1"/>
<text x="${vw / 2}" y="${vh / 2 + 4}" text-anchor="middle" font-size="11" fill="#6B7280" font-family="Arial">?</text>`;
		}

		// Text overlay for presets with text enabled
		if (p.text?.enabled) {
			// 🕐 CHANGED: 2026-06-13 00:00 — use preset name fallback so text presets preview even with empty defaultValue
			// 🔍 SEARCH: "pdf text preset thumbnail sample" - sample text in carousel tiles
			// CRITICAL for next agent: preview text is UI-only; do not back-write to actual preset defaultValue.
			const sample = (p.text.defaultValue ?? '').trim() || (p.tool === 'text' ? p.name : 'T');
			const txt = escapeXml(sample.slice(0, 10));
			const ff  = escapeXml(p.text.fontFamily ?? 'Arial');
			const fs  = clamp(p.text.fontSize ?? 9, 6, 14);
			const fc  = p.text.fontColor ?? '#111827';
			const fw  = clamp(p.text.fontWeight ?? 400, 100, 900);
			const fsty = p.text.fontStyle === 'italic' ? 'italic' : 'normal';
			shape += `<text x="${vw / 2}" y="${vh / 2 + fs / 3}" text-anchor="middle" font-size="${fs}" fill="${fc}" font-family="${ff}" font-weight="${fw}" font-style="${fsty}" pointer-events="none">${txt}</text>`;
		}

		return { path: shape, usesFilter: app.shadow.enabled };
	}

	// ── Component child shape ────────────────────────────────────────────────
	function childShape(child: PdfPresetChild, scaleX: number, scaleY: number): string {
		const app  = child.appearance;
		const sw   = clamp(app.strokeWidth, 0, 20);
		const op   = clamp(app.opacity, 0, 1);
		const fill = app.fillColor === 'none' || app.fillColor === 'transparent' || app.fillColor === '#00000000' ? 'none' : app.fillColor;
		const stroke = app.strokeColor === 'none' || app.strokeColor === 'transparent' ? 'none' : app.strokeColor;
		const da   = dasharrayAttr(app, sw);
		const x    = child.relativeX * scaleX;
		const y    = child.relativeY * scaleY;
		const w    = Math.max(1, child.width * scaleX);
		const h    = Math.max(1, child.height * scaleY);
		const cr   = clamp(app.cornerRadius, 0, 40);
		const k    = child.sourceObjectKey;
		let shape  = '';

		if (k === 'basic.rectangle') {
			shape = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" ${da ? `stroke-dasharray="${da}"` : ''} opacity="${op}"/>`;
		} else if (k === 'basic.rounded-rectangle') {
			shape = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${cr || 4}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" ${da ? `stroke-dasharray="${da}"` : ''} opacity="${op}"/>`;
		} else if (k === 'basic.ellipse') {
			shape = `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" opacity="${op}"/>`;
		} else if (k === 'basic.polygon') {
			shape = `<polygon points="${polygonPoints(x + w / 2, y + h / 2, w / 2, h / 2)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" opacity="${op}"/>`;
		} else if (k === 'connector.arrow') {
			const mx = x + w, my = y + h / 2, hd = Math.min(h * 2, 6) * scaleY;
			shape = `<line x1="${x}" y1="${my}" x2="${mx - hd}" y2="${my}" stroke="${stroke}" stroke-width="${Math.max(1, sw)}" opacity="${op}"/>
<path d="M${mx - hd},${my - hd / 2} L${mx},${my} L${mx - hd},${my + hd / 2}" fill="none" stroke="${stroke}" stroke-width="${Math.max(1, sw)}" stroke-linecap="round" opacity="${op}"/>`;
		} else if (k === 'annotation.text-box') {
			const txt = child.text?.defaultValue ? escapeXml(child.text.defaultValue.slice(0, 12)) : '';
			const fs  = clamp((child.text?.fontSize ?? 9) * Math.min(scaleX, scaleY), 5, 12);
			const fc  = child.text?.fontColor ?? '#111827';
			shape = txt ? `<text x="${x + w / 2}" y="${y + h / 2 + fs / 3}" text-anchor="middle" font-size="${fs}" fill="${fc}" font-family="Arial" opacity="${op}">${txt}</text>` : '';
		} else {
			shape = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="#E5E7EB" stroke="#9CA3AF" stroke-width="1" opacity="${op}"/>`;
		}

		return shape;
	}

	// ── Computed viewBox + shapes ─────────────────────────────────────────────

	const VIEW_W = 52;
	const VIEW_H = 44;

	type ShapeData = { svgContent: string; hasShadow: boolean; shadowColor: string; shadowX: number; shadowY: number; shadowBlur: number };

	// 🕐 CHANGED: 2026-06-11 — fix $derived.by (was $derived(fn) which returned fn as value, not result)
	const shapeData = $derived.by((): ShapeData => {
		if (item.kind === 'preset') {
			const p = item as PdfPreset;
			const { path, usesFilter } = presetShape(p, VIEW_W, VIEW_H);
			return {
				svgContent: path,
				hasShadow: usesFilter,
				shadowColor: p.appearance.shadow.color,
				shadowX: p.appearance.shadow.offsetX,
				shadowY: p.appearance.shadow.offsetY,
				shadowBlur: p.appearance.shadow.blur,
			};
		}
		// Component
		const c = item as PdfComponent;
		const bw = Math.max(1, c.boundingBox.width);
		const bh = Math.max(1, c.boundingBox.height);
		const scaleX = VIEW_W / bw;
		const scaleY = VIEW_H / bh;
		const parts = c.children.map(ch => childShape(ch, scaleX, scaleY)).join('\n');
		return { svgContent: parts, hasShadow: false, shadowColor: '#00000055', shadowX: 2, shadowY: 2, shadowBlur: 4 };
	});
</script>

<!-- 🔍 SEARCH: "pdf-shape-svg-renderer template" - inline SVG thumbnail -->
<svg
	width={width}
	height={height}
	viewBox="0 0 {VIEW_W} {VIEW_H}"
	xmlns="http://www.w3.org/2000/svg"
	aria-hidden="true"
	style="display:block; overflow:visible;"
>
	{#if shapeData.hasShadow}
		<defs>
			<filter id={filterId} x="-20%" y="-20%" width="140%" height="140%">
				<feDropShadow
					dx={shapeData.shadowX}
					dy={shapeData.shadowY}
					stdDeviation={shapeData.shadowBlur / 2}
					flood-color={shapeData.shadowColor}
				/>
			</filter>
		</defs>
	{/if}
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html shapeData.svgContent}
</svg>
