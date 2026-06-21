//! PURPOSE: Tauri commands for starting/canceling comparisons.
//! LOGGING: use debug_bundle::log_event (per AGENT-PROMPT).

use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

use super::{
  manager::{CancelHandle, CompareManager},
  recycle_bin,
  types::{CompareEvent, CompareMode, CompareRequest, CompareStats, NodeStatus},
  walk::scan_dir,
  two_way::compare_two_way,
};

#[tauri::command]
pub async fn compare_start(
  app: AppHandle,
  mgr: State<'_, CompareManager>,
  request: CompareRequest,
) -> Result<String, String> {
  // Validate request
  if matches!(request.mode, CompareMode::ThreeWay) {
    return Err("Three-way comparison not yet implemented".to_string());
  }

  let compare_id = Uuid::new_v4().to_string();
  let opts = request.options;
  let left_path = request.left_path;
  let right_path = request.right_path;

  crate::debug::debug_bundle::log_event(
    "CompareEngine",
    "COMPARE_START",
    &std::path::PathBuf::from("."),
    &format!("compareId: {}, mode: {:?}, left: {}, right: {}", compare_id, request.mode, left_path, right_path),
  );

  let cancel = CancelHandle::new();
  mgr.register(compare_id.clone(), cancel.clone());

  let compare_id_for_task = compare_id.clone();
  let left_path_clone = left_path.clone();
  let right_path_clone = right_path.clone();
  let app_clone = app.clone();
  
  tauri::async_runtime::spawn(async move {
    let compare_id = compare_id_for_task;
    let left_path = left_path_clone;
    let right_path = right_path_clone;
    let app = app_clone;
    
    // Emit SessionStarted event
    app.emit("fileUp://compare", CompareEvent::SessionStarted {
      session_id: compare_id.clone(),
    }).ok();
    
    // NOTE: events are JSON; keep batches small (Tauri docs warn about throughput)
    let res = tauri::async_runtime::spawn_blocking(move || {
      let cancel_flag = cancel.flag();

      let left = scan_dir(std::path::Path::new(&left_path), &opts, &cancel_flag)?;
      let right = scan_dir(std::path::Path::new(&right_path), &opts, &cancel_flag)?;

      let mut result = compare_two_way(
        std::path::Path::new(&left_path),
        std::path::Path::new(&right_path),
        &left,
        &right,
        &opts,
        &cancel_flag,
      )?;

      // Post-process: check Recycle Bin for left-only / right-only items
      #[cfg(target_os = "windows")]
      {
        let drives = recycle_bin::extract_drives(&[&left_path, &right_path]);
        let recycled = recycle_bin::scan_recycle_bin_paths(&drives);
        if !recycled.is_empty() {
          // For LeftOnly: item exists on left but missing on right.
          //   Check if right_root\rel_path was deleted.
          // For RightOnly: item exists on right but missing on left.
          //   Check if left_root\rel_path was deleted.
          let left_only_rels: Vec<&str> = result.nodes.iter()
            .filter(|n| matches!(n.status, NodeStatus::LeftOnly))
            .map(|n| n.rel_path.as_str())
            .collect();
          let right_only_rels: Vec<&str> = result.nodes.iter()
            .filter(|n| matches!(n.status, NodeStatus::RightOnly))
            .map(|n| n.rel_path.as_str())
            .collect();

          let deleted_on_right = recycle_bin::find_recycled_rel_paths(&right_path, &left_only_rels, &recycled);
          let deleted_on_left  = recycle_bin::find_recycled_rel_paths(&left_path, &right_only_rels, &recycled);

          for node in result.nodes.iter_mut() {
            match node.status {
              NodeStatus::LeftOnly  => { node.in_recycle_bin = deleted_on_right.contains(&node.rel_path); }
              NodeStatus::RightOnly => { node.in_recycle_bin = deleted_on_left.contains(&node.rel_path); }
              _ => {}
            }
          }
        }
      }

      Ok::<_, String>((result, left.len(), right.len()))
    }).await;

    let mut canceled = false;
    let mut err: Option<String> = None;
    let mut stats = CompareStats {
      total: 0, same: 0, diff: 0, left_only: 0, right_only: 0, conflict: 0, type_mismatch: 0,
    };

    match res {
      Ok(Ok((ok, left_count, right_count))) => {
        stats = ok.stats.clone();
        
        // Emit Progress event with scan counts
        app.emit("fileUp://compare", CompareEvent::Progress {
          session_id: compare_id.clone(),
          scanned: (left_count + right_count) as u64,
          hashed: 0,
          queued_hash: 0,
        }).ok();

        // Batch emit results as NodeBatchUpsert
        const BATCH: usize = 300;
        for chunk in ok.nodes.chunks(BATCH) {
          app.emit("fileUp://compare", CompareEvent::NodeBatchUpsert {
            session_id: compare_id.clone(),
            nodes: chunk.to_vec(),
          }).ok();
        }

        crate::debug::debug_bundle::log_event("CompareEngine", "COMPARE_OK", &std::path::PathBuf::from("."), &format!("compareId: {}, total: {}", compare_id, stats.total));
      }
      Ok(Err(e)) => {
        canceled = e == "canceled";
        err = if canceled { None } else { Some(e.clone()) };
        crate::debug::debug_bundle::log_event("CompareEngine", if canceled { "COMPARE_CANCELLED" } else { "COMPARE_FAIL" }, &std::path::PathBuf::from("."), &format!("compareId: {}, err: {:?}", compare_id, err));
        
        if canceled {
          app.emit("fileUp://compare", CompareEvent::Cancelled {
            session_id: compare_id.clone(),
          }).ok();
        } else {
          app.emit("fileUp://compare", CompareEvent::Error {
            session_id: compare_id.clone(),
            message: e,
          }).ok();
        }
      }
      Err(join_err) => {
        err = Some(format!("task join error: {join_err}"));
        crate::debug::debug_bundle::log_event("CompareEngine", "COMPARE_FAIL", &std::path::PathBuf::from("."), &format!("compareId: {}, err: {:?}", compare_id, err));
        
        app.emit("fileUp://compare", CompareEvent::Error {
          session_id: compare_id.clone(),
          message: format!("task join error: {join_err}"),
        }).ok();
      }
    }

    // Emit Completed event with final stats
    if !canceled && err.is_none() {
      app.emit("fileUp://compare", CompareEvent::Completed {
        session_id: compare_id.clone(),
        totals: stats,
      }).ok();
    }
    
    // Note: manager cleanup happens when cancel is called or app exits
  });

  Ok(compare_id)
}

#[tauri::command]
pub async fn compare_cancel(
  mgr: State<'_, CompareManager>,
  session_id: String,
) -> Result<(), String> {
  if let Some(h) = mgr.get(&session_id) {
    h.cancel();
    crate::debug::debug_bundle::log_event("CompareEngine", "COMPARE_CANCEL_REQ", &std::path::PathBuf::from("."), &format!("sessionId: {}", session_id));
    Ok(())
  } else {
    Err("unknown session_id".to_string())
  }
}
