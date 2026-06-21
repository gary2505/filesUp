use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileItem {
    pub id: String, // path string (stable id)
    pub path: String,
    pub name: String,
    pub kind: String, // "file" | "folder"
    pub size: Option<u64>,
    pub mtime: Option<i64>, // millis since epoch
    pub ctime: Option<i64>, // millis since epoch
    pub ext: Option<String>,
    pub mime: Option<String>,
    pub tags: Option<Vec<String>>,    // reserved for future
    pub authors: Option<Vec<String>>, // reserved for future
    pub title: Option<String>,        // reserved for future
    // —New—
    pub hidden: Option<bool>,
    pub system: Option<bool>,
    pub symlink: Option<bool>,
    pub link_target: Option<String>,
    pub broken_link: Option<bool>,
    pub is_empty: Option<bool>, // ⚡ Some(true/false) for folders, None for files
    pub has_subfolders: Option<bool>, // ⚡ P1 mode: Some(true) if folder has subfolder children
}

/// Response structure for recursive listing with pre-separated folders/files
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecursiveListResult {
    pub folders: Vec<FileItem>,
    pub files: Vec<FileItem>,
    pub total_count: usize,
    pub folder_count: usize,
    pub file_count: usize,
}

/// Adaptive timeout response (Phase 3): Show partial results fast, load remaining async
/// Based on pattern from Adaptive-thumbnails-loading.md
#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecursiveListReply {
    /// Ready: All items loaded within budget
    /// Partial: Timeout reached; showing what we have, rest loading in background
    pub status: String, // "Ready" | "Partial"
    
    pub folders: Vec<FileItem>,
    pub files: Vec<FileItem>,
    pub total_count: usize,
    pub folder_count: usize,
    pub file_count: usize,
    
    /// If status = "Partial": How many items are still loading
    pub remaining_count: Option<usize>,
}
