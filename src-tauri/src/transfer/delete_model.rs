use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteStarted {
  pub job_id: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteProgress {
  pub job_id: String,
  pub phase: String,
  pub done_ops: u64,
  pub total_ops: u64,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteDone {
  pub job_id: String,
  pub status: String,
  pub message: Option<String>,
  pub can_restore: bool,
}
