<script lang="ts">
	import {
		bookmarksStore,
		removeBookmark,
		renameBookmark,
		addBookmark,
		moveBookmarkById,
		setBookmarkBarOrders,
		setBookmarkIcon,
		setBookmarkColor,
		setBookmarkHidden,
		addSeparator,
		type BookmarkEntry,
		type BookmarkIcon
	} from './bookmarks-store';
	import {
		bookmarkGroupsStore,
		createGroup,
		updateGroup,
		deleteGroup,
		duplicateGroup,
		reorderGroups,
		setGroupBarOrders,
		addItemToGroup,
		addSeparatorToGroup,
		removeItemFromGroup,
		removeItemFromGroupById,
		GROUP_COLORS,
		DEFAULT_GROUP_OPACITY,
		DEFAULT_GROUP_HOVER_OPACITY,
		type BookmarkGroup,
		type GroupItem
	} from './bookmarks-groups-store';
	import { onMount, onDestroy, tick } from 'svelte';
	import { connections } from '../stores/connection.store';
	import { parseDb1HubBookmarkPath } from '../stores/workspace.store';
	import { disableInputAssist } from '../../system/ux-controller/disable-input-assist';
	import ColorMiniPalette from '../../P3/Preview/drawing/color-mini-palette.svelte';

	type BookmarkClipboardEntry = {
		cut: boolean;
		sourceGroupId: string;
		sourceItemId: string;
		item: GroupItem;
	};

	type DragPreviewState = {
		x: number;
		y: number;
		copy: boolean;
	};

	type DragPreviewIcon =
		| { kind: 'emoji'; value: string }
		| { kind: 'db-table' };

	type BarNode =
		| {
				kind: 'group';
				id: string;
				key: string;
				label: string;
				fallbackOrder: number;
				barOrder?: number;
				group: BookmarkGroup;
		  }
		| {
				kind: 'bookmark';
				id: string;
				key: string;
				label: string;
				fallbackOrder: number;
				barOrder?: number;
				bookmark: BookmarkEntry;
		  };

	type BarDropTarget = {
		kind: 'group' | 'bookmark';
		id: string;
		position: 'before' | 'after' | 'inside';
	};

	const GROUP_COLOR_PICKER_MY_COLORS_STORAGE_KEY = 'bookmark-group-color-picker-my-colors-v1';
	type GroupColorPickerTarget = 'base' | 'hover';

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				if (node.parentNode) node.parentNode.removeChild(node);
			}
		};
	}

	let {
		currentPath = '',
		currentName = '',
		currentIsDir = true,
		onnavigate,
		onopenInNewTab,
		onopenInNewWindow,
		onrevealInTree,
		onshowProperties
	}: {
		currentPath?: string;
		currentName?: string;
		currentIsDir?: boolean;
		onnavigate?: (detail: { path: string; name: string; isDir: boolean }) => void;
		onopenInNewTab?: (detail: { path: string; name: string; isDir: boolean }) => void;
		onopenInNewWindow?: (detail: { path: string; name: string; isDir: boolean }) => void;
		onrevealInTree?: (detail: { path: string }) => void;
		onshowProperties?: (detail: { path: string }) => void;
	} = $props();

	function normalizeBookmarkPath(path: string): string {
		return (path ?? '')
			.trim()
			.replaceAll('\\', '/')
			.replace(/\/+$/g, '')
			.replace(/\/+/g, '/')
			.toLowerCase();
	}

	function compareBarNodes(a: BarNode, b: BarNode): number {
		const left = typeof a.barOrder === 'number' ? a.barOrder : a.fallbackOrder;
		const right = typeof b.barOrder === 'number' ? b.barOrder : b.fallbackOrder;
		if (left !== right) return left - right;
		return a.key.localeCompare(b.key);
	}

	function normalizeHexColor(value: string, fallback: string): string {
		const normalized = (value ?? '').trim();
		return /^#[0-9a-f]{6}$/i.test(normalized) ? normalized : fallback;
	}

	function clampGroupOpacity(value: number): number {
		return Math.min(100, Math.max(20, Math.round(value)));
	}

	function getGroupOpacitySliderPct(value: number): number {
		return Math.round(((clampGroupOpacity(value) - 20) / 80) * 100);
	}

	function isSameBarNode(node: BarNode, kind: BarNode['kind'], id: string): boolean {
		return node.kind === kind && node.id === id;
	}

	function syncLegacyDropTargets(target: BarDropTarget | null) {
		barDropTarget = target;
		bookmarkDropTarget =
			target?.kind === 'bookmark' && target.position !== 'inside'
				? { id: target.id, position: target.position }
				: null;
		groupDropTarget =
			target?.kind === 'group' && target.position !== 'inside'
				? { id: target.id, position: target.position }
				: null;
		dragOverGroup = target?.kind === 'group' && target.position === 'inside' ? target.id : null;
	}

	function getBarTargetLabel(target: BarDropTarget | null): string {
		if (!target) return 'item';
		const node = orderedBarNodes.find((entry) => isSameBarNode(entry, target.kind, target.id));
		return node?.label || 'item';
	}

	function applyMixedBarOrder(nodes: BarNode[]) {
		const bookmarkOrderById: Record<string, number> = {};
		const groupOrderById: Record<string, number> = {};

		nodes.forEach((node, index) => {
			const nextOrder = (index + 1) * 100;
			if (node.kind === 'bookmark') {
				bookmarkOrderById[node.id] = nextOrder;
				return;
			}
			groupOrderById[node.id] = nextOrder;
		});

		setBookmarkBarOrders(bookmarkOrderById);
		setGroupBarOrders(groupOrderById);
	}

	function moveExistingBarNode(sourceKind: BarNode['kind'], sourceId: string, target: BarDropTarget) {
		if (target.position === 'inside') return;
		if (target.kind === sourceKind && target.id === sourceId) return;

		const sourceNode = orderedBarNodes.find((node) => isSameBarNode(node, sourceKind, sourceId));
		if (!sourceNode) return;

		const reordered = orderedBarNodes.filter((node) => !isSameBarNode(node, sourceKind, sourceId));
		let insertAt = reordered.findIndex((node) => isSameBarNode(node, target.kind, target.id));
		if (insertAt < 0) return;
		if (target.position === 'after') insertAt += 1;
		reordered.splice(insertAt, 0, sourceNode);
		applyMixedBarOrder(reordered);
	}

	function insertBookmarkIntoBar(bookmark: BookmarkEntry, target: BarDropTarget | null) {
		const newNode: BarNode = {
			kind: 'bookmark',
			id: bookmark.id,
			key: `bookmark:${bookmark.id}`,
			label: getBookmarkLabel(bookmark),
			fallbackOrder: orderedBarNodes.length + groups.length + 1,
			barOrder: bookmark.barOrder,
			bookmark
		};
		const reordered = orderedBarNodes.slice();

		if (!target || target.position === 'inside') {
			reordered.push(newNode);
			applyMixedBarOrder(reordered);
			return;
		}

		let insertAt = reordered.findIndex((node) => isSameBarNode(node, target.kind, target.id));
		if (insertAt < 0) {
			reordered.push(newNode);
			applyMixedBarOrder(reordered);
			return;
		}
		if (target.position === 'after') insertAt += 1;
		reordered.splice(insertAt, 0, newNode);
		applyMixedBarOrder(reordered);
	}

	function openGroupDropdownFromAnchor(group: BookmarkGroup, anchor: HTMLElement) {
		// 🔍 SEARCH: "db1hub group menu closes context menu" | "openGroupDropdownFromAnchor context reset"
		// CRITICAL for next agent:
		// 1) Left-click opening a group dropdown must dismiss any open context menu first.
		// 2) Keep dropdown toggle behavior intact for the same group chip.
		// 3) Use the shared menu closer so bookmark, group, folder, and submenu popups all reset together.
		closeAllMenus();
		if (openGroupDropdown === group.id) {
			openGroupDropdown = null;
			overflowOpen = false;
			return;
		}
		const rect = anchor.getBoundingClientRect();
		dropdownPosition = {
			x: rect.left,
			y: rect.bottom + 4
		};
		openGroupDropdown = group.id;
		overflowOpen = false;
	}

	function findBarDropTarget(
		clientX: number,
		clientY: number,
		allowGroupInside: boolean
	): BarDropTarget | null {
		const elements = document.elementsFromPoint(clientX, clientY);

		for (const el of elements) {
			const nodeEl = (el as HTMLElement).closest('[data-bar-node-id]') as HTMLElement | null;
			if (!nodeEl) continue;

			const id = nodeEl.getAttribute('data-bar-node-id');
			const kind = nodeEl.getAttribute('data-bar-node-kind');
			if (!id || (kind !== 'bookmark' && kind !== 'group')) continue;

			const rect = nodeEl.getBoundingClientRect();
			if (kind === 'group') {
				const edgeWidth = Math.max(10, Math.min(18, rect.width * 0.22));
				if (clientX <= rect.left + edgeWidth) {
					return { kind, id, position: 'before' };
				}
				if (clientX >= rect.right - edgeWidth) {
					return { kind, id, position: 'after' };
				}
				if (allowGroupInside) {
					return { kind, id, position: 'inside' };
				}
				return {
					kind,
					id,
					position: clientX >= rect.left + rect.width / 2 ? 'after' : 'before'
				};
			}

			return {
				kind,
				id,
				position: clientX >= rect.left + rect.width / 2 ? 'after' : 'before'
			};
		}

		return null;
	}

	function isPointOverBarDropZone(clientX: number, clientY: number): boolean {
		const elements = document.elementsFromPoint(clientX, clientY);
		return elements.some((el) => !!(el as HTMLElement).closest('[data-bar-drop-zone]'));
	}

	let bookmarks = $derived($bookmarksStore);
	let groups = $derived($bookmarkGroupsStore);
	let connectionProfiles = $derived($connections);
	// 🔍 SEARCH: "db1hub bookmark navbar reactive current state"
	// CRITICAL for next agent: DB1Hub uses its own bookmark store copy, fully isolated from FilesUp.
	let currentIsBookmarked = $derived(
		!!(
			currentPath &&
			bookmarks.some(
				(bookmark) =>
					!bookmark.isSeparator &&
					normalizeBookmarkPath(bookmark.path) === normalizeBookmarkPath(currentPath)
			)
		)
	);

	let containerEl: HTMLDivElement | null = null;
	let rightEl: HTMLDivElement | null = null;
	let measEls: HTMLElement[] = [];

	let containerWidth = $state(0);
	let rightWidth = $state(0);
	let visibleCount = $state(0);
	let overflowOpen = $state(false);
	let showHidden = $state(false);
	let renaming: { id: string; value: string } | null = $state(null);
	let contextMenu: { bookmark: BookmarkEntry; x: number; y: number } | null = $state(null);
	let barContextMenu: { x: number; y: number } | null = $state(null);
	let folderContextMenu: { groupId: string; item: GroupItem | null; x: number; y: number } | null =
		$state(null);
	let iconPicker: { id: string; x: number; y: number } | null = $state(null);
	let colorPicker: { id: string; x: number; y: number; color: string } | null = $state(null);
	let createGroupModal = $state(false);
	let newGroupName = $state('');
	let newGroupColor = $state(GROUP_COLORS[0]);
	let newGroupOpacity = $state(DEFAULT_GROUP_OPACITY);
	let newGroupHoverColor = $state(GROUP_COLORS[0]);
	let newGroupHoverOpacity = $state(DEFAULT_GROUP_HOVER_OPACITY);
	let newGroupHoverLinked = $state(true);
	let groupModalOffsetX = $state(0);
	let groupModalOffsetY = $state(0);
	let groupModalDragging = $state(false);
	let activeGroupModalPointerId: number | null = null;
	let groupModalDragStartX = 0;
	let groupModalDragStartY = 0;
	let groupModalDragOriginX = 0;
	let groupModalDragOriginY = 0;
	let groupModalHeaderEl: HTMLDivElement | null = null;
	let groupColorButtonEl: HTMLButtonElement | null = null;
	let groupHoverColorButtonEl: HTMLButtonElement | null = null;
	let groupColorPaletteOpen = $state(false);
	let groupColorPaletteAnchorRect: { left: number; bottom: number } | null = $state(null);
	let groupColorPaletteTarget: GroupColorPickerTarget | null = $state(null);
	let openGroupDropdown: string | null = $state(null);
	let dropdownPosition: { x: number; y: number } = $state({ x: 0, y: 0 });
	let hoverExpandedGroupId: string | null = $state(null);
	let groupContextMenu: { group: BookmarkGroup; x: number; y: number } | null = $state(null);
	let editingGroup: BookmarkGroup | null = $state(null);
	let confirmDeleteGroup: BookmarkGroup | null = $state(null);
	let draggingGroup: BookmarkGroup | null = $state(null);
	let isDraggingGroup = $state(false);
	let suppressGroupClickId: string | null = $state(null);
	let groupDropTarget: { id: string; position: 'before' | 'after' } | null = $state(null);
	let dragOverGroup: string | null = $state(null);
	let draggingBookmark: BookmarkEntry | null = $state(null);
	let isDraggingBookmark = $state(false);
	let suppressBookmarkClickId: string | null = $state(null);
	let bookmarkDropTarget: { id: string; position: 'before' | 'after' } | null = $state(null);
	let dragStartPos = { x: 0, y: 0 };
	const DRAG_THRESHOLD = 5;
	let addToGroupMenu: { bookmark: BookmarkEntry; x: number; y: number } | null = $state(null);
	let previousBodyUserSelect = '';
	let activeDragPointerId: number | null = null;
	let activeDragSourceEl: HTMLElement | null = null;
	let activeGroupDragPointerId: number | null = null;
	let activeGroupDragSourceEl: HTMLElement | null = null;
	let draggingGroupItem: { groupId: string; item: GroupItem } | null =
		$state(null);
	let isDraggingGroupItem = $state(false);
	let suppressGroupItemClickKey: string | null = $state(null);
	let isOverBookmarkDropZone = $state(false);
	let activeGroupItemDragPointerId: number | null = null;
	let activeGroupItemDragSourceEl: HTMLElement | null = null;
	let bookmarkClipboard: BookmarkClipboardEntry | null = $state(null);
	let dragPreviewState: DragPreviewState = $state({ x: 0, y: 0, copy: false });
	let barDropTarget: BarDropTarget | null = $state(null);
	let isOverBarDropZone = $state(false);

	function findGroupIdFromPoint(clientX: number, clientY: number): string | null {
		const elements = document.elementsFromPoint(clientX, clientY);

		for (const el of elements) {
			const groupEl = (el as HTMLElement).closest('[data-group-id]');
			if (groupEl) {
				return groupEl.getAttribute('data-group-id');
			}
		}

		return null;
	}

	function findBookmarkDropTarget(
		clientX: number,
		clientY: number
	): { id: string; position: 'before' | 'after' } | null {
		const elements = document.elementsFromPoint(clientX, clientY);

		for (const el of elements) {
			const bookmarkEl = (el as HTMLElement).closest('[data-bookmark-id]') as HTMLElement | null;
			if (!bookmarkEl) continue;

			const id = bookmarkEl.getAttribute('data-bookmark-id');
			if (!id) continue;

			const rect = bookmarkEl.getBoundingClientRect();
			const midpoint = rect.left + rect.width / 2;
			return {
				id,
				position: clientX >= midpoint ? 'after' : 'before'
			};
		}

		return null;
	}

	function findGroupDropTarget(
		clientX: number,
		clientY: number
	): { id: string; position: 'before' | 'after' } | null {
		const elements = document.elementsFromPoint(clientX, clientY);

		for (const el of elements) {
			const groupEl = (el as HTMLElement).closest('[data-group-order-id]') as HTMLElement | null;
			if (!groupEl) continue;

			const id = groupEl.getAttribute('data-group-order-id');
			if (!id) continue;

			const rect = groupEl.getBoundingClientRect();
			const midpoint = rect.left + rect.width / 2;
			return {
				id,
				position: clientX >= midpoint ? 'after' : 'before'
			};
		}

		return null;
	}

	function isPointOverBookmarkDropZone(clientX: number, clientY: number): boolean {
		const elements = document.elementsFromPoint(clientX, clientY);
		return elements.some((el) => !!(el as HTMLElement).closest('[data-bookmark-drop-zone]'));
	}

	function makeGroupItemDragKey(groupId: string, path: string): string {
		return `${groupId}::${normalizeBookmarkPath(path)}`;
	}

	function updateDragPreview(clientX: number, clientY: number, copy: boolean) {
		dragPreviewState = { x: clientX, y: clientY, copy };
	}

	function getDragPreviewIconForPath(path: string, fallback: string): DragPreviewIcon {
		return isDbTableBookmarkPath(path)
			? { kind: 'db-table' }
			: { kind: 'emoji', value: fallback };
	}

	// 🔍 SEARCH: "db1hub hover expand group during drag" | "db1hub drag hover dropdown"
	// CRITICAL for next agent:
	// 1) Hovering the center of a group chip during bookmark/group-item drag auto-opens that group's dropdown.
	// 2) hoverExpandedGroupId tracks drag-opened dropdowns only, so manual click-open behavior stays separate.
	// 3) Reset helpers must clear hoverExpandedGroupId so stray dropdowns do not linger after drag end/cancel.
	function syncHoveredGroupDropdown(target: BarDropTarget | null) {
		const hoveredGroupId = target?.kind === 'group' && target.position === 'inside' ? target.id : null;

		if (!hoveredGroupId) {
			if (hoverExpandedGroupId && openGroupDropdown === hoverExpandedGroupId) {
				openGroupDropdown = null;
			}
			hoverExpandedGroupId = null;
			return;
		}

		if (hoverExpandedGroupId === hoveredGroupId && openGroupDropdown === hoveredGroupId) return;

		const anchor = document.querySelector<HTMLElement>(`.group-button[data-group-id="${hoveredGroupId}"]`);
		if (!anchor) return;

		const rect = anchor.getBoundingClientRect();
		dropdownPosition = {
			x: rect.left,
			y: rect.bottom + 4
		};
		openGroupDropdown = hoveredGroupId;
		overflowOpen = false;
		hoverExpandedGroupId = hoveredGroupId;
	}

	function getBookmarkLabel(bookmark: Pick<BookmarkEntry, 'name' | 'path' | 'isSeparator'>): string {
		if (bookmark.isSeparator) return 'Separator';
		return bookmark.name?.trim() || bookmark.path || 'Bookmark';
	}

	function getGroupItemLabel(item: GroupItem): string {
		if (item.type === 'SEPARATOR') return 'Separator';
		return item.name?.trim() || item.path || 'Bookmark';
	}

	function closeGroupColorPalette() {
		groupColorPaletteOpen = false;
		groupColorPaletteAnchorRect = null;
		groupColorPaletteTarget = null;
	}

	function stopEvent(event: Event): void {
		event.stopPropagation();
	}

	function stopPointerEvent(event: PointerEvent): void {
		event.stopPropagation();
	}

	function resetGroupModalDrag() {
		if (groupModalHeaderEl && activeGroupModalPointerId !== null) {
			groupModalHeaderEl.releasePointerCapture?.(activeGroupModalPointerId);
		}
		activeGroupModalPointerId = null;
		groupModalDragging = false;
		groupModalOffsetX = 0;
		groupModalOffsetY = 0;
	}

	// 🔍 SEARCH: "db1hub group modal drag" | "db1hub draggable group popup"
	// CRITICAL for next agent:
	// 1) Only the modal header starts drag, so sliders/inputs/swatches remain fully interactive.
	// 2) Drag uses translate offsets from the centered overlay position to keep the first open centered.
	// 3) Keep the close button stopping pointerdown so it never accidentally starts a drag.
	function handleGroupModalHeaderPointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('button,input,textarea,select,a,label')) return;
		groupModalDragging = true;
		activeGroupModalPointerId = e.pointerId;
		groupModalDragStartX = e.clientX;
		groupModalDragStartY = e.clientY;
		groupModalDragOriginX = groupModalOffsetX;
		groupModalDragOriginY = groupModalOffsetY;
		groupModalHeaderEl = e.currentTarget as HTMLDivElement;
		groupModalHeaderEl.setPointerCapture?.(e.pointerId);
		e.preventDefault();
	}

	function handleGroupModalWindowPointerMove(e: PointerEvent) {
		if (!groupModalDragging) return;
		if (activeGroupModalPointerId !== null && e.pointerId !== activeGroupModalPointerId) return;
		groupModalOffsetX = groupModalDragOriginX + (e.clientX - groupModalDragStartX);
		groupModalOffsetY = groupModalDragOriginY + (e.clientY - groupModalDragStartY);
	}

	function handleGroupModalWindowPointerEnd(e?: PointerEvent) {
		if (!groupModalDragging && activeGroupModalPointerId === null) return;
		if (e && activeGroupModalPointerId !== null && e.pointerId !== activeGroupModalPointerId) return;
		if (groupModalHeaderEl && activeGroupModalPointerId !== null) {
			groupModalHeaderEl.releasePointerCapture?.(activeGroupModalPointerId);
		}
		activeGroupModalPointerId = null;
		groupModalDragging = false;
	}

	// 🔍 SEARCH: "db1hub modal linked hover color" | "db1hub group modal swatch palette"
	// CRITICAL for next agent:
	// 1) DB1Hub group modal edits base + hover swatches directly; there is no preset color grid anymore.
	// 2) When the chain is ON, hover color must mirror the base color immediately and stop opening its own palette.
	// 3) Keep the modal preview and saved chip rendering routed through the same hover/base style helper.
	function getModalHoverColor(): string {
		return newGroupHoverLinked ? newGroupColor : newGroupHoverColor;
	}

	function openGroupColorPalette(target: GroupColorPickerTarget) {
		const anchor = target === 'base' ? groupColorButtonEl : groupHoverColorButtonEl;
		if (!anchor) return;
		if (target === 'hover' && newGroupHoverLinked) {
			newGroupHoverLinked = false;
			newGroupHoverColor = newGroupColor;
		}
		if (groupColorPaletteOpen && groupColorPaletteTarget === target) {
			closeGroupColorPalette();
			return;
		}
		const rect = anchor.getBoundingClientRect();
		groupColorPaletteTarget = target;
		groupColorPaletteAnchorRect = { left: rect.left - 2, bottom: rect.bottom + 4 };
		groupColorPaletteOpen = true;
	}

	function applyGroupPaletteColor(color: string) {
		const normalized = normalizeHexColor(color, GROUP_COLORS[0]);
		if (groupColorPaletteTarget === 'hover') {
			newGroupHoverColor = normalized;
			return;
		}
		newGroupColor = normalized;
		if (newGroupHoverLinked) {
			newGroupHoverColor = normalized;
		}
	}

	function toggleHoverColorLink() {
		newGroupHoverLinked = !newGroupHoverLinked;
		if (newGroupHoverLinked) {
			newGroupHoverColor = newGroupColor;
			if (groupColorPaletteTarget === 'hover') closeGroupColorPalette();
		}
	}

	function setGroupOpacityFromSlider(event: Event, target: GroupColorPickerTarget) {
		const next = clampGroupOpacity(Number((event.currentTarget as HTMLInputElement).value));
		if (target === 'hover') {
			newGroupHoverOpacity = next;
			return;
		}
		newGroupOpacity = next;
	}

	function getDropTargetLabel(targetId: string): string {
		const target = visibleBookmarks.find((bookmark) => bookmark.id === targetId) ??
			bookmarks.find((bookmark) => bookmark.id === targetId);
		if (!target) return 'bookmark';
		return getBookmarkLabel(target);
	}

	function isDbTableBookmarkPath(path: string): boolean {
		return parseDb1HubBookmarkPath(path)?.kind === 'table';
	}

	function formatDbDriverLabel(driver?: string): string {
		if (!driver) return 'DB';
		if (driver === 'mssql') return 'MSSQL';
		if (driver === 'sqlite') return 'SQLite';
		return driver.toUpperCase();
	}

	// 🔍 SEARCH: "db1hub bookmark table icon" | "p1 table grid icon mirror"
	// CRITICAL for next agent:
	// 1) DB1Hub table bookmarks must render the exact same grid SVG used in the P1 DB tree table rows.
	// 2) Detection is path-based via parseDb1HubBookmarkPath(), so grouped table bookmarks keep the same icon too.
	// 3) Non-table bookmarks keep the existing generic icon pipeline unchanged.

	// 🔍 SEARCH: "db1hub bookmark tooltip driver" | "db1hub table tooltip label"
	// CRITICAL for next agent:
	// 1) DB1Hub table bookmark hover must prefer parsed synthetic bookmark metadata, not raw db1hub:// URLs.
	// 2) Table tooltip format is `[Driver] [TableName]` using the live connection driver for the bookmarked connectionId.
	// 3) Non-DB1Hub or non-table bookmarks must keep the old fallback tooltip behavior.
	function getBookmarkTooltip(path: string, fallbackName: string): string {
		const parsed = parseDb1HubBookmarkPath(path);
		if (parsed?.kind === 'table') {
			const driver = connectionProfiles.find((connection) => connection.id === parsed.connectionId)?.driver;
			return `[${formatDbDriverLabel(driver)}] [${parsed.name}]`;
		}
		return path || fallbackName;
	}

	let activeDragPreview = $derived.by(() => {
		if (isDraggingBookmark && draggingBookmark) {
			let hint = '';
			let copy = false;
			if (barDropTarget && !(barDropTarget.kind === 'bookmark' && barDropTarget.id === draggingBookmark.id)) {
				const target = barDropTarget;
				if (target.kind === 'group' && target.position === 'inside') {
					copy = dragPreviewState.copy;
					hint = '';
				} else {
					hint = `${target.position === 'before' ? 'Place before' : 'Place after'} ${getBarTargetLabel(target)}`;
				}
			} else if (dragOverGroup) {
				copy = dragPreviewState.copy;
				hint = '';
			}
			return {
				icon: getDragPreviewIconForPath(draggingBookmark.path, getIcon(draggingBookmark)),
				label: getBookmarkLabel(draggingBookmark),
				hint,
				copy
			};
		}

		if (isDraggingGroupItem && draggingGroupItem) {
			const item = draggingGroupItem.item;
			let hint = '';
			if (barDropTarget) {
				if (barDropTarget.kind === 'group' && barDropTarget.position === 'inside') {
					hint = '';
				} else {
					hint = `${dragPreviewState.copy ? 'Copy' : 'Place'} ${barDropTarget.position === 'before' ? 'before' : 'after'} ${getBarTargetLabel(barDropTarget)}`;
				}
			}
			return {
				icon:
					item.type === 'SEPARATOR'
						? ({ kind: 'emoji', value: '—' } as DragPreviewIcon)
						: getDragPreviewIconForPath(item.path, item.isDir ? '📁' : '📄'),
				label: getGroupItemLabel(item),
				hint,
				copy: dragPreviewState.copy
			};
		}

		if (isDraggingGroup && draggingGroup) {
			let hint = 'Drag group';
			if (barDropTarget && !(barDropTarget.kind === 'group' && barDropTarget.id === draggingGroup.id)) {
				hint = `${barDropTarget.position === 'before' ? 'Place before' : 'Place after'} ${getBarTargetLabel(barDropTarget)}`;
			}
			return {
				icon: { kind: 'emoji', value: '🗂️' } as DragPreviewIcon,
				label: draggingGroup.name,
				hint,
				copy: false
			};
		}

		return null;
	});

	function resetBookmarkDragState() {
		window.removeEventListener('pointermove', handleGlobalPointerMove);
		window.removeEventListener('pointerup', handleGlobalPointerUp);
		window.removeEventListener('pointercancel', handleGlobalPointerCancel);
		if (activeDragSourceEl && activeDragPointerId !== null) {
			activeDragSourceEl.releasePointerCapture?.(activeDragPointerId);
		}
		if (typeof document !== 'undefined') {
			document.body.style.userSelect = previousBodyUserSelect;
		}
		activeDragPointerId = null;
		activeDragSourceEl = null;
		draggingBookmark = null;
		isDraggingBookmark = false;
		hoverExpandedGroupId = null;
		syncLegacyDropTargets(null);
		dragPreviewState = { ...dragPreviewState, copy: false };
	}

	function resetGroupDragState() {
		window.removeEventListener('pointermove', handleGlobalGroupPointerMove);
		window.removeEventListener('pointerup', handleGlobalGroupPointerUp);
		window.removeEventListener('pointercancel', handleGlobalGroupPointerCancel);
		if (activeGroupDragSourceEl && activeGroupDragPointerId !== null) {
			activeGroupDragSourceEl.releasePointerCapture?.(activeGroupDragPointerId);
		}
		if (typeof document !== 'undefined') {
			document.body.style.userSelect = previousBodyUserSelect;
		}
		activeGroupDragPointerId = null;
		activeGroupDragSourceEl = null;
		draggingGroup = null;
		isDraggingGroup = false;
		syncLegacyDropTargets(null);
		dragPreviewState = { ...dragPreviewState, copy: false };
	}

	function resetGroupItemDragState() {
		window.removeEventListener('pointermove', handleGlobalGroupItemPointerMove);
		window.removeEventListener('pointerup', handleGlobalGroupItemPointerUp);
		window.removeEventListener('pointercancel', handleGlobalGroupItemPointerCancel);
		if (activeGroupItemDragSourceEl && activeGroupItemDragPointerId !== null) {
			activeGroupItemDragSourceEl.releasePointerCapture?.(activeGroupItemDragPointerId);
		}
		if (typeof document !== 'undefined') {
			document.body.style.userSelect = previousBodyUserSelect;
		}
		activeGroupItemDragPointerId = null;
		activeGroupItemDragSourceEl = null;
		draggingGroupItem = null;
		isDraggingGroupItem = false;
		hoverExpandedGroupId = null;
		isOverBookmarkDropZone = false;
		isOverBarDropZone = false;
		syncLegacyDropTargets(null);
		dragPreviewState = { ...dragPreviewState, copy: false };
	}

	const BOOKMARK_ICONS: { icon: BookmarkIcon; emoji: string; label: string }[] = [
		{ icon: 'folder', emoji: '📁', label: 'Folder' },
		{ icon: 'star', emoji: '⭐', label: 'Star' },
		{ icon: 'heart', emoji: '❤️', label: 'Heart' },
		{ icon: 'flag', emoji: '🚩', label: 'Flag' },
		{ icon: 'bookmark', emoji: '🔖', label: 'Bookmark' },
		{ icon: 'pin', emoji: '📌', label: 'Pin' },
		{ icon: 'home', emoji: '🏠', label: 'Home' },
		{ icon: 'work', emoji: '💼', label: 'Work' },
		{ icon: 'download', emoji: '📥', label: 'Download' },
		{ icon: 'cloud', emoji: '☁️', label: 'Cloud' }
	];

	const PRESET_COLORS = [
		'#E91C2A',
		'#F38A1E',
		'#EACE2A',
		'#0BA352',
		'#449FE2',
		'#D90B90',
		'#6E350D',
		'#333333',
		'#000000',
		'#FFFFFF'
	];

	let visibleBookmarks = $derived(showHidden ? bookmarks : bookmarks.filter((b) => !b.hidden));
	let orderedBarNodes = $derived.by(() => {
		const groupNodes: BarNode[] = groups.map((group, index) => ({
			kind: 'group',
			id: group.id,
			key: `group:${group.id}`,
			label: group.name,
			fallbackOrder: index,
			barOrder: group.barOrder,
			group
		}));
		const bookmarkNodes: BarNode[] = visibleBookmarks.map((bookmark, index) => ({
			kind: 'bookmark',
			id: bookmark.id,
			key: `bookmark:${bookmark.id}`,
			label: getBookmarkLabel(bookmark),
			fallbackOrder: groups.length + index,
			barOrder: bookmark.barOrder,
			bookmark
		}));
		return [...groupNodes, ...bookmarkNodes].sort(compareBarNodes);
	});

	// 🔍 SEARCH: "db1hub separator toggle context menu" | "db1hub leading separator before node"
	// CRITICAL for next agent:
	// 1) Separator toggle is based on the immediate left mixed-strip node, not on path matching.
	// 2) Group chips and bookmark chips share the same separator pool from the bookmark store.
	// 3) Normalize explicit barOrder values before insert so separators can target groups that only had fallback order.
	function getLeadingSeparatorBeforeBarNode(kind: BarNode['kind'], id: string): BookmarkEntry | null {
		const targetIndex = orderedBarNodes.findIndex((node) => isSameBarNode(node, kind, id));
		if (targetIndex <= 0) return null;
		const previousNode = orderedBarNodes[targetIndex - 1];
		return previousNode?.kind === 'bookmark' && previousNode.bookmark.isSeparator
			? previousNode.bookmark
			: null;
	}

	function hasLeadingSeparatorBeforeBarNode(kind: BarNode['kind'], id: string): boolean {
		return !!getLeadingSeparatorBeforeBarNode(kind, id);
	}

	function toggleLeadingSeparatorForBarNode(kind: BarNode['kind'], id: string) {
		const existingSeparator = getLeadingSeparatorBeforeBarNode(kind, id);
		if (existingSeparator) {
			removeBookmark(existingSeparator.id);
			return;
		}

		applyMixedBarOrder(orderedBarNodes);
		addSeparator(id);
	}

	function getNextGroupBarOrder(): number {
		const explicitOrders = orderedBarNodes
			.map((node) => node.barOrder)
			.filter((order): order is number => typeof order === 'number' && Number.isFinite(order));
		if (explicitOrders.length > 0) {
			return Math.max(...explicitOrders) + 100;
		}
		return (orderedBarNodes.length + 1) * 100;
	}

	let hiddenBookmarkCount = $derived(bookmarks.filter((b) => b.hidden).length);
	let visible = $derived(orderedBarNodes.slice(0, visibleCount));
	let hidden = $derived(orderedBarNodes.slice(visibleCount));
	let showOverflow = $derived(hidden.length > 0);

	function handleBookmarkClick(bookmark: BookmarkEntry) {
		if (bookmark.isSeparator) return;
		onnavigate?.({
			path: bookmark.path,
			name: bookmark.name,
			isDir: bookmark.isDir
		});
		overflowOpen = false;
		contextMenu = null;
	}

	function handleRemoveBookmark(e: MouseEvent, id: string) {
		e.stopPropagation();
		removeBookmark(id);
		overflowOpen = false;
		contextMenu = null;
	}

	function toggleCurrentStar() {
		const p = (currentPath ?? '').trim();
		if (!p) return;

		if (currentIsBookmarked) {
			const existing = bookmarksStore.findByPath(p);
			if (existing) removeBookmark(existing.id);
		} else {
			addBookmark({
				path: p,
				name: currentName?.trim() || undefined,
				isDir: currentIsDir
			});
		}
	}

	function openRename(b: BookmarkEntry) {
		renaming = { id: b.id, value: b.name };
		overflowOpen = false;
		contextMenu = null;
	}

	function confirmRename() {
		if (!renaming) return;
		renameBookmark(renaming.id, renaming.value);
		renaming = null;
	}

	function cancelRename() {
		renaming = null;
	}

	function getIcon(bookmark: BookmarkEntry): string {
		if (bookmark.icon) {
			const found = BOOKMARK_ICONS.find((i) => i.icon === bookmark.icon);
			if (found) return found.emoji;
		}

		if (bookmark.isSeparator) return '—';
		if (bookmark.isDir) return '📁';
		const ext = bookmark.name.split('.').pop()?.toLowerCase() || '';
		const iconMap: Record<string, string> = {
			pdf: '📕',
			doc: '📘',
			docx: '📘',
			xls: '📗',
			xlsx: '📗',
			ppt: '📙',
			pptx: '📙',
			jpg: '🖼️',
			jpeg: '🖼️',
			png: '🖼️',
			gif: '🖼️',
			webp: '🖼️',
			mp3: '🎵',
			wav: '🎵',
			flac: '🎵',
			mp4: '🎬',
			mkv: '🎬',
			avi: '🎬',
			zip: '📦',
			rar: '📦',
			'7z': '📦',
			exe: '⚙️',
			msi: '⚙️',
			txt: '📄',
			md: '📄',
			js: '📜',
			ts: '📜',
			py: '📜',
			rs: '📜'
		};
		return iconMap[ext] || '📄';
	}

	function handleContextMenu(e: MouseEvent, bookmark: BookmarkEntry) {
		e.preventDefault();
		e.stopPropagation();
		contextMenu = { bookmark, x: e.clientX, y: e.clientY };
		overflowOpen = false;
		iconPicker = null;
		colorPicker = null;
	}

	function closeContextMenu() {
		contextMenu = null;
		barContextMenu = null;
		folderContextMenu = null;
		iconPicker = null;
		colorPicker = null;
	}

	function closeAllMenus() {
		closeContextMenu();
		closeGroupContextMenu();
		addToGroupMenu = null;
	}

	function handleOpenInNewTab() {
		if (!contextMenu) return;
		onopenInNewTab?.({
			path: contextMenu.bookmark.path,
			name: contextMenu.bookmark.name,
			isDir: contextMenu.bookmark.isDir
		});
		closeContextMenu();
	}

	function handleOpenInNewWindow() {
		if (!contextMenu) return;
		onopenInNewWindow?.({
			path: contextMenu.bookmark.path,
			name: contextMenu.bookmark.name,
			isDir: contextMenu.bookmark.isDir
		});
		closeContextMenu();
	}

	function handleRevealInTree() {
		if (!contextMenu) return;
		onrevealInTree?.({ path: contextMenu.bookmark.path });
		closeContextMenu();
	}

	async function handleCopyPath() {
		if (!contextMenu) return;
		try {
			await navigator.clipboard.writeText(contextMenu.bookmark.path);
		} catch (err) {
			console.error('Failed to copy path:', err);
		}
		closeContextMenu();
	}

	function handleShowProperties() {
		if (!contextMenu) return;
		onshowProperties?.({ path: contextMenu.bookmark.path });
		closeContextMenu();
	}

	function handleRenameFromMenu() {
		if (!contextMenu) return;
		openRename(contextMenu.bookmark);
	}

	function handleChangeIcon() {
		if (!contextMenu) return;
		iconPicker = { id: contextMenu.bookmark.id, x: contextMenu.x + 150, y: contextMenu.y };
	}

	function handleSelectIcon(icon: BookmarkIcon | undefined) {
		if (!iconPicker) return;
		setBookmarkIcon(iconPicker.id, icon);
		iconPicker = null;
		closeContextMenu();
	}

	function handleFontColor() {
		if (!contextMenu) return;
		colorPicker = {
			id: contextMenu.bookmark.id,
			x: contextMenu.x + 150,
			y: contextMenu.y,
			color: contextMenu.bookmark.color || ''
		};
	}

	function handleSelectColor(color: string | undefined) {
		if (!colorPicker) return;
		setBookmarkColor(colorPicker.id, color);
		colorPicker = null;
		closeContextMenu();
	}

	function handleToggleSeparator() {
		if (!contextMenu) return;
		toggleLeadingSeparatorForBarNode('bookmark', contextMenu.bookmark.id);
		closeContextMenu();
	}

	function handleRemoveFromMenu() {
		if (!contextMenu) return;
		removeBookmark(contextMenu.bookmark.id);
		closeContextMenu();
	}

	function handleToggleHiddenFromMenu() {
		if (!contextMenu || contextMenu.bookmark.isSeparator) return;
		setBookmarkHidden(contextMenu.bookmark.id, !contextMenu.bookmark.hidden);
		closeContextMenu();
	}

	function handleAddToGroupMenu() {
		if (!contextMenu) return;
		addToGroupMenu = {
			bookmark: contextMenu.bookmark,
			x: contextMenu.x + 180,
			y: contextMenu.y
		};
	}

	function handleAddToGroup(groupId: string) {
		if (!addToGroupMenu) return;
		const bookmark = addToGroupMenu.bookmark;
		addItemToGroup(groupId, {
			path: bookmark.path,
			name: bookmark.name,
			isDir: bookmark.isDir
		});
		addToGroupMenu = null;
		closeContextMenu();
	}

	function handleBarContextMenu(e: MouseEvent) {
		const target = e.target as HTMLElement | null;
		if (
			target?.closest('[data-bookmark-id]') ||
			target?.closest('[data-group-id]') ||
			target?.closest('.right-controls') ||
			target?.closest('.group-dropdown-fixed')
		) {
			return;
		}

		e.preventDefault();
		e.stopPropagation();
		barContextMenu = { x: e.clientX, y: e.clientY };
		contextMenu = null;
		folderContextMenu = null;
		groupContextMenu = null;
		addToGroupMenu = null;
	}

	function handleBarAddSeparator() {
		addSeparator();
		barContextMenu = null;
	}

	function handleToggleShowHidden() {
		showHidden = !showHidden;
		barContextMenu = null;
	}

	function handleFolderContextMenu(e: MouseEvent, groupId: string, item: GroupItem | null = null) {
		e.preventDefault();
		e.stopPropagation();
		folderContextMenu = { groupId, item, x: e.clientX, y: e.clientY };
		barContextMenu = null;
		contextMenu = null;
		groupContextMenu = null;
		addToGroupMenu = null;
	}

	function closeFolderContextMenu() {
		folderContextMenu = null;
	}

	function handleFolderAddSeparator() {
		if (!folderContextMenu) return;
		addSeparatorToGroup(folderContextMenu.groupId);
		closeFolderContextMenu();
	}

	function handleCopyFolderItem(cut = false) {
		if (!folderContextMenu?.item) return;
		bookmarkClipboard = {
			cut,
			sourceGroupId: folderContextMenu.groupId,
			sourceItemId: folderContextMenu.item.id,
			item: { ...folderContextMenu.item }
		};
		closeFolderContextMenu();
	}

	function pasteClipboardToBar() {
		if (!bookmarkClipboard) return;
		const clipboard = bookmarkClipboard;
		let pasted = false;

		if (clipboard.item.type === 'SEPARATOR') {
			addSeparator();
			pasted = true;
		} else {
			const restoredBookmark = addBookmark({
				path: clipboard.item.path,
				name: clipboard.item.name,
				isDir: clipboard.item.isDir
			});
			setBookmarkHidden(restoredBookmark.id, false);
			pasted = true;
		}

		if (pasted && clipboard.cut) {
			removeItemFromGroupById(clipboard.sourceGroupId, clipboard.sourceItemId);
			bookmarkClipboard = null;
		}

		barContextMenu = null;
	}

	function pasteClipboardToFolder() {
		if (!folderContextMenu || !bookmarkClipboard) return;
		const clipboard = bookmarkClipboard;
		let pasted = false;

		if (clipboard.item.type === 'SEPARATOR') {
			pasted = !!addSeparatorToGroup(folderContextMenu.groupId);
		} else {
			pasted = addItemToGroup(folderContextMenu.groupId, {
				path: clipboard.item.path,
				name: clipboard.item.name,
				isDir: clipboard.item.isDir
			});
		}

		if (pasted && clipboard.cut) {
			removeItemFromGroupById(clipboard.sourceGroupId, clipboard.sourceItemId);
			bookmarkClipboard = null;
		}

		closeFolderContextMenu();
	}

	function openCreateGroupModal() {
		// 🔍 SEARCH: "db1hub new group default opacity 40 hover 100" | "db1hub group modal defaults"
		// CRITICAL for next agent:
		// 1) Fresh groups start at 40% base opacity and 100% hover opacity.
		// 2) Edit mode must overwrite these with the persisted group values.
		// 3) Keep modal defaults and store defaults aligned so preview matches saved chips.
		closeAllMenus();
		openGroupDropdown = null;
		overflowOpen = false;
		newGroupName = '';
		newGroupColor = GROUP_COLORS[0];
		newGroupOpacity = DEFAULT_GROUP_OPACITY;
		newGroupHoverColor = newGroupColor;
		newGroupHoverOpacity = DEFAULT_GROUP_HOVER_OPACITY;
		newGroupHoverLinked = true;
		resetGroupModalDrag();
		closeGroupColorPalette();
		editingGroup = null;
		createGroupModal = true;
	}

	function closeCreateGroupModal() {
		handleGroupModalWindowPointerEnd();
		closeGroupColorPalette();
		createGroupModal = false;
		editingGroup = null;
		groupModalOffsetX = 0;
		groupModalOffsetY = 0;
	}

	function handleCreateGroup() {
		if (editingGroup) {
			updateGroup(editingGroup.id, {
				name: newGroupName,
				color: newGroupColor,
				opacity: newGroupOpacity,
				hoverColor: getModalHoverColor(),
				hoverOpacity: newGroupHoverOpacity,
				hoverLinked: newGroupHoverLinked
			});
		} else {
			createGroup({
				name: newGroupName,
				color: newGroupColor,
				opacity: newGroupOpacity,
				hoverColor: getModalHoverColor(),
				hoverOpacity: newGroupHoverOpacity,
				hoverLinked: newGroupHoverLinked,
				barOrder: getNextGroupBarOrder()
			});
		}
		closeCreateGroupModal();
	}

	function openEditGroupModal(group: BookmarkGroup) {
		closeAllMenus();
		openGroupDropdown = null;
		overflowOpen = false;
		editingGroup = group;
		newGroupName = group.name;
		newGroupColor = group.color;
		newGroupOpacity = group.opacity;
		newGroupHoverColor = group.hoverLinked ? group.color : group.hoverColor;
		newGroupHoverOpacity = group.hoverOpacity;
		newGroupHoverLinked = group.hoverLinked;
		resetGroupModalDrag();
		closeGroupColorPalette();
		createGroupModal = true;
	}

	function handleGroupClick(e: MouseEvent, group: BookmarkGroup) {
		openGroupDropdownFromAnchor(group, e.currentTarget as HTMLElement);
	}

	function handleGroupPointerDown(e: PointerEvent, group: BookmarkGroup) {
		if (e.button !== 0) return;

		e.preventDefault();
		e.stopPropagation();
		if (typeof document !== 'undefined') {
			previousBodyUserSelect = document.body.style.userSelect;
			document.body.style.userSelect = 'none';
		}
		window.getSelection()?.removeAllRanges();
		draggingGroup = group;
		dragStartPos = { x: e.clientX, y: e.clientY };
		isDraggingGroup = false;
		activeGroupDragPointerId = e.pointerId;
		activeGroupDragSourceEl = e.currentTarget as HTMLElement;
		activeGroupDragSourceEl?.setPointerCapture?.(e.pointerId);
		window.addEventListener('pointermove', handleGlobalGroupPointerMove);
		window.addEventListener('pointerup', handleGlobalGroupPointerUp);
		window.addEventListener('pointercancel', handleGlobalGroupPointerCancel);
	}

	function handleGlobalGroupPointerMove(e: PointerEvent) {
		if (activeGroupDragPointerId !== null && e.pointerId !== activeGroupDragPointerId) return;
		if (!draggingGroup) return;

		const dx = Math.abs(e.clientX - dragStartPos.x);
		const dy = Math.abs(e.clientY - dragStartPos.y);

		if (!isDraggingGroup && (dx > DRAG_THRESHOLD || dy > DRAG_THRESHOLD)) {
			isDraggingGroup = true;
			window.getSelection()?.removeAllRanges();
			openGroupDropdown = null;
			groupContextMenu = null;
		}

		if (!isDraggingGroup) return;
		updateDragPreview(e.clientX, e.clientY, false);

		// 🔍 SEARCH: "db1hub group drag reorder" | "db1hub group selection lock"
		// CRITICAL for next agent:
		// 1) group drag must suppress native text selection or the chip label gets selected instead of dragged
		// 2) reorder target must use group chip geometry, not dropdown content, so groups reorder predictably
		// 3) click-to-open must remain intact when movement stays below the drag threshold
		const dropTarget = findBarDropTarget(e.clientX, e.clientY, false);
		syncLegacyDropTargets(
			dropTarget?.kind === 'group' && dropTarget.id === draggingGroup.id ? null : dropTarget
		);
	}

	function handleGlobalGroupPointerUp(e: PointerEvent) {
		if (activeGroupDragPointerId !== null && e.pointerId !== activeGroupDragPointerId) return;
		const draggedGroupId = isDraggingGroup && draggingGroup ? draggingGroup.id : null;
		const dropTarget = isDraggingGroup ? findBarDropTarget(e.clientX, e.clientY, false) : null;

		if (draggedGroupId) {
			suppressGroupClickId = draggedGroupId;
			requestAnimationFrame(() => {
				if (suppressGroupClickId === draggedGroupId) {
					suppressGroupClickId = null;
				}
			});
		}

		if (
			isDraggingGroup &&
			draggingGroup &&
			dropTarget &&
			dropTarget.position !== 'inside' &&
			!(dropTarget.kind === 'group' && dropTarget.id === draggingGroup.id)
		) {
			moveExistingBarNode('group', draggingGroup.id, dropTarget);
		}

		resetGroupDragState();
	}

	function handleGlobalGroupPointerCancel() {
		resetGroupDragState();
	}

	function handleGroupContextMenu(e: MouseEvent, group: BookmarkGroup) {
		e.preventDefault();
		e.stopPropagation();
		groupContextMenu = { group, x: e.clientX, y: e.clientY };
		contextMenu = null;
		barContextMenu = null;
		folderContextMenu = null;
		openGroupDropdown = null;
	}

	function closeGroupContextMenu() {
		groupContextMenu = null;
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		if (groupColorPaletteOpen) return;
		if (createGroupModal || editingGroup) {
			e.preventDefault();
			closeCreateGroupModal();
			return;
		}
		if (
			!contextMenu &&
			!barContextMenu &&
			!groupContextMenu &&
			!folderContextMenu &&
			!addToGroupMenu &&
			!iconPicker &&
			!colorPicker
		) {
			return;
		}

		e.preventDefault();
		closeAllMenus();
	}

	function handleRenameGroup() {
		if (!groupContextMenu) return;
		openEditGroupModal(groupContextMenu.group);
	}

	function handleDuplicateGroup() {
		if (!groupContextMenu) return;
		duplicateGroup(groupContextMenu.group.id);
		closeGroupContextMenu();
	}

	function handleToggleGroupSeparator() {
		if (!groupContextMenu) return;
		toggleLeadingSeparatorForBarNode('group', groupContextMenu.group.id);
		closeGroupContextMenu();
	}

	function handleDeleteGroupConfirm() {
		if (!groupContextMenu) return;
		if (groupContextMenu.group.items.length > 0) {
			confirmDeleteGroup = groupContextMenu.group;
			closeGroupContextMenu();
		} else {
			deleteGroup(groupContextMenu.group.id);
			closeGroupContextMenu();
		}
	}

	function confirmGroupDeletion() {
		if (!confirmDeleteGroup) return;
		deleteGroup(confirmDeleteGroup.id);
		confirmDeleteGroup = null;
	}

	function cancelGroupDeletion() {
		confirmDeleteGroup = null;
	}

	function handleGroupItemClick(item: GroupItem) {
		if (item.type === 'SEPARATOR') return;
		onnavigate?.({
			path: item.path,
			name: item.name,
			isDir: item.isDir
		});
		openGroupDropdown = null;
	}

	function handleRemoveFromGroup(groupId: string, path: string) {
		removeItemFromGroup(groupId, path);
	}

	function handleGroupItemPointerDown(
		e: PointerEvent,
		groupId: string,
		item: GroupItem
	) {
		if (e.button !== 0) return;
		if (item.type === 'SEPARATOR') return;

		e.preventDefault();
		e.stopPropagation();
		if (typeof document !== 'undefined') {
			previousBodyUserSelect = document.body.style.userSelect;
			document.body.style.userSelect = 'none';
		}
		window.getSelection()?.removeAllRanges();
		draggingGroupItem = { groupId, item };
		dragStartPos = { x: e.clientX, y: e.clientY };
		isDraggingGroupItem = false;
		activeGroupItemDragPointerId = e.pointerId;
		activeGroupItemDragSourceEl = e.currentTarget as HTMLElement;
		activeGroupItemDragSourceEl?.setPointerCapture?.(e.pointerId);
		window.addEventListener('pointermove', handleGlobalGroupItemPointerMove);
		window.addEventListener('pointerup', handleGlobalGroupItemPointerUp);
		window.addEventListener('pointercancel', handleGlobalGroupItemPointerCancel);
	}

	function handleGlobalGroupItemPointerMove(e: PointerEvent) {
		if (activeGroupItemDragPointerId !== null && e.pointerId !== activeGroupItemDragPointerId) return;
		if (!draggingGroupItem) return;

		const dx = Math.abs(e.clientX - dragStartPos.x);
		const dy = Math.abs(e.clientY - dragStartPos.y);

		if (!isDraggingGroupItem && (dx > DRAG_THRESHOLD || dy > DRAG_THRESHOLD)) {
			isDraggingGroupItem = true;
			window.getSelection()?.removeAllRanges();
		}

		if (!isDraggingGroupItem) return;
		updateDragPreview(e.clientX, e.clientY, e.ctrlKey);

		// 🔍 SEARCH: "db1hub group item drag back to bookmarks" | "db1hub bookmark drop zone"
		// CRITICAL for next agent:
		// 1) group-item drag back to bookmarks must work even when the bookmark strip is empty
		// 2) use the bookmark strip drop zone when not directly over a bookmark chip so the item can append to the end
		// 3) keep click-to-open on group items when movement stays below the drag threshold
		const dropTarget = findBarDropTarget(e.clientX, e.clientY, true);
		syncLegacyDropTargets(dropTarget);
		syncHoveredGroupDropdown(dropTarget);
		isOverBookmarkDropZone = isPointOverBookmarkDropZone(e.clientX, e.clientY);
		isOverBarDropZone = isPointOverBarDropZone(e.clientX, e.clientY);
	}

	function handleGlobalGroupItemPointerUp(e: PointerEvent) {
		if (activeGroupItemDragPointerId !== null && e.pointerId !== activeGroupItemDragPointerId) return;
		const dragContext = isDraggingGroupItem ? draggingGroupItem : null;
		const dropTarget = isDraggingGroupItem ? findBarDropTarget(e.clientX, e.clientY, true) : null;
		const overDropZone = isDraggingGroupItem ? isPointOverBarDropZone(e.clientX, e.clientY) : false;

		if (dragContext) {
			const dragKey = makeGroupItemDragKey(dragContext.groupId, dragContext.item.path);
			suppressGroupItemClickKey = dragKey;
			requestAnimationFrame(() => {
				if (suppressGroupItemClickKey === dragKey) {
					suppressGroupItemClickKey = null;
				}
			});
		}

		if (dragContext && dropTarget?.kind === 'group' && dropTarget.position === 'inside') {
			const added = addItemToGroup(dropTarget.id, {
				path: dragContext.item.path,
				name: dragContext.item.name,
				isDir: dragContext.item.isDir
			});

			if (added && !e.ctrlKey) {
				removeItemFromGroupById(dragContext.groupId, dragContext.item.id);
			}
		} else if (dragContext && (dropTarget || overDropZone)) {
			const restoredBookmark = addBookmark({
				path: dragContext.item.path,
				name: dragContext.item.name,
				isDir: dragContext.item.isDir
			});

			insertBookmarkIntoBar(
				restoredBookmark,
				dropTarget && dropTarget.position !== 'inside' ? dropTarget : null
			);

			if (!e.ctrlKey) {
				removeItemFromGroupById(dragContext.groupId, dragContext.item.id);
			}
		}

		resetGroupItemDragState();
	}

	function handleGlobalGroupItemPointerCancel() {
		resetGroupItemDragState();
	}

	function handleBookmarkPointerDown(e: PointerEvent, bookmark: BookmarkEntry) {
		if (e.button !== 0) return;

		const target = e.target as HTMLElement | null;
		if (target?.closest('button, input, textarea, select, a')) return;

		e.preventDefault();
		e.stopPropagation();
		if (typeof document !== 'undefined') {
			previousBodyUserSelect = document.body.style.userSelect;
			document.body.style.userSelect = 'none';
		}
		window.getSelection()?.removeAllRanges();
		draggingBookmark = bookmark;
		dragStartPos = { x: e.clientX, y: e.clientY };
		isDraggingBookmark = false;
		activeDragPointerId = e.pointerId;
		activeDragSourceEl = e.currentTarget as HTMLElement;
		activeDragSourceEl?.setPointerCapture?.(e.pointerId);
		window.addEventListener('pointermove', handleGlobalPointerMove);
		window.addEventListener('pointerup', handleGlobalPointerUp);
		window.addEventListener('pointercancel', handleGlobalPointerCancel);
	}

	function handleGlobalPointerMove(e: PointerEvent) {
		if (activeDragPointerId !== null && e.pointerId !== activeDragPointerId) return;
		if (!draggingBookmark) return;
		const dx = Math.abs(e.clientX - dragStartPos.x);
		const dy = Math.abs(e.clientY - dragStartPos.y);

		if (!isDraggingBookmark && (dx > DRAG_THRESHOLD || dy > DRAG_THRESHOLD)) {
			isDraggingBookmark = true;
			window.getSelection()?.removeAllRanges();
		}

		if (!isDraggingBookmark) return;
		updateDragPreview(e.clientX, e.clientY, e.ctrlKey);

		// 🔍 SEARCH: "db1hub mixed drag target" | "db1hub cross lane drag"
		// CRITICAL for next agent:
		// 1) Groups and bookmarks now share one bar target model, so cross-lane reorder uses the same pointer hit-test.
		// 2) Closed group chips still accept center drops as "move/copy into group"; left/right edges reorder around the chip.
		// 3) Keep pointer-based drag only; do not fall back to native HTML5 drag or text selection returns.
		const dropTarget = findBarDropTarget(e.clientX, e.clientY, true);
		syncHoveredGroupDropdown(dropTarget);
		syncLegacyDropTargets(
			dropTarget?.kind === 'bookmark' && dropTarget.id === draggingBookmark.id ? null : dropTarget
		);
	}

	function handleGlobalPointerUp(e: PointerEvent) {
		if (activeDragPointerId !== null && e.pointerId !== activeDragPointerId) return;
		const draggedBookmarkId = isDraggingBookmark && draggingBookmark ? draggingBookmark.id : null;
		const dropTarget = isDraggingBookmark ? findBarDropTarget(e.clientX, e.clientY, true) : null;

		if (draggedBookmarkId) {
			// 🔍 SEARCH: "db1hub bookmark suppress click after drag"
			// CRITICAL for next agent: keep the mouseup after a drag from triggering bookmark navigation via the normal click handler.
			suppressBookmarkClickId = draggedBookmarkId;
			requestAnimationFrame(() => {
				if (suppressBookmarkClickId === draggedBookmarkId) {
					suppressBookmarkClickId = null;
				}
			});
		}

		if (
			isDraggingBookmark &&
			draggingBookmark &&
			dropTarget &&
			dropTarget.position !== 'inside' &&
			!(dropTarget.kind === 'bookmark' && dropTarget.id === draggingBookmark.id)
		) {
			moveExistingBarNode('bookmark', draggingBookmark.id, dropTarget);
		} else if (
			isDraggingBookmark &&
			draggingBookmark &&
			dropTarget?.kind === 'group' &&
			dropTarget.position === 'inside'
		) {
			const isCopy = e.ctrlKey;
			const added = addItemToGroup(dropTarget.id, {
				path: draggingBookmark.path,
				name: draggingBookmark.name,
				isDir: draggingBookmark.isDir
			});

			if (added && !isCopy) {
				removeBookmark(draggingBookmark.id);
			}
		}

		resetBookmarkDragState();
	}

	function handleGlobalPointerCancel() {
		resetBookmarkDragState();
	}

	function hexToRgbTriplet(hex: string): string {
		const normalized = normalizeHexColor(hex, GROUP_COLORS[0]);
		const r = parseInt(normalized.slice(1, 3), 16);
		const g = parseInt(normalized.slice(3, 5), 16);
		const b = parseInt(normalized.slice(5, 7), 16);
		return `${r} ${g} ${b}`;
	}

	// 🔍 SEARCH: "db1hub group hover opacity css vars" | "db1hub getGroupStyle hoverOpacity"
	// CRITICAL for next agent:
	// 1) Render only CSS custom properties here; hover visuals are driven in CSS for smoother transitions.
	// 2) --group-rgb and --hover-rgb may differ when the hover chain is OFF.
	// 3) Preview chips reuse the exact same helper so the modal preview stays faithful to saved chips.
	function getGroupStyle(group: Pick<BookmarkGroup, 'color' | 'opacity' | 'hoverColor' | 'hoverOpacity' | 'hoverLinked'>): string {
		const hoverColor = group.hoverLinked ? group.color : group.hoverColor;
		return `--group-rgb: ${hexToRgbTriplet(group.color)}; --hover-rgb: ${hexToRgbTriplet(hoverColor)}; --bg-op: ${(group.opacity / 100).toFixed(2)}; --hover-op: ${(group.hoverOpacity / 100).toFixed(2)};`;
	}

	const GAP = 4;
	let raf: number | null = null;

	function requestRecalc() {
		if (raf != null) cancelAnimationFrame(raf);
		raf = requestAnimationFrame(async () => {
			raf = null;
			await tick();
			recalcVisible();
		});
	}

	function recalcVisible() {
		const total = orderedBarNodes.length;
		if (!total) {
			visibleCount = 0;
			return;
		}

		if (containerWidth === 0) {
			visibleCount = total;
			return;
		}

		const avail = Math.max(0, containerWidth - rightWidth);
		const widths = orderedBarNodes.map((node, i) => {
			const el = measEls[i];
			return el
				? Math.ceil(el.getBoundingClientRect().width)
				: node.kind === 'bookmark' && node.bookmark.isSeparator
					? 16
					: node.kind === 'group'
						? 96
						: 80;
		});
		const sumAll = widths.reduce((a, b) => a + b, 0) + GAP * Math.max(0, total - 1);

		if (sumAll <= avail) {
			visibleCount = total;
			return;
		}

		const overflowBtnWidth = 36;
		const avail2 = Math.max(0, avail - overflowBtnWidth - GAP);
		let used = 0;
		let count = 0;
		for (let i = 0; i < total; i++) {
			const w = widths[i] || 80;
			const next = used === 0 ? w : used + GAP + w;
			if (next <= avail2) {
				used = next;
				count++;
			} else {
				break;
			}
		}

		visibleCount = Math.max(0, Math.min(total, count));
	}

	let ro: ResizeObserver | null = null;

	onMount(() => {
		ro = new ResizeObserver(() => {
			if (containerEl) containerWidth = Math.ceil(containerEl.getBoundingClientRect().width);
			if (rightEl) rightWidth = Math.ceil(rightEl.getBoundingClientRect().width);
			requestRecalc();
		});

		if (containerEl) ro.observe(containerEl);
		if (rightEl) ro.observe(rightEl);
		if (containerEl) containerWidth = Math.ceil(containerEl.getBoundingClientRect().width);
		if (rightEl) rightWidth = Math.ceil(rightEl.getBoundingClientRect().width);
		requestRecalc();
	});

	onDestroy(() => {
		if (ro) ro.disconnect();
		if (raf != null) cancelAnimationFrame(raf);
		handleGroupModalWindowPointerEnd();
		resetBookmarkDragState();
		resetGroupDragState();
		resetGroupItemDragState();
	});

	$effect(() => {
		if (orderedBarNodes) requestRecalc();
	});

	function handleClickOutside(e: MouseEvent) {
		const target = e.target as HTMLElement;
		if (!target.closest('.overflow-dropdown')) {
			overflowOpen = false;
		}
		if (
			!target.closest('.context-menu') &&
			!target.closest('.bar-context-menu') &&
			!target.closest('.folder-context-menu') &&
			!target.closest('.icon-picker') &&
			!target.closest('.color-picker') &&
			!target.closest('.add-to-group-menu')
		) {
			closeContextMenu();
			addToGroupMenu = null;
			barContextMenu = null;
			folderContextMenu = null;
		}
		if (!target.closest('.group-context-menu')) {
			closeGroupContextMenu();
		}
		if (
			!target.closest('.group-dropdown') &&
			!target.closest('.group-dropdown-fixed') &&
			!target.closest('.group-button')
		) {
			openGroupDropdown = null;
		}
	}
</script>

<svelte:window onclick={handleClickOutside} onkeydown={handleWindowKeydown} onpointermove={handleGroupModalWindowPointerMove} onpointerup={handleGroupModalWindowPointerEnd} onpointercancel={handleGroupModalWindowPointerEnd} />

<div class="bookmarks-bar" bind:this={containerEl} role="toolbar" tabindex="-1" oncontextmenu={handleBarContextMenu}>
	<button class="add-group-btn" title="Add Group" onclick={openCreateGroupModal}>
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
			<rect x="3" y="3" width="7" height="7" rx="1" />
			<rect x="14" y="3" width="7" height="7" rx="1" />
			<rect x="3" y="14" width="7" height="7" rx="1" />
			<line x1="17.5" y1="14" x2="17.5" y2="21" />
			<line x1="14" y1="17.5" x2="21" y2="17.5" />
		</svg>
	</button>

	{#if openGroupDropdown}
		{@const openGroup = groups.find((g) => g.id === openGroupDropdown)}
		{#if openGroup}
			<div class="group-dropdown-fixed" data-group-id={openGroup.id} role="menu" tabindex="-1" style="left: {dropdownPosition.x}px; top: {dropdownPosition.y}px;" oncontextmenu={(e) => handleFolderContextMenu(e, openGroup.id)}>
				{#if openGroup.items.length === 0}
					<div class="group-empty" data-group-id={openGroup.id} role="menuitem" tabindex="-1" oncontextmenu={(e) => handleFolderContextMenu(e, openGroup.id)}>
						<span class="group-empty-icon">📂</span>
						<span>Drag bookmarks here</span>
						<small class="group-empty-hint">Ctrl+drag to copy</small>
					</div>
				{:else}
					{#each openGroup.items as item}
						{#if item.type === 'SEPARATOR'}
							<div class="group-item group-separator-item" role="menuitem" tabindex="-1" oncontextmenu={(e) => handleFolderContextMenu(e, openGroup.id, item)}>
								<div class="group-item-separator"></div>
							</div>
						{:else}
							<div class="group-item" role="menuitem" tabindex="-1" class:group-item-dragging={isDraggingGroupItem && draggingGroupItem?.groupId === openGroup.id && draggingGroupItem.item.id === item.id} oncontextmenu={(e) => handleFolderContextMenu(e, openGroup.id, item)}>
								<button
									class="group-item-btn"
									onpointerdown={(e) => handleGroupItemPointerDown(e, openGroup.id, item)}
									onclick={() => {
										if (suppressGroupItemClickKey !== makeGroupItemDragKey(openGroup.id, item.path)) {
											handleGroupItemClick(item);
										}
									}}
									title={getBookmarkTooltip(item.path, item.name)}
								>
										{#if isDbTableBookmarkPath(item.path)}
											<svg class="item-icon db-table-tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
												<rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M9 3v18"></path>
											</svg>
										{:else}
											<span class="item-icon">{item.isDir ? '📁' : '📄'}</span>
										{/if}
									<span class="item-name">{item.name}</span>
								</button>
								<button class="item-remove-btn" title="Remove from group" onclick={(e) => {
									e.stopPropagation();
									handleRemoveFromGroup(openGroup.id, item.path);
								}}>✕</button>
							</div>
						{/if}
					{/each}
				{/if}
			</div>
		{/if}
	{/if}


	<div class="bookmarks-list" data-bar-drop-zone="true" data-bookmark-drop-zone="true" class:drag-receive={isDraggingGroupItem && isOverBarDropZone && !barDropTarget}>
		{#each visible as node (node.key)}
			{#if node.kind === 'group'}
				{@const group = node.group}
				<div class="group-wrapper" data-group-id={group.id} data-group-order-id={group.id} data-bar-node-id={group.id} data-bar-node-kind="group">
					<button
						class="group-button"
						class:dragging={isDraggingGroup && draggingGroup?.id === group.id}
						class:drop-before={groupDropTarget?.id === group.id && groupDropTarget.position === 'before'}
						class:drop-after={groupDropTarget?.id === group.id && groupDropTarget.position === 'after'}
						class:drag-over={dragOverGroup === group.id}
						class:open={openGroupDropdown === group.id}
						style={getGroupStyle(group)}
						data-group-id={group.id}
						data-group-order-id={group.id}
						data-bar-node-id={group.id}
						data-bar-node-kind="group"
						onpointerdown={(e) => handleGroupPointerDown(e, group)}
						onclick={(e) => {
							e.stopPropagation();
							if (!isDraggingGroup && suppressGroupClickId !== group.id) {
								handleGroupClick(e, group);
							}
						}}
						oncontextmenu={(e) => handleGroupContextMenu(e, group)}
						title={group.name}
					>
						<span class="group-name">{group.name}</span>
						{#if group.items.length > 0}
							<span class="group-count">{group.items.length}</span>
						{/if}
						<svg class="group-chevron" width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
							<path d="M7 10l5 5 5-5z" />
						</svg>
					</button>
				</div>
			{:else if node.bookmark.isSeparator}
				<div class="bookmark-separator"></div>
			{:else}
				{@const bookmark = node.bookmark}
				<div
					class="bookmark-item"
					class:hidden-bookmark={bookmark.hidden}
					class:dragging={isDraggingBookmark && draggingBookmark?.id === bookmark.id}
					class:drop-before={
						bookmarkDropTarget?.id === bookmark.id && bookmarkDropTarget.position === 'before'
					}
					class:drop-after={
						bookmarkDropTarget?.id === bookmark.id && bookmarkDropTarget.position === 'after'
					}
					role="button"
					tabindex="0"
					data-bookmark-id={bookmark.id}
					data-bar-node-id={bookmark.id}
					data-bar-node-kind="bookmark"
					onpointerdown={(e) => handleBookmarkPointerDown(e, bookmark)}
					onclick={() => {
						if (!isDraggingBookmark && suppressBookmarkClickId !== bookmark.id) {
							handleBookmarkClick(bookmark);
						}
					}}
					onkeydown={(e) => e.key === 'Enter' && handleBookmarkClick(bookmark)}
					oncontextmenu={(e) => handleContextMenu(e, bookmark)}
					title={getBookmarkTooltip(bookmark.path, bookmark.name)}
					style={bookmark.color ? `color: ${bookmark.color}` : ''}
				>
					{#if isDbTableBookmarkPath(bookmark.path)}
						<svg class="bookmark-icon db-table-tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M9 3v18"></path>
						</svg>
					{:else}
						<span class="bookmark-icon">{getIcon(bookmark)}</span>
					{/if}
					<span class="bookmark-name">{bookmark.name}</span>
					<button class="remove-btn" onclick={(e) => {
						e.stopPropagation();
						handleRemoveBookmark(e, bookmark.id);
					}} title="Remove bookmark">
						<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
							<path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
						</svg>
					</button>
				</div>
			{/if}
		{/each}
	</div>

	<div class="right-controls" bind:this={rightEl}>
		{#if showOverflow}
			<div class="overflow-dropdown">
				<button class="overflow-btn" title="More bookmarks ({hidden.length})" onclick={(e) => {
					e.stopPropagation();
					overflowOpen = !overflowOpen;
				}}>
					»
				</button>

				{#if overflowOpen}
					<div class="overflow-menu">
						{#each hidden as node (node.key)}
							{#if node.kind === 'bookmark' && node.bookmark.isSeparator}
								<div class="overflow-separator"></div>
							{:else if node.kind === 'group'}
								{@const group = node.group}
								<div class="overflow-item" role="button" tabindex="0" oncontextmenu={(e) => handleGroupContextMenu(e, group)}>
									<button class="overflow-item-btn" title={group.name} onclick={(e) => openGroupDropdownFromAnchor(group, e.currentTarget as HTMLElement)}>
										<span class="bookmark-icon">🗂️</span>
										<span class="bookmark-name">{group.name}</span>
										{#if group.items.length > 0}
											<span class="group-count">{group.items.length}</span>
										{/if}
									</button>
								</div>
							{:else}
								{@const bookmark = node.bookmark}
								<div class="overflow-item" role="button" tabindex="0" oncontextmenu={(e) => handleContextMenu(e, bookmark)}>
									<button class="overflow-item-btn" title={getBookmarkTooltip(bookmark.path, bookmark.name)} onclick={() => handleBookmarkClick(bookmark)} style={bookmark.color ? `color: ${bookmark.color}` : ''}>
										{#if isDbTableBookmarkPath(bookmark.path)}
											<svg class="bookmark-icon db-table-tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
												<rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M9 3v18"></path>
											</svg>
										{:else}
											<span class="bookmark-icon">{getIcon(bookmark)}</span>
										{/if}
										<span class="bookmark-name">{bookmark.name}</span>
									</button>
									<button class="action-btn" title="Rename" onclick={(e) => {
										e.stopPropagation();
										openRename(bookmark);
									}}>✎</button>
									<button class="action-btn danger" title="Remove" onclick={(e) => {
										e.stopPropagation();
										handleRemoveBookmark(e, bookmark.id);
									}}>✕</button>
								</div>
							{/if}
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		{#if currentPath?.trim()}
			<button class="star-btn" class:active={currentIsBookmarked} title={currentIsBookmarked ? 'Remove bookmark' : 'Add bookmark'} onclick={toggleCurrentStar}>
				{#if currentIsBookmarked}★{:else}☆{/if}
			</button>
		{/if}
	</div>

	<div class="measure-row">
		{#each orderedBarNodes as node, i (node.key)}
			{#if node.kind === 'group'}
				<div class="group-wrapper" bind:this={measEls[i]}>
					<div class="group-button" style={getGroupStyle(node.group)}>
						<span class="group-name">{node.group.name}</span>
						{#if node.group.items.length > 0}
							<span class="group-count">{node.group.items.length}</span>
						{/if}
						<svg class="group-chevron" width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
							<path d="M7 10l5 5 5-5z" />
						</svg>
					</div>
				</div>
			{:else if node.bookmark.isSeparator}
				<div class="bookmark-separator" bind:this={measEls[i]}></div>
			{:else}
				{@const bookmark = node.bookmark}
				<div class="bookmark-item" bind:this={measEls[i]}>
					{#if isDbTableBookmarkPath(bookmark.path)}
						<svg class="bookmark-icon db-table-tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
							<rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M9 3v18"></path>
						</svg>
					{:else}
						<span class="bookmark-icon">{getIcon(bookmark)}</span>
					{/if}
					<span class="bookmark-name">{bookmark.name}</span>
				</div>
			{/if}
		{/each}
	</div>
</div>

{#if activeDragPreview}
	<div class="drag-preview" style="left: {dragPreviewState.x + 14}px; top: {dragPreviewState.y + 14}px;">
		{#if activeDragPreview.icon.kind === 'db-table'}
			<svg class="drag-preview-icon db-table-tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="M3 9h18M9 3v18"></path>
			</svg>
		{:else}
			<span class="drag-preview-icon">{activeDragPreview.icon.value}</span>
		{/if}
		<div class="drag-preview-text">
			<div class="drag-preview-label">{activeDragPreview.label}</div>
			{#if activeDragPreview.hint}
				<div class="drag-preview-hint">{activeDragPreview.hint}</div>
			{/if}
		</div>
		{#if activeDragPreview.copy}
			<span class="drag-preview-badge">Copy</span>
		{/if}
	</div>
{/if}

{#if renaming}
	<div use:portal class="modal-overlay" role="button" tabindex="0" onclick={cancelRename} onkeydown={(e) => e.key === 'Escape' && cancelRename()}>
		<div class="modal-box" role="dialog" tabindex="0" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
			<h3>Rename bookmark</h3>
			<input type="text" class="modal-input" bind:value={renaming.value} onkeydown={(e) => {
				if (e.key === 'Enter') confirmRename();
				if (e.key === 'Escape') cancelRename();
			}} />
			<div class="modal-actions">
				<button class="modal-btn" onclick={cancelRename}>Cancel</button>
				<button class="modal-btn primary" onclick={confirmRename}>Save</button>
			</div>
		</div>
	</div>
{/if}

{#if contextMenu}
	<div class="context-menu" role="menu" tabindex="0" style="left: {contextMenu.x}px; top: {contextMenu.y}px;" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
		<div class="context-menu-header">
			<span class="context-menu-title">Item</span>
			<button class="context-menu-close" type="button" aria-label="Close menu" title="Close" onclick={closeAllMenus}>✕</button>
		</div>
		<div class="context-separator"></div>
		<button class="context-item" onclick={handleOpenInNewTab}><span class="context-icon">📑</span>Open in new tab</button>
		<button class="context-item" onclick={handleOpenInNewWindow}><span class="context-icon">🪟</span>Open in new window</button>
		<div class="context-separator"></div>
		<button class="context-item" onclick={handleRevealInTree}><span class="context-icon">🌲</span>Reveal in tree</button>
		<button class="context-item" onclick={handleCopyPath}><span class="context-icon">📋</span>Copy path</button>
		<button class="context-item" onclick={handleShowProperties}><span class="context-icon">ℹ️</span>Properties</button>
		<div class="context-separator"></div>
		<button class="context-item" onclick={handleRenameFromMenu}><span class="context-icon">✏️</span>Rename</button>
		<button class="context-item" onclick={handleChangeIcon}><span class="context-icon">🎨</span>Change icon…</button>
		<button class="context-item" onclick={handleToggleSeparator}><span class="context-icon separator-menu-icon" aria-hidden="true"></span>{hasLeadingSeparatorBeforeBarNode('bookmark', contextMenu.bookmark.id) ? 'Delete separator' : 'Add separator'}</button>
		<button class="context-item" onclick={handleFontColor}><span class="context-icon">🖌️</span>Font color</button>
		<button class="context-item" onclick={handleToggleHiddenFromMenu}><span class="context-icon">🙈</span>{contextMenu.bookmark.hidden ? 'Show bookmark' : 'Hide bookmark'}</button>
		{#if groups.length > 0}
			<div class="context-separator"></div>
			<div class="context-item has-submenu" role="menuitem" tabindex="0" onmouseenter={handleAddToGroupMenu}>
				<span class="context-icon">📂</span>
				Add to group
				<span class="submenu-arrow">▶</span>
			</div>
		{/if}
		<div class="context-separator"></div>
		<button class="context-item danger" onclick={handleRemoveFromMenu}><span class="context-icon">🗑️</span>Remove</button>
	</div>
{/if}

{#if barContextMenu}
	<div class="bar-context-menu context-menu" role="menu" tabindex="0" style="left: {barContextMenu.x}px; top: {barContextMenu.y}px;" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
		<div class="context-menu-header">
			<span class="context-menu-title">Bookmarks</span>
			<button class="context-menu-close" type="button" aria-label="Close menu" title="Close" onclick={closeAllMenus}>✕</button>
		</div>
		<div class="context-separator"></div>
		<button class="context-item" onclick={openCreateGroupModal}><span class="context-icon">🗂️</span>Add Group</button>
		<button class="context-item" onclick={handleBarAddSeparator}><span class="context-icon separator-menu-icon" aria-hidden="true"></span>Add Separator</button>
		<button class="context-item" onclick={pasteClipboardToBar} disabled={!bookmarkClipboard}><span class="context-icon">📋</span>Paste</button>
		{#if hiddenBookmarkCount > 0}
			<div class="context-separator"></div>
			<button class="context-item" onclick={handleToggleShowHidden}><span class="context-icon">👁️</span>{showHidden ? 'Hide hidden' : `Show hidden (${hiddenBookmarkCount})`}</button>
		{/if}
	</div>
{/if}

{#if addToGroupMenu}
	<div class="add-to-group-menu context-menu" role="menu" tabindex="0" style="left: {addToGroupMenu.x}px; top: {addToGroupMenu.y}px;" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
		{#each groups as group (group.id)}
			<button class="context-item" onclick={() => handleAddToGroup(group.id)}>
				<span class="group-color-dot" style="background-color: {group.color};"></span>
				{group.name}
			</button>
		{/each}
	</div>
{/if}

{#if iconPicker}
	<div class="icon-picker" role="dialog" tabindex="0" style="left: {iconPicker.x}px; top: {iconPicker.y}px;" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
		<div class="picker-title">Select Icon</div>
		<div class="icon-grid">
			{#each BOOKMARK_ICONS as iconDef}
				<button class="icon-option" title={iconDef.label} onclick={() => handleSelectIcon(iconDef.icon)}>{iconDef.emoji}</button>
			{/each}
		</div>
		<button class="picker-clear" onclick={() => handleSelectIcon(undefined)}>Reset to default</button>
	</div>
{/if}

{#if colorPicker}
	<div class="color-picker" role="dialog" tabindex="0" style="left: {colorPicker.x}px; top: {colorPicker.y}px;" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
		<div class="picker-title">Font Color</div>
		<div class="color-grid">
			{#each PRESET_COLORS as color}
				<button class="color-option" style="background-color: {color};" class:selected={colorPicker.color === color} onclick={() => handleSelectColor(color)} aria-label="Select color {color}"></button>
			{/each}
		</div>
		<div class="color-custom">
			<input type="color" value={colorPicker.color || '#ffffff'} onchange={(e) => handleSelectColor((e.currentTarget as HTMLInputElement).value)} />
			<span>Custom</span>
		</div>
		<button class="picker-clear" onclick={() => handleSelectColor(undefined)}>Reset to default</button>
	</div>
{/if}

{#if groupContextMenu}
	<div class="group-context-menu context-menu" role="menu" tabindex="0" style="left: {groupContextMenu.x}px; top: {groupContextMenu.y}px;" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
		<div class="context-menu-header">
			<span class="context-menu-title">Group</span>
			<button class="context-menu-close" type="button" aria-label="Close menu" title="Close" onclick={closeAllMenus}>✕</button>
		</div>
		<div class="context-separator"></div>
		<button class="context-item" onclick={handleRenameGroup}><span class="context-icon">✏️</span>Edit group</button>
		<button class="context-item" onclick={handleDuplicateGroup}><span class="context-icon">📋</span>Duplicate</button>
		<div class="context-separator"></div>
		<button class="context-item" onclick={handleToggleGroupSeparator}><span class="context-icon separator-menu-icon" aria-hidden="true"></span>{hasLeadingSeparatorBeforeBarNode('group', groupContextMenu.group.id) ? 'Delete separator' : 'Add separator'}</button>
		<div class="context-separator"></div>
		<button class="context-item danger" onclick={handleDeleteGroupConfirm}><span class="context-icon">🗑️</span>Delete group</button>
	</div>
{/if}

{#if folderContextMenu}
	<div class="folder-context-menu context-menu" role="menu" tabindex="0" style="left: {folderContextMenu.x}px; top: {folderContextMenu.y}px;" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
		<div class="context-menu-header">
			<span class="context-menu-title">Group item</span>
			<button class="context-menu-close" type="button" aria-label="Close menu" title="Close" onclick={closeAllMenus}>✕</button>
		</div>
		<div class="context-separator"></div>
		<button class="context-item" onclick={handleFolderAddSeparator}><span class="context-icon separator-menu-icon" aria-hidden="true"></span>Add Separator</button>
		{#if folderContextMenu.item}
			<button class="context-item" onclick={() => handleCopyFolderItem(true)}><span class="context-icon">✂️</span>Cut</button>
			<button class="context-item" onclick={() => handleCopyFolderItem(false)}><span class="context-icon">📄</span>Copy</button>
		{/if}
		<button class="context-item" onclick={pasteClipboardToFolder} disabled={!bookmarkClipboard}><span class="context-icon">📋</span>Paste</button>
	</div>
{/if}

{#if createGroupModal || editingGroup}
	<div use:portal class="modal-overlay" role="presentation" onclick={(e) => e.target === e.currentTarget && closeCreateGroupModal()}>
		<div class="modal-box group-modal" use:disableInputAssist role="dialog" tabindex="-1" style={`transform: translate(${groupModalOffsetX}px, ${groupModalOffsetY}px);`} onclick={stopEvent}>
			<div class="group-modal-header" bind:this={groupModalHeaderEl} onpointerdown={handleGroupModalHeaderPointerDown}>
				<h3>{editingGroup ? 'Edit Group' : 'Create Group'}</h3>
				<button class="group-modal-close" type="button" aria-label="Close" title="Close" onpointerdown={stopPointerEvent} onclick={closeCreateGroupModal}>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
						<path d="M18 6 6 18" />
						<path d="m6 6 12 12" />
					</svg>
				</button>
			</div>
			<div class="group-name-row">
				<label class="group-inline-label" for="group-name-input">Name</label>
				<input id="group-name-input" type="text" class="modal-input" bind:value={newGroupName} onkeydown={(e) => {
					if (e.key === 'Enter') handleCreateGroup();
					if (e.key === 'Escape') closeCreateGroupModal();
				}} placeholder="Group name" />
			</div>
			<div class="group-preview group-preview-top">
				<span>Preview</span>
				<div class="group-preview-chips">
					<div class="group-preview-state">
						<span class="preview-stage-label">Normal</span>
						<span class="preview-chip" style={getGroupStyle({ color: newGroupColor, opacity: newGroupOpacity, hoverColor: getModalHoverColor(), hoverOpacity: newGroupHoverOpacity, hoverLinked: newGroupHoverLinked })}>
							{newGroupName || 'Group'}
						</span>
					</div>
					<div class="group-preview-state">
						<span class="preview-stage-label">Hover</span>
						<span class="preview-chip preview-chip-hover" style={getGroupStyle({ color: newGroupColor, opacity: newGroupOpacity, hoverColor: getModalHoverColor(), hoverOpacity: newGroupHoverOpacity, hoverLinked: newGroupHoverLinked })}>
							{newGroupName || 'Group'}
						</span>
					</div>
				</div>
			</div>
			<div class="group-style-table" role="group" aria-label="Group color and opacity settings">
				<div class="group-style-head">Color</div>
				<div class="group-style-head">Opacity</div>
				<button type="button" class="group-color-swatch" bind:this={groupColorButtonEl} style={`--swatch-rgb:${hexToRgbTriplet(newGroupColor)}; --swatch-op:${(newGroupOpacity / 100).toFixed(2)};`} onclick={() => openGroupColorPalette('base')} title="Select base group color" aria-label={`Select base group color ${newGroupColor}`}></button>
				<div class="group-style-slider-cell">
					<input id="group-opacity-range" type="range" class="group-modal-slider" style={`--pct:${getGroupOpacitySliderPct(newGroupOpacity)}%`} min="20" max="100" step="1" value={newGroupOpacity} oninput={(e) => setGroupOpacityFromSlider(e, 'base')} />
					<span class="group-style-value">{newGroupOpacity}%</span>
				</div>
				<div class="group-style-link-row">
					<button type="button" class="group-link-toggle" class:linked={newGroupHoverLinked} aria-pressed={newGroupHoverLinked} onclick={toggleHoverColorLink}>
						{#if newGroupHoverLinked}
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4" />
								<path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07L13 19" />
							</svg>
						{:else}
							<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
								<path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4" />
								<path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07L13 19" />
								<path d="M3 3l18 18" />
							</svg>
						{/if}
						<span>Connect hover color</span>
						<span class="group-link-state">{newGroupHoverLinked ? 'On' : 'Off'}</span>
					</button>
				</div>
				<div class="group-style-head">Hover</div>
				<div class="group-style-head">Opacity</div>
				<button type="button" class="group-color-swatch" class:linked-swatch={newGroupHoverLinked} bind:this={groupHoverColorButtonEl} style={`--swatch-rgb:${hexToRgbTriplet(getModalHoverColor())}; --swatch-op:${(newGroupHoverOpacity / 100).toFixed(2)};`} onclick={() => openGroupColorPalette('hover')} title={newGroupHoverLinked ? 'Click to unlink and change hover color' : 'Select hover color'} aria-label={newGroupHoverLinked ? 'Click to unlink and change hover color' : `Select hover color ${newGroupHoverColor}`}>
					{#if newGroupHoverLinked}
						<span class="group-color-swatch-badge">🔗</span>
					{/if}
				</button>
				<div class="group-style-slider-cell">
					<input id="group-hover-opacity-range" type="range" class="group-modal-slider" style={`--pct:${getGroupOpacitySliderPct(newGroupHoverOpacity)}%`} min="20" max="100" step="1" value={newGroupHoverOpacity} oninput={(e) => setGroupOpacityFromSlider(e, 'hover')} />
					<span class="group-style-value">{newGroupHoverOpacity}%</span>
				</div>
			</div>
			<div class="modal-actions">
				<button class="modal-btn" onclick={closeCreateGroupModal}>Cancel</button>
				<button class="modal-btn primary" onclick={handleCreateGroup} disabled={!newGroupName.trim()}>{editingGroup ? 'Save' : 'Create'}</button>
			</div>
		</div>
	</div>
	<ColorMiniPalette
		title={groupColorPaletteTarget === 'hover' ? 'Hover color' : 'Group color'}
		storageKey={GROUP_COLOR_PICKER_MY_COLORS_STORAGE_KEY}
		currentColor={groupColorPaletteTarget === 'hover' ? getModalHoverColor() : newGroupColor}
		onchange={applyGroupPaletteColor}
		bind:open={groupColorPaletteOpen}
		anchorRect={groupColorPaletteAnchorRect}
		onclose={closeGroupColorPalette}
		zIndex={90}
	/>
{/if}

{#if confirmDeleteGroup}
	<div use:portal class="modal-overlay" role="button" tabindex="0" onclick={cancelGroupDeletion} onkeydown={(e) => e.key === 'Escape' && cancelGroupDeletion()}>
		<div class="modal-box" role="dialog" tabindex="0" onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
			<h3>Delete Group</h3>
			<p class="confirm-text">
				Delete <strong>"{confirmDeleteGroup.name}"</strong>?<br />
				<small>The {confirmDeleteGroup.items.length} items inside won't be deleted.</small>
			</p>
			<div class="modal-actions">
				<button class="modal-btn" onclick={cancelGroupDeletion}>Cancel</button>
				<button class="modal-btn danger" onclick={confirmGroupDeletion}>Delete</button>
			</div>
		</div>
	</div>
{/if}

<style>
	.bookmarks-bar {
		display: flex;
		align-items: center;
		flex: 1;
		min-width: 0;
		height: 100%;
		padding: 0 8px;
		overflow-x: hidden;
		overflow-y: visible;
		position: relative;
	}

	.bookmarks-list {
		display: flex;
		align-items: center;
		gap: 4px;
		flex: 1;
		min-width: 0;
		overflow-x: hidden;
		overflow-y: visible;
	}

	.bookmarks-list.drag-receive {
		background: oklch(var(--p) / 0.06);
		border-radius: 6px;
	}

	.bookmark-item {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 4px 8px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 4px;
		cursor: pointer;
		white-space: nowrap;
		font-size: 12px;
		color: oklch(var(--bc) / 0.7);
		transition: all 0.15s ease;
		flex-shrink: 0;
		position: relative;
		user-select: none;
		-webkit-user-drag: none;
		touch-action: none;
	}

	.bookmark-item.hidden-bookmark {
		opacity: 0.45;
		border-style: dashed;
	}

	.bookmark-item:hover {
		background: oklch(var(--bc) / 0.08);
		border-color: oklch(var(--bc) / 0.15);
		color: oklch(var(--bc) / 0.9);
	}

	.bookmark-item.dragging {
		opacity: 0.5;
		border-color: oklch(var(--p) / 0.5);
	}

	.bookmark-item.drop-before::before,
	.bookmark-item.drop-after::after {
		content: '';
		position: absolute;
		top: 3px;
		bottom: 3px;
		width: 3px;
		border-radius: 999px;
		background: oklch(var(--p));
		box-shadow: 0 0 0 2px oklch(var(--p) / 0.18);
	}

	.bookmark-item.drop-before::before {
		left: -3px;
	}

	.bookmark-item.drop-after::after {
		right: -3px;
	}

	.bookmark-icon {
		font-size: 14px;
		line-height: 1;
	}

	.db-table-tree-icon {
		width: 14px;
		height: 14px;
		flex-shrink: 0;
		color: oklch(var(--p));
		opacity: 0.8;
	}

	.bookmark-name {
		max-width: 120px;
		overflow: hidden;
		text-overflow: ellipsis;
		user-select: none;
	}

	.remove-btn {
		display: none;
		align-items: center;
		justify-content: center;
		padding: 2px;
		margin-left: 2px;
		background: none;
		border: none;
		border-radius: 3px;
		color: oklch(var(--bc) / 0.4);
		cursor: pointer;
	}

	.bookmark-item:hover .remove-btn {
		display: flex;
	}

	.remove-btn:hover {
		background: oklch(var(--er) / 0.15);
		color: oklch(var(--er));
	}

	.right-controls {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
		margin-left: auto;
	}

	.overflow-dropdown {
		position: relative;
	}

	.overflow-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 24px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 4px;
		font-size: 14px;
		font-weight: bold;
		color: oklch(var(--bc) / 0.6);
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.overflow-btn:hover {
		background: oklch(var(--bc) / 0.08);
		color: oklch(var(--bc) / 0.9);
	}

	.overflow-menu {
		position: absolute;
		right: 0;
		top: 100%;
		margin-top: 4px;
		z-index: 54;
		min-width: 200px;
		max-width: 300px;
		max-height: 320px;
		overflow-y: auto;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--bc) / 0.2);
		border-radius: 8px;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
		padding: 4px;
	}

	.overflow-item {
		display: flex;
		align-items: center;
		gap: 2px;
		border-radius: 4px;
	}

	.overflow-separator {
		height: 1px;
		margin: 6px 8px;
		background: oklch(var(--bc) / 0.12);
	}

	.overflow-item:hover {
		background: oklch(var(--bc) / 0.05);
	}

	.overflow-item-btn {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 8px;
		background: none;
		border: none;
		text-align: left;
		font-size: 12px;
		color: oklch(var(--bc) / 0.8);
		cursor: pointer;
		min-width: 0;
	}

	.overflow-item-btn .bookmark-name {
		max-width: 160px;
	}

	.action-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		background: none;
		border: none;
		border-radius: 4px;
		font-size: 12px;
		color: oklch(var(--bc) / 0.5);
		cursor: pointer;
		flex-shrink: 0;
	}

	.action-btn:hover {
		background: oklch(var(--bc) / 0.1);
		color: oklch(var(--bc) / 0.8);
	}

	.action-btn.danger:hover {
		background: oklch(var(--er) / 0.15);
		color: oklch(var(--er));
	}

	.star-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 24px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 4px;
		font-size: 16px;
		color: oklch(var(--bc) / 0.4);
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.star-btn:hover {
		background: oklch(var(--bc) / 0.08);
		color: oklch(var(--wa));
	}

	.star-btn.active {
		color: oklch(var(--wa));
	}

	.measure-row {
		position: fixed;
		left: -9999px;
		top: -9999px;
		opacity: 0;
		pointer-events: none;
		display: flex;
		gap: 4px;
	}

	.modal-overlay {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.5);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 72;
	}

	.modal-box {
		position: relative;
		background: oklch(var(--b1));
		border-radius: 12px;
		padding: 20px;
		min-width: 300px;
		box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
		z-index: 80;
	}

	.modal-box h3 {
		margin: 0 0 12px;
		font-size: 16px;
		font-weight: 600;
		color: oklch(var(--bc));
	}

	.modal-input {
		width: 100%;
		padding: 8px 12px;
		border: 1px solid oklch(var(--bc) / 0.2);
		border-radius: 6px;
		background: oklch(var(--b2));
		color: oklch(var(--bc));
		font-size: 14px;
	}

	.modal-input:focus {
		outline: none;
		border-color: oklch(var(--p));
	}

	.modal-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 16px;
	}

	.modal-btn {
		padding: 8px 16px;
		border: none;
		border-radius: 6px;
		font-size: 14px;
		cursor: pointer;
		background: oklch(var(--bc) / 0.1);
		color: oklch(var(--bc));
	}

	.modal-btn:hover {
		background: oklch(var(--bc) / 0.15);
	}

	.modal-btn.primary {
		background: oklch(var(--p));
		color: oklch(var(--pc));
	}

	.modal-btn.primary:hover {
		filter: brightness(1.1);
	}

	.bookmark-separator {
		width: 0;
		height: 14px;
		border-left: 1px solid oklch(var(--bc) / 0.28);
		margin: 0 2px 0 0;
		align-self: center;
		flex-shrink: 0;
		pointer-events: none;
	}

	.context-menu {
		position: fixed;
		z-index: 55;
		min-width: 180px;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--bc) / 0.2);
		border-radius: 8px;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
		padding: 4px;
		overflow: hidden;
	}

	.context-menu-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 4px 8px 2px;
	}

	.context-menu-title {
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: oklch(var(--bc) / 0.55);
	}

	.context-menu-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 22px;
		padding: 0;
		background: none;
		border: none;
		border-radius: 4px;
		font-size: 12px;
		color: oklch(var(--bc) / 0.55);
		cursor: pointer;
		flex-shrink: 0;
	}

	.context-menu-close:hover {
		background: oklch(var(--bc) / 0.1);
		color: oklch(var(--bc) / 0.9);
	}

	.context-item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 8px 12px;
		background: none;
		border: none;
		text-align: left;
		font-size: 12px;
		color: oklch(var(--bc) / 0.9);
		cursor: pointer;
		border-radius: 4px;
	}

	.context-item:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.context-item:disabled:hover {
		background: none;
	}

	.context-item:hover {
		background: oklch(var(--bc) / 0.1);
	}

	.context-item.danger {
		color: oklch(var(--er));
	}

	.context-item.danger:hover {
		background: oklch(var(--er) / 0.15);
	}

	.context-icon {
		font-size: 14px;
		width: 18px;
		text-align: center;
	}

	.separator-menu-icon {
		display: inline-block;
		width: 0;
		height: 12px;
		margin-inline: auto;
		border-left: 1px solid currentColor;
		opacity: 0.8;
	}

	.context-separator {
		height: 1px;
		background: oklch(var(--bc) / 0.1);
		margin: 4px 8px;
	}

	.context-item.has-submenu {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.submenu-arrow {
		font-size: 8px;
		opacity: 0.5;
	}

	.group-color-dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		flex-shrink: 0;
		margin-right: 8px;
	}

	.icon-picker,
	.color-picker {
		position: fixed;
		z-index: 56;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--bc) / 0.2);
		border-radius: 8px;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
		padding: 12px;
	}

	.icon-picker {
		min-width: 160px;
	}

	.color-picker {
		min-width: 140px;
	}

	.picker-title {
		font-size: 11px;
		font-weight: 600;
		color: oklch(var(--bc) / 0.5);
		text-transform: uppercase;
		margin-bottom: 8px;
	}

	.icon-grid,
	.color-grid {
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		gap: 4px;
		margin-bottom: 8px;
	}

	.icon-option {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		background: none;
		border: 1px solid transparent;
		border-radius: 4px;
		font-size: 16px;
		cursor: pointer;
	}

	.icon-option:hover {
		background: oklch(var(--bc) / 0.1);
		border-color: oklch(var(--bc) / 0.2);
	}

	.picker-clear {
		width: 100%;
		padding: 6px 8px;
		background: none;
		border: 1px solid oklch(var(--bc) / 0.15);
		border-radius: 4px;
		font-size: 11px;
		color: oklch(var(--bc) / 0.6);
		cursor: pointer;
	}

	.picker-clear:hover {
		background: oklch(var(--bc) / 0.05);
	}

	.color-option {
		width: 24px;
		height: 24px;
		border: 2px solid oklch(var(--bc) / 0.1);
		border-radius: 4px;
		cursor: pointer;
		transition: transform 0.1s ease;
	}

	.color-option:hover {
		transform: scale(1.15);
		border-color: oklch(var(--bc) / 0.3);
	}

	.color-option.selected {
		border-color: oklch(var(--p));
		box-shadow: 0 0 0 2px oklch(var(--p) / 0.3);
	}

	.color-custom {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 8px;
		padding: 6px 8px;
		background: oklch(var(--bc) / 0.05);
		border-radius: 4px;
	}

	.color-custom input[type='color'] {
		width: 24px;
		height: 24px;
		padding: 0;
		border: none;
		border-radius: 4px;
		cursor: pointer;
	}

	.color-custom span {
		font-size: 11px;
		color: oklch(var(--bc) / 0.6);
	}

	.add-group-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		background: oklch(var(--bc) / 0.05);
		border: 1px dashed oklch(var(--bc) / 0.2);
		border-radius: 4px;
		color: oklch(var(--bc) / 0.5);
		cursor: pointer;
		flex-shrink: 0;
		margin-right: 6px;
		transition: all 0.15s ease;
	}

	.add-group-btn:hover {
		background: oklch(var(--bc) / 0.1);
		border-color: oklch(var(--bc) / 0.3);
		color: oklch(var(--bc) / 0.8);
	}

	.group-wrapper {
		position: relative;
		overflow: visible;
	}

	.group-button {
		--group-rgb: 107 114 128;
		--hover-rgb: 107 114 128;
		--bg-op: 0.4;
		--hover-op: 1;
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 4px 8px;
		background-color: rgb(var(--group-rgb) / calc(var(--bg-op) * 0.32));
		border: 1px solid rgb(var(--group-rgb) / calc(0.12 + (var(--bg-op) * 0.38)));
		border-radius: 4px;
		cursor: pointer;
		font-size: 12px;
		transition:
			background-color 0.15s ease,
			border-color 0.15s ease,
			box-shadow 0.15s ease,
			transform 0.15s ease,
			color 0.15s ease;
		white-space: nowrap;
		position: relative;
		user-select: none;
		-webkit-user-drag: none;
		touch-action: none;
	}

	.group-button.dragging {
		opacity: 0.5;
		border-color: oklch(var(--p) / 0.5);
	}

	.group-button.drop-before::before,
	.group-button.drop-after::after {
		content: '';
		position: absolute;
		top: 3px;
		bottom: 3px;
		width: 3px;
		border-radius: 999px;
		background: oklch(var(--p));
		box-shadow: 0 0 0 2px oklch(var(--p) / 0.18);
	}

	.group-button.drop-before::before {
		left: -3px;
	}

	.group-button.drop-after::after {
		right: -3px;
	}

	.group-button:hover,
	.group-button:focus-visible,
	.group-button.open {
		background-color: rgb(var(--hover-rgb) / calc(var(--hover-op) * 0.32));
		border-color: rgb(var(--hover-rgb) / calc(0.12 + (var(--hover-op) * 0.38)));
	}

	.group-button.drag-over {
		border-color: oklch(var(--p));
		box-shadow: 0 0 0 2px oklch(var(--p) / 0.3);
		transform: scale(1.02);
	}

	.group-name {
		max-width: 80px;
		overflow: hidden;
		text-overflow: ellipsis;
		user-select: none;
	}

	.group-count {
		font-size: 10px;
		font-weight: 600;
		line-height: 1;
		opacity: 0;
		transition: opacity 0.15s ease;
	}

	.group-button:hover .group-count,
	.group-button:focus-visible .group-count,
	.overflow-item:hover .group-count,
	.overflow-item-btn:focus-visible .group-count {
		opacity: 0.72;
	}

	.group-chevron {
		opacity: 0.6;
		transition: transform 0.15s ease;
	}

	.group-button.open .group-chevron {
		transform: rotate(180deg);
	}

	.group-dropdown-fixed {
		position: fixed;
		min-width: 180px;
		max-width: 280px;
		max-height: 300px;
		overflow-y: auto;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--bc) / 0.2);
		border-radius: 8px;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
		z-index: 57;
		padding: 4px;
	}

	.group-empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 16px;
		color: oklch(var(--bc) / 0.4);
		font-size: 11px;
		text-align: center;
	}

	.group-empty-icon {
		font-size: 24px;
		opacity: 0.5;
	}

	.group-empty-hint {
		display: block;
		font-size: 10px;
		opacity: 0.6;
		margin-top: 4px;
	}

	.group-item {
		display: flex;
		align-items: center;
		gap: 4px;
		border-radius: 4px;
		overflow: hidden;
	}

	.group-separator-item {
		padding: 6px 8px;
	}

	.group-item-separator {
		width: 100%;
		height: 1px;
		background: oklch(var(--bc) / 0.14);
	}

	.group-item-dragging {
		opacity: 0.5;
	}

	.group-item:hover {
		background: oklch(var(--bc) / 0.08);
	}

	.group-item-btn {
		flex: 1;
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 6px 8px;
		background: none;
		border: none;
		cursor: pointer;
		text-align: left;
		font-size: 12px;
		color: oklch(var(--bc) / 0.8);
		user-select: none;
		-webkit-user-drag: none;
		touch-action: none;
	}

	.drag-preview {
		position: fixed;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		max-width: 320px;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--bc) / 0.16);
		border-radius: 10px;
		box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22);
		pointer-events: none;
		z-index: 90;
	}

	.drag-preview-icon {
		font-size: 16px;
		line-height: 1;
		flex-shrink: 0;
	}

	.drag-preview-text {
		min-width: 0;
	}

	.drag-preview-label {
		font-size: 12px;
		font-weight: 600;
		color: oklch(var(--bc));
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.drag-preview-hint {
		font-size: 11px;
		color: oklch(var(--bc) / 0.62);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.drag-preview-badge {
		padding: 2px 6px;
		border-radius: 999px;
		background: oklch(var(--p) / 0.14);
		color: oklch(var(--p));
		font-size: 10px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		flex-shrink: 0;
	}

	.group-item-btn:hover {
		color: oklch(var(--bc));
	}

	.item-icon {
		font-size: 14px;
		flex-shrink: 0;
	}

	.item-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.item-remove-btn {
		padding: 4px 8px;
		background: none;
		border: none;
		cursor: pointer;
		font-size: 10px;
		color: oklch(var(--bc) / 0.3);
		opacity: 0;
		transition: all 0.15s ease;
	}

	.group-item:hover .item-remove-btn {
		opacity: 1;
	}

	.item-remove-btn:hover {
		color: oklch(var(--er));
	}

	.group-modal {
		min-width: 380px;
		max-width: 460px;
	}

	.group-modal-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin: -2px -2px 14px;
		padding: 2px 2px 10px;
		border-bottom: 1px solid oklch(var(--bc) / 0.1);
		cursor: move;
		user-select: none;
	}

	.group-modal-header h3 {
		margin: 0;
	}

	.group-modal-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		padding: 0;
		background: none;
		border: none;
		border-radius: 999px;
		color: oklch(var(--bc) / 0.58);
		cursor: pointer;
		flex-shrink: 0;
		transition:
			background-color 0.15s ease,
			color 0.15s ease;
	}

	.group-modal-close:hover {
		background: oklch(var(--bc) / 0.08);
		color: oklch(var(--bc) / 0.92);
	}

	.group-modal-close svg {
		width: 14px;
		height: 14px;
	}

	.group-name-row {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 12px;
		margin-bottom: 12px;
	}

	.group-inline-label {
		font-size: 11px;
		font-weight: 700;
		color: oklch(var(--bc) / 0.62);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}

	.group-style-table {
		display: grid;
		grid-template-columns: 84px minmax(0, 1fr);
		gap: 10px 12px;
		padding: 14px;
		background: oklch(var(--bc) / 0.05);
		border: 1px solid oklch(var(--bc) / 0.1);
		border-radius: 10px;
		margin-bottom: 16px;
	}

	.group-style-head {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: oklch(var(--bc) / 0.56);
	}

	.group-color-swatch {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 38px;
		height: 26px;
		padding: 0;
		background-color: rgb(var(--swatch-rgb, 107 114 128) / var(--swatch-op, 1));
		border: 1px solid oklch(var(--bc) / 0.18);
		border-radius: 8px;
		box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12);
		cursor: pointer;
		transition:
			transform 0.15s ease,
			border-color 0.15s ease,
			box-shadow 0.15s ease,
			opacity 0.15s ease;
	}

	.group-color-swatch:hover {
		transform: translateY(-1px);
		border-color: oklch(var(--bc) / 0.32);
		box-shadow:
			inset 0 0 0 1px rgb(255 255 255 / 0.16),
			0 6px 14px rgb(0 0 0 / 0.16);
	}

	.group-color-swatch:disabled {
		cursor: default;
		box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12);
	}

	.group-color-swatch.linked-swatch {
		opacity: 0.82;
	}

	.group-color-swatch-badge {
		position: absolute;
		right: 4px;
		bottom: 4px;
		font-size: 10px;
		line-height: 1;
		padding: 2px 4px;
		border-radius: 999px;
		background: rgb(15 23 42 / 0.6);
		color: white;
	}

	.group-style-slider-cell {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.group-style-value {
		width: 42px;
		flex-shrink: 0;
		text-align: right;
		font-size: 12px;
		font-weight: 700;
		color: oklch(var(--bc) / 0.72);
	}

	.group-style-link-row {
		grid-column: 1 / -1;
	}

	.group-link-toggle {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 10px 12px;
		background: oklch(var(--b1));
		border: 1px solid oklch(var(--bc) / 0.12);
		border-radius: 8px;
		color: oklch(var(--bc) / 0.82);
		cursor: pointer;
		transition:
			background-color 0.15s ease,
			border-color 0.15s ease,
			color 0.15s ease;
	}

	.group-link-toggle:hover {
		background: oklch(var(--bc) / 0.08);
		border-color: oklch(var(--bc) / 0.2);
	}

	.group-link-toggle.linked {
		background: oklch(var(--p) / 0.08);
		border-color: oklch(var(--p) / 0.35);
		color: oklch(var(--bc));
	}

	.group-link-toggle svg {
		width: 16px;
		height: 16px;
		flex-shrink: 0;
	}

	.group-link-state {
		margin-left: auto;
		font-size: 11px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: oklch(var(--bc) / 0.56);
	}

	.group-link-toggle.linked .group-link-state {
		color: oklch(var(--p));
	}

	.group-modal-slider[type='range'] {
		flex: 1;
		min-width: 0;
		height: 14px;
		appearance: none;
		-webkit-appearance: none;
		--thumb-size: 11px;
		--track-h: 3px;
		--clr: #1e90e6;
		--bg: color-mix(in oklab, oklch(var(--bc) / 0.18) 100%, white 0%);
		background: linear-gradient(90deg,
			var(--clr) 0%, var(--clr) var(--pct),
			var(--bg) var(--pct), var(--bg) 100%)
			no-repeat center / calc(100% - var(--thumb-size)) var(--track-h);
		border-radius: 9999px;
	}

	.group-modal-slider[type='range']::-webkit-slider-runnable-track {
		height: var(--track-h);
		border-radius: 9999px;
		background: transparent;
	}

	.group-modal-slider[type='range']::-webkit-slider-thumb {
		appearance: none;
		-webkit-appearance: none;
		width: var(--thumb-size);
		height: var(--thumb-size);
		border-radius: 9999px;
		background: var(--clr);
		border: none;
		box-shadow: none;
		margin-top: -4px;
	}

	.group-modal-slider[type='range']::-moz-range-track {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--bg);
	}

	.group-modal-slider[type='range']::-moz-range-progress {
		height: var(--track-h);
		border-radius: 9999px;
		background: var(--clr);
	}

	.group-modal-slider[type='range']::-moz-range-thumb {
		width: var(--thumb-size);
		height: var(--thumb-size);
		border-radius: 9999px;
		background: var(--clr);
		border: none;
		box-shadow: none;
	}

	.group-preview {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 12px;
		background: oklch(var(--bc) / 0.05);
		border-radius: 6px;
		margin-bottom: 16px;
	}

	.group-preview-top {
		margin-bottom: 14px;
	}

	.group-preview-chips {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.group-preview-state {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.preview-stage-label {
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: oklch(var(--bc) / 0.54);
	}

	.group-preview span:first-child {
		font-size: 11px;
		color: oklch(var(--bc) / 0.5);
		text-transform: uppercase;
		font-weight: 700;
		letter-spacing: 0.04em;
	}

	.preview-chip {
		display: inline-flex;
		align-items: center;
		padding: 4px 10px;
		background-color: rgb(var(--group-rgb, 107 114 128) / calc(var(--bg-op, 0.4) * 0.32));
		border: 1px solid rgb(var(--group-rgb, 107 114 128) / calc(0.12 + (var(--bg-op, 0.4) * 0.38)));
		border-radius: 4px;
		font-size: 12px;
		font-weight: 500;
		transition: background-color 0.15s ease, border-color 0.15s ease;
	}

	.preview-chip:hover {
		background-color: rgb(var(--hover-rgb, 107 114 128) / calc(var(--hover-op, 1) * 0.32));
		border-color: rgb(var(--hover-rgb, 107 114 128) / calc(0.12 + (var(--hover-op, 1) * 0.38)));
	}

	.preview-chip-hover {
		background-color: rgb(var(--hover-rgb, 107 114 128) / calc(var(--hover-op, 1) * 0.32));
		border-color: rgb(var(--hover-rgb, 107 114 128) / calc(0.12 + (var(--hover-op, 1) * 0.38)));
	}

	.confirm-text {
		font-size: 13px;
		color: oklch(var(--bc) / 0.8);
		margin-bottom: 16px;
		line-height: 1.5;
	}

	.confirm-text small {
		color: oklch(var(--bc) / 0.5);
	}

	.modal-btn.danger {
		background: oklch(var(--er));
		color: white;
	}

	.modal-btn.danger:hover {
		background: oklch(var(--er) / 0.9);
	}
</style>
