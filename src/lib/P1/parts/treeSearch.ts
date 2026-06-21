import type { TreeNode } from '$lib/shared/core-types';

export function findNodeByPath(
	list: TreeNode[],
	targetPath: string,
	enableSuperDebug = false
): TreeNode | null {
	if (enableSuperDebug) console.log(`🚀 [SUPER-DEBUG] ===== findNodeByPath ENTRY =====`);
	if (enableSuperDebug)
		console.log(`🚀 [SUPER-DEBUG] Target path: "${targetPath}" (length: ${targetPath?.length})`);
	if (enableSuperDebug) console.log(`🚀 [SUPER-DEBUG] List size: ${list?.length} nodes`);
	console.log('🔍 [CHEVRON-DEBUG] findNodeByPath searching for:', targetPath);
	console.log(
		'🔍 [CHEVRON-DEBUG] Available nodes in current list:',
		list.map((n) => ({
			name: n.item.name,
			path: n.item.path,
			expanded: n.expanded,
			hasChildren: n.children?.length || 0,
			uid: n.uid.slice(-8)
		}))
	);

	// First pass: Look for exact matches at current level
	if (enableSuperDebug)
		console.log(`🚀 [SUPER-DEBUG] ===== FIRST PASS: EXACT MATCH SEARCH =====`);
	for (let i = 0; i < list.length; i++) {
		const n = list[i];
		if (enableSuperDebug) console.log(`🚀 [SUPER-DEBUG] Node ${i}:`);
		console.log(`  - name: "${n.item.name}"`);
		console.log(`  - path: "${n.item.path}" (length: ${n.item.path?.length})`);
		console.log(`  - uid: "${n.uid}"`);
		console.log(`  - expanded: ${n.expanded}`);
		console.log(`  - loading: ${n.loading}`);
		console.log(`  - isDrive: ${n.isDrive}`);
		console.log(`  - children count: ${n.children?.length || 0}`);

		const isExactMatch = n.item.path === targetPath;
		if (enableSuperDebug)
			console.log(
				`🚀 [SUPER-DEBUG] Exact match check: "${n.item.path}" === "${targetPath}" => ${isExactMatch}`
			);

		console.log('🔍 [CHEVRON-DEBUG] Comparing:', {
			targetPath,
			nodePath: n.item.path,
			match: isExactMatch,
			nodeName: n.item.name
		});

		if (isExactMatch) {
			if (enableSuperDebug) {
				console.log(`🚀 [SUPER-DEBUG] ✅ EXACT MATCH FOUND! Returning node:`);
				console.log(`  - foundName: "${n.item.name}"`);
				console.log(`  - foundPath: "${n.item.path}"`);
				console.log(`  - foundUID: "${n.uid}"`);
				console.log(`  - expanded: ${n.expanded}`);
				console.log(`  - hasChildren: ${n.children?.length || 0}`);
			}
			return n;
		}
	}

	if (enableSuperDebug) console.log(`🚀 [SUPER-DEBUG] No exact matches found in first pass`);

	// Second pass: Only search children if target path starts with parent path
	if (enableSuperDebug)
		console.log(`🚀 [SUPER-DEBUG] ===== SECOND PASS: RECURSIVE SEARCH =====`);
	for (let i = 0; i < list.length; i++) {
		const n = list[i];
		if (enableSuperDebug)
			console.log(`🚀 [SUPER-DEBUG] Checking node ${i} for recursive search: "${n.item.name}"`);

		const parentPath = n.item.path;
		const startsWithParent = targetPath.startsWith(parentPath);
		const longerThanParent = targetPath.length > parentPath.length;
		const hasProperSeparator = parentPath.endsWith('\\') || targetPath[parentPath.length] === '\\';
		const isParentOfTarget = startsWithParent && longerThanParent && hasProperSeparator;

		if (enableSuperDebug) console.log(`🚀 [SUPER-DEBUG] Parent-child relationship analysis:`);
		console.log(`  - parentPath: "${parentPath}" (length: ${parentPath.length})`);
		console.log(`  - targetPath: "${targetPath}" (length: ${targetPath.length})`);
		console.log(`  - startsWithParent: ${startsWithParent}`);
		console.log(`  - longerThanParent: ${longerThanParent}`);
		console.log(`  - hasProperSeparator: ${hasProperSeparator}`);
		console.log(`  - isParentOfTarget: ${isParentOfTarget}`);
		console.log(`  - node.expanded: ${n.expanded}`);
		console.log(`  - node.children?.length: ${n.children?.length || 0}`);

		if (n.expanded && n.children?.length && isParentOfTarget) {
			if (enableSuperDebug)
				console.log(
					`🚀 [SUPER-DEBUG] ✅ RECURSING into children of "${n.item.name}" (expanded + has children + is parent)`
				);
			console.log(
				'🔍 [CHEVRON-DEBUG] Searching children of EXPANDED node:',
				n.item.name,
				'(target path starts with parent path)'
			);
			if (enableSuperDebug)
				console.log(
					`🚀 [SUPER-DEBUG] Children paths:`,
					n.children.map((c) => c.item.path)
				);

			const found = findNodeByPath(n.children, targetPath, enableSuperDebug);
			if (found) {
				if (enableSuperDebug)
					console.log(
						`🚀 [SUPER-DEBUG] ✅ RECURSIVE SEARCH SUCCESS! Found in children of "${n.item.name}"`
					);
				return found;
			} else {
				if (enableSuperDebug)
					console.log(
						`🚀 [SUPER-DEBUG] ❌ Recursive search in "${n.item.name}" children returned null`
					);
			}
		} else if (n.children?.length && !n.expanded) {
			if (enableSuperDebug)
				console.log(
					`🚀 [SUPER-DEBUG] ⏭️ SKIPPING collapsed node "${n.item.name}" (has ${n.children.length} children but not expanded)`
				);
			console.log(
				'🔍 [CHEVRON-DEBUG] Skipping children of COLLAPSED node:',
				n.item.name,
				'(has',
				n.children.length,
				'children)'
			);
		} else if (n.expanded && n.children?.length) {
			if (enableSuperDebug)
				console.log(
					`🚀 [SUPER-DEBUG] ⏭️ SKIPPING expanded node "${n.item.name}" (target not under this path)`
				);
			console.log(
				'🔍 [CHEVRON-DEBUG] Skipping children of EXPANDED node:',
				n.item.name,
				'(target path not under this node)'
			);
		} else {
			if (enableSuperDebug)
				console.log(
					`🚀 [SUPER-DEBUG] ⏭️ SKIPPING node "${n.item.name}" (no children or not expanded)`
				);
		}
	}

	if (enableSuperDebug)
		console.log(`🚀 [SUPER-DEBUG] ❌ NOT FOUND at this level - returning null`);
	console.log('🔍 [CHEVRON-DEBUG] ❌ NOT FOUND in this level for path:', targetPath);
	return null;
}
