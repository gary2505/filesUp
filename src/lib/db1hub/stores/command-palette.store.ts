// 🔍 SEARCH: "command palette store" | "db1hub commands" | "CommandItem"
// CRITICAL for next agent: commands are built dynamically at open time from live stores

import { writable, get } from 'svelte/store';
import type { PackId } from '../types/db1hub.types';
import { connections, activeConnection } from './connection.store';
import { queryHistory } from './query-lab.store';

export interface CommandItem {
	id: string;
	label: string;
	description?: string;
	category: 'Pack' | 'Connection' | 'Query' | 'Action';
	icon?: string;
	action: () => void;
}

export const cmdOpen    = writable(false);
export const cmdQuery   = writable('');
export const cmdItems   = writable<CommandItem[]>([]);
export const cmdCursor  = writable(0);

// 🔍 SEARCH: command palette build commands from live store data
export function openCommandPalette(
	onPackChange: (p: PackId) => void,
	onClose: () => void
): void {
	const allConnections = get(connections);
	const history        = get(queryHistory).slice(0, 8);

	const packEntries: { id: PackId; label: string; icon: string }[] = [
		{ id: 'dashboard',    label: 'Dashboard',         icon: '⊞' },
		{ id: 'query-lab',    label: 'Query Lab',         icon: '▶' },
		{ id: 'schema',       label: 'Schema Inspector',  icon: '⬡' },
		{ id: 'infra-monitor',label: 'Infra Monitor',     icon: '◈' },
		{ id: 'migration',    label: 'Migration Studio',  icon: '⇌' },
		{ id: 'cluster',      label: 'Cluster Manager',   icon: '✦' },
		{ id: 'ai-panel',     label: 'AI Agent',          icon: '✧' },
		{ id: 'settings',     label: 'Settings',          icon: '⚙' },
	];

	const items: CommandItem[] = [
		// Packs
		...packEntries.map((p) => ({
			id:          `pack:${p.id}`,
			label:       p.label,
			description: `Open ${p.label} (Ctrl+${packEntries.indexOf(p) + 1})`,
			category:    'Pack' as const,
			icon:        p.icon,
			action: () => { onPackChange(p.id); onClose(); },
		})),

		// Connections
		...allConnections.map((c) => ({
			id:          `conn:${c.id}`,
			label:       c.label,
			description: `${c.driver} · ${c.host}:${c.port} / ${c.database}`,
			category:    'Connection' as const,
			icon:        c.status === 'connected' ? '🟢' : '⚫',
			action: () => {
				import('../connection-hub/connection-hub.service').then(({ setActiveConnection }) => {
					setActiveConnection(c.id);
				});
				onClose();
			},
		})),

		// Recent queries
		...history.map((h) => ({
			id:          `query:${h.id}`,
			label:       h.sql.slice(0, 60).replace(/\s+/g, ' ').trim() + (h.sql.length > 60 ? '…' : ''),
			description: `${h.rowCount} rows · ${h.durationMs}ms`,
			category:    'Query' as const,
			icon:        '⏱',
			action: () => {
				window.dispatchEvent(new CustomEvent('db1hub:load-query', { detail: h.sql }));
				onPackChange('query-lab');
				onClose();
			},
		})),

		// Actions
		{
			id:          'action:clear-history',
			label:       'Clear Query History',
			description: 'Remove all saved query history',
			category:    'Action',
			icon:        '✕',
			action: () => {
				import('./query-lab.store').then(({ clearHistory }) => clearHistory());
				onClose();
			},
		},
		{
			id:          'action:focus-mode',
			label:       'Toggle Focus Mode',
			description: 'Hide all chrome, just the workspace (Ctrl+Shift+F)',
			category:    'Action',
			icon:        '⊡',
			action: () => {
				import('./panel-layout.store').then(({ toggleFocusMode }) => toggleFocusMode());
				onClose();
			},
		},
		{
			id:          'action:toggle-p3',
			label:       'Toggle Preview Panel',
			description: 'Show/hide P3 context panel',
			category:    'Action',
			icon:        '◫',
			action: () => {
				import('./panel-layout.store').then(({ toggleP3 }) => toggleP3());
				onClose();
			},
		},
		{
			id:          'action:shortcut-help',
			label:       'Keyboard Shortcuts',
			description: 'Show all keyboard shortcuts (Ctrl+/)',
			category:    'Action',
			icon:        '?',
			action: () => {
				window.dispatchEvent(new CustomEvent('db1hub:show-shortcuts'));
				onClose();
			},
		},
	];

	cmdItems.set(items);
	cmdQuery.set('');
	cmdCursor.set(0);
	cmdOpen.set(true);
}

export function closeCommandPalette(): void {
	cmdOpen.set(false);
	cmdQuery.set('');
}

export function getFiltered(items: CommandItem[], query: string): CommandItem[] {
	if (!query.trim()) return items;
	const q = query.toLowerCase();
	return items.filter(
		(i) => i.label.toLowerCase().includes(q) || i.description?.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
	);
}
