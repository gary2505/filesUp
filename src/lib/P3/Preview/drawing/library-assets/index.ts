/**
 * FILE: src/lib/P3/Preview/drawing/library-assets/index.ts
 * LINES: ≤50 target
 * USED BY: UNKNOWN (TODO: wire into future drawing library integrations)
 * PURPOSE: Barrel exports for the drawing library-assets scaffold.
 * TRIGGER: Imported by future drawing popup, controller, and canvas library feature work.
 * EVENT FLOW: feature import -> barrel -> focused library asset modules.
 * FUNCTIONS: none
 * CRITICAL:
 * - Keep exports small and explicit.
 * - Do not hide module boundaries by re-exporting unrelated drawing modules here.
 */

export * from './library-asset-types.ts';
export * from './library-asset-defaults.ts';
export * from './library-asset-store.ts';
export * from './library-asset-placement.ts';
export * from './library-asset-preview.ts';
export * from './library-asset-service.ts';
export * from './library-asset-snapshot.ts';
