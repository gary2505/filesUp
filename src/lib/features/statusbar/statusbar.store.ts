import { writable, derived } from 'svelte/store';
import { activeTab } from '$lib/features/tabs/active-tab-store';
import { P1_State, P2_State, P3_State } from '$lib/features/sidepanel/side-panel-store';

// Enhanced selection information for status bar
export interface SelectionDetails {
	fileCount: number;
	folderCount: number;
	// Child counts (contents of selected folders)
	childFileCount: number;
	childFolderCount: number;
	// Total size in bytes
	totalSize: number;
}

// StatusBar state interface
export interface StatusBarState {
	// Context information
	currentPath: string;
	currentPanel: string;

	// Selection information
	selectionCount: number;
	totalItems: number;
	visibleItems: number; // loaded/visible count when pagination is active
	selectedSize: number; // in bytes
	selectionDetails: SelectionDetails | null; // Detailed file/folder breakdown

	// Operation status
	operation: {
		type: 'copy' | 'move' | 'delete' | 'loading' | null;
		text: string;
		progress: number; // 0-100
		indeterminate: boolean;
	} | null;

	// Quick info
	language: string;
	theme: string;

	// Messages
	message: string;
	messageType: 'info' | 'success' | 'warning' | 'error';
}

// Default state
const defaultState: StatusBarState = {
	currentPath: 'This PC',
	currentPanel: 'MyPC',
	selectionCount: 0,
	totalItems: 0,
	visibleItems: 0,
	selectedSize: 0,
	selectionDetails: null,
	operation: null,
	language: 'EN',
	theme: 'Dark',
	message: 'Ready',
	messageType: 'info'
};

// Create the main store
export const statusBarStore = writable<StatusBarState>(defaultState);

// Enhanced context that derives from real application state
export const statusBarContext = derived(
	[statusBarStore, activeTab, P1_State, P2_State, P3_State],
	([status, tab, p1, p2, p3]) => {
		// Determine current context based on active tab and panel states
		let currentPath = status.currentPath;
		let currentPanel = status.currentPanel;

		// Auto-update context based on panel states if not manually overridden
		if (status.currentPath === 'This PC' || !status.currentPath) {
			if (p3?.currentFolder) {
				currentPath = p3.currentFolder;
				currentPanel = 'FileView';
			} else if (p2?.currentFolder) {
				currentPath = p2.currentFolder;
				currentPanel = 'FolderTree';
			} else if (p1?.selectedFolder && p1.selectedFolder !== 'This PC') {
				currentPath = p1.selectedFolder;
				currentPanel = 'MyPC';
			}
		}

		return {
			...status,
			currentPath,
			currentPanel,
			tabType: tab?.layoutType || 'explorer'
		};
	}
);

// Convenience functions for updating specific parts
export const statusBarActions = {
	// Update context
	setContext: (path: string, panel: string) => {
		statusBarStore.update((state) => ({
			...state,
			currentPath: path,
			currentPanel: panel
		}));
	},

	// Update selection with detailed file/folder breakdown
	setSelection: (count: number, total: number, size: number = 0, details?: SelectionDetails, visible?: number) => {
		statusBarStore.update((state) => ({
			...state,
			selectionCount: count,
			totalItems: total,
			visibleItems: visible ?? 0,
			selectedSize: size,
			selectionDetails: details ?? null
		}));
	},

	// Clear selection
	clearSelection: () => {
		statusBarStore.update((state) => ({
			...state,
			selectionCount: 0,
			selectionDetails: null
		}));
	},

	// Update operation status
	setOperation: (operation: StatusBarState['operation']) => {
		statusBarStore.update((state) => ({
			...state,
			operation
		}));
	},

	// Clear operation
	clearOperation: () => {
		statusBarStore.update((state) => ({
			...state,
			operation: null
		}));
	},

	// Set temporary message
	setMessage: (
		message: string,
		type: StatusBarState['messageType'] = 'info',
		duration: number = 3000
	) => {
		statusBarStore.update((state) => ({
			...state,
			message,
			messageType: type
		}));

		// Auto-clear message after duration
		if (duration > 0) {
			setTimeout(() => {
				statusBarStore.update((state) => ({
					...state,
					message: 'Ready',
					messageType: 'info'
				}));
			}, duration);
		}
	},

	// Update theme/language
	setQuickInfo: (language?: string, theme?: string) => {
		statusBarStore.update((state) => ({
			...state,
			...(language && { language }),
			...(theme && { theme })
		}));
	},

	// Reset to default
	reset: () => {
		statusBarStore.set(defaultState);
	}
};

// Helper functions for formatting
export const formatters = {
	// Format file size
	formatSize: (bytes: number): string => {
		if (bytes === 0) return '0 B';

		const k = 1024;
		const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));

		return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
	},

	// Format path for display
	formatPath: (path: string, maxLength: number = 40): string => {
		if (!path || path === 'This PC') return 'This PC';

		if (path.length <= maxLength) return path;

		// Truncate from middle
		const start = path.substring(0, Math.floor(maxLength * 0.4));
		const end = path.substring(path.length - Math.floor(maxLength * 0.4));
		return `${start}...${end}`;
	},

	// Format selection text
	formatSelection: (
		count: number,
		total: number,
		size: number = 0,
		details?: SelectionDetails | null,
		visible?: number
	): string => {
		if (count === 0) {
			if (total <= 0) return '';
			// 🔍 SEARCH: "statusbar-visible-total" - show "512 / 1,733 items" when paginated
			if (visible && visible > 0 && visible < total) {
				return `${visible.toLocaleString()} / ${total.toLocaleString()} items`;
			}
			return `${total.toLocaleString()} items`;
		}

		const effectiveSize = details?.totalSize ?? size;
		const sizeText = effectiveSize > 0 ? ` ${formatters.formatSize(effectiveSize)}` : '';
		return `Selected ${count} item${count !== 1 ? 's' : ''}${sizeText}`;
	}
};

// Export the formatters as named export for easy use
export { formatters as statusBarFormatters };
