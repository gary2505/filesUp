/**
 * FILE: src/lib/features/pdf-js-v2/presets/pdf-preset-store.svelte.ts
 * PURPOSE: Svelte 5 runes-based store for PDF preset carousel state.
 * CRITICAL:
 *   1) All mutations go through store methods — never mutate arrays directly.
 *   2) Never use array index as Svelte {#each} key — always item.id.
 *   3) Debounce settings save 300 ms; session save 500 ms after mutations.
 *   4) carouselPage is clamped after any add/delete/filter change.
 *   5) Effect-loop rule: $derived never writes $state.
 */

// 🔍 SEARCH: "pdf-preset-store" - runes store for carousel state

import { llog } from '$lib/system/logging/llog';
import type { PdfPreset, PdfComponent, PdfCarouselItem, PdfSettingsFile, PdfSessionFile } from './pdf-preset-types';
import { SHAPE_REGISTRY, getRegistryByKey } from './pdf-shape-registry';
import { buildDefaultSettings, DEFAULT_PRESETS, DEFAULT_COMPONENTS, DEFAULT_TOOL_PRESET_LISTS } from './pdf-preset-defaults';
import { loadSettings, saveSettings, loadSession, saveSession } from './pdf-preset-storage';
import { validatePreset, validateComponent } from './pdf-preset-types';
import { clampOpacity, clampStrokeWidth, clampCornerRadius, clampSize } from './pdf-preset-types';

export const CAROUSEL_PAGE_SIZE = 5;

// ── Store class ───────────────────────────────────────────────────────────────

export class PdfPresetStore {
	// ── Persisted state ───────────────────────────────────────────────────────
	presets     = $state<PdfPreset[]>([]);
	components  = $state<PdfComponent[]>([]);
	toolPresetLists = $state<Record<string, { activePresetId: string | null; presetIds: string[] }>>({});

	// ── Session state ─────────────────────────────────────────────────────────
	// 🔍 SEARCH: "pdf-preset session state" - per-tool carousel page + active preset
	toolSessions = $state<Record<string, { activePresetId: string | null; carouselPage: number }>>({});

	// ── Loading ───────────────────────────────────────────────────────────────
	isLoading = $state(true);
	loadError = $state<string | null>(null);

	// ── Debounce handles ──────────────────────────────────────────────────────
	private _saveSettingsTimer: ReturnType<typeof setTimeout> | null = null;
	private _saveSessionTimer:  ReturnType<typeof setTimeout> | null = null;

	// ── Load ──────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf-preset-store load" - hydrate from disk on first open
	async load(): Promise<void> {
		this.isLoading = true;
		this.loadError = null;
		try {
			const [settings, session] = await Promise.all([loadSettings(), loadSession()]);
			this._applySettings(settings);
			this._applySession(session);
			llog('PdfPresetStore', 'LOAD_OK', '', `${this.presets.length}p ${this.components.length}c`);
		} catch (err) {
			this.loadError = String(err);
			llog('PdfPresetStore', 'LOAD_ERR', String(err), 'using defaults');
			this._applySettings(buildDefaultSettings());
		} finally {
			this.isLoading = false;
		}
	}

	private _applySettings(s: PdfSettingsFile): void {
		this.presets = s.presets.filter(validatePreset);
		this.components = s.components.filter(validateComponent);
		this.toolPresetLists = JSON.parse(JSON.stringify(s.toolPresetLists));
	}

	private _applySession(s: PdfSessionFile): void {
		for (const [tool, ts] of Object.entries(s.toolSessions)) {
			this.toolSessions[tool] = { activePresetId: ts.activePresetId, carouselPage: ts.carouselPage };
		}
	}

	// ── Derived helpers ───────────────────────────────────────────────────────

	// 🔍 SEARCH: "pdf-preset getToolItems" - ordered carousel items for a given tool
	getToolItems(tool: string): PdfCarouselItem[] {
		const list = this.toolPresetLists[tool];
		if (!list) return [];
		const allItems: PdfCarouselItem[] = [...this.presets, ...this.components];
		const ordered: PdfCarouselItem[] = [];
		for (const id of list.presetIds) {
			const found = allItems.find(i => i.id === id);
			if (found) ordered.push(found);
		}
		return ordered;
	}

	getActivePresetId(tool: string): string | null {
		return this.toolSessions[tool]?.activePresetId ?? this.toolPresetLists[tool]?.activePresetId ?? null;
	}

	getCarouselPage(tool: string): number {
		return this.toolSessions[tool]?.carouselPage ?? 0;
	}

	getTotalPages(tool: string): number {
		return Math.max(1, Math.ceil(this.getToolItems(tool).length / CAROUSEL_PAGE_SIZE));
	}

	getPageItems(tool: string): PdfCarouselItem[] {
		const page  = this.getCarouselPage(tool);
		const items = this.getToolItems(tool);
		const start = page * CAROUSEL_PAGE_SIZE;
		return items.slice(start, start + CAROUSEL_PAGE_SIZE);
	}

	// ── Active preset ─────────────────────────────────────────────────────────

	// 🔍 SEARCH: "setActivePreset" - move blue border to a tile
	setActivePreset(id: string, tool: string): void {
		if (!this.toolSessions[tool]) this.toolSessions[tool] = { activePresetId: id, carouselPage: 0 };
		else this.toolSessions[tool].activePresetId = id;
		if (this.toolPresetLists[tool]) this.toolPresetLists[tool].activePresetId = id;
		this._scheduleSessionSave();
	}

	// ── Carousel page ─────────────────────────────────────────────────────────

	setCarouselPage(tool: string, page: number): void {
		const total = this.getTotalPages(tool);
		const clamped = Math.max(0, Math.min(total - 1, page));
		if (!this.toolSessions[tool]) this.toolSessions[tool] = { activePresetId: null, carouselPage: clamped };
		else this.toolSessions[tool].carouselPage = clamped;
		this._scheduleSessionSave();
	}

	private _clampPage(tool: string): void {
		const page  = this.getCarouselPage(tool);
		const total = this.getTotalPages(tool);
		if (page >= total) this.setCarouselPage(tool, Math.max(0, total - 1));
	}

	// ── Add preset ────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "addPreset" - create new preset from registry key
	// CRITICAL for next agent: new preset uses defaults from registry, builtIn: false
	addPreset(registryKey: string, tool: string): PdfPreset | null {
		const reg = getRegistryByKey(registryKey);
		if (!reg) { llog('PdfPresetStore', 'ADD_PRESET_UNKNOWN_KEY', registryKey, ''); return null; }

		const id = crypto.randomUUID();
		const preset: PdfPreset = {
			id,
			kind: 'preset',
			tool,
			name: reg.label,
			sourceObjectKey: registryKey,
			isFavorite: false,
			sortOrder: Date.now() % 100000,
			appearance: {
				fillColor: '#00000000',
				strokeColor: '#374151',
				strokeWidth: 2,
				strokeStyle: 'solid',
				opacity: 1,
				cornerRadius: registryKey.includes('rounded') ? 8 : 0,
				shadow: { enabled: false, color: '#00000055', offsetX: 2, offsetY: 2, blur: 4 },
			},
			geometry: { defaultWidth: 120, defaultHeight: 80, minWidth: 20, minHeight: 20, aspectRatioLocked: false },
			text: { enabled: false },
			meta: { builtIn: false, locked: false },
		};

		if (!validatePreset(preset)) { llog('PdfPresetStore', 'ADD_PRESET_INVALID', id, ''); return null; }

		this.presets = [...this.presets, preset];
		if (!this.toolPresetLists[tool]) this.toolPresetLists[tool] = { activePresetId: id, presetIds: [id] };
		else this.toolPresetLists[tool] = { ...this.toolPresetLists[tool], presetIds: [...this.toolPresetLists[tool].presetIds, id] };

		this.setActivePreset(id, tool);
		this._scheduleSettingsSave();
		return preset;
	}

	// ── Update preset ─────────────────────────────────────────────────────────

	// 🔍 SEARCH: "updatePreset" - partial patch for editor dialog changes
	updatePreset(id: string, patch: Partial<Omit<PdfPreset, 'id' | 'kind'>>): void {
		const idx = this.presets.findIndex(p => p.id === id);
		if (idx < 0) return;
		const updated = { ...this.presets[idx], ...patch } as PdfPreset;
		// Clamp appearance numerics
		if (updated.appearance) {
			updated.appearance.opacity      = clampOpacity(updated.appearance.opacity);
			updated.appearance.strokeWidth  = clampStrokeWidth(updated.appearance.strokeWidth);
			updated.appearance.cornerRadius = clampCornerRadius(updated.appearance.cornerRadius);
		}
		if (!validatePreset(updated)) { llog('PdfPresetStore', 'UPDATE_INVALID', id, ''); return; }
		const copy = [...this.presets];
		copy[idx] = updated;
		this.presets = copy;
		this._scheduleSettingsSave();
	}

	// ── Duplicate ─────────────────────────────────────────────────────────────

	duplicateItem(id: string): void {
		// Try preset first
		const preset = this.presets.find(p => p.id === id);
		if (preset) {
			const clone: PdfPreset = JSON.parse(JSON.stringify(preset));
			clone.id = crypto.randomUUID();
			clone.name = `${preset.name} Copy`;
			clone.meta = { builtIn: false, locked: false };
			this.presets = [...this.presets, clone];
			// Insert after original in toolPresetLists
			const list = this.toolPresetLists[clone.tool];
			if (list) {
				const i = list.presetIds.indexOf(id);
				const ids = [...list.presetIds];
				ids.splice(i + 1, 0, clone.id);
				this.toolPresetLists[clone.tool] = { ...list, presetIds: ids };
			}
			this.setActivePreset(clone.id, clone.tool);
			this._scheduleSettingsSave();
			return;
		}
		// Try component
		const comp = this.components.find(c => c.id === id);
		if (comp) {
			const clone: PdfComponent = JSON.parse(JSON.stringify(comp));
			clone.id = crypto.randomUUID();
			clone.name = `${comp.name} Copy`;
			clone.meta = { builtIn: false, locked: false };
			this.components = [...this.components, clone];
			const list = this.toolPresetLists[clone.tool];
			if (list) {
				const i = list.presetIds.indexOf(id);
				const ids = [...list.presetIds];
				ids.splice(i + 1, 0, clone.id);
				this.toolPresetLists[clone.tool] = { ...list, presetIds: ids };
			}
			this.setActivePreset(clone.id, clone.tool);
			this._scheduleSettingsSave();
		}
	}

	// ── Delete ────────────────────────────────────────────────────────────────

	// 🔍 SEARCH: "deleteItem" - remove preset/component, guard locked
	deleteItem(id: string): boolean {
		const preset = this.presets.find(p => p.id === id);
		if (preset) {
			if (preset.meta.locked) { llog('PdfPresetStore', 'DELETE_BLOCKED_LOCKED', id, ''); return false; }
			this.presets = this.presets.filter(p => p.id !== id);
			for (const tool of Object.keys(this.toolPresetLists)) {
				const list = this.toolPresetLists[tool];
				if (list.presetIds.includes(id)) {
					const ids = list.presetIds.filter(x => x !== id);
					const active = list.activePresetId === id ? (ids[0] ?? null) : list.activePresetId;
					this.toolPresetLists[tool] = { activePresetId: active, presetIds: ids };
					if (this.toolSessions[tool]?.activePresetId === id) {
						if (!this.toolSessions[tool]) this.toolSessions[tool] = { activePresetId: active, carouselPage: 0 };
						else this.toolSessions[tool].activePresetId = active;
					}
					this._clampPage(tool);
				}
			}
			this._scheduleSettingsSave();
			return true;
		}
		const comp = this.components.find(c => c.id === id);
		if (comp) {
			if (comp.meta.locked) { llog('PdfPresetStore', 'DELETE_COMP_LOCKED', id, ''); return false; }
			this.components = this.components.filter(c => c.id !== id);
			for (const tool of Object.keys(this.toolPresetLists)) {
				const list = this.toolPresetLists[tool];
				if (list.presetIds.includes(id)) {
					const ids = list.presetIds.filter(x => x !== id);
					const active = list.activePresetId === id ? (ids[0] ?? null) : list.activePresetId;
					this.toolPresetLists[tool] = { activePresetId: active, presetIds: ids };
					this._clampPage(tool);
				}
			}
			this._scheduleSettingsSave();
			return true;
		}
		return false;
	}

	// ── Toggle favorite ───────────────────────────────────────────────────────

	toggleFavorite(id: string): void {
		const idx = this.presets.findIndex(p => p.id === id);
		if (idx >= 0) {
			const copy = [...this.presets];
			copy[idx] = { ...copy[idx], isFavorite: !copy[idx].isFavorite };
			this.presets = copy;
			this._scheduleSettingsSave();
			return;
		}
		const ci = this.components.findIndex(c => c.id === id);
		if (ci >= 0) {
			const copy = [...this.components];
			copy[ci] = { ...copy[ci], isFavorite: !copy[ci].isFavorite };
			this.components = copy;
			this._scheduleSettingsSave();
		}
	}

	// ── Add component ─────────────────────────────────────────────────────────

	addComponent(comp: PdfComponent): boolean {
		if (!validateComponent(comp)) { llog('PdfPresetStore', 'ADD_COMP_INVALID', (comp as PdfComponent).id, ''); return false; }
		this.components = [...this.components, comp];
		const tool = comp.tool;
		if (!this.toolPresetLists[tool]) this.toolPresetLists[tool] = { activePresetId: comp.id, presetIds: [comp.id] };
		else this.toolPresetLists[tool] = { ...this.toolPresetLists[tool], presetIds: [...this.toolPresetLists[tool].presetIds, comp.id] };
		this.setActivePreset(comp.id, tool);
		this._scheduleSettingsSave();
		return true;
	}

	updateComponent(id: string, patch: Partial<Omit<PdfComponent, 'id' | 'kind'>>): void {
		const idx = this.components.findIndex(c => c.id === id);
		if (idx < 0) return;
		const updated = { ...this.components[idx], ...patch } as PdfComponent;
		if (!validateComponent(updated)) { llog('PdfPresetStore', 'UPDATE_COMP_INVALID', id, ''); return; }
		const copy = [...this.components];
		copy[idx] = updated;
		this.components = copy;
		this._scheduleSettingsSave();
	}

	// ── Reset defaults helpers ───────────────────────────────────────────────

	// 🔍 SEARCH: "pdf preset store hasDeletedBaseItems" - show reset action only when default/base entries are missing
	hasDeletedBaseItems(tool: string): boolean {
		const defaultList = DEFAULT_TOOL_PRESET_LISTS[tool];
		if (!defaultList) return false;
		const all = [...this.presets, ...this.components];
		const existingIds = new Set(all.map(i => i.id));
		const currentList = this.toolPresetLists[tool]?.presetIds ?? [];
		const currentSet = new Set(currentList);
		for (const id of defaultList.presetIds) {
			if (!existingIds.has(id) || !currentSet.has(id)) return true;
		}
		return false;
	}

	// 🔍 SEARCH: "pdf preset store resetToolDeletedBaseItems" - restore deleted default/base items without removing custom presets
	// CRITICAL for next agent: this restores only missing default entries for the target tool and preserves custom user items.
	resetToolDeletedBaseItems(tool: string): boolean {
		const defaultList = DEFAULT_TOOL_PRESET_LISTS[tool];
		if (!defaultList) return false;

		let changed = false;
		const defaultPresetsById = new Map(DEFAULT_PRESETS.filter(p => p.tool === tool).map(p => [p.id, p]));
		const defaultComponentsById = new Map(DEFAULT_COMPONENTS.filter(c => c.tool === tool).map(c => [c.id, c]));

		const existingPresetIds = new Set(this.presets.map(p => p.id));
		const existingComponentIds = new Set(this.components.map(c => c.id));

		for (const id of defaultList.presetIds) {
			if (existingPresetIds.has(id) || existingComponentIds.has(id)) continue;
			const defPreset = defaultPresetsById.get(id);
			if (defPreset) {
				this.presets = [...this.presets, JSON.parse(JSON.stringify(defPreset)) as PdfPreset];
				changed = true;
				continue;
			}
			const defComp = defaultComponentsById.get(id);
			if (defComp) {
				this.components = [...this.components, JSON.parse(JSON.stringify(defComp)) as PdfComponent];
				changed = true;
			}
		}

		const current = this.toolPresetLists[tool] ?? { activePresetId: null, presetIds: [] };
		const existingAllIds = new Set([...this.presets.map(p => p.id), ...this.components.map(c => c.id)]);
		const cleanedCurrentIds = current.presetIds.filter(id => existingAllIds.has(id));
		const extras = cleanedCurrentIds.filter(id => !defaultList.presetIds.includes(id));
		const mergedIds = [...defaultList.presetIds, ...extras];
		if (mergedIds.length !== cleanedCurrentIds.length || mergedIds.some((id, i) => id !== cleanedCurrentIds[i])) changed = true;

		const currentActive = this.toolSessions[tool]?.activePresetId ?? current.activePresetId;
		const nextActive = currentActive && mergedIds.includes(currentActive)
			? currentActive
			: (defaultList.activePresetId && mergedIds.includes(defaultList.activePresetId) ? defaultList.activePresetId : (mergedIds[0] ?? null));

		this.toolPresetLists[tool] = { activePresetId: nextActive, presetIds: mergedIds };
		if (!this.toolSessions[tool]) this.toolSessions[tool] = { activePresetId: nextActive, carouselPage: 0 };
		else this.toolSessions[tool].activePresetId = nextActive;
		this._clampPage(tool);

		if (changed) {
			this._scheduleSettingsSave();
			this._scheduleSessionSave();
			llog('PdfPresetStore', 'RESET_DEFAULT_TOOL_ITEMS', tool, `restored defaults for ${tool}`);
		}
		return changed;
	}

	// ── Save helpers ──────────────────────────────────────────────────────────

	private _scheduleSettingsSave(): void {
		if (this._saveSettingsTimer) clearTimeout(this._saveSettingsTimer);
		this._saveSettingsTimer = setTimeout(() => { void this._doSaveSettings(); }, 300);
	}

	private _scheduleSessionSave(): void {
		if (this._saveSessionTimer) clearTimeout(this._saveSessionTimer);
		this._saveSessionTimer = setTimeout(() => { void this._doSaveSession(); }, 500);
	}

	private async _doSaveSettings(): Promise<void> {
		const snapshot = this._buildSettingsSnapshot();
		await saveSettings(snapshot);
	}

	private async _doSaveSession(): Promise<void> {
		const snapshot = this._buildSessionSnapshot();
		await saveSession(snapshot);
	}

	private _buildSettingsSnapshot(): import('./pdf-preset-types').PdfSettingsFile {
		// 🕐 CHANGED: 2026-06-11 — JSON round-trip strips Svelte $state proxy wrappers (structuredClone fails on proxies)
		function plain<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }
		return {
			version: '1.0',
			shapeRegistry: { version: '1.0', objects: plain([...SHAPE_REGISTRY]) },
			toolPresetLists: plain(this.toolPresetLists),
			presets: plain(this.presets),
			components: plain(this.components),
		};
	}

	private _buildSessionSnapshot(): PdfSessionFile {
		const toolSessions: Record<string, { activePresetId: string | null; carouselPage: number }> = {};
		for (const [tool, ts] of Object.entries(this.toolSessions)) {
			toolSessions[tool] = { activePresetId: ts.activePresetId, carouselPage: ts.carouselPage };
		}
		return { version: '1.0', toolSessions };
	}
}

// ── Singleton ─────────────────────────────────────────────────────────────────

// 🔍 SEARCH: "pdfPresetStore singleton" - shared instance used by all popup sections
export const pdfPresetStore = new PdfPresetStore();
