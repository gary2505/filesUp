/**
 * @deprecated This file is DEPRECATED as of Feb 2026.
 * Use: src/lib/features/compare/compare-store.svelte.ts instead.
 * Reason: Getter-based $state API was not reactive in Svelte components.
 * The new store uses writable() for proper reactivity.
 * DO NOT IMPORT THIS FILE. It will be removed in a future cleanup.
 */

// PURPOSE: Runes-based compare session state + reducer-like actions.
// CRITICAL: Must ignore stale events when compareId changes.
// LOGGING: Use llog per AGENT-PROMPT.

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { llog } from '$lib/system/logging/llog';
import type {
  CompareDonePayload,
  CompareFilter,
  CompareMode,
  CompareOptions,
  CompareProgressPayload,
  CompareStats,
  CompareNode,
} from './types';

const COMPONENT = 'P23_Compare';

export function defaultCompareOptions(): CompareOptions {
  return {
    scanMode: 'quick',
    criteria: 'name-size-date',
    matchCase: false,
    ignoreHidden: true,
    followSymlinks: false,
    includeGlobs: ['**/*'],
    excludeGlobs: [],
    excludeOsMeta: true,
    excludeBackup: true,
    excludeVcs: true,
    mtimeToleranceSecs: 2,
    maxHashBytes: 512 * 1024 * 1024,
  };
}

export const compareState = $state({
  mode: 'two-way' as CompareMode,

  leftPath: '',
  basePath: '',
  rightPath: '',

  options: defaultCompareOptions(),
  filter: 'all' as CompareFilter,

  running: false,
  compareId: null as string | null,

  phase: 'idle',
  scannedLeft: 0,
  scannedRight: 0,

  // fast lookup by relPath
  items: {} as Record<string, CompareNode>,
  stats: {
    total: 0,
    same: 0,
    diff: 0,
    leftOnly: 0,
    rightOnly: 0,
    conflict: 0,
    typeMismatch: 0,
  } as CompareStats,

  error: null as string | null,
});

export const filteredRelPaths = $derived.by(() => {
  const f = compareState.filter;
  const out: string[] = [];

  for (const [rel, node] of Object.entries(compareState.items)) {
    if (f === 'all') out.push(rel);
    else if (f === 'same' && node.status === 'same') out.push(rel);
    else if (f === 'diff' && node.status === 'diff') out.push(rel);
    else if (f === 'left' && node.status === 'left-only') out.push(rel);
    else if (f === 'right' && node.status === 'right-only') out.push(rel);
    else if (f === 'conflict' && node.status === 'conflict') out.push(rel);
    else if (f === 'type-mismatch' && node.status === 'type-mismatch') out.push(rel);
  }

  out.sort();
  return out;
});

let bridgeReady = false;
let unlistenFns: UnlistenFn[] = [];

export async function ensureCompareBridge(): Promise<void> {
  if (bridgeReady) return;
  bridgeReady = true;

  unlistenFns.push(
    await listen<CompareProgressPayload>('compare://progress', (evt) => {
      const p = evt.payload;

      // Ignore stale sessions
      if (!compareState.compareId || p.compareId !== compareState.compareId) return;

      compareState.phase = p.phase;
      compareState.scannedLeft = p.scannedLeft || compareState.scannedLeft;
      compareState.scannedRight = p.scannedRight || compareState.scannedRight;

      if (p.items?.length) {
        for (const n of p.items) {
          compareState.items[n.relPath] = n;
        }
      }
    })
  );

  unlistenFns.push(
    await listen<CompareDonePayload>('compare://done', (evt) => {
      const p = evt.payload;
      if (!compareState.compareId || p.compareId !== compareState.compareId) return;

      compareState.running = false;
      compareState.phase = p.canceled ? 'canceled' : p.error ? 'error' : 'done';
      compareState.stats = p.stats;
      compareState.error = p.error ?? null;

    })
  );
}

export function resetCompareState(): void {
  compareState.running = false;
  compareState.compareId = null;
  compareState.phase = 'idle';
  compareState.scannedLeft = 0;
  compareState.scannedRight = 0;
  compareState.items = {};
  compareState.error = null;
  compareState.stats = {
    total: 0,
    same: 0,
    diff: 0,
    leftOnly: 0,
    rightOnly: 0,
    conflict: 0,
    typeMismatch: 0,
  };
}

export async function startTwoWayCompare(): Promise<void> {
  await ensureCompareBridge();

  if (!compareState.leftPath || !compareState.rightPath) {
    compareState.error = 'Select folders in P2 (left) and P3 (right) first.';
    return;
  }

  resetCompareState();
  compareState.running = true;
  compareState.phase = 'starting';
  compareState.error = null;


  const id = await invoke<string>('compare_start_two_way', {
    leftPath: compareState.leftPath,
    rightPath: compareState.rightPath,
    options: {
      scanMode: compareState.options.scanMode === 'quick' ? 'quick' : 'deep',
      criteria: compareState.options.criteria,
      matchCase: compareState.options.matchCase,
      ignoreHidden: compareState.options.ignoreHidden,
      followSymlinks: compareState.options.followSymlinks,
      maxDepth: compareState.options.maxDepth ?? null,
      includeGlobs: compareState.options.includeGlobs,
      excludeGlobs: compareState.options.excludeGlobs,
      excludeOsMeta: compareState.options.excludeOsMeta,
      excludeBackup: compareState.options.excludeBackup,
      excludeVcs: compareState.options.excludeVcs,
      mtimeToleranceSecs: compareState.options.mtimeToleranceSecs,
      maxHashBytes: compareState.options.maxHashBytes ?? null,
    },
  });

  compareState.compareId = id;
}

export async function cancelCompare(): Promise<void> {
  if (!compareState.compareId) return;
  await invoke('compare_cancel', { compareId: compareState.compareId });
}
