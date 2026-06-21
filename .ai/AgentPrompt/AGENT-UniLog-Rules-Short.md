# AI Agent UniLog Rules

## Format

```
ULOG [TAG] +Xs emoji {json}
```

**Required JSON:**

- `e` = event (action.result)
- `tr` = trace {sid, rid, span}
- `d` = data {totalMs?, outcome?}

**Example:**

```
ULOG [NAV] +2.3s ✓ {e:"nav.end",tr:{sid:"s1",rid:"r5",span:3},d:{totalMs:70,outcome:"ok",path:"T:\\A"}}
```

## When to Log

### END-only (Default)

One log at completion with duration + outcome.

```
ULOG [SRT] +5.1s ✓ {e:"sort.end",d:{totalMs:42,outcome:"ok",items:13}}
```

### START+END (Important ops)

Use for: async ops, user journeys, debugging hangs

```
ULOG [NAV] +2.1s 🖱️ {e:"nav.start",d:{path:"T:\\A"}}
ULOG [NAV] +2.3s ✓ {e:"nav.end",d:{path:"T:\\A",totalMs:70,outcome:"ok"}}
```

## Core Rules

1. **Duration:** `totalMs` (number, ms)
2. **Outcome:** `ok|cancel|skip|error|timeout`
3. **Thresholds:** UI ≥50ms, Nav ≥500ms
4. **Sampling:** 5% for fast ops
5. **Trace:** Always include `tr:{sid,rid,span}`

## Examples

**Navigation:**

```
ULOG [NAV] +2.1s 🖱️ {e:"nav.start",tr:{sid:"s1",rid:"r5",span:1},d:{path:"T:\\"}}
ULOG [NAV] +2.3s ✓ {e:"nav.end",tr:{sid:"s1",rid:"r5",span:5},d:{totalMs:63,outcome:"ok",path:"T:\\A"}}
```

**Sort (sampled):**

```typescript
if (totalMs >= 50 || Math.random() < 0.05) {
	ulog('SRT', '✓', { e: 'sort.end', d: { totalMs: 42, outcome: 'ok' } });
}
```

**Error:**

```
ULOG [ERR] +2.3s ❌ {e:"nav.failed",d:{outcome:"error",msg:"EACCES"}}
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
