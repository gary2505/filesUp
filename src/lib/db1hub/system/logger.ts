// 🔍 SEARCH: "db1hub logger adapter" | "system adapter"
// CRITICAL for next agent:
// 1) ALL logging inside db1hub imports from HERE — never from $lib/system directly
// 2) On extraction: replace re-exports with real implementations, zero other changes needed
// 3) Do not add new exports here without updating the extraction guide in DB1Hub-AI-Prompt.md

export { createDebugLogger } from '$lib/system/logging/unified-logger';
export { llog } from '$lib/system/logging/llog';
