//! PURPOSE: Track running compare tasks so frontend can cancel.

use std::{collections::HashMap, sync::{Arc, Mutex}, sync::atomic::{AtomicBool, Ordering}};

#[derive(Clone)]
pub struct CancelHandle {
  flag: Arc<AtomicBool>,
}

impl CancelHandle {
  pub fn new() -> Self {
    Self { flag: Arc::new(AtomicBool::new(false)) }
  }
  pub fn cancel(&self) {
    self.flag.store(true, Ordering::Relaxed);
  }
  pub fn flag(&self) -> Arc<AtomicBool> {
    self.flag.clone()
  }
}

pub struct CompareManager {
  inner: Mutex<HashMap<String, CancelHandle>>,
}

impl CompareManager {
  pub fn new() -> Self {
    Self { inner: Mutex::new(HashMap::new()) }
  }

  pub fn register(&self, id: String, c: CancelHandle) {
    let mut g = self.inner.lock().unwrap();
    g.insert(id, c);
  }

  pub fn get(&self, id: &str) -> Option<CancelHandle> {
    let g = self.inner.lock().unwrap();
    g.get(id).cloned()
  }
}
