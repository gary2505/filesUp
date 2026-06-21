/**
====================================================================
FILE: src-tauri/src/transfer/worker_pool.rs
LINES: ~420
USED BY: src-tauri/src/transfer/delete_engine.rs, src-tauri/src/transfer/engine.rs, src-tauri/src/transfer/state.rs
PURPOSE: Manages adaptive worker pools with permit-based concurrency control for file operations (copy/move/delete); includes drive-aware worker count tuning and real-time progress tracking
TRIGGER: Imported by transfer engines; initialized when copy/move/delete operations start; runs continuously with adaptive CPU/RAM-based limiter controller
EVENT FLOW: acquire(cancel) → Permit → in-flight tracking → adaptive_controller adjusts limits → progress emitter broadcasts metrics
FUNCTIONS: AdaptiveLimiter::new/acquire/adjust, detect_drive_type, optimal_workers, drive_type_caps, spawn_progress_emitter, spawn_adaptive_controller, CancelToken::new/cancel/is_cancelled, Progress::new/add_done
CRITICAL: Permit guard auto-releases slot on drop; adaptive controller runs in background thread (never exits cleanly, survives HMR); atomic Ordering::Relaxed used for performance but requires careful coordination
====================================================================
*/
use anyhow::{anyhow, Result};
use std::{
  panic::{catch_unwind, AssertUnwindSafe},
  path::Path,
  sync::{
    atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
    mpsc::{sync_channel, Receiver, SyncSender},
    Arc, Condvar, Mutex,
  },
  thread::{self, available_parallelism, JoinHandle},
  time::Duration,
};
use tauri::{AppHandle, Emitter};

// ============================================================================
// Adaptive Limiter - Controls concurrency based on CPU/RAM
// ============================================================================

/// Permit guard - releases slot when dropped
pub struct Permit {
  limiter: AdaptiveLimiter,
}

impl Drop for Permit {
  fn drop(&mut self) {
    self.limiter.in_flight.fetch_sub(1, Ordering::Relaxed);
    self.limiter.cond.1.notify_all();
  }
}

/// Adaptive limiter that gates work based on system metrics
#[derive(Clone)]
pub struct AdaptiveLimiter {
  /// Current allowed concurrency (adjusted by controller)
  allowed: Arc<AtomicUsize>,
  /// Currently in-flight operations
  in_flight: Arc<AtomicUsize>,
  /// Hard max based on drive type
  max_workers: Arc<AtomicUsize>,
  /// Minimum workers (never go below)
  min_workers: Arc<AtomicUsize>,
  /// Condition variable for waiting
  cond: Arc<(Mutex<()>, Condvar)>,
}

impl AdaptiveLimiter {
  #[allow(dead_code)]
  pub fn new(initial: usize, min: usize, max: usize) -> Self {
    Self {
      allowed: Arc::new(AtomicUsize::new(initial.clamp(min, max))),
      in_flight: Arc::new(AtomicUsize::new(0)),
      max_workers: Arc::new(AtomicUsize::new(max)),
      min_workers: Arc::new(AtomicUsize::new(min)),
      cond: Arc::new((Mutex::new(()), Condvar::new())),
    }
  }

  /// Acquire a permit to do one operation. Blocks if at limit.
  pub fn acquire(&self, cancel: &CancelToken) -> Option<Permit> {
    let (lock, cv) = &*self.cond;
    let mut guard = lock.lock().unwrap();

    loop {
      if cancel.is_cancelled() { return None; }

      let allowed = self.allowed.load(Ordering::Relaxed);
      let in_flight = self.in_flight.load(Ordering::Relaxed);

      if in_flight < allowed {
        self.in_flight.fetch_add(1, Ordering::Relaxed);
        return Some(Permit { limiter: self.clone() });
      }

      // Wait with timeout so we can check cancel
      let (ng, _) = cv.wait_timeout(guard, Duration::from_millis(50)).unwrap();
      guard = ng;
    }
  }

  /// Called by controller to adjust allowed workers based on CPU/RAM
  pub fn adjust(&self, cpu_percent: f64, ram_free_ratio: f64, is_background: bool) {
    let target_cpu = if is_background { 40.0 } else { 80.0 };
    let min = self.min_workers.load(Ordering::Relaxed);
    let max = self.max_workers.load(Ordering::Relaxed);
    let mut current = self.allowed.load(Ordering::Relaxed);

    // RAM emergency: if less than 15% free, hard drop
    if ram_free_ratio < 0.15 {
      self.allowed.store(min.max(1), Ordering::Relaxed);
      self.cond.1.notify_all();
      return;
    }

    // RAM warning: if less than 20% free, reduce
    if ram_free_ratio < 0.20 {
      current = current.saturating_sub(1).max(min);
    } else if cpu_percent > target_cpu + 5.0 {
      // CPU too high - reduce
      current = current.saturating_sub(1).max(min);
    } else if cpu_percent < target_cpu - 10.0 {
      // CPU has headroom - increase
      current = (current + 1).min(max);
    }

    self.allowed.store(current, Ordering::Relaxed);
    self.cond.1.notify_all();
  }

  /// Get current stats
  #[allow(dead_code)]
  pub fn stats(&self) -> (usize, usize, usize) {
    (
      self.allowed.load(Ordering::Relaxed),
      self.in_flight.load(Ordering::Relaxed),
      self.max_workers.load(Ordering::Relaxed),
    )
  }

  /// Set allowed directly (for initial setup)
  #[allow(dead_code)]
  pub fn set_allowed(&self, n: usize) {
    let min = self.min_workers.load(Ordering::Relaxed);
    let max = self.max_workers.load(Ordering::Relaxed);
    self.allowed.store(n.clamp(min, max), Ordering::Relaxed);
    self.cond.1.notify_all();
  }
}

// ============================================================================
// Drive Type Detection + Optimal Workers
// ============================================================================

#[derive(Debug, Clone, Copy, PartialEq)]
#[allow(dead_code)]
pub enum DriveType {
  HDD,
  SSD,
  USB,
  Network,
  Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq)]
#[allow(dead_code)]
pub enum OpKind {
  Copy,
  Move,
  Delete,
}

/// Detect drive type from path (Windows-specific)
#[cfg(windows)]
pub fn detect_drive_type(path: &Path) -> DriveType {
  use std::ffi::OsStr;
  use std::os::windows::ffi::OsStrExt;
  
  // Get drive root (e.g., "C:\")
  let path_str = path.to_string_lossy();
  let root = if path_str.len() >= 3 && path_str.chars().nth(1) == Some(':') {
    format!("{}\\", &path_str[..2])
  } else if path_str.starts_with("\\\\") {
    return DriveType::Network; // UNC path
  } else {
    return DriveType::Unknown;
  };
  
  let wide: Vec<u16> = OsStr::new(&root).encode_wide().chain(Some(0)).collect();
  
  // DRIVE_REMOVABLE=2, DRIVE_FIXED=3, DRIVE_REMOTE=4
  let drive_type = unsafe { winapi::um::fileapi::GetDriveTypeW(wide.as_ptr()) };
  
  match drive_type {
    2 => DriveType::USB,      // DRIVE_REMOVABLE
    3 => DriveType::SSD,      // DRIVE_FIXED (assume SSD, could detect further)
    4 => DriveType::Network,  // DRIVE_REMOTE
    _ => DriveType::Unknown,
  }
}

#[cfg(not(windows))]
pub fn detect_drive_type(_path: &Path) -> DriveType {
  DriveType::SSD // Default to SSD on non-Windows
}

/// Calculate optimal worker count based on drive type and operation
#[allow(dead_code)]
pub fn optimal_workers(path: &Path, _op: OpKind) -> usize {
  let cpu = available_parallelism().map(|n| n.get()).unwrap_or(4);
  let base = (cpu / 2).clamp(1, 16);
  
  let cap = match detect_drive_type(path) {
    DriveType::HDD => 2,
    DriveType::SSD => 16,
    DriveType::USB => 6,
    DriveType::Network => 8,
    DriveType::Unknown => 8,
  };
  
  base.min(cap)
}

/// Get hard caps for drive type
pub fn drive_type_caps(drive: DriveType) -> (usize, usize) {
  // Returns (min_workers, max_workers)
  match drive {
    DriveType::HDD => (1, 2),      // HDD: very conservative
    DriveType::SSD => (2, 16),     // SSD: can handle parallelism
    DriveType::USB => (1, 6),      // USB: moderate
    DriveType::Network => (2, 8),  // Network: some parallelism helps
    DriveType::Unknown => (1, 8),  // Unknown: safe default
  }
}

// ============================================================================
// Task Type + Progress Emitter + Controller
// ============================================================================

pub type TaskFn = Box<dyn FnOnce() -> Result<()> + Send + 'static>;

/// Spawn a throttled progress emitter thread (200ms interval)
/// Reserved for future use with long-running operations that need periodic UI updates.
#[allow(dead_code)]
pub fn spawn_progress_emitter(
  app: AppHandle,
  job_id: String,
  phase: String,
  progress: Progress,
  cancel: CancelToken,
) -> JoinHandle<()> {
  thread::spawn(move || {
    while !cancel.is_cancelled() {
      let done_ops = progress.done_ops.load(Ordering::Relaxed);
      let done_bytes = progress.done_bytes.load(Ordering::Relaxed);
      let total_ops = progress.total_ops.load(Ordering::Relaxed);
      let total_bytes = progress.total_bytes.load(Ordering::Relaxed);

      let _ = app.emit("job://progress", serde_json::json!({
        "job_id": job_id,
        "phase": phase,
        "done_ops": done_ops,
        "done_bytes": done_bytes,
        "total_ops": total_ops,
        "total_bytes": total_bytes
      }));

      thread::sleep(Duration::from_millis(200));
    }
  })
}

/// Spawn adaptive controller that adjusts limiter based on CPU/RAM
/// Reads from sysinfo every 500ms
#[allow(dead_code)]
pub fn spawn_adaptive_controller(
  limiter: AdaptiveLimiter,
  cancel: CancelToken,
  is_background: bool,
) -> JoinHandle<()> {
  use sysinfo::{System, SystemExt, CpuExt};

  thread::spawn(move || {
    let mut sys = System::new_all();
    let mut last_logged_workers = 0;

    // Initial CPU read requires two samples
    sys.refresh_cpu();
    thread::sleep(Duration::from_millis(200));

    while !cancel.is_cancelled() {
      sys.refresh_cpu();
      sys.refresh_memory();

      let cpu_percent = sys.global_cpu_info().cpu_usage() as f64;
      let mem_total = sys.total_memory() as f64;
      let mem_used = sys.used_memory() as f64;
      let ram_free_ratio = if mem_total > 0.0 {
        (mem_total - mem_used) / mem_total
      } else {
        1.0
      };

      let (_allowed, in_flight, _) = limiter.stats();
      limiter.adjust(cpu_percent, ram_free_ratio, is_background);
      let (new_allowed, _, _) = limiter.stats();
      
      // Log when worker count changes
      if new_allowed != last_logged_workers {
        log::debug!("[AdaptiveController] 📊 Workers adjusted: {} → {} (CPU={:.1}%, RAM free={:.1}%, in_flight={})", 
          last_logged_workers, new_allowed, cpu_percent, ram_free_ratio * 100.0, in_flight);
        last_logged_workers = new_allowed;
      }

      thread::sleep(Duration::from_millis(500));
    }
  })
}

#[derive(Clone)]
pub struct CancelToken {
  flag: Arc<AtomicBool>,
}
impl CancelToken {
  pub fn new() -> Self { Self { flag: Arc::new(AtomicBool::new(false)) } }
  pub fn cancel(&self) { self.flag.store(true, Ordering::Relaxed); }
  pub fn is_cancelled(&self) -> bool { self.flag.load(Ordering::Relaxed) }
}

#[derive(Clone)]
pub struct Progress {
  pub done_ops: Arc<AtomicU64>,
  pub done_bytes: Arc<AtomicU64>,
  pub total_ops: Arc<AtomicU64>,
  /// Reserved for byte-level progress tracking (copy/move operations)
  #[allow(dead_code)]
  pub total_bytes: Arc<AtomicU64>,
}
impl Progress {
  pub fn new(total_ops: u64, total_bytes: u64) -> Self {
    Self {
      done_ops: Arc::new(AtomicU64::new(0)),
      done_bytes: Arc::new(AtomicU64::new(0)),
      total_ops: Arc::new(AtomicU64::new(total_ops)),
      total_bytes: Arc::new(AtomicU64::new(total_bytes)),
    }
  }
  pub fn add_done(&self, ops: u64, bytes: u64) {
    self.done_ops.fetch_add(ops, Ordering::Relaxed);
    self.done_bytes.fetch_add(bytes, Ordering::Relaxed);
  }
}

#[allow(dead_code)]
enum Msg {
  Task { bytes_hint: u64, f: TaskFn },
  Close,
}

pub struct WorkerPool {
  tx: SyncSender<Msg>,
  handles: Vec<JoinHandle<()>>,
  cancel: CancelToken,
  first_error: Arc<std::sync::Mutex<Option<anyhow::Error>>>,
}

impl WorkerPool {
  /// `queue_cap` MUST be bounded to prevent memory blow-ups on 50k+ files.
  pub fn new(num_workers: usize, queue_cap: usize, cancel: CancelToken) -> Self {
    let (tx, rx) = sync_channel::<Msg>(queue_cap);
    let rx = Arc::new(std::sync::Mutex::new(rx));
    let first_error = Arc::new(std::sync::Mutex::new(None));

    let mut handles = Vec::with_capacity(num_workers);
    log::info!("[WorkerPool] 🚀 Spawning {} worker threads (queue_cap={})", num_workers, queue_cap);
    
    for worker_id in 0..num_workers {
      let rx2 = rx.clone();
      let cancel2 = cancel.clone();
      let err2 = first_error.clone();
      handles.push(thread::spawn(move || {
        log::debug!("[WorkerPool] 🧵 Worker #{} thread started (thread_id={:?})", worker_id, std::thread::current().id());
        worker_loop(rx2, cancel2, err2)
      }));
    }
    
    log::info!("[WorkerPool] ✅ All {} worker threads started successfully", num_workers);

    Self { tx, handles, cancel, first_error }
  }

  /// Submit a task. If cancelled or already errored, reject new work.
  pub fn submit(&self, bytes_hint: u64, f: TaskFn) -> Result<()> {
    if self.cancel.is_cancelled() {
      return Err(anyhow!("job cancelled"));
    }
    if self.first_error.lock().unwrap().is_some() {
      return Err(anyhow!("job already failed"));
    }
    self.tx.send(Msg::Task { bytes_hint, f }).map_err(|_| anyhow!("queue closed"))?;
    Ok(())
  }

  /// Signal no more tasks.
  pub fn close(&self) {
    // best effort close; ignore errors if workers already down
    let _ = self.tx.send(Msg::Close);
  }

  /// Wait for workers and return first error if any.
  pub fn join(mut self) -> Result<()> {
    // tell all workers to close
    for _ in 0..self.handles.len() {
      let _ = self.tx.send(Msg::Close);
    }
    for h in self.handles.drain(..) {
      let _ = h.join();
    }
    if let Some(e) = self.first_error.lock().unwrap().take() {
      Err(e)
    } else {
      Ok(())
    }
  }
}

fn worker_loop(
  rx: Arc<std::sync::Mutex<Receiver<Msg>>>,
  cancel: CancelToken,
  first_error: Arc<std::sync::Mutex<Option<anyhow::Error>>>,
) {
  loop {
    if cancel.is_cancelled() { break; }

    let msg = {
      // lock only around recv
      let guard = rx.lock().unwrap();
      guard.recv()
    };

    match msg {
      Ok(Msg::Task { f, .. }) => {
        if cancel.is_cancelled() { break; }

        let r = catch_unwind(AssertUnwindSafe(|| (f)()));
        match r {
          Ok(Ok(())) => {}
          Ok(Err(e)) => {
            *first_error.lock().unwrap() = Some(e);
            cancel.cancel();
            break;
          }
          Err(_) => {
            *first_error.lock().unwrap() = Some(anyhow!("panic in worker task"));
            cancel.cancel();
            break;
          }
        }
      }
      Ok(Msg::Close) | Err(_) => break,
    }
  }
}

// ============================================================================
// Unit Tests
// ============================================================================

#[cfg(test)]
mod tests {
  use super::*;
  use std::sync::atomic::{AtomicUsize, Ordering};
  use std::sync::Arc;
  use std::thread;

  // -------------------------------------------------------------------------
  // CancelToken Tests
  // -------------------------------------------------------------------------

  #[test]
  fn test_cancel_token_initial_state() {
    let cancel = CancelToken::new();
    assert!(!cancel.is_cancelled());
  }

  #[test]
  fn test_cancel_token_cancel() {
    let cancel = CancelToken::new();
    cancel.cancel();
    assert!(cancel.is_cancelled());
  }

  #[test]
  fn test_cancel_token_multiple_clones() {
    let cancel = CancelToken::new();
    let clone1 = cancel.clone();
    let clone2 = cancel.clone();
    
    assert!(!clone1.is_cancelled());
    assert!(!clone2.is_cancelled());
    
    cancel.cancel();
    
    assert!(clone1.is_cancelled());
    assert!(clone2.is_cancelled());
  }

  // -------------------------------------------------------------------------
  // Progress Tests
  // -------------------------------------------------------------------------

  #[test]
  fn test_progress_initial_values() {
    let progress = Progress::new(100, 1000);
    assert_eq!(progress.done_ops.load(Ordering::Relaxed), 0);
    assert_eq!(progress.done_bytes.load(Ordering::Relaxed), 0);
    assert_eq!(progress.total_ops.load(Ordering::Relaxed), 100);
    assert_eq!(progress.total_bytes.load(Ordering::Relaxed), 1000);
  }

  #[test]
  fn test_progress_add_done() {
    let progress = Progress::new(100, 1000);
    progress.add_done(5, 50);
    assert_eq!(progress.done_ops.load(Ordering::Relaxed), 5);
    assert_eq!(progress.done_bytes.load(Ordering::Relaxed), 50);
    
    progress.add_done(3, 30);
    assert_eq!(progress.done_ops.load(Ordering::Relaxed), 8);
    assert_eq!(progress.done_bytes.load(Ordering::Relaxed), 80);
  }

  #[test]
  fn test_progress_concurrent_add() {
    let progress = Progress::new(10000, 0);
    let progress_clone = progress.clone();
    
    let handle1 = thread::spawn(move || {
      for _ in 0..1000 {
        progress_clone.add_done(1, 0);
      }
    });
    
    let progress_clone2 = progress.clone();
    let handle2 = thread::spawn(move || {
      for _ in 0..1000 {
        progress_clone2.add_done(1, 0);
      }
    });
    
    handle1.join().unwrap();
    handle2.join().unwrap();
    
    assert_eq!(progress.done_ops.load(Ordering::Relaxed), 2000);
  }

  // -------------------------------------------------------------------------
  // AdaptiveLimiter Tests
  // -------------------------------------------------------------------------

  #[test]
  fn test_limiter_initial_state() {
    let limiter = AdaptiveLimiter::new(4, 1, 8);
    let (allowed, in_flight, max) = limiter.stats();
    assert_eq!(allowed, 4);
    assert_eq!(in_flight, 0);
    assert_eq!(max, 8);
  }

  #[test]
  fn test_limiter_acquire_release() {
    let limiter = AdaptiveLimiter::new(2, 1, 4);
    let cancel = CancelToken::new();
    
    let (_, in_flight_before, _) = limiter.stats();
    assert_eq!(in_flight_before, 0);
    
    {
      let _permit = limiter.acquire(&cancel).unwrap();
      let (_, in_flight_during, _) = limiter.stats();
      assert_eq!(in_flight_during, 1);
    }
    // Permit dropped
    
    let (_, in_flight_after, _) = limiter.stats();
    assert_eq!(in_flight_after, 0);
  }

  #[test]
  fn test_limiter_acquire_cancelled() {
    let limiter = AdaptiveLimiter::new(2, 1, 4);
    let cancel = CancelToken::new();
    cancel.cancel();
    
    let permit = limiter.acquire(&cancel);
    assert!(permit.is_none());
  }

  #[test]
  fn test_limiter_adjust_cpu_high() {
    let limiter = AdaptiveLimiter::new(4, 1, 8);
    
    // CPU > 85% (target 80% + 5%) should reduce workers
    limiter.adjust(90.0, 0.5, false);
    let (allowed, _, _) = limiter.stats();
    assert_eq!(allowed, 3);
  }

  #[test]
  fn test_limiter_adjust_cpu_low() {
    let limiter = AdaptiveLimiter::new(4, 1, 8);
    
    // CPU < 70% (target 80% - 10%) should increase workers
    limiter.adjust(60.0, 0.5, false);
    let (allowed, _, _) = limiter.stats();
    assert_eq!(allowed, 5);
  }

  #[test]
  fn test_limiter_adjust_ram_emergency() {
    let limiter = AdaptiveLimiter::new(4, 2, 8);
    
    // RAM < 15% free = emergency drop to min
    limiter.adjust(50.0, 0.10, false);
    let (allowed, _, _) = limiter.stats();
    assert_eq!(allowed, 2); // min_workers
  }

  #[test]
  fn test_limiter_adjust_ram_warning() {
    let limiter = AdaptiveLimiter::new(4, 1, 8);
    
    // RAM < 20% free should reduce workers
    limiter.adjust(50.0, 0.18, false);
    let (allowed, _, _) = limiter.stats();
    assert_eq!(allowed, 3);
  }

  #[test]
  fn test_limiter_adjust_respects_min_max() {
    let limiter = AdaptiveLimiter::new(8, 2, 8);
    
    // Try to increase beyond max
    limiter.adjust(20.0, 0.8, false);
    let (allowed, _, _) = limiter.stats();
    assert_eq!(allowed, 8); // Can't exceed max
    
    // Now reduce to min
    for _ in 0..10 {
      limiter.adjust(95.0, 0.5, false);
    }
    let (allowed, _, _) = limiter.stats();
    assert_eq!(allowed, 2); // Can't go below min
  }

  // -------------------------------------------------------------------------
  // WorkerPool Tests
  // -------------------------------------------------------------------------

  #[test]
  fn test_pool_submit_and_execute() {
    let cancel = CancelToken::new();
    let pool = WorkerPool::new(2, 10, cancel);
    let counter = Arc::new(AtomicUsize::new(0));
    
    for _ in 0..5 {
      let counter_clone = counter.clone();
      pool.submit(0, Box::new(move || {
        counter_clone.fetch_add(1, Ordering::Relaxed);
        Ok(())
      })).unwrap();
    }
    
    pool.close();
    pool.join().unwrap();
    
    assert_eq!(counter.load(Ordering::Relaxed), 5);
  }

  #[test]
  fn test_pool_cancel_stops_new_work() {
    let cancel = CancelToken::new();
    let pool = WorkerPool::new(1, 10, cancel.clone());
    
    cancel.cancel();
    
    let result = pool.submit(0, Box::new(|| Ok(())));
    assert!(result.is_err());
  }

  #[test]
  fn test_pool_error_cancels_pool() {
    let cancel = CancelToken::new();
    let pool = WorkerPool::new(1, 10, cancel.clone());
    
    pool.submit(0, Box::new(|| {
      Err(anyhow!("intentional error"))
    })).unwrap();
    
    pool.close();
    let result = pool.join();
    
    assert!(result.is_err());
    assert!(cancel.is_cancelled());
  }

  #[test]
  fn test_pool_panic_cancels_pool() {
    let cancel = CancelToken::new();
    let pool = WorkerPool::new(1, 10, cancel.clone());
    
    pool.submit(0, Box::new(|| {
      panic!("intentional panic");
    })).unwrap();
    
    pool.close();
    let result = pool.join();
    
    assert!(result.is_err());
    assert!(cancel.is_cancelled());
  }

  // -------------------------------------------------------------------------
  // Drive Detection Tests (Windows-only)
  // -------------------------------------------------------------------------

  #[cfg(windows)]
  #[test]
  fn test_detect_c_drive() {
    use std::path::Path;
    let drive_type = detect_drive_type(Path::new("C:\\"));
    // Should be either SSD or HDD (DRIVE_FIXED = 3)
    assert!(matches!(drive_type, DriveType::SSD | DriveType::HDD));
  }

  #[cfg(windows)]
  #[test]
  fn test_detect_unc_path() {
    use std::path::Path;
    let drive_type = detect_drive_type(Path::new("\\\\server\\share\\file"));
    assert_eq!(drive_type, DriveType::Network);
  }

  #[test]
  fn test_drive_type_caps() {
    assert_eq!(drive_type_caps(DriveType::HDD), (1, 2));
    assert_eq!(drive_type_caps(DriveType::SSD), (2, 16));
    assert_eq!(drive_type_caps(DriveType::USB), (1, 6));
    assert_eq!(drive_type_caps(DriveType::Network), (2, 8));
    assert_eq!(drive_type_caps(DriveType::Unknown), (1, 8));
  }

  #[test]
  fn test_optimal_workers_respects_caps() {
    use std::path::Path;
    
    // On any drive, optimal_workers should return a reasonable value
    let workers = optimal_workers(Path::new("C:\\"), OpKind::Delete);
    assert!(workers >= 1);
    assert!(workers <= 16);
  }
}
