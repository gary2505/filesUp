# Svelte 5 Runes Reactivity Audit

## Bug Pattern

In Svelte 5 runes mode, **plain `let` variables are NOT reactive**. Any variable read by `$derived()`, another `$effect()`, or the template **must** be `$state()` or `$derived()`. Writing to a plain `let` inside `$effect()` does NOT trigger downstream updates — the UI stays stale or empty.

## What to find

Scan ALL `.svelte` files for this broken pattern:

```svelte
// ❌ BROKEN: plain let written by $effect, read by $derived/template/other $effect
let someVar = [];
$effect(() => {
    someVar = computeSomething();  // write is invisible to reactive system
});
let downstream = $derived(someVar.map(...));  // always sees initial []
```

Also check:
- `let x = false;` used in `$derived()` conditions (e.g. `canRender = $derived(x && y)`)
- `let arr = [];` written in `$effect`, iterated in `{#each}` template
- `let obj = null;` written in `$effect`, used in `{#if obj}` template

## Fix rules

1. **Pure computation** → convert to `$derived()` or `$derived.by(() => { ... })`
2. **Needs side-effects** (logging, async, DOM) → keep `$effect` but change `let` to `$state()`
3. **Cascading $effects** (effect A writes X, effect B reads X and writes Y) → flatten into single `$derived.by()` or break chain with `$derived`

## Output format

List each finding as:
```
FILE: <path>
LINE: <number>
VAR: <name>
PATTERN: let written by $effect | let read by $derived | let read by template
FIX: $derived(...) | $state(initial)
```

## Scope

- `src/lib/**/*.svelte` — all components
- Focus on variables used in rendering pipeline (nodes, items, visible, filtered, selected, etc.)
- Skip plain `let` used only as imperative guards inside the same function (e.g. `let loading = false` toggled in async function, never read reactively)
