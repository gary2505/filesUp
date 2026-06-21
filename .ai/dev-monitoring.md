# Development Monitoring Log

**Purpose:** Track test execution flow and debug path/directory issues during development.

## Session: 2026-01-29

### Test System Verification

**Environment:**

- Working Directory: `V:\filesUp`
- Test List: `V:\filesUp\.ai\test-list\`
- Test History: `V:\filesUp\.ai\test-history\`
- Event Log: `V:\filesUp\.ai\bundles\llog.md`

**Expected Tests:**

1. `001-delete-to-trash-file.toml` - Single file → Recycle Bin
2. `003-delete-to-trash-folder.toml` - Folder + 10 files → Recycle Bin
3. `005-fallback-permanent.toml` - Network path fallback → permanent delete
4. `007-permanent-direct.toml` - Direct permanent delete (skip Recycle Bin)

---

## Monitoring Checklist

### Pre-Launch Verification

- [x] Test TOML files exist in `.ai/test-list/`
- [x] Test runners registered in `test_orchestrator.rs`
- [x] Test functions implemented in `test_cases.rs`
- [ ] App finds tests during startup (check llog.md for "DEBUG_COUNT")
- [ ] First test executes automatically

### Expected Event Flow

**Phase 1: App Startup (0-5s)**

```
<t_ms>|AppStartup|INIT_TEST|test|Debug bundle initialized
<t_ms>|AppStartup|READY||App window ready
```

**Phase 2: Test Discovery (5-10s)**

```
<t_ms>|TestRunner|DEBUG_DIR|..\.ai\test-list|Checking for tests
<t_ms>|TestRunner|DEBUG_LIST|..\.ai\test-list|Listing directory
<t_ms>|TestRunner|DEBUG_COUNT||Found 4 tests
<t_ms>|TestRunner|INIT_TEST|001-delete-to-trash-file.toml|runner=delete_to_trash_single_file
```

**Phase 3: Test Execution (10-40s)**

```
<t_ms>|TestRunner|START|DeleteEngine.TrashFile|Delete Single File to Recycle Bin
<t_ms>|DeleteEngine|TRY_BIN|W:\Atest\001-file.txt|test:001
<t_ms>|DeleteEngine|BIN_OK|W:\Atest\001-file.txt|test:001
<t_ms>|TestRunner|RESULT|DeleteEngine.TrashFile|OK
```

**Phase 4: Auto-Restart (40-45s)**

```
<t_ms>|TestRunner|RESTART|normal|Restarting for next test
```

### Terminal Output Expectations

**Startup:**

```
FilesUp starting...
Debug bundle initialized: V:\filesUp\.ai\bundles\llog.md
```

**Test Discovery:**

```
🔍 Checking for tests in: V:\filesUp\.ai\test-list
📋 Found 4 tests
🎯 Running: 001-delete-to-trash-file.toml
```

**Test Execution:**

```
▶️  START: Delete Single File to Recycle Bin (DeleteEngine.TrashFile)
✅ TEST PASS: Delete Single File to Recycle Bin (DeleteEngine.TrashFile)
🔄 Restarting for next test...
```

**Test Failure:**

```
❌ TEST FAIL: <test-name> (<test-id>)
   Error: <error-details>
🛑 Exiting app for manual fix...
```

---

## Common Issues & Solutions

### Issue 1: "Found 0 tests"

**Symptoms:**

- llog.md shows `DEBUG_COUNT||Found 0 tests`
- Terminal: "No tests to run"

**Possible Causes:**

1. Working directory is wrong (should be project root `V:\filesUp`)
2. Path resolution failing (`..\\.ai\\test-list` not found from binary location)
3. Permission issues reading directory

**Debug Steps:**

1. Check llog.md for `DEBUG_DIR` and `DEBUG_ERROR` events
2. Verify working directory: Add log in main.rs showing `std::env::current_dir()`
3. Check if `.ai/test-list/` is readable from binary location
4. Try absolute path instead of relative path

**Solution:**

- Use absolute path resolution based on project root
- Add `CARGO_MANIFEST_DIR` or similar environment variable
- Fallback to multiple path strategies

### Issue 2: Test runner not found

**Symptoms:**

- `Unknown test runner: <name>` error
- Test file has correct `runner` field

**Solution:**

- Verify runner name matches exactly (case-sensitive)
- Check `test_orchestrator.rs` match arms for typos
- Ensure `test_cases.rs` function is public

### Issue 3: Path issues in test execution

**Symptoms:**

- Test fails with "No such file or directory"
- Windows path separators wrong

**Solution:**

- Use `PathBuf` for all path operations
- Ensure `W:\Atest` directory exists or is created by test
- Check for drive letter accessibility

### Issue 4: Tests don't auto-restart

**Symptoms:**

- Test passes but app doesn't restart
- No `RESTART` event in llog.md

**Solution:**

- Verify `restart` field in TOML (must be "normal" or "full")
- Check if `app.restart()` is being called
- Look for errors in restart logic

---

## Debugging Commands

### Check Test Files

```powershell
# List test files
Get-ChildItem V:\filesUp\.ai\test-list\*.toml | Select-Object Name, Length, LastWriteTime

# Count tests
(Get-ChildItem V:\filesUp\.ai\test-list\*.toml).Count

# Read first test
Get-Content V:\filesUp\.ai\test-list\001-delete-to-trash-file.toml
```

### Monitor Event Log

```powershell
# Watch llog.md in real-time
Get-Content V:\filesUp\.ai\bundles\llog.md -Wait -Tail 20

# Filter for specific events
Select-String -Path V:\filesUp\.ai\bundles\llog.md -Pattern "TestRunner|DeleteEngine"

# Count events by component
$events = Get-Content V:\filesUp\.ai\bundles\llog.md
$events | ForEach-Object { ($_ -split '\|')[1] } | Group-Object | Sort-Object Count -Descending
```

### Check Test Artifacts

```powershell
# Check if test files were created
Test-Path W:\Atest\001-file.txt
Get-ChildItem W:\Atest -Recurse

# Check test history
Get-ChildItem V:\filesUp\.ai\test-history\*.toml | Select-Object Name
```

### Build & Run

```powershell
# Clean build
cd V:\filesUp
Remove-Item src-tauri\target\debug\filesup.exe -ErrorAction SilentlyContinue
pnpm run dev

# Check working directory during run
# (Add this to lib.rs temporarily)
# println!("Working dir: {:?}", std::env::current_dir());
```

---

## Performance Benchmarks

**Expected Timings:**

- App startup → READY: **1-2s**
- READY → Test discovery: **5-10s** (UI loading)
- Test discovery → START: **30-40s** (full app initialization)
- START → RESULT (simple test): **100-500ms**
- RESULT → RESTART: **500ms-1s**
- Total cycle per test: **~40-50s**

**If slower:**

- Check for blocking operations in test discovery
- Verify UI is fully loaded before test starts
- Look for unnecessary sleep/wait calls
- Check disk I/O performance (SSD vs HDD)

---

## Test Results Log

### Run 1: Initial Implementation

**Time:** [Pending]
**Result:** [Pending]

Expected outcome: All 4 tests pass in sequence with auto-restart

**Tests:**

- [ ] 001-delete-to-trash-file.toml
- [ ] 003-delete-to-trash-folder.toml
- [ ] 005-fallback-permanent.toml
- [ ] 007-permanent-direct.toml

**Notes:**
[To be filled during test run]

---

## Next Steps

1. **Start app in dev mode** - `pnpm run dev`
2. **Monitor terminal output** - Look for test discovery messages
3. **Watch llog.md** - Real-time event monitoring
4. **Verify first test** - Should execute automatically after ~40s
5. **Check auto-restart** - App should restart and run next test
6. **Review results** - All tests in `.ai/test-history/` when complete

**If tests don't start:**

- Read llog.md for `DEBUG_ERROR` events
- Check terminal for error messages
- Verify path resolution with debug logs
- Run path verification commands above
