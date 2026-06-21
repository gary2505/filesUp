/**
 * This is src/lib/utils/tauri-types.d.ts
 * Used by: not used
 * Purpose: Type declarations for Tauri API modules to resolve development time import issues
 * Trigger: TypeScript compilation when importing Tauri modules
 * Event Flow: Provides type information for @tauri-apps/api imports
 * List of functions: module declarations for @tauri-apps/api/tauri, @tauri-apps/api/core
 */

// Type declarations for @tauri-apps/api modules to resolve development time import issues
declare module '@tauri-apps/api/tauri' {
	export function invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

declare module '@tauri-apps/api/core' {
	export function invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}
