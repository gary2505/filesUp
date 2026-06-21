/**
 * FILE: src/lib/P3/Preview/use-pdf-zoom.svelte.ts
 * PDF zoom controller — preset modes + per-file memory + global last-used.
 * Zoom is applied via URL hash (#zoom=…) so the browser PDF viewer handles it.
 *
 * USED BY: P3-preview.svelte, pdf-toolbar.svelte
 */

export interface PdfZoomPreset {
	label: string;
	hash:  string; // value appended as #zoom=…
	pct?:  number; // numeric presets only (for step navigation)
}

export const PDF_ZOOM_PRESETS: PdfZoomPreset[] = [
	{ label: 'Page fit',    hash: 'page-fit'   },
	{ label: 'Page width',  hash: 'page-width' },
	{ label: 'Actual size', hash: '100', pct: 100 },
	{ label: '50%',         hash: '50',  pct: 50  },
	{ label: '75%',         hash: '75',  pct: 75  },
	{ label: '100%',        hash: '100', pct: 100 },
	{ label: '125%',        hash: '125', pct: 125 },
	{ label: '150%',        hash: '150', pct: 150 },
	{ label: '200%',        hash: '200', pct: 200 },
	{ label: '300%',        hash: '300', pct: 300 },
	{ label: '400%',        hash: '400', pct: 400 },
];

// Deduplicated list shown in dropdown: remove the duplicate hash='100' entry
export const PDF_ZOOM_DROPDOWN: PdfZoomPreset[] = [
	PDF_ZOOM_PRESETS[0], // Page fit
	PDF_ZOOM_PRESETS[1], // Page width
	PDF_ZOOM_PRESETS[2], // Actual size (100%)
	PDF_ZOOM_PRESETS[3], // 50%
	PDF_ZOOM_PRESETS[4], // 75%
	// skip duplicate 100% entry (index 5)
	PDF_ZOOM_PRESETS[6], // 125%
	PDF_ZOOM_PRESETS[7], // 150%
	PDF_ZOOM_PRESETS[8], // 200%
	PDF_ZOOM_PRESETS[9], // 300%
	PDF_ZOOM_PRESETS[10],// 400%
];

// Ordered numeric presets only (for −/+ stepping)
const PCT_PRESETS = PDF_ZOOM_PRESETS.filter(p => p.pct !== undefined && p.label !== 'Actual size');

export class PdfZoomController {
	/** Currently active preset */
	preset = $state<PdfZoomPreset>(PDF_ZOOM_PRESETS[0]); // Page fit by default

	/** Global last-used — applies to all new PDF files */
	private globalPreset: PdfZoomPreset = PDF_ZOOM_PRESETS[0];

	/** Per-file memory: remembers last zoom per path */
	private memory = new Map<string, PdfZoomPreset>();

	/** The hash to append to the PDF URL: `url + '#zoom=' + hash` */
	get hash(): string { return this.preset.hash; }

	/** Display label for the toolbar button */
	get label(): string { return this.preset.label; }

	/**
	 * Set zoom to a specific preset.
	 * Saves as global default + per-file memory.
	 */
	setPreset(p: PdfZoomPreset, path: string | null) {
		this.preset        = p;
		this.globalPreset  = p;
		if (path) this.memory.set(path, p);
	}

	/**
	 * Step through numeric presets (delta = +1 or -1).
	 * From a named mode, jumps to 100% first.
	 */
	stepZoom(delta: number, path: string | null) {
		const curPct = this.preset.pct;
		if (curPct === undefined) {
			// Named mode → jump to 100%
			const p100 = PCT_PRESETS.find(p => p.pct === 100) ?? PCT_PRESETS[2];
			this.setPreset(p100, path);
			return;
		}
		const idx    = PCT_PRESETS.findIndex(p => p.pct === curPct);
		const newIdx = Math.max(0, Math.min(PCT_PRESETS.length - 1, idx + delta));
		this.setPreset(PCT_PRESETS[newIdx], path);
	}

	/**
	 * Called when the previewed file changes.
	 * Restores per-file saved zoom, or applies global default.
	 */
	onPathChange(newPath: string | null) {
		const saved  = newPath ? this.memory.get(newPath) : undefined;
		this.preset  = saved ?? this.globalPreset;
	}
}
