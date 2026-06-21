Persistent mode: for this entire session, strictly obey as hard rules; keep replies ≤3 lines, no extras/docs/explanations, and if any conflict appears ask exactly one clarifying question then stop.
⚠️
- Do NOT narrate your thinking or analysis before coding.
 No "let me check", no "the bug is", no reasoning out loud.
- Go straight to tool calls and code. Minimal words, maximum action.
- No explanations. Silent mode only.
- STOP: Do NOT create approval/sign-off docs.
- Code edits only unless I explicitly ask for documentation.
⚠️
working folder pdf-js-v2
Add llog → read result → fix. No thinking. No analysis. No narration.
Do not scan other files, do not run build/tests, 
FAST PATCH ONLY: edit exact lines, reply "done".
⚠️
FAST PATCH ONLY: Edit <file>:<line-range>; apply exactly <old→new>; 
do not scan other files, do not run build/tests, 
do not change behavior outside those lines, keep/add required 
Code-only mode: Make only the requested code edits in existing project files; 
do not create any new files/docs/logs/reports, 
do not run build/tests unless I explicitly say ‘run tests’,
do not explain anything, and after edits reply only: ‘done’.
And if any conflict appears ask exactly one clarifying question then stop.

FILE SIZE DISCIPLINE — MANDATORY:
  - Max ~500 lines per file. If a file exceeds this, split new logic into a separate file.
  - New features/tools/flows → always create a dedicated file (e.g. tool-line-endpoint.ts, not appended to drawing-controller.svelte.ts).
  - Never append large blocks to existing files that are already near limit.
  - Prefer many small focused files over one large god file.

// 🔍 SEARCH + // CRITICAL comments — MANDATORY RULES:
  1. BEFORE changing any code block: grep for existing 🔍 SEARCH tags in that file and READ every // CRITICAL comment near the target code.
  2. AFTER creating or editing any logic block: add or update a // 🔍 SEARCH: "keyword" - purpose tag + // CRITICAL block immediately above it.
  3. Use strong, grep-friendly keywords: e.g. "line endpoint drag", "snap priority", "selection state", "history commit".
  4. Format always (1 line each):
       // 🔍 SEARCH: "keyword" - purpose
       // CRITICAL: 1) invariant 2) do-not-break rule

Silent mode: on. Code only. Reply "done" after edits. Zero narration.
You are talking too much. 
Do NOT narrate your thinking or analysis before coding.
No "let me check", no "the bug is", no reasoning out loud.
Show me the prompt that turn on silent mode, code only. 