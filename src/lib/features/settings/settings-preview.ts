// src/lib/stores/settings.preview.ts
import { writable } from 'svelte/store';
import { getSetting, setSetting } from '$lib/features/settings/settings';

export type PreviewSettings = {
	limitsMB: { text: number; image: number; video: number; audio: number; pdf: number };
	openExternallyIfBiggerMB: number | null; // e.g. 500 -> auto offer external
	showSaveChangesPreviewDialog: boolean;
	isUserRulesOff: boolean;
	pdf: { openInIframe: boolean; defaultZoom: 'fit' | 'width' | '100' };
	code: { useMonaco: boolean };
	markdown: { renderInWorker: boolean };
};

// ——— Hard-coded defaults (NEVER depend on localStorage) ———
const DEFAULTS: PreviewSettings = {
	limitsMB: { text: 5, image: 50, video: 200, audio: 200, pdf: 50 },
	openExternallyIfBiggerMB: 500,
	showSaveChangesPreviewDialog: true,
	isUserRulesOff: false,
	pdf: { openInIframe: true, defaultZoom: 'fit' },
	code: { useMonaco: true },
	markdown: { renderInWorker: false }
};

const KEY = 'previewSettings';

// ——— BULLETPROOF validation function ———
function validatePreviewSettings(parsed: any): PreviewSettings {
	try {
		if (!parsed || typeof parsed !== 'object') {
			return { ...DEFAULTS };
		}

		// Deep merge with validation
		const validatedSettings: PreviewSettings = {
			limitsMB: {
				text:
					typeof parsed.limitsMB?.text === 'number' && parsed.limitsMB.text > 0
						? parsed.limitsMB.text
						: DEFAULTS.limitsMB.text,
				image:
					typeof parsed.limitsMB?.image === 'number' && parsed.limitsMB.image > 0
						? parsed.limitsMB.image
						: DEFAULTS.limitsMB.image,
				video:
					typeof parsed.limitsMB?.video === 'number' && parsed.limitsMB.video > 0
						? parsed.limitsMB.video
						: DEFAULTS.limitsMB.video,
				audio:
					typeof parsed.limitsMB?.audio === 'number' && parsed.limitsMB.audio > 0
						? parsed.limitsMB.audio
						: DEFAULTS.limitsMB.audio,
				pdf:
					typeof parsed.limitsMB?.pdf === 'number' && parsed.limitsMB.pdf > 0
						? parsed.limitsMB.pdf
						: DEFAULTS.limitsMB.pdf
			},
			openExternallyIfBiggerMB:
				(typeof parsed.openExternallyIfBiggerMB === 'number' &&
					parsed.openExternallyIfBiggerMB > 0) ||
				parsed.openExternallyIfBiggerMB === null
					? parsed.openExternallyIfBiggerMB
					: DEFAULTS.openExternallyIfBiggerMB,
			showSaveChangesPreviewDialog:
				typeof parsed.showSaveChangesPreviewDialog === 'boolean'
					? parsed.showSaveChangesPreviewDialog
					: DEFAULTS.showSaveChangesPreviewDialog,
			isUserRulesOff:
				typeof parsed.isUserRulesOff === 'boolean'
					? parsed.isUserRulesOff
					: DEFAULTS.isUserRulesOff,
			pdf: {
				openInIframe:
					typeof parsed.pdf?.openInIframe === 'boolean'
						? parsed.pdf.openInIframe
						: DEFAULTS.pdf.openInIframe,
				defaultZoom: ['fit', 'width', '100'].includes(parsed.pdf?.defaultZoom)
					? parsed.pdf.defaultZoom
					: DEFAULTS.pdf.defaultZoom
			},
			code: {
				useMonaco:
					typeof parsed.code?.useMonaco === 'boolean'
						? parsed.code.useMonaco
						: DEFAULTS.code.useMonaco
			},
			markdown: {
				renderInWorker:
					typeof parsed.markdown?.renderInWorker === 'boolean'
						? parsed.markdown.renderInWorker
						: DEFAULTS.markdown.renderInWorker
			}
		};

		return validatedSettings;
	} catch (error) {
		console.warn('[PreviewSettings] Failed to validate settings, using hard defaults:', error);
		return { ...DEFAULTS };
	}
}

// ——— BULLETPROOF save function ———
async function savePreviewSettings(settings: PreviewSettings): Promise<void> {
	try {
		// Validate settings before saving
		if (!settings || typeof settings !== 'object') {
			console.warn('[PreviewSettings] Invalid settings, not saving');
			return;
		}

		await setSetting(KEY, settings);
	} catch (error) {
		console.warn('[PreviewSettings] Failed to save settings (non-critical):', error);
		// App continues to work, just loses persistence
	}
}

export const previewSettings = writable<PreviewSettings>({ ...DEFAULTS });

void (async () => {
	try {
		const loaded = await getSetting<PreviewSettings>(KEY, { ...DEFAULTS });
		previewSettings.set(validatePreviewSettings(loaded));
	} catch (error) {
		console.warn('[PreviewSettings] Failed to load from settings.ts, using defaults:', error);
		previewSettings.set({ ...DEFAULTS });
	}
})();

previewSettings.subscribe((settings) => {
	void savePreviewSettings(settings);
});
