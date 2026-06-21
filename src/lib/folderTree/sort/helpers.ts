import type { SortKey, GroupKey } from './types';

// Legacy types for compatibility with existing store
type LegacySortKey =
	| 'name'
	| 'dateModified'
	| 'size'
	| 'type'
	| 'dateCreated'
	| 'tags'
	| 'authors'
	| 'title';
type LegacyGroupKey = LegacySortKey;

// Helper functions for display labels (supporting both new and legacy keys)
export function getSortKeyLabel(key: SortKey | LegacySortKey): string {
	switch (key) {
		case 'name':
			return 'Name';
		case 'dateModified':
			return 'Date modified';
		case 'dateCreated':
			return 'Date created';
		case 'size':
			return 'Size';
		case 'type':
			return 'Type';
		case 'extension':
			return 'Extension';
		case 'kind':
			return 'Kind';
		case 'tags':
			return 'Tags';
		case 'authors':
			return 'Authors';
		case 'title':
			return 'Title';
		default:
			return key;
	}
}

export function getSortKeyShort(key: SortKey | LegacySortKey): string {
	switch (key) {
		case 'name':
			return 'N';
		case 'dateModified':
			return 'M';
		case 'dateCreated':
			return 'C';
		case 'size':
			return 'S';
		case 'type':
			return 'T';
		case 'extension':
			return 'E';
		case 'kind':
			return 'K';
		case 'tags':
			return 'Tg';
		case 'authors':
			return 'A';
		case 'title':
			return 'Tt';
		default:
			return String(key).charAt(0).toUpperCase();
	}
}

export function getGroupKeyLabel(key: GroupKey | LegacyGroupKey): string {
	switch (key) {
		case 'name':
			return 'Name';
		case 'dateModified':
			return 'Date modified';
		case 'dateCreated':
			return 'Date created';
		case 'size':
			return 'Size';
		case 'type':
			return 'Type';
		case 'tags':
			return 'Tags';
		case 'authors':
			return 'Authors';
		case 'title':
			return 'Title';
		case 'kind':
			return 'Kind';
		default:
			return key;
	}
}

export function getGroupKeyShort(key: GroupKey | LegacyGroupKey): string {
	switch (key) {
		case 'name':
			return 'N';
		case 'dateModified':
			return 'M';
		case 'dateCreated':
			return 'C';
		case 'size':
			return 'S';
		case 'type':
			return 'T';
		case 'tags':
			return 'Tg';
		case 'authors':
			return 'A';
		case 'title':
			return 'Tt';
		case 'kind':
			return 'K';
		default:
			return String(key).charAt(0).toUpperCase();
	}
}
