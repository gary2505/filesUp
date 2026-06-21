import type { FileItem, GroupKey, SortKey, SortGroupSettings, Group } from './types';
import {
	asGroups,
	dateBucket,
	nameInitialBucket,
	sizeBucket,
	typeFamily,
	naturalCompare
} from './buckets';
import { sortItems } from './sorters';

export function groupItems(items: FileItem[], key: GroupKey, settings: SortGroupSettings): Group[] {
	const map = new Map<string, { label: string; order: number; items: FileItem[] }>();
	let skippedCount = 0;
	let skippedItems: FileItem[] = [];

	const add = (id: string, label: string, order: number, item: FileItem) => {
		let g = map.get(id);
		if (!g) {
			g = { label, order, items: [] };
			map.set(id, g);
		}
		g.items.push(item);
	};

	for (const item of items) {
		switch (key) {
			case 'name': {
				const b = nameInitialBucket(item.name);
				add(b.id, b.label, b.order, item);
				break;
			}
			case 'dateModified': {
				const b = dateBucket(item.mtime);
				if (b) {
					add(b.id, b.label, b.order, item);
				} else {
					skippedCount++;
					skippedItems.push(item);
				}
				break;
			}
			case 'dateCreated': {
				const b = dateBucket(item.ctime);
				if (b) {
					add(b.id, b.label, b.order, item);
				} else {
					skippedCount++;
					skippedItems.push(item);
				}
				break;
			}
			case 'size': {
				// ✅ FIX: Use item.size directly - tree.store already enriches folders with cached size
				const itemSize = item.size ?? null;
				console.log('[groupers] 📏 SIZE GROUPING:', {
					name: item.name,
					kind: item.kind,
					size: itemSize,
					isFolder: item.kind === 'folder'
				});

				const b = sizeBucket(itemSize);
				if (b) {
					console.log('[groupers] 📏 → Bucket:', b);
					add(b.id, b.label, b.order, item);
				} else {
					console.log('[groupers] 📏 → NO BUCKET (skipped)');
					skippedCount++;
					skippedItems.push(item);
				}
				break;
			}
			case 'type': {
				const b = typeFamily(item);
				add(b.id, b.label, b.order, item);
				break;
			}
			case 'tags': {
				const tags = item.tags && item.tags.length ? item.tags : ['(No tags)'];
				for (const t of tags) add(`tag:${t}`, t, naturalCompare(t, t), item);
				break;
			}
			case 'authors': {
				const authors = item.authors && item.authors.length ? item.authors : ['(Unknown author)'];
				for (const a of authors) add(`author:${a}`, a, naturalCompare(a, a), item);
				break;
			}
			case 'title': {
				const title = item.title || '(Untitled)';
				const b = nameInitialBucket(title);
				add(b.id, b.label, b.order, item);
				break;
			}
			case 'kind': {
				const k =
					item.kind === 'folder'
						? { id: 'folders', label: 'Folders', order: -2000 }
						: { id: 'files', label: 'Files', order: -1000 };
				add(k.id, k.label, k.order, item);
				break;
			}
			default: {
				add('other', 'Other', 9999, item);
			}
		}
	}

	// Debug log for skipped items
	if (skippedCount > 0) {
		console.log(
			`📊 Grouping: ${skippedCount} items skipped due to missing metadata for '${key}' grouping`
		);
	}

	// ✅ FALLBACK: If ALL items were skipped and no groups exist, create a fallback group
	if (map.size === 0 && skippedItems.length > 0) {
		const fallbackLabel =
			key === 'dateModified'
				? 'No Date Info'
				: key === 'dateCreated'
					? 'No Date Info'
					: key === 'size'
						? 'No Size Info'
						: 'No Info';
		add('no-metadata', fallbackLabel, 99999999, skippedItems[0]);
		// Add the rest of the items
		for (let i = 1; i < skippedItems.length; i++) {
			const group = map.get('no-metadata');
			if (group) group.items.push(skippedItems[i]);
		}
		console.log(`📂 Created fallback group "${fallbackLabel}" with ${skippedItems.length} items`);
	}

	// sort groups and items within groups according to current direction
	const groups = asGroups(map, settings.direction);

	// ✅ Sort items within each group by the GROUPING KEY (not just name)
	// This ensures "Last hour" items are sorted by date, "Large" items by size, etc.
	// For DATE groups: always sort DESC (newest first) within each bucket
	const isDateGrouping = key === 'dateModified' || key === 'dateCreated';
	const withinGroupDirection = isDateGrouping ? 'desc' : settings.direction;

	for (const g of groups) {
		g.items = sortItems(g.items, {
			...settings,
			mode: 'sort',
			sortKey: (settings.groupKey as SortKey) ?? 'name', // Use groupKey as sortKey if compatible
			direction: withinGroupDirection // DESC for date groups, user's direction for others
		});
	}
	return groups;
}
