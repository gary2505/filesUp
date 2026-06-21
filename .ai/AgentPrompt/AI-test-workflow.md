# AI Agent Test Harness Workflow

Machine-readable guide for AI agent. NOT for human documentation.

## Stack

Desktop app with Tauri 2 (Rust backend, WebView UI)
Svelte 5 + Runes frontend
TailwindCSS + DaisyUI for UI
pnpm for everything (no npm, no bun)
Desktop-only, no SSR/PWA
Layout / Architecture
Tab1Layout.svelte
P0 – Side bar: lib/features/sidepanel/side-panel.svelte
Menu: Files, Search, Recent, Changes, Cloud Drive, Logs, Settings, Refresh
P1 – “My PC” / folder tree (folders only): lib/P1/MyPCPanel.svelte
P2 – Main workspace: lib/P2/FolderTreePanel.svelte
Folder contents, list/detail/grid, sort/group/history/breadcrumbs
P3 – Secondary workspace: lib/P3/FolderTreePanel.svelte
Can be “Tree” mode or “Preview” mode (file preview on double-click / context menu
P4 – Toolbar (not working yet)

## Key fix:

Changed from app.restart() to a loop-based approach - all tests now run in a single session without restarting. No more Vite disconnection issues. Tests ran autonomously without sticking! 🎯

## 1. File Map

```
.ai/
├── bundles/
│   └── llog.md              # Event log (truncated each run, append-only)
├── test-list/               # Queue of TOML tests (sorted by numeric prefix)
│   ├── 001-delete-engine-test1.toml
│   ├── 003-delete-flow-test.toml
│   └── 005-staging-test.toml  # Use odd numbers (1,3,5,7...)
└── test-history/            # Passed tests moved here after OK

src-tauri/src/
├── debug/
│   └── debug_bundle.rs      # log_event(), read_all(), init()
├── testing/
│   ├── mod.rs               # Barrel export
│   ├── test_cases.rs        # Rust test functions (runners)
│   └── test_orchestrator.rs # run_next_test Tauri command
└── lib.rs                   # Registers run_next_test command

src/lib/testing/
└── autotest-runner.svelte   # Frontend trigger (onMount → invoke)
```

---

## 2. Execution Flow Diagram

```
┌──────────────────────────────────────────────────────────────────┐
│                    AI AGENT TEST LOOP                            │
├──────────────────────────────────────────────────────────────────┤
│                                                                  │
│  1. WRITE CODE                                                   │
│     └─→ Modify/create Rust modules                               │
│     └─→ Add test function to test_cases.rs                       │
│     └─→ Create .ai/test-list/NNN-xxx.toml (odd numbers: 001,003,005) │
│                                                                  │
│  2. RUN APP (ONCE)                                               │
│     └─→ pnpm run tauri:dev (in dev mode, auto-runs tests)        │
│                                                                  │
│  3. APP STARTUP                                                  │
│     └─→ autotest-runner.svelte mounts                            │
│     └─→ invoke("run_next_test")                                  │
│                                                                  │
│  4. TEST ORCHESTRATOR (Rust)                                     │
│     └─→ Pick lowest numeric .toml from .ai/test-list/ (001<002<003) │
│     └─→ Parse TOML → TestFile struct (with restart field)        │
│     └─→ Log: TestRunner|START|<id>|<filename>                    │
│     └─→ Dispatch to test_cases::<runner>(target.path)            │
│                                                                  │
│  5. TEST CASE EXECUTES                                           │
│     └─→ Setup: create test files/folders                         │
│     └─→ Action: call backend engines (DeleteEngine, etc.)        │
│     └─→ Verify: read_all() → check for expected log lines        │
│     └─→ Return: Ok(()) or Err("reason")                          │
│                                                                  │
│  6A. RESULT: TEST PASS                                           │
│     └─→ Log: TestRunner|RESULT|<id>|OK                           │
│     └─→ Terminal: ✅ TEST PASS: <name> (<id>)                    │
│     └─→ Move .toml to .ai/test-history/                          │
│     └─→ Check if more tests in queue:                            │
│         ├─→ YES: Log RESTART|<mode>, app.exit(0) after 500ms     │
│         │   └─→ restart="normal" logs intention (exit cleanly)   │
│         │   └─→ restart="full" clears data first                 │
│         │   └─→ AI must run pnpm run tauri:dev again             │
│         └─→ NO: Log ALL_DONE, stay open                          │
│                                                                  │
│  6B. RESULT: TEST FAIL                                           │
│     └─→ Log: TestRunner|RESULT|<id>|FAIL <reason>                │
│     └─→ Terminal: ❌ TEST FAIL: <name> (<id>)                    │
│     └─→ Terminal: 🛑 Exiting app for manual fix...               │
│     └─→ Leave .toml in .ai/test-list/ for retry                  │
│     └─→ Log: EXIT_ON_FAIL, app.exit(1) after 1000ms              │
│                                                                  │
│  7A. AI ON SUCCESS (manual restart required)                     │
│     └─→ App exits cleanly (prevents zombie processes)            │
│     └─→ AI waits for exit (check terminal shows PS prompt)       │
│     └─→ AI runs pnpm run tauri:dev again                         │
│     └─→ App picks next test from queue (by numeric order)        │
│     └─→ Repeat steps 3-6 until queue empty                       │
│                                                                  │
│  7B. AI ON FAILURE (manual intervention)                         │
│     └─→ App exits                                                │
│     └─→ AI reads .ai/bundles/llog.md                             │
│     └─→ Check TestRunner|RESULT line for error                   │
│     └─→ Fix code → goto step 2 (run app again)                   │
│                                                                  │
└──────────────────────────────────────────────────────────────────┘
```

---

## 3. Log Format (llog.md)

```
<t_ms>|<component>|<event>|<path>|<note>
```

| Field       | Description                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------- |
| `t_ms`      | Milliseconds since app start                                                                      |
| `component` | Source: `DeleteEngine`, `CopyEngine`, `TestRunner`, `AppStartup`, `Workflow`                      |
| `event`     | Action: `TRY_BIN`, `BIN_OK`, `BIN_FAIL`, `START`, `RESULT`, `RESTART`, `EXIT_ON_FAIL`, `ALL_DONE` |
| `path`      | File path or logical ID                                                                           |
| `note`      | Extra info (single line)                                                                          |

**Key test events:**

- `AppStartup|INIT_TEST` - Debug bundle initialized (time: 0ms)
- `AppStartup|READY` - App window ready (time: ~1-2s)
- `TestRunner|START|<id>|<filename>` - Test execution begins (time: ~30-40s)
- `TestRunner|RESULT|<id>|OK` - Test passed
- `TestRunner|RESULT|<id>|FAIL <reason>` - Test failed with error
- `TestRunner|RESTART|<mode>` - Auto-restart triggered (normal or full)
- `TestRunner|RESTART_FULL` - Full restart with data clearing
- `TestRunner|EXIT_ON_FAIL` - App exiting due to test failure
- `TestRunner|ALL_DONE` - All tests completed, no more in queue
- `TestRunner|NO_TEST` - No tests found in queue

**Example output:**

```
0|AppStartup|INIT_TEST|test|Debug bundle initialized
1131|AppStartup|READY||App window ready
36726|TestRunner|START|DeleteEngine.Test1|001-delete-engine-test1.toml
36729|DeleteEngine|TRY_BIN|W:\Atest\test-trash-1|test harness
1250|DeleteEngine|BIN_OK|W:\Atest\test-trash-1|test harness
1255|TestRunner|RESULT|DeleteEngine.Test1|OK
```

---

## 4. TOML Test File Samples

### Test 1: Normal Trash Delete

**File:** `.ai/test-list/001-delete-engine-test1.toml`

```toml
id = "DeleteEngine.Test1"
name = "Normal Trash (Local Drive) - P2 panel delete"
runner = "delete_engine_delete_to_bin"
restart = "normal"

[description]
what = "Create folder at W:\\Atest\\test-trash-1 and delete via Recycle Bin."
how = "Backend calls trash::delete(), logs TRY_BIN and BIN_OK."
expected = "llog.md contains TRY_BIN and BIN_OK for target path."

[target]
path = "W:\\Atest\\test-trash-1"
type = "dir"
```

### Test 2: Fallback to Permanent Delete

**File:** `.ai/test-list/002-delete-engine-fallback.toml`

```toml
id = "DeleteEngine.Test2"
name = "Fallback to Permanent (Network/USB)"
runner = "delete_engine_fallback_permanent"
restart = "normal"

[description]
what = "Delete on path where Recycle Bin fails, fallback to permanent."
how = "Backend tries trash::delete(), fails, then fs::remove_dir_all()."
expected = "llog.md contains TRY_BIN, BIN_FAIL, FALLBACK_PERMANENT, PERMANENT_OK."

[target]
path = "\\\\NetworkShare\\test-folder"
type = "dir"
```

### Test 3: Forced Permanent Delete (Checkbox ON)

**File:** `.ai/test-list/003-delete-flow-permanent.toml`

```toml
id = "DeleteFlow.Test1"
name = "Permanent Delete (Checkbox ON)"
runner = "delete_flow_permanent_checkbox"
restart = "full"

[description]
what = "Delete with 'permanent' checkbox enabled, skips Recycle Bin."
how = "DeleteFlow receives mode=PermanentForced, calls delete_permanent()."
expected = "llog.md contains CHOICE|mode=permanent_forced and PERMANENT_OK."

[target]
path = "W:\\Atest\\test-permanent-1"
type = "dir"
```

### Test 4: Big Folder Delete (Staging)

**File:** `.ai/test-list/007-delete-big-folder-staging.toml`

```toml
id = "DeleteFlow.Test2"
name = "Big Folder Delete with Staging"
runner = "delete_big_folder_staging"
restart = "normal"

[description]
what = "Delete large folder, uses staging folder .filesUp/tmp/del/."
how = "DeleteFlow detects size > threshold, moves to staging, workers delete."
expected = "llog.md contains STAGING_MOVE, WORKER_START, WORKER_DONE events."

[target]
path = "W:\\Atest\\test-big-folder"
type = "dir"
```

**Note:** Use odd numbers (001, 003, 005, 007...) for main test sequence. Use even numbers (002, 004, 006...) for urgent inserts between tests.

---

## 5. Rust Test Function Template

**Location:** `src-tauri/src/testing/test_cases.rs`

```rust
/// Test: <description>
/// Expected logs: <events>
pub fn runner_name_here(target_path: &str) -> Result<(), String> {
    let path = PathBuf::from(target_path);

    // 1. CLEANUP: Remove leftover from previous runs
    if path.exists() {
        fs::remove_dir_all(&path)
            .map_err(|e| format!("cleanup failed: {e}"))?;
    }

    // 2. SETUP: Create test files/folders
    fs::create_dir_all(&path)
        .map_err(|e| format!("create failed: {e}"))?;

    // 3. ACTION: Call backend engine (same as UI would)
    // delete_engine::delete(&path)?;

    // 4. VERIFY: Check llog.md for expected events
    let log = debug_bundle::read_all()
        .ok_or_else(|| "Failed to read log".to_string())?;

    let need_event = format!("|Component|EVENT|{}|", target_path);
    if !log.contains(&need_event) {
        return Err(format!("Missing expected event: {}", need_event));
    }

    Ok(())
}
```

---

## 6. Auto-Restart & Auto-Exit Behavior

**On Test Pass:**

1. Test passes → move .toml to `.ai/test-history/`
2. Check for remaining tests in `.ai/test-list/`
3. If more tests exist:
   - Log `RESTART|<mode>` event
   - Wait 500ms for logs to flush
   - Execute `app.restart()` to reload app
   - New app instance picks next test from queue (by numeric order)
4. If no more tests:
   - Log `ALL_DONE` event
   - Stay open, display "✅ All tests completed!"
   - AI can stop monitoring

**On Test Fail:**

1. Test fails → leave .toml in `.ai/test-list/` for retry
2. Log `EXIT_ON_FAIL` event
3. Display terminal message: "🛑 Exiting app for manual fix..."
4. Wait 1000ms for logs to flush
5. Execute `app.exit(1)` to close app
6. AI must:
   - Read llog.md for error details
   - Fix code or test
   - Manually run `pnpm run tauri:dev` again
   - Failed test will be picked up again from queue

**Restart Modes:**

- `restart = "normal"` (default) - Standard restart, preserves settings/stores
- `restart = "full"` - Clears app data before restart (use for testing fresh state)

**Example auto-loop:**

```
Test 001 → PASS → restart → Test 003 → PASS → restart → Test 005 → FAIL → exit
AI fixes code → run app → Test 005 → PASS → restart → Test 007 → PASS → ALL_DONE
```

---

## 7. Quick Reference Commands

```bash
# Run with autotest enabled (dev mode auto-enables)
pnpm run tauri:dev

# Read test result log
cat .ai/bundles/llog.md

# Check test queue
ls .ai/test-list/

# Check passed tests
ls .ai/test-history/

# Compile check only
cd src-tauri && cargo check
```

---

## 8. AI Agent Decision Tree

```
IF creating new test sequence:
    1. Add function to test_cases.rs
    2. Register in test_orchestrator.rs match statement
    3. Create NNN-xxx.toml in .ai/test-list/ (use odd numbers: 001, 003, 005...)
    4. Include restart field: "normal" or "full"
    5. Run pnpm run tauri:dev ONCE
    6. Wait for auto-loop to complete or first failure

IF need to insert urgent test:
    1. Use even number between existing tests (e.g., 002 between 001 and 003)
    2. Will execute in numeric order: 001 → 002 → 003

IF test passes:
    → App auto-restarts and picks next test
    → AI does nothing, just monitors terminal output
    → Loop continues until queue empty or failure

IF test fails:
    → App auto-exits after 1 second
    → AI reads llog.md for error details
    → AI fixes code/test
    → AI runs pnpm run tauri:dev again
    → Failed test remains in queue and will retry

IF all tests pass (queue empty):
    → App stays open with "✅ All tests completed!"
    → AI reports success to user

IF monitoring output during auto-loop:
    → Check terminal for "✅ TEST PASS" or "❌ TEST FAIL"
    → On pass: Wait for "🔄 Restarting for next test..."
    → On fail: Wait for "🛑 Exiting app for manual fix..."
    → Read llog.md only on failure for debugging
```

---

## 9. Event Reference Table

| Component      | Event                | Meaning                                 |
| -------------- | -------------------- | --------------------------------------- |
| `AppStartup`   | `INIT_TEST`          | Debug bundle initialized (time: 0ms)    |
| `AppStartup`   | `READY`              | App window ready (time: ~1-2s)          |
| `TestRunner`   | `START`              | Test execution starting (time: ~30-40s) |
| `TestRunner`   | `RESULT`             | Test completed (OK or FAIL <reason>)    |
| `TestRunner`   | `RESTART`            | Auto-restart triggered (mode in note)   |
| `TestRunner`   | `RESTART_FULL`       | Full restart with data clearing         |
| `TestRunner`   | `EXIT_ON_FAIL`       | App exiting due to test failure         |
| `TestRunner`   | `ALL_DONE`           | All tests completed, queue empty        |
| `TestRunner`   | `NO_TEST`            | No tests found in queue                 |
| `DeleteEngine` | `TRY_BIN`            | Attempting Recycle Bin delete           |
| `DeleteEngine` | `BIN_OK`             | Recycle Bin delete succeeded            |
| `DeleteEngine` | `BIN_FAIL`           | Recycle Bin delete failed               |
| `DeleteEngine` | `FALLBACK_PERMANENT` | Falling back to permanent delete        |
| `DeleteEngine` | `PERMANENT_OK`       | Permanent delete succeeded              |
| `DeleteEngine` | `PERMANENT_FAIL`     | Permanent delete failed                 |
| `DeleteFlow`   | `CHOICE`             | Mode selected (normal/permanent_forced) |
| `DeleteFlow`   | `RESULT`             | Delete operation completed              |
| `DeleteFlow`   | `ERROR`              | Delete operation error                  |
| `WorkerPool`   | `WORKER_START`       | Worker thread started                   |
| `WorkerPool`   | `WORKER_DONE`        | Worker thread completed                 |
| `Staging`      | `STAGING_MOVE`       | File moved to staging folder            |
| `Staging`      | `STAGING_CLEAN`      | Staging folder cleaned up               |

---

## 10. Universal Error Modal System (Feb 2, 2026)

### Rust Frontend Error Display

Any Rust backend operation can show error modal to user:

```rust
use tauri::Emitter;
app.emit("fu:show-error-modal", serde_json::json!({
    "title": "Operation Failed",
    "message": "What happened to the user",
    "details": "Technical details (optional)"
}));
```

**ErrorModal.svelte** listens for u:show-error-modal event and displays consistent UI.

### Error Path Test Suite (15 tests)

| Test | Error Type           | Source         |
| ---- | -------------------- | -------------- |
| 067  | Permission Denied    | Rust simulated |
| 069  | File Locked          | Rust simulated |
| 070  | Clipboard Empty      | Rust simulated |
| 071  | Disk Full            | Rust simulated |
| 072  | Operation Cancelled  | Rust simulated |
| 073  | File Not Found       | Rust simulated |
| 074  | Invalid Path         | Rust simulated |
| 075  | Network Disconnected | Rust simulated |
| 076  | JS Disk Space        | JS catch block |
| 077  | JS Corrupted Folder  | JS catch block |
| 078  | JS Paste Timeout     | JS catch block |
| 079  | JS Paste Failed      | JS catch block |
| 080  | Job Cancelled        | worker_pool.rs |
| 081  | Unknown Job          | state.rs       |
| 082  | Read-Only File       | fs_ops.rs      |

All tests use 7-second delay to verify error modal displays correctly.

### OpsToasts.svelte Fixes

- Errors no longer deleted instantly on display
- Multi-line error messages show properly (not truncated)
- Toasts remain visible until user dismisses
