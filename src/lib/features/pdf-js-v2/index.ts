// FILE: src/lib/features/pdf-js-v2/index.ts
// USED BY: P3-preview.svelte
// PURPOSE: Barrel export for pdf-js-v2 feature.

export { default as PdfV2Workspace } from './components/pdf-v2-workspace.svelte';
export { loadPdfV2, prewarmPdfV2Worker } from './services/pdf-v2-loader';
