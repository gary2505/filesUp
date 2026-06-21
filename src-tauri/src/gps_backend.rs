// src-tauri/src/gps_backend.rs

use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio_util::sync::CancellationToken;

/// Type of long-running operation (match TS ProcessType / OperationKind).
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
#[allow(dead_code)]
pub enum OperationKind {
    FolderScan,
    Copy,
    Delete,
    FolderLoad,
    Thumbnail,
    Icons,
    Other,
}

#[derive(Debug)]
struct OperationRecord {
    op_id: String,
    kind: OperationKind,
    started_at: Instant,
    last_activity: Instant,
    finished_at: Option<Instant>,
    cancelled: bool,
    cancel_token: CancellationToken,
}

/// Snapshot returned to TS for diagnostics / bug reports.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationSnapshot {
    pub op_id: String,
    pub kind: OperationKind,
    /// Milliseconds since process started (relative; good enough for debugging).
    pub started_at_ms: u128,
    pub last_activity_ms: u128,
    pub finished_at_ms: Option<u128>,
    pub cancelled: bool,
}

#[derive(Default, Clone)]
pub struct OperationRegistry {
    inner: Arc<Mutex<HashMap<String, OperationRecord>>>,
}

impl OperationRegistry {
    pub fn start_operation(&self, op_id: String, kind: OperationKind) -> CancellationToken {
        let token = CancellationToken::new();
        let now = Instant::now();
        let record = OperationRecord {
            op_id: op_id.clone(),
            kind,
            started_at: now,
            last_activity: now,
            finished_at: None,
            cancelled: false,
            cancel_token: token.clone(),
        };

        let mut guard = self.inner.lock().unwrap();
        guard.insert(op_id, record);
        token
    }

    pub fn touch(&self, op_id: &str) {
        let mut guard = self.inner.lock().unwrap();
        if let Some(rec) = guard.get_mut(op_id) {
            rec.last_activity = Instant::now();
        }
    }

    pub fn finish(&self, op_id: &str) {
        let mut guard = self.inner.lock().unwrap();
        if let Some(rec) = guard.get_mut(op_id) {
            rec.finished_at = Some(Instant::now());
        }
    }

    pub fn cancel(&self, op_id: &str) {
        let mut guard = self.inner.lock().unwrap();
        if let Some(rec) = guard.get_mut(op_id) {
            if !rec.cancelled {
                rec.cancelled = true;
                rec.finished_at = Some(Instant::now());
                rec.cancel_token.cancel();
            }
        }
    }

    #[allow(dead_code)]
    pub fn get_token(&self, op_id: &str) -> Option<CancellationToken> {
        let guard = self.inner.lock().unwrap();
        guard.get(op_id).map(|rec| rec.cancel_token.clone())
    }

    pub fn list_snapshot(&self) -> Vec<OperationSnapshot> {
        let guard = self.inner.lock().unwrap();
        guard
            .values()
            .map(|rec| OperationSnapshot {
                op_id: rec.op_id.clone(),
                kind: rec.kind,
                started_at_ms: rec.started_at.elapsed().as_millis(),
                last_activity_ms: rec.last_activity.elapsed().as_millis(),
                finished_at_ms: rec.finished_at.map(|t| t.elapsed().as_millis()),
                cancelled: rec.cancelled,
            })
            .collect()
    }
}
