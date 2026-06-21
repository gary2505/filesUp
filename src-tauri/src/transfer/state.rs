use parking_lot::Mutex;
use std::{
  collections::HashMap,
  sync::Arc,
};
use tauri::AppHandle;

use crate::transfer::{model::*, engine, cleanup, delete_engine, worker_pool::CancelToken};

pub struct JobHandle {
  pub cancel: CancelToken,
}

pub struct TransferState {
  clip: Mutex<Option<Clip>>,
  jobs: Arc<Mutex<HashMap<String, JobHandle>>>,
}

impl Default for TransferState {
  fn default() -> Self {
    Self {
      clip: Mutex::new(None),
      jobs: Arc::new(Mutex::new(HashMap::new())),
    }
  }
}

impl TransferState {
  pub fn set_clip(&self, roots: Vec<String>, cut: bool) {
    let roots = roots.into_iter().map(std::path::PathBuf::from).collect();
    *self.clip.lock() = Some(Clip { roots, cut });
  }

  pub fn get_clip(&self) -> Option<Clip> {
    self.clip.lock().clone()
  }

  pub fn start_transfer_job(
    &self,
    app: AppHandle,
    clip: Clip,
    dest_dir: String,
    global_policy: ConflictPolicy,
    per_item_policy: HashMap<String, ConflictPolicy>,
  ) -> Result<PasteStarted, String> {
    let job_id = uuid::Uuid::new_v4().to_string();
    let cancel = CancelToken::new();

    self.jobs.lock().insert(job_id.clone(), JobHandle { cancel: cancel.clone() });

    tauri::async_runtime::spawn_blocking({
      let app = app.clone();
      let jobs = self.jobs.clone();
      let job_id2 = job_id.clone();
      move || {
        let res = engine::run_transfer_job(
          &app,
          &job_id2,
          cancel.clone(),
          clip,
          dest_dir,
          global_policy,
          per_item_policy,
        );

        if let Err(e) = &res {
          log::error!("transfer job failed: {:?}", e);
        }

        if let Err(e) = cleanup::janitor_kick() {
          log::warn!("janitor kick failed: {:?}", e);
        }

        jobs.lock().remove(&job_id2);
      }
    });

    Ok(PasteStarted { job_id })
  }

  pub fn start_delete_job(
    &self,
    app: AppHandle,
    target: String,
    trash_root: String,
    is_permanently: bool,
  ) -> Result<crate::transfer::delete_model::DeleteStarted, String> {
    let job_id = uuid::Uuid::new_v4().to_string();
    let cancel = CancelToken::new();

    self.jobs.lock().insert(job_id.clone(), JobHandle { cancel: cancel.clone() });

    tauri::async_runtime::spawn_blocking({
      let app = app.clone();
      let jobs = self.jobs.clone();
      let job_id2 = job_id.clone();
      move || {
        let target_path = std::path::PathBuf::from(target);
        let trash_path = std::path::PathBuf::from(trash_root);
        
        let res = delete_engine::delete_stage_and_purge(
          &app,
          &job_id2,
          cancel.clone(),
          target_path,
          trash_path,
          is_permanently,
        );

        if let Err(e) = &res {
          log::error!("delete job failed: {:?}", e);
        }

        jobs.lock().remove(&job_id2);
      }
    });

    Ok(crate::transfer::delete_model::DeleteStarted { job_id })
  }

  pub fn cancel_job(&self, job_id: &str) -> Result<(), String> {
    let jobs = self.jobs.lock();
    let h = jobs.get(job_id).ok_or("unknown job")?;
    h.cancel.cancel();
    Ok(())
  }
}
