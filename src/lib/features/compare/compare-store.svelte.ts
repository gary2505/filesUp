/**
 * FILE: src/lib/features/compare/compare-store.svelte.ts
 * PURPOSE: Reactive compare session store using Svelte 5 runes + streaming event reducer.
 * FEATURES:
 * - Fine-grained reactivity with $state runes
 * - Normalizes relPath keys for matchCase=false
 * - Auto-computed visibleKeys with $derived
 */

import { llog } from '$lib/system/logging/llog';
import { runCompareStartFlow } from '$taskflow/flows/compare-start-flow';
import { compareCancel, subscribeCompareEvents, type CompareEvent } from './compare-client';
import type { CompareFilter, CompareNode, CompareOptions, CompareProgress, CompareRequest, CompareTotals, NodeStatus } from './compare-types';

export type ComparePhase = 'idle' | 'starting' | 'running' | 'completed' | 'cancelled' | 'error';

export interface CompareState {
	active: boolean;
	phase: ComparePhase;
	sessionId: string | null;
	leftPath: string | null;
	rightPath: string | null;
	options: CompareOptions;
	filter: CompareFilter;
	progress: CompareProgress;
	totals: CompareTotals;
	nodes: Map<string, CompareNode>; // key: normalized relPath
	keys: string[]; // all keys (stable order)
	visibleKeys: string[]; // filtered
	error: string | null;
}

const DEFAULT_OPTIONS: CompareOptions = {
	mode: 'two-way',
	scanMode: 'quick',
	criteria: 'name-size-date',
	matchCase: false,
	ignoreHidden: true,
	followSymlinks: false,
	includeGlobs: ['**/*'],
	excludeGlobs: ['.git/**', 'node_modules/**', '.DS_Store', 'Thumbs.db'],
	excludeOsMeta: true,
	excludeBackup: true,
	excludeVcs: true,
	mtimeToleranceSecs: 2,
	maxHashBytes: 512 * 1024 * 1024
};

/** Factory: always returns a fresh CompareState with NEW Map/Array instances. */
function freshState(): CompareState {
	return {
		active: false,
		phase: 'idle',
		sessionId: null,
		leftPath: null,
		rightPath: null,
		options: { ...DEFAULT_OPTIONS },
		filter: 'all',
		progress: { scanned: 0, hashed: 0, queuedHash: 0 },
		totals: { total: 0, same: 0, diff: 0, leftOnly: 0, rightOnly: 0, errors: 0 },
		nodes: new Map(),
		keys: [],
		visibleKeys: [],
		error: null
	};
}

function normalizeSlash(p: string): string {
	return (p || '').replaceAll('\\', '/');
}

function normalizeRelKey(relPath: string, matchCase: boolean): string {
	let rel = normalizeSlash(relPath).replace(/^\/+/, '');
	return matchCase ? rel : rel.toLowerCase();
}

function readSessionId(ev: CompareEvent): string | null {
	const d: any = (ev as any)?.data;
	return (d?.sessionId ?? d?.session_id ?? null) as string | null;
}

function normalizeProgress(data: any): CompareProgress {
	return {
		scanned: Number(data?.scanned ?? data?.scanned_count ?? 0),
		hashed: Number(data?.hashed ?? data?.hashed_count ?? 0),
		queuedHash: Number(data?.queuedHash ?? data?.queued_hash ?? 0)
	};
}

function normalizeTotals(data: any): CompareTotals {
	const t = data?.totals ?? data?.stats ?? data ?? {};
	return {
		total: Number(t.total ?? 0),
		same: Number(t.same ?? 0),
		diff: Number(t.diff ?? 0),
		leftOnly: Number(t.leftOnly ?? t.left_only ?? 0),
		rightOnly: Number(t.rightOnly ?? t.right_only ?? 0),
		errors: Number(t.errors ?? t.error ?? 0),
		conflicts: t.conflicts != null ? Number(t.conflicts) : undefined
	};
}

function isVisibleByFilter(filter: CompareFilter, status: NodeStatus): boolean {
	switch (filter) {
		case 'all':
			return true;
		case 'diffs':
			return status === 'diff' || status === 'left-only' || status === 'right-only' || status === 'type-mismatch' || status === 'error' || status === 'conflict';
		case 'same':
			return status === 'same';
		case 'left-only':
			return status === 'left-only';
		case 'right-only':
			return status === 'right-only';
		case 'errors':
			return status === 'error';
		case 'conflicts':
			return status === 'conflict';
	}
}

let unlisten: null | (() => void) = null;

function computeVisibleKeys(s: CompareState): string[] {
	if (s.filter === 'all') return s.keys;
	const out: string[] = [];
	for (const k of s.keys) {
		const n = s.nodes.get(k);
		if (!n) continue;
		if (isVisibleByFilter(s.filter, n.status)) out.push(k);
	}
	return out;
}

function createCompareStore() {
	let state = $state<CompareState>(freshState());
	let recompareTimer: ReturnType<typeof setTimeout> | null = null;
	
	// Auto-computed visible keys based on filter
	let visibleKeys = $derived(computeVisibleKeys(state));

	/**
	 * Reset state to clean initial values.
	 * IMPORTANT: Assign each property individually (NOT Object.assign with a spread)
	 * so Svelte 5's $state proxy keeps existing subscriber connections intact.
	 * Always create fresh Map/Array to avoid mutating shared references.
	 */
	function resetState(overrides: Partial<CompareState> = {}) {
		const preservedFilter = state.filter; // preserve user filter across resets
		state.active = false;
		state.phase = 'idle';
		state.sessionId = null;
		state.leftPath = null;
		state.rightPath = null;
		state.options = { ...DEFAULT_OPTIONS };
		state.filter = preservedFilter;
		state.progress = { scanned: 0, hashed: 0, queuedHash: 0 };
		state.totals = { total: 0, same: 0, diff: 0, leftOnly: 0, rightOnly: 0, errors: 0 };
		// CRITICAL: Always create NEW Map/Array instances — never reuse a module-level reference.
		// Reusing the same reference can make Svelte 5's $state proxy skip the change signal,
		// leaving existing $derived subscribers disconnected from future mutations.
		state.nodes = new Map();
		state.keys = [];
		state.visibleKeys = [];
		state.error = null;
		// Apply any overrides
		for (const [k, v] of Object.entries(overrides)) {
			(state as any)[k] = v;
		}
	}

	async function start(req: CompareRequest) {
		if (state.active) await stop();


		// Reset to starting state
		resetState({
			options: req.options,
			active: false,
			phase: 'starting' as ComparePhase
		});

		// FIX: Subscribe to events BEFORE invoking the Tauri command to avoid
		// race condition where backend completes before listener is set up.
		// Buffer early events and replay after sessionId is known.
		const earlyEvents: CompareEvent[] = [];
		let sessionKnown = false;

		function handleEvent(ev: CompareEvent) {
			if (!sessionKnown) {
				earlyEvents.push(ev);
				return;
			}
			processEvent(ev);
		}

		function processEvent(ev: CompareEvent) {
			const sid = readSessionId(ev);
			if (state.sessionId && sid && sid !== state.sessionId) return;

			switch (ev.type) {
				case 'SessionStarted':
					state.phase = 'running';
					state.active = true;
					break;

				case 'Progress':
					state.progress = normalizeProgress((ev as any).data);
					state.phase = 'running';
					break;

				case 'NodeBatchUpsert': {
					const data: any = (ev as any).data;
					const batch: CompareNode[] = Array.isArray(data?.nodes) ? data.nodes : [];
					if (!batch.length) break;

					for (const raw of batch) {
						const k = normalizeRelKey(raw.relPath, state.options.matchCase);
						const prev = state.nodes.get(k);
						const nextNode: CompareNode = {
							...raw,
							name: raw.name || raw.relPath.split(/[\\/]/).pop() || raw.relPath
						};
						if (!prev) state.keys.push(k);
						state.nodes.set(k, nextNode);
					}

					break;
				}

				case 'Completed': {
					const nt = normalizeTotals((ev as any).data);
					state.totals = nt;
					state.phase = 'completed';
					break;
				}
			}
		}

		unlisten = subscribeCompareEvents(handleEvent);

		const out = await runCompareStartFlow(req);

		// Update to running state
		state.active = true;
		state.phase = 'running';
		state.sessionId = out.sessionId;
		state.leftPath = req.leftPath;
		state.rightPath = req.rightPath;
		state.options = req.options;
		state.error = null;

		// Replay any events that arrived before sessionId was set
		sessionKnown = true;
		if (earlyEvents.length > 0) {
			for (const ev of earlyEvents) {
				processEvent(ev);
			}
		}

	}

	async function stop() {
		if (!state.sessionId) return;
		try {
			await compareCancel(state.sessionId);
		} catch (e) {
			console.error('[compareStore] cancel error:', e);
		}
		if (unlisten) {
			unlisten();
			unlisten = null;
		}
		state.active = false;
		state.phase = 'cancelled';
	}

	function setFilter(filter: CompareFilter) {
		state.filter = filter;
	}

	function setOptions(options: CompareOptions) {
		state.options = options;
	}

	function reset() {
		if (unlisten) {
			unlisten();
			unlisten = null;
		}
		resetState({ filter: 'all' }); // full reset including filter
	}

	function getSnapshot(): CompareState {
		return { ...state };
	}

	return {
		get active() { return state.active; },
		get phase() { return state.phase; },
		get sessionId() { return state.sessionId; },
		get leftPath() { return state.leftPath; },
		get rightPath() { return state.rightPath; },
		get options() { return state.options; },
		get filter() { return state.filter; },
		get progress() { return state.progress; },
		get totals() { return state.totals; },
		get nodes() { return state.nodes; },
		get keys() { return state.keys; },
		get visibleKeys() { return visibleKeys; },
		get error() { return state.error; },
		start,
		stop,
		setFilter,
		setOptions,
		reset,
		getSnapshot,
		normalizeRelKey,
		/**
		 * Re-run comparison with the same left/right paths and options.
		 * INCREMENTAL: keeps existing nodes visible while new comparison runs,
		 * then atomically swaps data when results arrive (no flash/flicker).
		 */
		async recompare() {
			const lp = state.leftPath;
			const rp = state.rightPath;
			const opts = { ...state.options };
			if (!lp || !rp) {
				return;
			}

			// Cancel previous session without clearing visible data
			if (state.sessionId) {
				try { await compareCancel(state.sessionId); } catch (_) { /* ignore */ }
			}
			if (unlisten) { unlisten(); unlisten = null; }

			// Shadow collections: accumulate new results here
			const shadowNodes = new Map<string, CompareNode>();
			const shadowKeys: string[] = [];

			const earlyEvents: CompareEvent[] = [];
			let sessionKnown = false;

			function handleEvent(ev: CompareEvent) {
				if (!sessionKnown) { earlyEvents.push(ev); return; }
				processEvent(ev);
			}

			function processEvent(ev: CompareEvent) {
				const sid = readSessionId(ev);
				if (state.sessionId && sid && sid !== state.sessionId) return;

				switch (ev.type) {
					case 'SessionStarted':
						state.phase = 'running';
						break;
					case 'Progress':
						state.progress = normalizeProgress((ev as any).data);
						break;
					case 'NodeBatchUpsert': {
						const data: any = (ev as any).data;
						const batch: CompareNode[] = Array.isArray(data?.nodes) ? data.nodes : [];
						for (const raw of batch) {
							const k = normalizeRelKey(raw.relPath, opts.matchCase);
							const nextNode: CompareNode = {
								...raw,
								name: raw.name || raw.relPath.split(/[\\/]/).pop() || raw.relPath
							};
							if (!shadowNodes.has(k)) shadowKeys.push(k);
							shadowNodes.set(k, nextNode);
						}
						break;
					}
					case 'Completed': {
						// ATOMIC SWAP: replace old data with new data in one tick
						state.nodes = shadowNodes;
						state.keys = [...shadowKeys];
						state.totals = normalizeTotals((ev as any).data);
						state.phase = 'completed';
						break;
					}
				}
			}

			unlisten = subscribeCompareEvents(handleEvent);

			const req: CompareRequest = {
				mode: opts.mode ?? 'two-way',
				leftPath: lp,
				rightPath: rp,
				options: opts
			};
			const out = await runCompareStartFlow(req);

			state.sessionId = out.sessionId;
			state.leftPath = lp;
			state.rightPath = rp;
			state.options = opts;
			state.phase = 'running';
			state.active = true;

			sessionKnown = true;
			for (const ev of earlyEvents) processEvent(ev);
		},
		/**
		 * Debounced recompare — safe to call from many places; collapses rapid calls.
		 * Uses a 600 ms delay so filesystem operations can settle.
		 */
		scheduleRecompare() {
			if (recompareTimer) clearTimeout(recompareTimer);
			recompareTimer = setTimeout(() => {
				recompareTimer = null;
				if (state.leftPath && state.rightPath) {
					this.recompare();
				}
			}, 600);
		}
	};
}

export const compareStore = createCompareStore();
