/**
 * FILE: src/lib/tauri/folder-size.ts
 * USED BY: P2/P3 FolderTreePanel for size display, breadcrumb info blocks
 * PURPOSE: Safe invoker wrapper for async folder size with Pending reply handling
 * TRIGGER: import { getFolderSizeAsync } from '$lib/tauri/folder-size'
 * EVENT FLOW: UI → invoke → backend (queue + exec timeout) → Ready|Pending|Error
 * FUNCTIONS: getFolderSizeAsync, formatBytes
 * CRITICAL: Handle Pending reply (show estimate, queue next request in background)
 */

import { invoke } from '$lib/tauri/ipc';

/**
 * Reply from backend folder size calculation
 */
export type FolderSizeReply = 
  | { status: 'Ready'; sizeBytes: number; itemCount: number }
  | { status: 'Pending'; estimatedBytes: number; itemsScanned: number }
  | { status: 'Error'; reason: string };

/**
 * What: Request async folder size with timeout
 * Why: Large folders (10K+ items) can block UI for 500ms+; adaptive timeout prevents this
 * Input: path (string), opId (optional cancel token)
 * Output: FolderSizeReply::Ready (fast) | Pending (timeout, still calculating) | Error
 * Side effects: Registers cancel op; background work may continue after Pending reply
 */
export async function getFolderSizeAsync(
  path: string,
  opId?: string
): Promise<FolderSizeReply> {
  try {
    const result = await invoke<any>('get_folder_size_async', {
      path,
      opId: opId || `size-${Date.now()}`,
    });

    // Backend returns: { status: 'Ready'|'Pending'|'Error', ... }
    if (result.status === 'Ready') {
      return {
        status: 'Ready',
        sizeBytes: result.sizeBytes,
        itemCount: result.itemCount,
      };
    } else if (result.status === 'Pending') {
      return {
        status: 'Pending',
        estimatedBytes: result.estimatedBytes,
        itemsScanned: result.itemsScanned,
      };
    } else {
      return {
        status: 'Error',
        reason: result.reason || 'Unknown error',
      };
    }
  } catch (err: any) {
    return {
      status: 'Error',
      reason: err?.message || String(err),
    };
  }
}

/**
 * Format bytes to human-readable size (B, KB, MB, GB, TB)
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return (bytes / Math.pow(k, i)).toFixed(2) + ' ' + sizes[i];
}

/**
 * Example usage in UI:
 * ```svelte
 * <script>
 *   import { getFolderSizeAsync, formatBytes } from '$lib/tauri/folder-size';
 *   
 *   let sizeText = 'Calculating...';
 *   let sizeOpId = `size-${folder.id}`;
 *   
 *   onMount(async () => {
 *     const reply = await getFolderSizeAsync(folder.path, sizeOpId);
 *     
 *     if (reply.status === 'Ready') {
 *       sizeText = formatBytes(reply.sizeBytes);
 *     } else if (reply.status === 'Pending') {
 *       sizeText = `${formatBytes(reply.estimatedBytes)} (estimating...)`;
 *       // Optionally retry later or request again
 *       setTimeout(() => getFolderSizeAsync(folder.path, sizeOpId), 2000);
 *     } else {
 *       sizeText = 'Error: ' + reply.reason;
 *     }
 *   });
 * </script>
 * 
 * <span>{sizeText}</span>
 * ```
 */
