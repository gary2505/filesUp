# Pack.mjs explanation

I’ll explain what this `pack.mjs` does in plain English, walk through its inputs/outputs, and point out a couple small issues/typos you might want to fix.

This script is a **“pack generator”** for your repo: it creates a **small, token-friendly summary file** that captures the **most recent debugging evidence** so you (or an AI agent) can continue work **without re-pasting huge logs**.

## What it does (in one sentence)

When you run `pnpm run pack`, it reads your latest QA/debug evidence files, takes only the **tail (last N lines)**, and writes a **single “memory” markdown file** at `.ai/pack/latest.pack.md` (plus a timestamped copy).

## Why you want it

In FilesUP-Taskflow you treat:

- `.ai/bundles/latest.bundle.md` as **canonical evidence**
- `.ai/state.json` / `.ai/state.md` as **optional context**

…but these can get large. This script compresses the situation into something you can paste into the next chat in seconds.

## Inputs it reads

From the repo root (`process.cwd()`):

- **Required (but won’t crash if missing):**
  - `.ai/bundles/latest.bundle.md`

- **Optional:**
  - `.ai/state.json` (parsed JSON; if missing/invalid → ignored)
  - `.ai/state.md` (text; if missing → ignored)

It uses “safe” readers so missing files don’t throw.

## Output it writes

It ensures this folder exists:

- `.ai/pack/`

Then writes **two files**:

1. `.ai/pack/latest.pack.md`
   (always overwritten)
2. `.ai/pack/pack.<timestamp>.md`
   (a history snapshot so you can compare older packs)

It prints the relative paths so you see what was written.

## What’s inside the pack file

`renderPackMd()` builds a markdown document with sections like:

- **Identity** (project name + repo root from `state.json` if present)
- **Non-negotiables recap** (your rules)
- **Current QA status**
  - “Last failing contract” from `state.json.lastFailingContract` (or “none”)
  - “Missing required dirs” from `state.json.missingRequiredDirs`

- **Next plan** from `state.json.nextPlan` (if present)
- **Tail of state.md** (last 120 lines)
- **Tail of latest.bundle.md** (last 220 lines)
- “What to paste into the next chat” checklist

So it’s effectively an **auto-generated briefing**.

## Key mechanism: “tail-only”

It keeps the pack small by doing:

- `bundleTail = tailLines(bundleText, 220)`
- `tailLines(stateMd, 120)`

That means you keep **recent evidence** and drop older noise.

## 2 small issues to notice

1. In your “Non-negotiables recap” section you wrote:
   - `src/qaTaskFlow/{core,runtime,trace,contracts,tasks,flows}`

   But in your project memory/rules earlier you used:
   - `src/taskFlow/{core,runtime,trace,contracts,tasks,flows}`

   If this pack is meant to reflect the true non-negotiable layout, update that line to the correct path (whichever is the real one).

2. The script comments say the timestamped pack copy is “optional,” but the code **always writes it**. That’s fine—just be aware it will accumulate files over time.

---

If you want, I can suggest a couple practical upgrades (still simple) like: include the **last 20 events** from the bundle in a dedicated section, include bundle hash if present, or limit timestamped copies to keep only the last N.
