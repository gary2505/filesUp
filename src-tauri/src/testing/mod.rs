/**
====================================================================
FILE: src-tauri/src/testing/mod.rs
LINES: ~10
USED BY: lib.rs
PURPOSE: Testing module barrel export for AI agent test harness
TRIGGER: Module import in lib.rs
====================================================================
*/

pub mod test_cases;
pub mod test_orchestrator;
pub mod delete_system_tests;

// Re-export the Tauri command for lib.rs registration
pub use test_orchestrator::run_next_test;
