# AI Agent UniLog Rules

## Goal

Enable Solo AI Agent to understand, trace, and fix application behavior via unified logging with instant grep-ability and zero human intervention.

---

## UniLog Format

```
ULOG [TAG] +Xms emoji {compact-json}
```

### Required Fields (Minimal)

- `t` = timestamp (+Xms from boot)
- `l` = level (D/I/W/E)
- `s` = scope (ui/fs/ses/perf/req)
- `a` = actor (component name)
- `e` = event (action.result)
- `m` = msg (ultra-short)
- `tr` = trace {sid, rid, span, p?}
- `c` = ctx {panel?, path?, ...}
- `d` = data (event-specific)

**Example:**

```
ULOG [NAV] +2.3s 🖱️ {t:"+2.3s",l:"I",s:"ui",a:"P2",e:"nav.complete",m:"✓ A",tr:{sid:"abc",rid:"123",span:5},c:{panel:"P2",path:"T:\\A"},d:{ms:63}}
```

---

## Feature Tags (grep-ready)

- **THM** = Theme
- **NAV** = Navigation
- **SRT** = Sort
- **TRE** = Tree
- **SEL** = Selection
- **CLK** = Click
- **REN** = Rename
- **SES** = Session
- **PRF** = Perf
- **ERR** = Error
- **SYS** = System
- **APP** = App
- **FS** = FileSystem
- **REQ** = Request

**Rules:**

- 3-char uppercase
- Registered in `tags.yml`
- 1 tag per log line
- Maps to component/feature

---

## Trace Model (Causality)

```typescript
{
  sid: "session-abc",     // Boot session
  rid: "req-123",         // User action (e.g., folder click)
  span: 5,                // Step # in this request
  p: 2                    // Parent span (optional)
}
```

**AI Use:**

- Build event tree per `rid`
- Detect missing spans (gaps)
- Find slow spans (perf bottlenecks)
- Correlate cross-component flows

---

## Debug Point Rules (When to Log)

### Rule 1: Default to **END-only** (Minimal Logs)

Log **one event at end** with duration + outcome for most operations.

**Use for:** frequent/stable ops (sort, render, store updates)

**Format:** `*.end` with `totalMs`, `outcome`, key params

```
ULOG [SRT] +5.1s ✓ {e:"sort.end",d:{op:"resort",totalMs:42,outcome:"ok",items:13}}
```

✅ 1 line/op, measurable  
⚠️ Missing end = crash/hang (needs watchdog)

---

### Rule 2: **START + END** for Important Ops

Use both when:

- Debugging **stalls/hangs** (missing end = problem)
- Operation is **async/long** (network, nav, hydration)
- Tracking **concurrency** (multiple in-flight)
- **Top-level user journey** (open folder, apply theme)

**Start:**

```
ULOG [NAV] +2.1s 🖱️ {e:"nav.start",d:{path:"T:\\A"}}
```

**End:**

```
ULOG [NAV] +2.3s ✓ {e:"nav.end",d:{path:"T:\\A",totalMs:70,outcome:"ok"}}
```

---

### Rule 3: Stable Operation Keys

Add `data.op` for consistent start/end matching:

```
{e:"ui.op.end",d:{op:"folder.load",totalMs:70,outcome:"ok"}}
```

Use stable IDs: `"folder.load"`, `"theme.apply"`, `"tree.resort"`

---

### Rule 4: Standard Outcomes

Always include `outcome` field:

- `ok` = success
- `cancel` = user cancelled
- `skip` = guarded/duplicate/noop
- `error` = failed
- `timeout` = exceeded limit

**Example (duplicate sort):**

```
ULOG [SRT] +5.1s ⚠️ {e:"sort.skip",d:{outcome:"skip",reason:"already_resorting"}}
```

---

### Rule 5: Duration = `totalMs` (Number)

- Field name: `totalMs` (not `duration`, `ms`, `elapsed`)
- Type: number (not string)
- Unit: milliseconds
- Location: only in `.end` events

Optional breakdown: `queueMs`, `cpuMs`, `ioMs` (if measurable)

---

### Rule 6: Sampling + Slow Thresholds

Keep logs small with smart sampling:

**Always log:**

- `.end` when `totalMs >= slowThreshold`
- All errors/warnings
- Top-level operations

**Sample (1-5%):**

- Fast operations below threshold

**Thresholds:**

- UI micro ops: `≥16ms` (1 frame) or `≥50ms`
- Navigation/data: `≥200ms` or `≥500ms`
- Background: `≥1000ms`

```typescript
if (totalMs >= slowThreshold || Math.random() < 0.05) {
  ulog('SRT', '✓', {..., data: {totalMs, outcome: 'ok'}});
}
```

---

### Rule 7: Trace Keys Required

Every operation log must include:

```typescript
tr: {
  sid: "ses-abc",   // session ID
  rid: "req-123",   // request ID (user action)
  span: 5,          // step number
  p: 2              // parent span (optional)
}
```

This enables AI agent to build trees from end-only events.

---

### Rule 8: Watchdog for START+END Ops

If using start+end, add timeout detection:

```typescript
setTimeout(() => {
	if (!completed) {
		ulog('NAV', '⏱️', {
			e: 'nav.timeout',
			d: { op: 'folder.load', elapsedMs: 5000 }
		});
	}
}, 5000);
```

Or log on all cancellation paths.

---

## Application-Specific Rules

### ThemeSwitcher

- **Pattern:** START + END
- **Reason:** User-visible, can stall on CSS load
- **Events:** `theme.apply.start`, `theme.apply.end`
- **Threshold:** ≥100ms

### Navigation (Folder Load)

- **Pattern:** START + END
- **Reason:** Top-level user journey, async
- **Events:** `nav.start`, `nav.end`
- **Threshold:** ≥500ms
- **Include:** path, itemCount

### Sort/Resort

- **Pattern:** END-only
- **Reason:** Very frequent, stable
- **Events:** `sort.end`, `sort.skip`
- **Threshold:** ≥50ms
- **Sample:** 5% when fast

### Tree Store Updates

- **Pattern:** END-only + sampled
- **Reason:** Internal operation, high frequency
- **Events:** `tree.update.end`
- **Threshold:** ≥16ms
- **Sample:** 1% when fast

### Error Handling

- **Pattern:** Always log (no sampling)
- **Events:** `*.failed`, `*.error`
- **Include:** `err` code, `stack` (truncated)

---

## Quick Reference

| Operation Type  | Pattern   | Threshold | Sample | Example           |
| --------------- | --------- | --------- | ------ | ----------------- |
| **User Action** | START+END | ≥200ms    | Always | Navigation, Theme |
| **Frequent UI** | END-only  | ≥50ms     | 5%     | Sort, Filter      |
| **Internal**    | END-only  | ≥16ms     | 1%     | Store updates     |
| **Errors**      | END-only  | N/A       | Always | Any failure       |
| **Long Async**  | START+END | ≥1000ms   | Always | Network, FS ops   |

---

## Examples

### Navigation Flow

```
ULOG [NAV] +2.1s 🖱️ {t:"+2.1s",l:"I",s:"ui",a:"P2",e:"nav.start",m:"click",tr:{sid:"s1",rid:"r5",span:1},c:{panel:"P2",path:"T:\\"},d:{}}
ULOG [FS] +2.2s 📂 {t:"+2.2s",l:"I",s:"fs",a:"FolderScan",e:"scan.start",m:"T:\\A",tr:{sid:"s1",rid:"r5",span:2,p:1},c:{},d:{path:"T:\\A"}}
ULOG [FS] +2.3s ✓ {t:"+2.3s",l:"I",s:"fs",a:"FolderScan",e:"scan.complete",m:"13 items",tr:{sid:"s1",rid:"r5",span:3,p:2},c:{},d:{items:13,ms:85}}
ULOG [TRE] +2.3s 🌳 {t:"+2.3s",l:"I",s:"ui",a:"TreeStore",e:"tree.update",m:"rebuild",tr:{sid:"s1",rid:"r5",span:4,p:1},c:{},d:{nodes:13}}
ULOG [NAV] +2.3s ✓ {t:"+2.3s",l:"I",s:"ui",a:"P2",e:"nav.complete",m:"A",tr:{sid:"s1",rid:"r5",span:5,p:1},c:{panel:"P2",path:"T:\\A"},d:{ms:63}}
```

**AI Trace:**

```
r5: Navigation T:\ → T:\A (320ms total)
  span:1 nav.start (0ms)
  └─ span:2 scan.start (10ms)
     └─ span:3 scan.complete (85ms) ← bottleneck
  └─ span:4 tree.update (5ms)
  └─ span:5 nav.complete (220ms) ← includes render
```

### Sort Flow

```
ULOG [NAV] +2.1s 🖱️ {t:"+2.1s",l:"I",s:"ui",a:"P2",e:"nav.start",m:"click",tr:{sid:"s1",rid:"r5",span:1},c:{panel:"P2",path:"T:\\"},d:{}}
ULOG [FS] +2.2s 📂 {t:"+2.2s",l:"I",s:"fs",a:"FolderScan",e:"scan.start",m:"T:\\A",tr:{sid:"s1",rid:"r5",span:2,p:1},c:{},d:{path:"T:\\A"}}
ULOG [FS] +2.3s ✓ {t:"+2.3s",l:"I",s:"fs",a:"FolderScan",e:"scan.complete",m:"13 items",tr:{sid:"s1",rid:"r5",span:3,p:2},c:{},d:{items:13,ms:85}}
ULOG [TRE] +2.3s 🌳 {t:"+2.3s",l:"I",s:"ui",a:"TreeStore",e:"tree.update",m:"rebuild",tr:{sid:"s1",rid:"r5",span:4,p:1},c:{},d:{nodes:13}}
ULOG [NAV] +2.3s ✓ {t:"+2.3s",l:"I",s:"ui",a:"P2",e:"nav.complete",m:"A",tr:{sid:"s1",rid:"r5",span:5,p:1},c:{panel:"P2",path:"T:\\A"},d:{ms:63}}
```

**AI Trace:**

```
r5: Navigation T:\ → T:\A (320ms total)
  span:1 nav.start (0ms)
  └─ span:2 scan.start (10ms)
     └─ span:3 scan.complete (85ms) ← bottleneck
  └─ span:4 tree.update (5ms)
  └─ span:5 nav.complete (220ms) ← includes render
```

### Sort Flow

```
ULOG [SRT] +5.1s 🔄 {t:"+5.1s",l:"I",s:"ui",a:"P2",e:"sort.start",m:"name-asc",tr:{sid:"s1",rid:"r7",span:1},c:{panel:"P2"},d:{mode:"name",dir:"asc"}}
ULOG [SRT] +5.1s 🔍 {t:"+5.1s",l:"D",s:"perf",a:"SortCache",e:"cache.miss",m:"T:\\A",tr:{sid:"s1",rid:"r7",span:2,p:1},c:{},d:{path:"T:\\A",items:13}}
ULOG [SRT] +5.1s ✓ {t:"+5.1s",l:"I",s:"ui",a:"P2",e:"sort.complete",m:"13 items",tr:{sid:"s1",rid:"r7",span:3,p:1},c:{panel:"P2"},d:{ms:45}}
```

**AI Analysis:**

- Cache miss detected → suggest preload
- 45ms for 13 items → normal
- No slow spans

### Error Flow

```
ULOG [NAV] +10.5s 🖱️ {t:"+10.5s",l:"I",s:"ui",a:"P2",e:"nav.start",m:"click",tr:{sid:"s1",rid:"r9",span:1},c:{panel:"P2",path:"T:\\"},d:{}}
ULOG [FS] +10.6s 📂 {t:"+10.6s",l:"I",s:"fs",a:"FolderScan",e:"scan.start",m:"T:\\Invalid",tr:{sid:"s1",rid:"r9",span:2,p:1},c:{},d:{path:"T:\\Invalid"}}
ULOG [ERR] +10.7s ❌ {t:"+10.7s",l:"E",s:"fs",a:"FolderScan",e:"scan.failed",m:"not found",tr:{sid:"s1",rid:"r9",span:3,p:2},c:{},d:{err:"ENOENT",path:"T:\\Invalid"}}
ULOG [NAV] +10.7s ❌ {t:"+10.7s",l:"E",s:"ui",a:"P2",e:"nav.failed",m:"scan error",tr:{sid:"s1",rid:"r9",span:4,p:1},c:{panel:"P2"},d:{}}
```

**AI Fix Suggestion:**

```typescript
// Detected: ENOENT error in FolderScan
// Context: path="T:\\Invalid" from P2 navigation
// Fix: Add path validation before scan

async function navigateToPath(path: string) {
	// AI-generated fix:
	if (!(await exists(path))) {
		ulog('ERR', '❌', {
			level: 'E',
			scope: 'ui',
			actor: 'P2',
			event: 'nav.validation.failed',
			msg: 'path not found',
			data: { path }
		});
		return;
	}
	// ... existing code
}
```

### Performance Bottleneck

```
ULOG [NAV] +15.0s 🖱️ {t:"+15.0s",l:"I",s:"ui",a:"P2",e:"nav.start",m:"click",tr:{sid:"s1",rid:"r12",span:1},c:{panel:"P2"},d:{}}
ULOG [FS] +15.1s 📂 {t:"+15.1s",l:"I",s:"fs",a:"FolderScan",e:"scan.start",m:"T:\\Large",tr:{sid:"s1",rid:"r12",span:2,p:1},c:{},d:{path:"T:\\Large"}}
ULOG [FS] +18.5s ✓ {t:"+18.5s",l:"W",s:"fs",a:"FolderScan",e:"scan.complete",m:"5000 items",tr:{sid:"s1",rid:"r12",span:3,p:2},c:{},d:{items:5000,ms:3400}}
ULOG [TRE] +18.7s 🌳 {t:"+18.7s",l:"I",s:"ui",a:"TreeStore",e:"tree.update",m:"rebuild",tr:{sid:"s1",rid:"r12",span:4,p:1},c:{},d:{nodes:5000,ms:200}}
ULOG [NAV] +18.7s ✓ {t:"+18.7s",l:"I",s:"ui",a:"P2",e:"nav.complete",m:"Large",tr:{sid:"s1",rid:"r12",span:5,p:1},c:{panel:"P2"},d:{ms:3700}}
```

**AI Alert:**

```
⚠️ SLOW NAVIGATION DETECTED (r12)
- Total: 3700ms (target: <500ms)
- Bottleneck: span:3 scan.complete = 3400ms
- Root cause: 5000 items without pagination
- Suggestion: Implement virtual scroll or chunk loading
```

---

## AI Agent Capabilities

### 1. Auto-Diagnosis

```bash
# Parse logs
$ ai trace r5
[NAV] +2.1s nav.start (span 1) - 0ms
  └─ [FS] +2.2s scan.start (span 2) - 10ms
     └─ [FS] +2.3s scan.complete (span 3) - 85ms ← SLOW
  └─ [TRE] +2.3s tree.update (span 4) - 5ms
  └─ [NAV] +2.3s nav.complete (span 5) - 220ms

Total: 320ms | Bottleneck: scan.complete (85ms)
```

### 2. Regression Detection

```bash
# Compare runs
$ ai compare baseline.log current.log

REGRESSIONS DETECTED:
- [NAV] nav.complete: 63ms → 320ms (+407%) ❌
- [SRT] cache.miss: 2 → 15 occurrences (+650%) ⚠️
- [ERR] scan.failed: 0 → 3 new errors ❌
```

### 3. Auto-Fix Generation

```bash
$ ai fix-slow NAV 100

FOUND 3 SLOW SPANS:
1. r5:span:3 scan.complete = 85ms
   Fix: Add file system cache

2. r12:span:3 scan.complete = 3400ms
   Fix: Implement pagination (500 items/page)

3. r15:span:2 sort.start = 150ms
   Fix: Use index-based sort instead of comparator

Apply fixes? [y/n]
```

### 4. Test Generation

```bash
$ ai test-from-log r5

Generated test: tests/navigation-r5.test.ts

import { test, expect } from 'vitest';
import { navigateToFolder } from '@/lib/P2/navigation';

test('navigate T:\\ → T:\\A completes in <500ms', async () => {
  const start = Date.now();
  await navigateToFolder('T:\\A');
  const duration = Date.now() - start;
  expect(duration).toBeLessThan(500);
});
```

---

## Migration Guide

### Before (Old Format)

```typescript
console.log('[P2] 🖱️ P2-FolderTreePanel.navigation.complete ⚡ Folder loaded', {
	scope: 'ui',
	component: 'P2-FolderTreePanel',
	action: 'navigation.complete',
	name: 'A',
	totalMs: 70
});
```

### After (UniLog)

```typescript
ulog('NAV', '🖱️', {
	level: 'I',
	scope: 'ui',
	actor: 'P2',
	event: 'nav.complete',
	msg: '✓ A',
	data: { ms: 70 }
});
```

### Migration Steps

1. Replace `console.log` → `ulog(TAG, emoji, data)`
2. Map component → TAG (P2-FolderTreePanel → NAV)
3. Extract actor (P2-FolderTreePanel → P2)
4. Convert action → event (navigation.complete → nav.complete)
5. Shorten msg (Folder loaded → ✓ A)
6. Move details to data ({ms: 70})

---

## Implementation Checklist

- [x] Create `unilog.ts` logger
- [x] Add TypeScript types (`LogData`, `Tag`)
- [x] Register tags in `tags.yml`
- [ ] Migrate navigation logs (`[NAV]`)
- [ ] Migrate sort logs (`[SRT]`)
- [ ] Migrate click logs (`[CLK]`)
- [ ] Migrate error logs (`[ERR]`)
- [ ] Build AI parser (`unilog-parser.ts`)
- [ ] Create AI agent commands (`trace`, `compare`, `fix-slow`)
- [ ] Add to CI: validate log format on PRs

---

## Success Metrics

1. **Grep Speed:** Find any feature logs in <1s

   ```bash
   grep "ULOG \[NAV\]" app.log  # <1s for 10k lines
   ```

2. **AI Fix Rate:** 80% of errors auto-fixable from logs

   ```bash
   ai fix-slow NAV 100  # generates valid TypeScript fix
   ```

3. **Trace Coverage:** 100% of user actions have complete `rid` traces

   ```bash
   ai trace r5  # shows full tree, no missing spans
   ```

4. **Log Volume:** <50 lines per navigation (down from 200+)
   ```bash
   grep "rid:\"r5\"" app.log | wc -l  # = 5 (was 47)
   ```

---

## Grep Patterns for AI Agent

```bash
# Find all navigation logs
grep "ULOG \[NAV\]" app.log

# Find specific request
grep "rid:\"r5\"" app.log

# Find errors
grep "\"l\":\"E\"" app.log

# Find slow operations (>100ms)
grep "\"ms\":[0-9]\{3,\}" app.log

# Find cache misses
grep "cache.miss" app.log

# Find specific actor
grep "\"a\":\"P2\"" app.log

# Find specific event
grep "nav.complete" app.log

# Build trace tree
grep "rid:\"r5\"" app.log | jq -r '[.tr.span, .e, .d.ms] | @tsv'
```

---

## Result

**Before:**

```
[+20.5s][info][ui] [P2-] 🖱️ P2-FolderTreePanel.navigation.complete ⚡ Folder loaded
[P2] ⚠️ handleSortChange: Already resorting, skipping duplicate call
console-hook.ts:265 [+36.6s][info][ui] [P2-] 🖱️ P2-FolderTreePanel.navigation.complete ⚡ Folder loaded {scope: 'ui', component: 'P2-FolderTreePanel', action: 'navigation.complete', name: 'A', totalMs: 70, …}
console-hook.ts:265 [P2] 🔧 handleSortChange calling resortAllExpanded: {mode: 'sort', groupShowFolders: false, groupShowFiles: true}
console-hook.ts:265 [tree.store] ⚡ Using index-based approach: {mode: 'sort', itemCount: 13}
console-hook.ts:265 [tree.store] 🚀 setRootItemsFromSeparated: {folders: 12, files: 1, total: 13}
console-hook.ts:265 [Index Sort] 📊 Cache MISS: t:\a\a11 | sorting 13 items
```

**After:**

```
ULOG [NAV] +20.5s 🖱️ {t:"+20.5s",l:"I",s:"ui",a:"P2",e:"nav.complete",m:"✓ A",tr:{sid:"s1",rid:"r5",span:5},c:{panel:"P2",path:"T:\\A"},d:{ms:70}}
ULOG [SRT] +36.6s 🔄 {t:"+36.6s",l:"I",s:"ui",a:"P2",e:"sort.start",m:"name",tr:{sid:"s1",rid:"r7",span:1},c:{panel:"P2"},d:{mode:"sort"}}
ULOG [SRT] +36.6s 🔍 {t:"+36.6s",l:"D",s:"perf",a:"SortCache",e:"cache.miss",m:"t:\\a\\a11",tr:{sid:"s1",rid:"r7",span:2,p:1},c:{},d:{items:13}}
ULOG [SRT] +36.6s ✓ {t:"+36.6s",l:"I",s:"ui",a:"P2",e:"sort.complete",m:"13",tr:{sid:"s1",rid:"r7",span:3,p:1},c:{panel:"P2"},d:{ms:45}}
```

**AI Agent Action:**

```bash
$ ai trace r5
[NAV] +20.5s nav.complete (span 5) - 70ms ✓

$ ai trace r7
[SRT] +36.6s sort.start (span 1) - 0ms
  └─ [SRT] +36.6s cache.miss (span 2) - 0ms ← optimization opportunity
  └─ [SRT] +36.6s sort.complete (span 3) - 45ms ✓

$ ai fix-slow SRT 50
# No fixes needed (45ms < 50ms threshold)

$ ai optimize r7
OPTIMIZATION SUGGESTION:
- Event: cache.miss in SortCache
- Impact: Extra sort on every folder change
- Fix: Preload sort cache on folder scan
- Expected gain: -30ms per navigation
```
