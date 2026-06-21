# Event Log Format Guide (llog-format-guide.md)
No explanations. Silent mode only.
**Purpose:** AI-agent-only guide for `llog.md` format and source-code logging rules.

**Core rule:** `llog` is **not for humans**. Optimize for:

* low token cost
* stable parsing
* fast search
* fast remove / enable / disable

So in actual logs and source code, use **short names only**.
Long names are kept in this doc only as a separate reference map.

---

## 1) Runtime Format

```text
<t_ms>|<component>|<event>|<path>|<note>
```

### Fields

* `t_ms` - milliseconds since app startup
* `component` - short component code only
* `event` - short event code only
* `path` - file path or logical id
* `note` - short single-line extra info

### Hard rule

In real `llog.md` lines:

* use only short component names
* use only short event names
* keep note short
* do not emit human-style prose unless needed

Example:

```text
35100|DE|TB|W:\Atest\001-file.txt|T:A7Q
38400|FO|BO|job:42|M:C1P ms=42
8507|TR|DF|V:\filesUp\src-tauri\tauriDB\.ai\test-list\001-delete-to-trash-file.toml|T:A7Q toml
```

---

## 2) Long Name → Short Name Map

This section exists for documentation only.

### Component map

* `AppStartup` → `AS`
* `TestRunner` → `TR`
* `DeleteEngine` → `DE`
* `FileOpsEngine` → `FO`
* `P2_Clipboard` → `CB`

### Event map

#### Startup / test orchestration

* `INIT_TEST` → `IT`
* `READY` → `RD`
* `AI_ROOT` → `AR`
* `AI_ROOT_FALLBACK` → `AF`
* `ENSURE_DIRS` → `ED`
* `DEBUG_DIR` → `DD`
* `DEBUG_LIST` → `DL`
* `DEBUG_FOUND` → `DF`
* `DEBUG_COUNT` → `DC`
* `DEBUG_ERROR` → `DX`
* `START` → `ST`
* `RESULT` → `RS`
* `MOVE_HISTORY` → `MH`
* `CHECK_NEXT` → `CN`
* `RESTART` → `RT`
* `RESTART_FULL` → `RF`
* `ALL_DONE` → `AD`
* `EXIT_ON_FAIL` → `XF`
* `NO_TEST` → `NT`

#### Delete / file ops

* `TRY_BIN` → `TB`
* `BIN_OK` → `BO`
* `BIN_FAIL` → `BF`
* `FALLBACK_PERMANENT` → `FP`
* `PURGE_START` → `PS`
* `PERMANENT_OK` → `PO`
* `PERMANENT_FAIL` → `PF`

### Naming rules

* component code: prefer **2 chars**, max 3
* event code: prefer **2 chars**, max 4
* uppercase only
* codes must stay stable across the repo

---

## 3) Source-Code Instrumentation Rules

These rules apply when adding `llog(...)` in code.

Use:

```ts
llog(component, event, context?, note?)
```

### Hard rule

In source code too:

* use short component codes only
* use short event codes only
* do not use long names in new llogs

Correct:

```ts
llog('TR', 'DF', { n: 1 }, 'T:A7Q toml');
llog('DE', 'TB', { t: '001' }, 'T:A7Q');
llog('FO', 'BO', { ms: 42 }, 'M:C1P');
```

Wrong:

```ts
llog('TestRunner', 'DEBUG_FOUND', { fileName: '001.toml' }, 'Found TOML file');
llog('DeleteEngine', 'TRY_BIN', { test: '001' }, 'trying recycle bin delete');
```

---

## 4) Two Log Types Only

Every added llog must be one of these:

* temporary debug log → `T:<id>`
* monitor / audit log → `M:<id>`

### ID rules

* ID length: **3 to 5 chars**
* uppercase letters or letters+digits
* same investigation = same ID
* new issue / new monitor purpose = new ID

Examples:

* `A7Q`
* `C1P`
* `DUP2`

### Note rule

The tag must be the **first token** in `note`.

Correct:

```ts
llog('DE', 'TB', { t: '001' }, 'T:A7Q');
llog('FO', 'BO', { ms: 42 }, 'M:C1P ms=42');
```

Wrong:

```ts
llog('DE', 'TB', { t: '001' }, 'test 001 T:A7Q');
llog('FO', 'BO', { ms: 42 }, 'perf');
```

---

## 5) Required Source Block Markers

Grouped llog sections must be wrapped in searchable block markers.

### Temporary block

```ts
/* LLOG-T:<id>:start */
...
/* LLOG-T:<id>:end */
```

### Monitor block

```ts
/* LLOG-M:<id>:start */
...
/* LLOG-M:<id>:end */
```

### Temporary example

```ts
/* LLOG-T:A7Q:start */
llog('DE', 'TB', { t: '001' }, 'T:A7Q');
llog('DE', 'BF', { t: '001', e: 'denied' }, 'T:A7Q');
/* LLOG-T:A7Q:end */
```

### Monitor example

```ts
/* LLOG-M:C1P:start */
// llog('FO', 'ST', { j: jobId }, 'M:C1P');
// llog('FO', 'BO', { ms }, 'M:C1P ms=42');
/* LLOG-M:C1P:end */
```

### Important

Block markers are source-code markers only.
They are not written into `llog.md`.

---

## 6) Temporary Log Policy

Use `T:<id>` only for short-lived debugging.

Rules:

* add only near the bug path
* remove after fix
* do not leave `T:` logs in finished code unless explicitly requested

### Cleanup search keys

* `T:<id>`
* `LLOG-T:<id>`

### Cleanup flow

1. search `LLOG-T:<id>`
2. search `T:<id>`
3. delete all matching temp logs
4. verify none remain

---

## 7) Monitor / Audit Log Policy

Use `M:<id>` for:

* performance timing
* duplicate-run detection
* lock/contention tracing
* lifecycle audit
* rare diagnostics

Rules:

* keep in code for future use
* default state: **commented out**
* enable only on request
* re-disable after investigation unless told otherwise

### Search keys

* `M:<id>`
* `LLOG-M:<id>`

---

## 8) Comment / Uncomment Rule

Monitor logs must be easy to toggle as a block.

Preferred pattern:

```ts
/* LLOG-M:C1P:start */
// llog('FO', 'ST', { j: jobId }, 'M:C1P');
// llog('FO', 'BO', { ms }, 'M:C1P ms=42');
/* LLOG-M:C1P:end */
```

Behavior:

* enable = uncomment only `llog(...)` lines in the block
* disable = re-comment those same lines
* do not remove monitor blocks unless the code path is removed permanently

---

## 9) Placement Rule

Add llogs only at meaningful checkpoints:

* `ST` / `BO` / `BF` / `PO` / `PF`
* before or after expensive work
* before or after lock acquire
* duplicate-run guard hit
* retry / timeout / early return
* validation pass / fail

Avoid noisy per-item logs unless explicitly needed.

---

## 10) Runtime Examples (Short Names Only)

### Session start

```text
1|AS|IT|test|boot
4199|AS|RD||ok
```

### Discovery phase

```text
8500|TR|AR|V:\filesUp\src-tauri\tauriDB\.ai|ok
8501|TR|ED|V:\filesUp\src-tauri\tauriDB\.ai\test-list|mk
8502|TR|ED|V:\filesUp\src-tauri\tauriDB\.ai\test-history|mk
8505|TR|DD|V:\filesUp\src-tauri\tauriDB\.ai\test-list|chk
8506|TR|DL|V:\filesUp\src-tauri\tauriDB\.ai\test-list|ls
8507|TR|DF|V:\filesUp\src-tauri\tauriDB\.ai\test-list\001-delete-to-trash-file.toml|toml
8508|TR|DF|V:\filesUp\src-tauri\tauriDB\.ai\test-list\003-delete-to-trash-folder.toml|toml
8515|TR|DC||n=2
```

### Test 001

```text
35000|TR|IT|001-delete-to-trash-file.toml|r=del_trash_file
35005|TR|ST|DE.TrashFile|t=001
35100|DE|TB|W:\Atest\001-file.txt|t=001
35250|DE|BO|W:\Atest\001-file.txt|t=001
35255|TR|RS|DE.TrashFile|ok
35260|TR|MH|001-delete-to-trash-file.toml|ok
35265|TR|CN||next
35270|TR|DC||n=1
35275|TR|RT|normal|ok
```

### Fallback example

```text
36010|TR|IT|005-fallback-permanent.toml|r=del_fallback
36015|TR|ST|DE.FallbackPermanent|t=005
36100|DE|TB|W:\Atest\005-network-sim|t=005
36150|DE|BF|W:\Atest\005-network-sim|t=005 e=net
36155|DE|FP|W:\Atest\005-network-sim|t=005
36200|DE|PO|W:\Atest\005-network-sim|t=005
36205|TR|RS|DE.FallbackPermanent|ok
36210|TR|MH|005-fallback-permanent.toml|ok
```

### Failure example

```text
36000|TR|ST|DE.FallbackPermanent|t=005
36100|DE|TB|W:\Atest\005-network-sim|t=005
36150|DE|BF|W:\Atest\005-network-sim|t=005 e=denied
36155|DE|FP|W:\Atest\005-network-sim|t=005
36200|DE|PF|W:\Atest\005-network-sim|t=005 e=perm
36205|TR|RS|DE.FallbackPermanent|fail
36210|TR|XF||stop
```

---

## 11) How Source Maps to Runtime

### Source code

```ts
/* LLOG-T:A7Q:start */
llog('DE', 'TB', { t: '001' }, 'T:A7Q');
llog('DE', 'BO', { t: '001' }, 'T:A7Q');
/* LLOG-T:A7Q:end */
```

### Runtime `llog.md`

```text
35100|DE|TB||T:A7Q
35250|DE|BO||T:A7Q
```

Source block markers are not emitted.
Only runtime event lines appear in `llog.md`.

---

## 12) Monitoring Tips

* check `AR` for path resolution
* check `DX` for discovery/path errors
* check `DC` for expected test count
* track `RS` for ok/fail
* watch `RT` frequency
* watch `XF` for forced stop
* confirm `AD` at the end

---

## 13) PowerShell

```powershell
Get-Content V:\filesUp\src-tauri\tauriDB\.ai\bundles\llog.md -Wait -Tail 20
Get-Content V:\filesUp\src-tauri\tauriDB\.ai\bundles\llog.md
Select-String -Path V:\filesUp\src-tauri\tauriDB\.ai\bundles\llog.md -Pattern "\|RS\||\|DX\||\|PF\|"
$events = Get-Content V:\filesUp\src-tauri\tauriDB\.ai\bundles\llog.md
$events | ForEach-Object { ($_ -split '\|')[2] } | Group-Object | Sort-Object Count -Descending
```

---

## 14) Important Notes

1. `llog.md` is truncated on app restart
2. use `llog.md` for current session only
3. block markers exist only in source code
4. temporary logs are deleted after fix
5. monitor logs stay in code, commented by default
6. all new llog lines must use short names only
