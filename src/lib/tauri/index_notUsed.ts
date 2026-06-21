/**
 * lib/index.ts - Library Module Re-exports (SvelteKit $lib Alias Entry Point)
 *
 * Used by: [not used] - no direct imports from root $lib path found in codebase
 * Purpose: Central re-export hub for commonly used library modules accessible via $lib alias
 * Trigger: Imports from '$lib' (root library path) without specific module paths
 * Event Flow:
 *   1. Developer imports from '$lib' instead of specific module paths
 *   2. SvelteKit resolves '$lib' to this index.ts file
 *   3. index.ts re-exports selected modules for convenient access
 *   4. Imported functions/types become available without deep path navigation
 *   5. Provides cleaner import statements for frequently used utilities
 *
 * Architecture: Standard SvelteKit library index pattern for module aggregation
 * Status: Currently contains outdated export paths - needs updating or removal
 * Note: Modern codebase uses direct module imports ($lib/utils/*, $lib/components/*)
 * rather than root $lib imports, making this file potentially obsolete
 *
 * TODO: Update export paths or remove if unused
 */

// place files you want to import through the `$lib` alias in this folder.
export * from './commands.svelte';

// Platform detection (centralized)
export * from '../shared/platform';

// Types
export * from '../shared/core-types';
