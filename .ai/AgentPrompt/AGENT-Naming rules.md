Got it — now the agent needs a **repeatable pattern** for (a) naming, (b) where files live, and (c) how to **repair references after renames**. Below is an upgraded rule set that matches what you’ve already done.

---

## Agent Rule vNext — Naming + Reference Repair

### 1) Naming system (strict)

**Folders**

- lowercase only
- examples: `statusbar/`, `folderbrowser/`, `taskflow/` (not `taskFlow/`)

**Files**

- kebab-case only
- one dot before extension
- examples:
  - `file-sort-by-name.ts`
  - `validate-folder-name.ts`
  - `theme-switcher.svelte`

**No camel-ish filenames** (prevents AI from creating “parallel” modules).

The clean “AI-safe” convention
Your kebab rule is for filenames/paths, not for type names.

Files: kebab-case
task-flow-contract.ts

Types / Interfaces: PascalCase
export type TaskFlowContract = …

Functions / variables: camelCase
export function runFlowWithContracts() { … }

Constants: UPPER_SNAKE_CASE
export const DEFAULT_TIMEOUT_MS = 5000

---

## 2) Authority placement (so the agent doesn’t invent new roots)

When creating or moving code:

- `src/features/<feature>/…` → user-facing domain logic + feature store (`store.ts`)
- `src/ui/…` → Svelte UI only
- `src/shared/<domain>/…` → primitives reused by 2+ places, no app knowledge
- `src/platform/tauri/…` → tauri boundary only (invoke, ready, platform adapters)
- `src/system/<service>/…` → long-lived services / side-effects

**Special rule for validate**

- folder naming rules → `shared/validate/naming/*`
- pinned rules → `shared/validate/pinning/*`
- forbid “misc validate files” directly under `shared/validate/`

You already implemented this — keep it as a hard constraint.

---

## 3) “Fix references on error” protocol (must-follow)

When you hit `Cannot find module`, `Failed to resolve import`, etc., the agent must do **exactly this**:

### Step A — Try the rename map first (authoritative)

Apply known migrations before guessing.

Your current canonical map:

- `folder-name-validation.ts` → `validate/naming/validate-folder-name.ts`
- `name-policy.ts` → `validate/naming/policy.ts`
- `pinned-validation.ts` → `validate/pinning/validate-pinned.ts`

### Step B — Apply kebab normalization

If the import path includes CamelCase/camelCase filenames, convert:

- `SomethingLikeThis` → `something-like-this`
- `somethingLikeThis` → `something-like-this`

### Step C — Prefer folder barrels (`index.ts`)

If the target folder has an `index.ts`, import from the folder, not the file.

✅ prefer:

- `@/shared/validate`
- `@/shared/validate/naming`
- `@/shared/path`

❌ avoid deep imports unless no barrel exists:

- `@/shared/validate/naming/validate-folder-name`

### Step D — If you moved/created a module, update exports

Whenever you add/move a module under a folder that has an `index.ts`, the agent must:

- export it from that folder `index.ts`
- export from the parent index (if the parent is meant to be a public surface)

This is how you keep imports stable even while files move.

### Step E — If ref-fixing is too costly: add a _temporary shim_

Create a deprecated compatibility file at the old path that re-exports the new one.

Example pattern:

```ts
/** @deprecated moved to ./naming/validate-folder-name */
export * from './naming/validate-folder-name';
```

**Rule:** shims must include `@deprecated` and are deleted later.

---

# Improvements based on your current tree (high impact)

## A) Fix the typo (this will create duplicates later)

`src/shared/ui/body-sroll-lock.ts` → **`body-scroll-lock.ts`**

(typos are AI magnets: it will add a “correct” file later and you’ll have two.)

---

## B) Remove remaining “camel-ish filename” hotspots (top candidates)

These still violate Rule 7 and will cause future split-brain:

### system/

- `system/async/inflightGate.ts` → `inflight-gate.ts`
- `system/async/latestGates.ts` → `latest-gates.ts`
- `system/async/requestId.ts` → `request-id.ts`
- `system/bug/bugReporter.ts` → `bug-reporter.ts`
- `system/ux-controller/controllerPerNodeClick.ts` → `controller-per-node-click.ts`
- `system/GPS.ts` → `gps.ts`
- `system/opsBus.ts` → `ops-bus.ts`

### ui/widgets (if Rule 7 applies to Svelte too)

- `ui/widgets/DebugBundleViewer.svelte` → `debug-bundle-viewer.svelte`
- `ui/widgets/ThemeSwitcher.svelte` → `theme-switcher.svelte`

If you keep PascalCase for Svelte, that’s fine — but then make it an explicit exception. Right now features are kebab-case Svelte, so I’d standardize UI widgets too.

---

## C) `taskFlow/` still violates lowercase folder rule

If Rule 1 is strict, rename:

- `taskFlow/` → **`taskflow/`** (or `task-flow/`, but pick one)

You can do it safely with a single commit + bulk import update. If you can’t do it now, add an explicit “legacy exception” rule; otherwise the agent will eventually create _both_ `taskflow/` and `taskFlow/`.

---

## D) Shared root still has loose files (optional but very AI-beneficial)

To make `shared/` deterministic, move these into existing buckets:

- `shared/filemeta.ts` + `shared/files-group.ts` → `shared/io/…` (e.g. `shared/io/filemeta.ts`, `shared/io/files-group.ts`)
- `shared/safe-storage.ts` → `shared/io/safe-storage.ts`
- `shared/work-gate.ts` → `shared/concurrency/work-gate.ts`

Goal: `shared/` root becomes **folders + `global.d.ts` only**.

---

## E) Tauri boundary is still split (consider tightening)

You have:

- `platform/tauri/*` (good)
- `shared/runtime/invoke-safe.ts` (tauri-ish)
- `shared/tauri/index.ts` (another entrypoint)

AI-safe boundary rule:

- anything tauri/invoke/ready → `platform/tauri/*`
- `shared/tauri` can exist only as a **deprecated shim** that re-exports `platform/tauri`

So:

- move `shared/runtime/invoke-safe.ts` → `platform/tauri/invoke-safe.ts`
- keep `shared/tauri/index.ts` only if needed as shim, marked deprecated

---

## Drop-in “agent reminder” text (you can paste into AGENT_RULES.md)

If you want a short version the agent can follow without thinking:

- **Never create camelCase/PascalCase `.ts` files.** Always kebab-case.
- **When imports break:** apply rename map → kebab normalize → import from nearest `index.ts` → update re-exports.
- **Validate lives only in** `shared/validate/naming/*` and `shared/validate/pinning/*`.

---

If you paste 3–5 real error lines from your build (the exact “cannot find module …” paths), I’ll rewrite them into the corrected imports _using your current barrel structure_ so the agent has concrete examples to imitate.
