import type { FileItem, TreeNode } from '$lib/P2/folderTree/sort/types';
import { makeIdRegistry } from './registry';

const reg = makeIdRegistry();

/** Convert a flat file list to flat tree nodes (depth=1). */
export function toNodes(items: FileItem[]): TreeNode[] {
	return items.map((it) => ({
		id: reg.idFor(it.path),
		item: it,
		depth: 1,
		hasChildren: !!it.isDir
	}));
}

/** Flatten a nested FS JSON (if you ever have it) into TreeNode[]. */
export type FSJson = {
	path: string;
	name: string;
	isDir: boolean;
	children?: FSJson[];
	size?: number;
	mtime?: number;
	ext?: string;
};

export function flatten(fs: FSJson, depth = 1, parentId?: string): TreeNode[] {
	const id = reg.idFor(fs.path);
	const node: TreeNode = {
		id,
		item: {
			path: fs.path,
			name: fs.name,
			isDir: fs.isDir,
			size: fs.size,
			mtime: fs.mtime,
			ext: fs.ext
		},
		depth,
		parentId,
		hasChildren: fs.isDir && !!fs.children?.length
	};
	const rest = fs.children?.flatMap((c) => flatten(c, depth + 1, id)) ?? [];
	return [node, ...rest];
}
