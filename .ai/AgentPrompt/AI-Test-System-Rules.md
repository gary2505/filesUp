# AI Test System Rules

**Machine-readable guide for AI agents testing FilesUp.**

## Workflow

```
1. Create test TOML in .ai/test-list/
2. Run: pnpm run tauri:dev (background: true)
3. Wait 40+ seconds (do NOT send terminal commands)
4. Read terminal output for ✅ TEST PASS or ❌ TEST FAIL
5. If PASS + more tests → app exits → goto step 2 (clean restart)
6. If PASS + no tests → app stays open (all done)
7. If FAIL → app exits → fix code → goto step 2
```

**Exit behavior:**

- Test PASS + more tests in queue → exit cleanly (code 0), manual restart required
- Test PASS + queue empty → app stays open (all done)
- Test FAIL → exit for manual fix (code 1)
- Manual restart prevents zombie processes

## AI Agent Best Practices

1. Create test TOML first, verify syntax
2. Start tauri:dev with isBackground=true
3. Use get_terminal_output after 40+ seconds (NOT Start-Sleep commands. sleep kill the process and restart app.)
4. Parse terminal for ✅/❌ before reading llog.md
5. If test fails, read llog.md to diagnose
6. Remove debug logging after test passes
7. Check test moved to history folder

## Example Session

```
Agent: Creates 001-test-base.toml, 003-test-feature.toml, 005-test-edge.toml in .ai/test-list/
Agent: Runs pnpm run tauri:dev (background)
Agent: Waits (no commands sent)
Agent: Checks terminal after 45s → sees "✅ TEST PASS: test 001"
Agent: Reads llog.md → verifies expected events
Agent: Sees "🔄 Test passed! Exiting for clean restart..." (app exits)
Agent: Runs pnpm run tauri:dev again (picks test 003)
Agent: Waits 45s → sees "✅ TEST PASS: test 003"
Agent: Sees exit message → runs pnpm run tauri:dev (picks test 005)
Agent: Waits 45s → sees "✅ TEST PASS: test 005"
Agent: Sees "✅ All tests completed!" (app stays open)
Agent: Reports success to user
```

**Insertion scenario:**

```
Agent: Has 001, 003, 005 tests in queue
Agent: Needs urgent test between 001 and 003
Agent: Creates 002-urgent-fix.toml in .ai/test-list/
Agent: Test runs in order: 001 → 002 → 003 → 005
```

**Failure scenario:**

```
Agent: Tests 001, 003, 005 created in .ai/test-list/
Agent: App running, picks test 001 → PASS → exits cleanly
Agent: Reruns, picks test 003 → PASS → exits cleanly
Agent: Reruns, picks test 005 → sees "❌ TEST FAIL: test 005" + error message
Agent: Sees "🛑 Exiting app for manual fix..."
Agent: App closes with exit code 1
Agent: Analyzes error, fixes code
Agent: Reruns pnpm run tauri:dev
Agent: Test 005 still in queue (not moved to history)
Agent: Sees "✅ TEST PASS: test 005"
Agent: Continues with remaining tests
```

## File Locations

- **Test Queue:** `.ai/test-list/*.toml` (sorted by numeric prefix: 001, 003, 005, 007...)
- **Test History:** `.ai/test-history/*.toml` (passed tests)
- **Event Log:** `.ai/bundles/llog.md` (pipe-separated format)
- **Rust Runners:** `src-tauri/src/testing/test_cases.rs`
- **Orchestrator:** `src-tauri/src/testing/test_orchestrator.rs`
- **Frontend Trigger:** `src/lib/testing/autotest-runner.svelte`

**Test naming convention:**

- Use odd numbers for main test sequence: `001-*.toml`, `003-*.toml`, `005-*.toml`, `007-*.toml`
- Use even numbers for inserted/priority tests: `002-*.toml`, `004-*.toml`, `006-*.toml`
- Tests execute in numeric order: 001 → 002 → 003 → 004 → 005...

## TOML Test Format

```toml
id = "Component.TestName"
name = "Human-readable test description"
runner = "rust_function_name"
restart = "normal"  # Optional: "normal" (default) or "full" (clears data)

[description]
what = "What is being tested"
how = "How the test works"
expected = "Expected outcome"

[target]
path = "W:\\Path\\To\\Test\\Target"
type = "dir"  # or "file"
```

**Restart modes:**

- `restart = "normal"` - Standard app restart (preserves settings/stores)
- `restart = "full"` - Full reset restart (clears all custom settings/stores)
- Omit field - defaults to "normal"

## Log Format

`<t_ms>|<component>|<event>|<path>|<note>`

**Key Events:**

- `AppStartup|INIT_TEST` - Debug bundle initialized
- `AppStartup|READY` - App window ready (~1-2s)
- `TestRunner|START` - Test execution started (~30-40s after INIT_TEST)
- `TestRunner|RESULT` - Test result (OK or FAIL <reason>)
- `TestRunner|RESTART` - Auto-restart triggered (normal or full)
- `TestRunner|RESTART_FULL` - Full restart with data clearing
- `TestRunner|EXIT_ON_FAIL` - App exiting due to test failure
- `TestRunner|ALL_DONE` - No more tests in queue
- `TestRunner|NO_TEST` - No tests in queue

## Critical Rules

1. **Never interrupt background process** - Do NOT send terminal commands after starting tauri:dev
2. **Wait minimum 40 seconds** - App window takes ~30-40s to fully load and execute test
3. **One test per run** - System picks lowest numeric prefix from .ai/test-list/ (001 < 002 < 003...)
4. **Manual restart required** - App exits after each test pass, run `pnpm run tauri:dev` again to continue
5. **Exit on fail** - App closes immediately on test failure for manual code fix
6. **Terminal output = instant feedback** - Look for `✅ TEST PASS` or `❌ TEST FAIL` message
7. **llog.md = detailed verification** - Contains timestamped event sequence
8. **Restart modes** - Use "normal" for most tests, "full" when testing fresh app state
9. **Test numbering** - Use odd numbers (001, 003, 005...) for main sequence, even (002, 004, 006...) for inserts

## Timing Reference

| Event     | Typical Time  | Description           |
| --------- | ------------- | --------------------- |
| INIT_TEST | 0ms           | Debug bundle ready    |
| READY     | 1000-2000ms   | App window loaded     |
| START     | 30000-40000ms | Test execution begins |
| RESULT    | 30000-40000ms | Test completes        |

## Creating New Tests

1. **Add Rust function** in `test_cases.rs`:

   ```rust
   pub fn test_name(target_path: &str) -> Result<(), String> {
       debug_bundle::log_event("Component", "EVENT", &PathBuf::from(target_path), "note");
       // Test logic
       Ok(())
   }
   ```

2. **Register runner** in `test_orchestrator.rs`:

   ```rust
   "test_name" => test_cases::test_name(&target_path),
   ```

3. **Create TOML** in `.ai/test-list/NNN-test-name.toml` (use odd numbers: 001, 003, 005...)

4. **Run and verify** - Terminal shows pass/fail, llog.md shows events

## Reading Results

**Terminal Output (immediate):**

```
✅ TEST PASS: Test Name (Component.TestID)
❌ TEST FAIL: Test Name (Component.TestID)
   Error: <error message>
```

**llog.md (detailed):**

```
0|AppStartup|INIT_TEST|test|Debug bundle initialized
1131|AppStartup|READY||App window ready
36726|TestRunner|START|Component.TestID|test-file.toml
36729|Component|EVENT_1|path|note
36730|Component|EVENT_2|path|note
36733|TestRunner|RESULT|Component.TestID|OK
```
⚠️ Remove the noisy log statements from the code after fixed a bug.

## Error Handling

- **Test not found:** `TestRunner|NO_TEST` in llog.md
- **Test failed:** File stays in `.ai/test-list/` for re-run
- **Test passed:** File moves to `.ai/test-history/`
- **Runner not found:** `Unknown test runner: <name>` in terminal

## References

- Full workflow: `README/workflow/AI-test-workflow.md`
- Test checklist: `README/workflow/Test-Deleting.md`
- TOML template: `filesUp-vscode-ai-prompt.md` section 3.4
- Error modal system: `README/Current-changes-0202.md`
- Error path tests (15 total): Tests 067, 069, 070-082
