1.  3 spinners in FolderTreePanel.svelte:

Line 4607–4610 — {#if loading} — main tree spinner (full folder load). This is the one you see on startup.
Line 4570 — inline xs spinner (likely "loading more" indicator in nav bar area)
Line 4753–4756 — {#await import(...)} — grid/gallery lazy-load spinner

**********
Doc was updared in  lLiberty doc and save, but never see it in filesup































# old Current Issues (Jan 21, 2026)

## Issue 1: New Folder Input Not Editable

Fixed!

**Problem:**

- Click "Add new folder" in P2 navbar
- Input appears but immediately closes
- Cannot type name or press Enter

**Expected:**

- Input stays open for editing
- User types name → press Enter → commit
- Press Escape → cancel

**Root Cause:**

- Folder creation triggers watcher refresh (~30s)
- Refresh destroys DOM → input loses focus
- Blur event fires → closes input prematurely

**Current Fix Attempt:**

- Added `isInitializing` flag with 2s timeout
- Should protect input from blur during refresh
- Located in: `src/lib/P2/cells/NameCellWithThumbP1.svelte:68-143`

**Status:** Needs testing

---

## Issue 2: Session Save During Restore

**Problem:**

- Session saves after restore completes (+1911s in logs)
- Unnecessary: just loaded state from disk
- Causes log spam

**Expected:**

- Skip auto-save during initial session restoration
- Only save on: window close, 5-min interval, manual trigger

**Current Fix Attempt:**

- Added `isRestoring` check to skip auto-save
- Removed auto-save from `panelStates.subscribe()`
- Located in: `src/lib/system/operations/sSession-manager.svelte:317-330`

**Status:** Needs testing

---

## Related Files

### Input Editable Issue

- `src/lib/P2/cells/NameCellWithThumbP1.svelte:68` - `isInitializing` flag declaration
- `src/lib/P2/cells/NameCellWithThumbP1.svelte:114-143` - Rename mode setup (2s timeout)
- `src/lib/P2/cells/NameCellWithThumbP1.svelte:147-160` - `submitRename()` with guard
- `src/lib/P2/parts/renameService.ts:132` - `beginInlineRename()` log

### Session Save Issue

- `src/lib/system/operations/sSession-manager.svelte:317` - `panelStates.subscribe()` handler
- `src/lib/system/operations/sSession-manager.svelte:320-325` - `isRestoring` check
- `src/lib/system/operations/session-restore.ts:207-217` - `saveSession()` method
- `src/lib/system/operations/session-restore.ts:349` - `beforeunload` save trigger
- `src/lib/system/operations/session-restore.ts:367` - Tauri `onCloseRequested` save trigger
- `src/lib/system/operations/session-restore.ts:392` - 5-min interval save trigger

---

## Test Steps

### Test 1: New Folder Editable

1. Open P2 panel
2. Click "Add new folder" in navbar
3. **Verify:** Input appears and stays open
4. Type "TestFolder"
5. Press Enter
6. **Verify:** Folder created with name "TestFolder"

### Test 2: No Session Save During Restore

1. Restart app
2. Check logs for session restore
3. **Verify:** No `SessionRestore.save` log within 30s of `Session.restore.complete`
4. Navigate to different folder
5. **Verify:** Still no auto-save (only updates in-memory state)
6. Close app or wait 5 minutes
7. **Verify:** Session save happens on close/interval only
