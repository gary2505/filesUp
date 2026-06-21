import type { FileGroup } from '$lib/shared/core-types';

export type OpenMode = 'quickView' | 'monaco' | 'external';

export interface OpenRules {
	default: OpenMode;
	overrides?: Record<string, OpenMode>; // e.g. { ".md": "monaco" }
}

export interface OpenerConfig {
	[group: string]: OpenRules;
}

export const OPENER_DEFAULTS: OpenerConfig = {
	text: {
		default: 'monaco',
		overrides: {
			'.log': 'quickView',
			'.nfo': 'quickView'
		}
	},
	docs: {
		default: 'external',
		overrides: {
			'.md': 'monaco'
		}
	},
	pictures: {
		default: 'quickView',
		overrides: {}
	},
	video: {
		default: 'quickView',
		overrides: {}
	},
	songs: {
		default: 'quickView',
		overrides: {}
	},
	web: {
		default: 'monaco',
		overrides: {
			'.xml': 'quickView'
		}
	},
	code: {
		default: 'monaco',
		overrides: {}
	},
	pdfs: {
		default: 'external',
		overrides: {}
	},
	archives: {
		default: 'external',
		overrides: {}
	},
	spreadsheets: {
		default: 'external',
		overrides: {}
	},
	presentations: {
		default: 'external',
		overrides: {}
	},
	ebooks: {
		default: 'external',
		overrides: {}
	},
	fonts: {
		default: 'quickView',
		overrides: {}
	},
	executables: {
		default: 'external',
		overrides: {}
	},
	other: {
		default: 'external',
		overrides: {}
	}
} as const;
