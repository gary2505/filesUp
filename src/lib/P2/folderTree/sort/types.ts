/** Shared types for tree + sort pipeline */

export type SortKey = 'name' | 'size' | 'mtime' | 'type';
export type SortDir = 'asc' | 'desc';
export type GroupBy = 'none' | 'type' | 'date';

export type SortSpec = {
	key: SortKey;
	dir: SortDir;
	groupBy: GroupBy;
};

export type FileItem = {
	path: string;
	name: string;
	isDir: boolean;
	size?: number;
	mtime?: number; // epoch ms
	ext?: string; // 'png', 'txt' (without dot)
	type?: string; // optional mime/category
};

export type TreeNode = {
	id: string; // stable ID (registry)
	item: FileItem;
	depth: number;
	parentId?: string;
	hasChildren?: boolean;
};

export type SortResult = {
	nodes: TreeNode[];
	buckets: Record<string, number>; // bucket label -> count
};

export type OrderResult = {
	order: number[]; // indices into nodes array (visible order)
	buckets: Record<string, number>; // bucket label -> count
};
