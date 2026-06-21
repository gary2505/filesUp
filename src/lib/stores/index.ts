// src/lib/stores/index.ts

// Document Management
export * from './openDocs';

// Core Stores (only stores physically in this directory)
export * from '../features/tabs/active-tab-store';
export * from './debug.store';
export * from './mypc.store';
export * from './pinned.store';
export * from './platform-store';
export * from './selectionIndexAdapter';
export * from '../features/toast/toast-store';

// Note: Feature-specific stores should be imported from their feature modules:
// - Settings: '$lib/features/settings/settings-store'
// - StatusBar: '$lib/features/statusbar/statusbar.store'
// - Session: '$lib/system/operations/session-store'
// - SidePanel: '$lib/features/sidepanel/side-panel-store'
// - Selection: '$lib/P2/store/selection.store'
