/**
 * FILE: src/lib/P3/Preview/drawing/polyline/index.ts
 * USED BY: drawing-controller.svelte.ts
 * PURPOSE: Barrel exports for polyline chain/face/anchor helpers.
 * TRIGGER: Imported by controller polyline workflow.
 * EVENT FLOW: controller -> polyline helpers -> stable geometry operations.
 * FUNCTIONS: (re-exports)
 */

export * from './polyline-chain-model';
export * from './polyline-face-builder';
export * from './polyline-stroke-render-math';
export * from './polyline-edge-anchor';
export * from './polyline-orthogonal-rectangle';
export * from './polyline-line-join-render';
