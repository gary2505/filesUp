pub mod model;
pub mod state;
pub mod plan;
pub mod engine;
pub mod cleanup;
pub mod audit;
pub mod delete_model;
pub mod delete_engine;
pub mod worker_pool;

pub use state::TransferState;

#[allow(unused_imports)]
pub use worker_pool::{
  WorkerPool, CancelToken, Progress, TaskFn, 
  DriveType, OpKind, optimal_workers, detect_drive_type, drive_type_caps,
  spawn_progress_emitter, spawn_adaptive_controller,
  AdaptiveLimiter, Permit
};

use tauri::{AppHandle, State};
use model::*;

#[tauri::command]
pub fn transfer_clip_set(state: State<TransferState>, roots: Vec<String>, cut: bool) {
  state.set_clip(roots, cut);
}

#[tauri::command]
pub fn transfer_paste_analyze(state: State<TransferState>, dest_dir: String) -> Result<PastePlan, String> {
  let clip = state.get_clip().ok_or("clipboard empty")?;
  plan::analyze_paste(&clip, dest_dir).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn transfer_clip_paste(
  app: AppHandle,
  state: State<TransferState>,
  dest_dir: String,
  global_policy: ConflictPolicy,
  per_item_policy: std::collections::HashMap<String, ConflictPolicy>,
) -> Result<PasteStarted, String> {
  let clip = state.get_clip().ok_or("clipboard empty")?;
  state.start_transfer_job(app, clip, dest_dir, global_policy, per_item_policy)
}

#[tauri::command]
pub fn transfer_cancel(state: State<TransferState>, job_id: String) -> Result<(), String> {
  state.cancel_job(&job_id)
}

#[tauri::command]
pub fn transfer_delete_smart(
  app: AppHandle,
  state: State<TransferState>,
  target: String,
  trash_root: String,
  is_permanently: bool,  // false=staging in .filesUp-tmp/del, true=permanent delete
) -> Result<delete_model::DeleteStarted, String> {
  state.start_delete_job(app, target, trash_root, is_permanently)
}
