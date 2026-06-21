# Next Plan: UniLog Implementation

## Phase 1: Core Infrastructure (Day 1) ✅

### Completed

- [x] Created `src/lib/system/logging/unilog.ts` logger
- [x] Created `tags.yml` registry
- [x] Created `tools/unilog-parser.ts` parser
- [x] Created `.ai/agent-tools/log-analyzer.ts` AI commands

### Validation

- [ ] Test `ulog()` function imports correctly
- [ ] Test tag registry loads without errors
- [ ] Test parser handles valid/invalid log lines
- [ ] Test AI commands execute without crashes

---

## Phase 2: Trace Context System (Day 2)

### Tasks

1. **Create Trace Store**
   - File: `src/lib/stores/trace.store.ts`
   - Features:
     - Generate unique `sid` on app boot
     - Generate unique `rid` on user action (click, key, drag)
     - Track `span` counter per `rid`
     - Auto-inject trace context into all `ulog()` calls

2. **Create Context Store**
   - File: `src/lib/stores/context.store.ts`
   - Features:
     - Track current panel (P1/P2/P3)
     - Track current path
     - Track current selection
     - Auto-inject into all `ulog()` calls

3. **Integrate Stores**
   - Update `unilog.ts` to read from stores
   - Add `withTrace()` wrapper for user actions
   - Add `withContext()` wrapper for panel operations

### Validation

- [ ] Boot app → verify `sid` generated
- [ ] Click folder → verify `rid` generated
- [ ] Navigate → verify `span` increments
- [ ] Check logs → verify `tr` and `c` fields populated

---

## Phase 3: Migration Wave 1 - Navigation (Day 3)

### Files to Migrate

1. `src/lib/P2/FolderTreePanel.svelte`
   - Lines: ~2675 (nav.complete)
   - Lines: ~2100 (nav.start)
2. `src/lib/P3/FolderTreePanel.svelte`
   - Lines: ~2033 (nav.complete)
   - Lines: ~1800 (nav.start)

3. `src/lib/services/folderService.ts`
   - Add `[FS]` tags for scan operations

### Pattern

```typescript
// Before
console.log('[P2] 🖱️ navigation.complete', { name, totalMs });

// After
ulog('NAV', '🖱️', {
	level: 'I',
	scope: 'ui',
	actor: 'P2',
	event: 'nav.complete',
	msg: `✓ ${name}`,
	data: { ms: totalMs }
});
```

### Validation

- [ ] Navigate P2 → see `ULOG [NAV]` format
- [ ] Navigate P3 → see `ULOG [NAV]` format
- [ ] Scan folder → see `ULOG [FS]` format
- [ ] Run parser → verify trace tree builds correctly

---

## Phase 4: Migration Wave 2 - Sorting (Day 4)

### Files to Migrate

1. `src/lib/stores/tree.store.ts`
   - Add `[SRT]` tags for sort operations
   - Add `[TRE]` tags for tree updates

2. `src/lib/P2/adaptive-sort-manager.ts`
   - Add `[SRT]` tags for cache operations

### Pattern

```typescript
// Before
console.log('[tree.store] ⚡ Using index-based approach', { mode, itemCount });

// After
ulog('SRT', '⚡', {
	level: 'I',
	scope: 'ui',
	actor: 'TreeStore',
	event: 'sort.start',
	msg: 'index',
	data: { mode, items: itemCount }
});
```

### Validation

- [ ] Sort folder → see `ULOG [SRT]` format
- [ ] Check cache → see `cache.hit` or `cache.miss` events
- [ ] Run parser → verify sort spans link to nav spans

---

## Phase 5: Migration Wave 3 - Clicks & Errors (Day 5)

### Files to Migrate

1. `src/lib/system/ux-controller/click-controller.ts`
   - Add `[CLK]` tags for click handling

2. `src/lib/system/operations/actionGate.ts`
   - Keep existing AdaptiveClick logs (already minimal)

3. Error handlers across codebase
   - Add `[ERR]` tags for all `catch` blocks
   - Add `[ERR]` tags for validation failures

### Pattern

```typescript
// Before
console.log('[ClickController] Single click delay:', delayMs);

// After
ulog('CLK', '🕒', {
  level: 'D',
  scope: 'ui',
  actor: 'ClickController',
  event: 'click.delay',
  msg: `${delayMs}ms`,
  data: { ms: delayMs }
});

// Error example
catch (err) {
  ulog('ERR', '❌', {
    level: 'E',
    scope: 'fs',
    actor: 'FolderScan',
    event: 'scan.failed',
    msg: err.message,
    data: { err: err.code, path }
  });
}
```

### Validation

- [ ] Click folder → see `ULOG [CLK]` format
- [ ] Trigger error → see `ULOG [ERR]` format
- [ ] Run parser → verify error traces complete

---

## Phase 6: AI Agent Integration (Day 6)

### Tasks

1. **Implement AI Commands**
   - `ai trace <rid>` → show trace tree
   - `ai compare <baseline> <current>` → detect regressions
   - `ai fix-slow <tag> <threshold>` → generate optimization
   - `ai test-from-log <rid>` → generate test

2. **Add to Dev Workflow**
   - Add `pnpm log:parse` script
   - Add `pnpm log:trace <rid>` script
   - Add `pnpm log:analyze` script

3. **CI Integration**
   - Add log format validator
   - Fail build on invalid UniLog lines
   - Generate trace report on PR

### Validation

- [ ] Run `pnpm log:parse app.log` → no errors
- [ ] Run `pnpm log:trace r5` → shows tree
- [ ] Run `pnpm log:analyze` → shows stats
- [ ] Create PR → CI validates logs

---

## Phase 7: Performance Baseline (Day 7)

### Tasks

1. **Collect Baseline Metrics**
   - Run app with UniLog enabled
   - Perform 10 common operations:
     1. Boot app
     2. Navigate 5 folders
     3. Sort by name/size/date
     4. Select multiple files
     5. Rename file
     6. Search folder
     7. Open P3 preview
     8. Toggle theme
     9. Change settings
     10. Exit app

2. **Generate Reports**
   - Parse logs → extract trace trees
   - Calculate average durations per event
   - Identify slowest operations
   - Save as `.ai/baselines/unilog-baseline.json`

3. **Set Thresholds**
   - Navigation: <500ms
   - Sort: <100ms
   - Click: <50ms
   - Search: <1000ms
   - Boot: <3000ms

### Validation

- [ ] Baseline report generated
- [ ] Thresholds documented
- [ ] AI agent can detect violations

---

## Phase 8: Documentation & Handoff (Day 8)

### Tasks

1. **Update Developer Docs**
   - Add UniLog section to AGENT-PROMPT.md
   - Add migration guide for new features
   - Add troubleshooting section

2. **Create Examples**
   - Add 5 real trace examples to docs
   - Show before/after for common logs
   - Document tag registry usage

3. **Training Session**
   - Demo AI commands to team
   - Show trace visualization
   - Explain regression detection

### Validation

- [ ] Docs updated
- [ ] Examples added
- [ ] Team trained (if applicable)

---

## Success Criteria

### Technical

- [ ] 100% of navigation flows use UniLog
- [ ] 100% of sort operations use UniLog
- [ ] 100% of errors use UniLog
- [ ] All logs parseable by `unilog-parser.ts`
- [ ] Trace trees build without errors
- [ ] AI commands execute successfully

### Performance

- [ ] Log parsing <1s for 10k lines
- [ ] Trace tree building <500ms
- [ ] No performance regression from logging overhead (<5ms per log call)

### Quality

- [ ] Zero log format errors in CI
- [ ] 80%+ AI fix accuracy on test cases
- [ ] Complete trace coverage (no missing spans)

---

## Rollback Plan

If UniLog causes issues:

1. **Immediate Rollback**
   - Comment out `ulog()` calls
   - Revert to old `console.log()` format
   - Disable CI log validation

2. **Partial Rollback**
   - Keep UniLog for [NAV] only
   - Disable other tags
   - Fix issues in isolation

3. **Debug Procedure**
   - Check parser errors
   - Check trace store initialization
   - Check context store updates
   - Verify tag registry loaded

---

## Timeline Summary

- **Day 1:** Core infrastructure ✅
- **Day 2:** Trace context system
- **Day 3:** Migrate navigation
- **Day 4:** Migrate sorting
- **Day 5:** Migrate clicks & errors
- **Day 6:** AI agent integration
- **Day 7:** Performance baseline
- **Day 8:** Documentation & handoff

**Total:** 8 days (solo AI agent development)

---

## Next Immediate Actions

1. **Validate Phase 1 Deliverables**

   ```bash
   # Test unilog.ts imports
   pnpm run dev
   # Check for import errors in console
   ```

2. **Start Phase 2: Trace Store**

   ```bash
   # Create trace store
   touch src/lib/stores/trace.store.ts
   # Create context store
   touch src/lib/stores/context.store.ts
   ```

3. **Test Integration**

   ```typescript
   // In App.svelte onMount
   import { ulog } from '@/lib/system/logging/unilog';
   ulog('APP', '🚀', {
   	level: 'I',
   	scope: 'app',
   	actor: 'App',
   	event: 'boot.complete',
   	msg: '✓',
   	data: {}
   });
   ```

4. **Verify Output**
   ```bash
   pnpm run dev
   # Check console for:
   # ULOG [APP] +3.2s 🚀 {t:"+3.2s",l:"I",s:"app",a:"App",e:"boot.complete",m:"✓",tr:{...},c:{...},d:{}}
   ```
