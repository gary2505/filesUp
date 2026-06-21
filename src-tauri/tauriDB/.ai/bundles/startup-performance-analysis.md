# Startup Performance Analysis

## Current Performance (1448ms total)

### Performance Breakdown

1. **background-drive-discovery: 502ms (34.7%)** ⚠️ SLOW
   - Location: `src/lib/app/startupOrchestrator.ts:137`
   - Backend: `src-tauri/src/commands/mypc.rs:147` (`get_drives`)
   - What it does: Enumerates all system drives (5 drives in this case)
   
2. **[Overhead/Gaps]: 887ms (61.3%)** ⚠️ HIGH
   - This is the time NOT accounted for by any tracked phase
   - Calculated as: `totalTime - sum(all phase durations)`
   - Represents untracked work, event loop delays, or gaps between phases

3. **pinned-validation-delegated: +158ms** ℹ️ INFO
   - Location: `src/lib/app/startupOrchestrator.ts:131`
   - What it does: Marks when pinned folder validation is delegated to components
   - This is NOT a duration - it's just a timestamp marker
   - Actual validation happens later in PinnedFoldersSection component

4. **background-cache-load: +4136ms** ⚠️ VERY SLOW (happens AFTER app-ready)
   - Location: `src/lib/app/App.svelte:318`
   - Backend: `src/lib/folderTree/properties/folder-stats-cache.ts:130`
   - What it does: Loads folder statistics cache from disk (JSON file)
   - This happens 4.1 seconds after app init, but it's non-blocking
   - Note: The +4136ms means 4.1 seconds AFTER app initialization

---

## Issue Analysis

### 1. Drive Discovery (502ms for 5 drives)

**Root Cause:**
- Windows drive enumeration iterates A-Z (26 letters) checking `PathBuf::from(&path).exists()`
- Each non-existent drive (like A:, B:, E:, F:, etc.) causes a filesystem query
- On Windows, checking non-existent drives can be slow (especially network drives)

**Current Implementation:**
```rust
// src-tauri/src/commands/mypc.rs:40-48
for letter in b'A'..=b'Z' {
    let path = format!("{}:\\", letter as char);
    if PathBuf::from(&path).exists() {  // ⚠️ BLOCKING CALL
        let label = get_windows_drive_label(&path);
        drives.push(LegacyDriveInfo { label, path });
    }
}
```

**Problems:**
- Checks ALL 26 drive letters (A-Z)
- Each `.exists()` call is synchronous
- Network drives or disconnected drives cause timeout delays
- No caching mechanism

---

### 2. Overhead/Gaps (887ms = 61.3%)

**Root Cause:**
This is time between tracked phases. Possible causes:

1. **Module Loading**
   - JavaScript module imports during initialization
   - Svelte component hydration
   - Dynamic imports

2. **Event Loop Congestion**
   - Too many microtasks queued
   - Promise resolution delays
   - Synchronous work blocking async tasks

3. **Untracked Initialization**
   - Settings initialization (2.7ms tracked, but more may be untracked)
   - i18n initialization (4.5ms tracked)
   - Store subscriptions and reactive updates
   - DOM rendering and mounting

4. **Tauri IPC Overhead**
   - Message serialization/deserialization
   - IPC channel communication delays
   - Multiple small invoke() calls instead of batched calls

**Where to Look:**
- Check `App.svelte` onMount timing
- Audit untracked initialization between markers
- Check if there are blocking synchronous operations

---

### 3. Pinned Validation Delegated (+158ms)

**What it is:**
- This is a **marker**, not a duration
- It marks the point where validation is delegated to PinnedFoldersSection
- The actual work happens later when the component mounts
- No performance issue here - just a timestamp

---

### 4. Background Cache Load (4136ms)

**Root Cause:**
- Loads folder statistics cache JSON file from disk
- File path: `%APPDATA%/com.example.filesup/folder-stats-cache-v2.json` (or similar)
- Operations:
  1. Get file path (~async)
  2. Read text file (`read_text_file` Tauri command)
  3. Parse JSON (synchronous)
  4. Hydrate cache into memory

**Current Implementation:**
```typescript
// src/lib/folderTree/properties/folder-stats-cache.ts:145-150
const content: string = await safeInvoke<string>(
    'read_text_file',
    { path: filePath },
    () => '',
    new CancelToken()
);
// ... then JSON.parse(content)
```

**Problems:**
- Happens at +4136ms (4.1 seconds after app start)
- Large JSON file may take time to read and parse
- Synchronous JSON.parse() blocks event loop if file is large
- No streaming or chunked parsing
- No compression

**Note:** This is non-blocking background work, so it doesn't delay "app-ready" marker, but it does delay when cached folder stats are available.

---

## Optimization Recommendations

### 🔥 HIGH PRIORITY

#### 1. Optimize Drive Discovery (Target: <100ms)

**Option A: Parallel Drive Checks (Quick Win)**
```rust
// Use tokio::task::spawn for parallel checks
use tokio::task::JoinSet;

let mut set = JoinSet::new();
for letter in b'A'..=b'Z' {
    let path = format!("{}:\\", letter as char);
    set.spawn(async move {
        if tokio::fs::try_exists(&path).await.unwrap_or(false) {
            Some((letter as char, path))
        } else {
            None
        }
    });
}

let mut drives = Vec::new();
while let Some(result) = set.join_next().await {
    if let Ok(Some((letter, path))) = result {
        let label = get_windows_drive_label(&path);
        drives.push(LegacyDriveInfo { label, path });
    }
}
```

**Option B: Windows API (Better Solution)**
```rust
#[cfg(target_os = "windows")]
use windows::Win32::Storage::FileSystem::{GetLogicalDrives, GetVolumeInformationW};

// GetLogicalDrives() returns a bitmask in ~1ms
let bitmask = unsafe { GetLogicalDrives() };
for i in 0..26 {
    if (bitmask & (1 << i)) != 0 {
        let letter = (b'A' + i) as char;
        // Only query drives that actually exist
        drives.push(...);
    }
}
```

**Expected Improvement:** 502ms → 50-100ms (5-10x faster)

---

#### 2. Reduce Overhead/Gaps (Target: <200ms)

**A. Batch Tauri Invoke Calls**
Instead of multiple small `invoke()` calls, create batch commands:
```typescript
// Before: Multiple calls
const settings = await invoke('get_settings');
const drives = await invoke('get_drives');
const cache = await invoke('read_cache');

// After: Single batch call
const { settings, drives, cache } = await invoke('startup_batch', {
    include: ['settings', 'drives', 'cache']
});
```

**B. Preload Critical Modules**
```typescript
// In app.html or early in App.svelte
import { preloadModules } from './preload';
preloadModules([
    '$lib/stores/settings',
    '$lib/stores/mypc',
    '$lib/folderTree/thumbnail/use-thumbnail'
]);
```

**C. Defer Non-Critical Initialization**
Move heavy work to `requestIdleCallback`:
```typescript
// After app-ready
requestIdleCallback(() => {
    // Load non-critical features
    initializeSearchIndex();
    loadHistoryData();
});
```

**Expected Improvement:** 887ms → 200-300ms overhead

---

#### 3. Optimize Cache Loading (Target: <500ms)

**A. Use Streaming JSON Parser**
```typescript
import { parseJsonStream } from './json-stream';

const stream = await invoke('read_file_stream', { path });
const data = await parseJsonStream(stream);
```

**B. Compress Cache File**
```rust
// Save as .json.gz
use flate2::{write::GzEncoder, Compression};

// Frontend
const compressed = await invoke('read_compressed_cache');
const data = await decompress(compressed);
```

**C. Lazy Load Cache (Best Option)**
Don't load entire cache at startup - load on-demand:
```typescript
// Only load cache entries for visible folders
async function getCacheEntry(path: string) {
    if (!cache.has(path)) {
        await loadCacheChunk(path);
    }
    return cache.get(path);
}
```

**Expected Improvement:** 4136ms → 500ms (or make it truly lazy)

---

### 🟡 MEDIUM PRIORITY

#### 4. Add More Performance Tracking
Fill in the gaps to understand the overhead:
```typescript
perfMonitor.start('module-imports');
// ... imports
perfMonitor.end('module-imports');

perfMonitor.start('component-hydration');
// ... Svelte mount
perfMonitor.end('component-hydration');

perfMonitor.start('store-initialization');
// ... store setup
perfMonitor.end('store-initialization');
```

---

### 🟢 LOW PRIORITY

#### 5. Cache Drive List
```typescript
// Cache drives for 30 seconds to avoid repeated queries
let cachedDrives: DriveInfo[] | null = null;
let cacheTime = 0;

async function getDrives() {
    const now = Date.now();
    if (cachedDrives && (now - cacheTime) < 30000) {
        return cachedDrives;
    }
    
    cachedDrives = await invoke('get_drives');
    cacheTime = now;
    return cachedDrives;
}
```

---

## Expected Total Improvement

| Phase | Current | Optimized | Savings |
|-------|---------|-----------|---------|
| Drive Discovery | 502ms | 50ms | 452ms |
| Overhead/Gaps | 887ms | 250ms | 637ms |
| Cache Load | 4136ms (bg) | 500ms (bg) | 3636ms (bg) |
| **Total Startup** | **1448ms** | **~500ms** | **~950ms (66% faster)** |

---

## Implementation Priority

1. **Week 1:** Optimize drive discovery (Windows API or parallel checks)
2. **Week 2:** Add performance tracking for overhead gaps
3. **Week 3:** Implement lazy cache loading
4. **Week 4:** Batch Tauri calls and optimize module loading

This would bring startup time from 1.4s → ~500ms, making the app feel instant.
