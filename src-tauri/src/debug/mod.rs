/**
====================================================================
FILE: src-tauri/src/debug/mod.rs
LINES: 5
USED BY: lib.rs
PURPOSE: Debug module entry point; re-exports debug_bundle
TRIGGER: Application startup
EVENT FLOW: lib.rs → debug::debug_bundle::init() → log_event()
FUNCTIONS: N/A (module declaration only)
CRITICAL: Must be declared before lib.rs imports debug_bundle
====================================================================
*/

pub mod debug_bundle;
