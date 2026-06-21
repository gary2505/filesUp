// lib/registryMonitor/api.rs
use std::{collections::HashMap, sync::{Arc, Mutex}};
use tauri::{AppHandle, State};
use tokio_util::sync::CancellationToken;

#[derive(Default)]
pub struct RegistryOpState {
    pub cancels: Mutex<HashMap<String, CancellationToken>>,
}

impl RegistryOpState {
    pub fn new_token(&self, op_id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        self.cancels.lock().unwrap().insert(op_id.to_string(), token.clone());
        token
    }
    pub fn cancel(&self, op_id: &str) -> bool {
        if let Some(t) = self.cancels.lock().unwrap().get(op_id) {
            t.cancel();
            true
        } else {
            false
        }
    }
    pub fn clear(&self, op_id: &str) {
        self.cancels.lock().unwrap().remove(op_id);
    }
}

fn emit_progress(app: &AppHandle, payload: &crate::registry::model::RegistryProgressEvent) {
    let _ = app.emit("fu:registry:progress", payload);
}
