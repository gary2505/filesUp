export * from './types';
export * from './buckets';
export * from './sorters';
export * from './groupers';
// NOTE: applySortGroup removed - use tree.sort-index.ts createIndexedDataset() instead
export * from './helpers';

// ——— LEGACY (deprecated) ———
// applySortGroup is no longer used - P2/P3 use index-based sorting
// See: src/lib/P2/store/tree.sort-index.ts
