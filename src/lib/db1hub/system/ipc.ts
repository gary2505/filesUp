// 🔍 SEARCH: "db1hub ipc adapter" | "safeInvoke adapter"
// CRITICAL for next agent:
// 1) ALL Tauri IPC calls inside db1hub go through safeInvoke — never raw invoke()
// 2) On extraction: replace with db1hub's own IPC layer
// 3) CancelToken exported here for convenience

export { safeInvoke } from '$lib/services/safeInvoke';
export { CancelToken } from '$lib/services/CancelToken';
