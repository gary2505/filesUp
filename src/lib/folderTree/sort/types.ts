export type FileKind = 'file' | 'folder';

export interface FileItem {
	id: string; // stable id (path or uuid)
	path: string; // full path
	name: string; // base name
	kind: FileKind; // 'file' | 'folder'
	size: number | null; // bytes
	mtime: number | null; // ms since epoch (Date.now())
	ctime: number | null; // ms since epoch
	ext?: string; // lowercase extension without dot
	mime?: string; // optional mime
	tags?: string[]; // optional tags
	authors?: string[]; // optional authors
	title?: string | null; // optional document title
	// —New— platform/visibility
	hidden?: boolean; // hidden file (Windows attribute or dotfile on Unix)
	system?: boolean; // Windows system attribute
	symlink?: boolean; // is a symbolic link / reparse point
	linkTarget?: string | null; // resolved link target (if requested)
	brokenLink?: boolean; // true if symlink target missing/unresolvable
}

export type SortKey =
	| 'name'
	| 'dateModified'
	| 'dateCreated'
	| 'size'
	| 'type'
	| 'extension'
	| 'kind';
export type GroupKey =
	| 'name'
	| 'dateModified'
	| 'dateCreated'
	| 'size'
	| 'type'
	| 'tags'
	| 'authors'
	| 'title'
	| 'kind';

export type Direction = 'asc' | 'desc';

export interface SortGroupSettings {
	mode: 'sort' | 'group';
	sortKey: SortKey;
	groupKey: GroupKey;
	direction: Direction; // affects sort and within-group ordering
	foldersFirst?: boolean; // sort: show folders before files
	caseInsensitive?: boolean; // name comparisons
}

export type Group = { id: string; label: string; items: FileItem[] };

export type SortGroupResult =
	| { mode: 'sort'; items: FileItem[] }
	| { mode: 'group'; groups: Group[] };

export interface AvailableOptions {
	sort: SortKey[];
	group: GroupKey[];
}
