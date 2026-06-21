<!--
═══════════════════════════════════════════════════════════════════════════════
FILE: src/lib/P2/contextMenu/ContextMenu.USAGE.md
═══════════════════════════════════════════════════════════════════════════════

USED BY:
  - Developers / Not imported by code (documentation only)

PURPOSE:
  Developer documentation and integration guide for ContextMenu.svelte.
  Provides code examples, keyboard shortcuts, Tauri backend commands,
  and troubleshooting tips for implementing the Windows 11-style context menu.

TRIGGER:
  Manual reference by developers when integrating or debugging the context menu

EVENT FLOW:
  N/A - Static documentation file

SECTIONS:
  - Quick Integration Example (Svelte + TypeScript)
  - TreeRow contextmenu event setup
  - Tauri backend commands (Rust)
  - Custom Extra Items configuration
  - Keyboard Shortcuts table
  - Notes on clipboard, viewport, accessibility
  - Troubleshooting common issues

REPORT: Developer integration guide for Windows 11-style ContextMenu.svelte component.
═══════════════════════════════════════════════════════════════════════════════
-->

# ContextMenu.svelte - Integration Guide

## Overview

Production-ready Windows 11-style context menu with icon row, text items, and footer.

## Features

✅ Viewport-aware positioning (auto-flip to avoid clipping)
✅ Keyboard navigation (↑↓ arrows, Home/End, Enter, Esc)
✅ Focus trap with outside-click dismiss
✅ Clipboard-aware Paste button
✅ DaisyUI styling + smooth animations
✅ Full accessibility (ARIA roles, keyboard support)
✅ Type-safe event dispatching

## Quick Integration Example

### 1. Add to your Panel component (e.g., FolderTreePanel.svelte)

```typescript
<script lang="ts">
  import ContextMenu, { type ContextTarget } from '$lib/P2/parts/ContextMenu.svelte';
  import { toast } from '$lib/utils/toast';

  // Context menu state
  let contextMenuVisible = false;
  let contextMenuX = 0;
  let contextMenuY = 0;
  let contextMenuTarget: ContextTarget | null = null;

  // Handle right-click on any item
  function handleRightClick(event: MouseEvent, node: TreeNode) {
    event.preventDefault();
    event.stopPropagation();

    contextMenuTarget = {
      path: node.item.path,
      isFolder: node.item.is_directory,
      isFile: !node.item.is_directory
    };

    contextMenuX = event.clientX;
    contextMenuY = event.clientY;
    contextMenuVisible = true;
  }

  // Handle menu actions
  async function handleContextMenuAction(e: CustomEvent) {
    const { action, target } = e.detail;

    try {
      switch (action) {
        case 'copy':
          // Copy to clipboard
          await selection.copy();
          toast.success('Copied to clipboard');
          break;

        case 'cut':
          await selection.cut();
          toast.success('Cut to clipboard');
          break;

        case 'paste':
          await selection.paste(target?.path || currentPath);
          toast.success('Pasted');
          break;

        case 'rename':
          // Trigger inline rename or modal
          startRename(target?.path);
          break;

        case 'delete':
          // Show confirmation dialog
          if (confirm(`Delete ${target?.path}?`)) {
            await deleteItem(target?.path);
            toast.success('Deleted');
          }
          break;

        case 'open-in-panel':
          // Navigate to folder in new panel (P3)
          if (target?.isFolder) {
            // Dispatch to parent layout to open in P3
            dispatch('openInNewPanel', { path: target.path });
          }
          break;

        case 'open-in-window':
          // Open in new Tauri window
          await invoke('open_new_window', { path: target?.path });
          break;

        case 'open-with':
          // Show app picker
          await invoke('show_open_with_dialog', { path: target?.path });
          break;

        case 'reveal-in-explorer':
          // Platform-specific reveal
          await invoke('reveal_in_file_explorer', { path: target?.path });
          toast.success('Revealed in File Explorer');
          break;

        case 'zip':
          // Compress to ZIP
          await invoke('compress_to_zip', { paths: [target?.path] });
          toast.success('Compressed to ZIP');
          break;

        case 'select-for-compare':
          // Store for later comparison
          compareService.setFirst(target?.path);
          toast.info('Selected for comparison');
          break;

        case 'copy-as-path':
          // Copy path to clipboard
          await navigator.clipboard.writeText(target?.path || '');
          toast.success('Path copied');
          break;

        case 'properties':
          // Show properties modal
          showPropertiesModal(target?.path);
          break;

        case 'new-folder':
          // Create new folder in current directory
          await invoke('create_folder', {
            parent: target?.isFolder ? target.path : parentOf(target?.path)
          });
          toast.success('Folder created');
          break;

        case 'new-file':
          // Create new file in current directory
          await invoke('create_file', {
            parent: target?.isFolder ? target.path : parentOf(target?.path)
          });
          toast.success('File created');
          break;

        default:
          console.warn('[ContextMenu] Unhandled action:', action);
      }
    } catch (err: any) {
      toast.error(err.message || 'Action failed');
      console.error('[ContextMenu] Action error:', err);
    }
  }
</script>

<!-- Your panel content with context menu handlers -->
<div
  class="h-full"
  on:contextmenu={(e) => {
    // Right-click on empty space (background)
    if (e.target === e.currentTarget) {
      handleRightClick(e, rootNode);
    }
  }}
>
  <!-- TreeRows pass context menu event -->
  {#each flatVisibleNodes as node (node.uid)}
    <TreeRow
      {node}
      on:contextmenu={(e) => handleRightClick(e.detail, node)}
      ...
    />
  {/each}
</div>

<!-- Context Menu Component -->
<ContextMenu
  visible={contextMenuVisible}
  x={contextMenuX}
  y={contextMenuY}
  target={contextMenuTarget}
  ownerPanelId="P2"
  on:action={handleContextMenuAction}
  on:close={() => (contextMenuVisible = false)}
/>
```

### 2. Update TreeRow to dispatch contextmenu events

In `TreeRow.svelte`, add:

```typescript
<div
  class="tree-row"
  ...
  on:contextmenu={(e) => {
    e.preventDefault();
    dispatch('contextmenu', { node, x: e.clientX, y: e.clientY });
  }}
>
```

### 3. Add Tauri backend commands (src-tauri/src/commands/)

```rust
// src-tauri/src/commands/context_menu.rs

#[tauri::command]
pub async fn reveal_in_file_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .args(["/select,", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        // Use xdg-open or nautilus
        std::process::Command::new("nautilus")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub async fn compress_to_zip(paths: Vec<String>) -> Result<String, String> {
    // Implement ZIP compression logic
    // Return path to created ZIP file
    todo!()
}

#[tauri::command]
pub async fn create_folder(parent: String) -> Result<String, String> {
    // Create "New Folder" and return path for rename
    todo!()
}

#[tauri::command]
pub async fn create_file(parent: String) -> Result<String, String> {
    // Create "New File.txt" and return path for rename
    todo!()
}
```

Register commands in `src-tauri/src/main.rs`:

```rust
fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            reveal_in_file_explorer,
            compress_to_zip,
            create_folder,
            create_file,
            // ... other commands
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

## Advanced: Custom Extra Items

```typescript
const extraItems: ExtraItem[] = [
  {
    id: 'onedrive-share',
    label: 'Share with OneDrive',
    action: 'share',
    hotkey: 'Ctrl+Shift+S'
  },
  {
    id: 'git-commit',
    label: 'Git Commit...',
    action: { custom: 'git-commit' },
    disabled: !isGitRepo
  }
];

<ContextMenu
  ...
  extraItems={extraItems}
/>
```

## Keyboard Shortcuts

| Key           | Action                |
| ------------- | --------------------- |
| `Esc`         | Close menu            |
| `↑` / `↓`     | Navigate items        |
| `Home`        | Jump to first item    |
| `End`         | Jump to last item     |
| `Enter`       | Activate focused item |
| Click outside | Close menu            |

## Notes

- **Clipboard detection**: Component auto-detects if Paste should show. Override with `canPaste={true/false}`.
- **Viewport bounds**: Menu auto-flips horizontally/vertically to stay on screen.
- **Performance**: Uses AbortController to cancel async clipboard checks when menu closes rapidly.
- **Accessibility**: Full keyboard nav + ARIA roles for screen readers.
- **Styling**: Tailwind + DaisyUI classes. Customize via props or override CSS.

## Troubleshooting

**Menu doesn't close on outside click:**

- Check that `on:close` handler is bound: `on:close={() => (menuVisible = false)}`

**Paste button never shows:**

- Check clipboard permissions in Tauri config: `tauri.conf.json` → `allowlist.clipboard`
- Override detection: `canPaste={true}`

**Menu clips off screen:**

- Ensure `z-index` is high enough (default: `z-[1000]`)
- Check for parent `overflow: hidden` containers

**Actions not firing:**

- Verify `on:action` handler is bound
- Check console for errors in action handler
- Add try/catch in handler and log `action` value
