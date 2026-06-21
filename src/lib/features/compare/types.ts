/**
 * @deprecated This file is DEPRECATED as of Feb 2026.
 * Use: src/lib/features/compare/compare-types.ts instead.
 * DO NOT IMPORT THIS FILE. It will be removed in a future cleanup.
 */

export type CompareMode = 'two-way' | 'three-way';
export type ScanMode = 'quick' | 'deep';

export type Criteria =
  | 'name'
  | 'name-size'
  | 'name-date'
  | 'name-size-date'
  | 'name-hash';

export type NodeStatus =
  | 'same'
  | 'diff'
  | 'left-only'
  | 'right-only'
  | 'conflict'
  | 'type-mismatch';

export type CompareFilter = 'all' | 'same' | 'diff' | 'left' | 'right' | 'conflict' | 'type-mismatch';

export interface CompareOptions {
  scanMode: ScanMode;
  criteria: Criteria;

  matchCase: boolean;
  ignoreHidden: boolean;
  followSymlinks: boolean;
  maxDepth?: number;

  includeGlobs: string[];
  excludeGlobs: string[];

  excludeOsMeta: boolean;
  excludeBackup: boolean;
  excludeVcs: boolean;

  mtimeToleranceSecs: number;
  maxHashBytes?: number;
}

export interface NodeMeta {
  size?: number;
  mtimeSecs?: number;
  hashBlake3?: string;
}

export interface CompareNode {
  relPath: string;
  name: string;
  isDir: boolean;

  status: NodeStatus;

  leftExists: boolean;
  rightExists: boolean;

  left?: NodeMeta;
  right?: NodeMeta;
}

export interface CompareStats {
  total: number;
  same: number;
  diff: number;
  leftOnly: number;
  rightOnly: number;
  conflict: number;
  typeMismatch: number;
}

export interface CompareProgressPayload {
  compareId: string;
  phase: string;
  scannedLeft: number;
  scannedRight: number;
  produced: number;
  items: CompareNode[];
}

export interface CompareDonePayload {
  compareId: string;
  stats: CompareStats;
  canceled: boolean;
  error?: string | null;
}
