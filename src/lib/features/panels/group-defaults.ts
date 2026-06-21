import type { GroupDefaults } from '$lib/shared/core-types';

export const GROUP_DEFAULTS: GroupDefaults = {
	text: {
		view: 'list',
		iconSize: 'small',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	docs: {
		view: 'details',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	pictures: {
		view: 'grid',
		iconSize: 'medium',
		sort: { key: 'modifiedAt', dir: 'desc' },
		group: 'none' // ✅ FIXED: Never auto-group images, only sort
	},
	video: {
		view: 'grid',
		iconSize: 'medium',
		sort: { key: 'modifiedAt', dir: 'desc' },
		group: 'none' // ✅ FIXED: Never auto-group videos, only sort
	},
	songs: {
		view: 'list',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	web: {
		view: 'list',
		iconSize: 'small',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	code: {
		view: 'list',
		iconSize: 'small',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	pdfs: {
		view: 'details',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	archives: {
		view: 'list',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	spreadsheets: {
		view: 'details',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	presentations: {
		view: 'details',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	ebooks: {
		view: 'list',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	fonts: {
		view: 'list',
		iconSize: 'medium',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	executables: {
		view: 'details',
		iconSize: 'small',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	},
	other: {
		view: 'list',
		iconSize: 'small',
		sort: { key: 'name', dir: 'asc' },
		group: 'none'
	}
} as const;
