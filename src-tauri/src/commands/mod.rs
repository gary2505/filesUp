// Commands module - Enhanced file operations
pub mod basic;
pub mod document;
pub mod file_preview;
pub mod fs;
pub mod fs_classify;
pub mod fs_rename;
pub mod name_policy;
pub mod mypc;
pub mod os_integration;
// pub mod ls_stream_notUsed;  // DEPRECATED: Use ls_stream2 instead
pub mod fs_get_thumbnail;
pub mod fs_watcher; // 🔥 NEW: File system watcher
pub mod icon; // 🔥 Phase 4: OS native icon extraction
pub mod ls_stream2;
pub mod sort;
pub mod thumbnail_cache; // 🔥 Day 6-7: Windows thumbnail cache // 🔥 Adaptive Sort: Index-only backend sorting
pub mod properties; // 🔥 File/folder properties dialog
pub mod drive_quota; // 🔥 Drive quota calculation (Windows Recycle Bin)
pub mod groups; // 🔥 Dynamic column grouping
pub mod folder_size; // 🔥 Phase 4: Async folder size with adaptive timeout
pub mod crop; // ✂️ Image crop with backup + atomic overwrite
pub mod rotate; // 🔄 Image rotate with backup + atomic overwrite
pub mod resize; // ↔️ Image resize + format conversion for Resize popup
pub mod pdf; // 📄 PDF info + page operations

// Re-export all commands for convenience
pub use basic::*;
pub use document::*;
pub use file_preview::*;
pub use fs::*;
pub use fs_classify::*;
pub use mypc::*;
pub use os_integration::*;
// pub use ls_stream_notUsed::*;  // DEPRECATED: Use ls_stream2 instead
pub use fs_get_thumbnail::fs_get_thumbnail;
pub use icon::get_os_icon;
pub use ls_stream2::*;
pub use sort::get_sorted_indices;
pub use properties::{get_file_properties, read_file_bytes};
pub use drive_quota::get_drive_quota;
pub use groups::get_group_buckets;
// folder_size commands registered in lib.rs invoke_handler
