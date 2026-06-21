//! Cancel Registry - Cooperative cancellation for async operations
//!
//! Provides a global registry for tracking and cancelling in-flight operations:
//! 1. Register operation with unique request_id
//! 2. Frontend can send cancel_operation command
//! 3. Backend checks periodically if cancelled
//! 4. Return E_CANCELED error to gracefully abort
//!
//! Part of the bulletproof GPS (Global Priority Scheduler) system.
//!
//! Usage:
//! ```rust
//! use crate::cancel::{register_op, canceled, cleanup_op};
//!
//! #[tauri::command]
//! pub async fn my_command(path: String, request_id: String) -> Result<Vec<Item>, String> {
//!     let handle = register_op(&request_id);
//!     
//!     for (i, item) in items.iter().enumerate() {
//!         // Check cancellation every 200 items
//!         if i % 200 == 0 && canceled(&handle).await {
//!             cleanup_op(&request_id);
//!             return Err("E_CANCELED".to_string());
//!         }
//!         
//!         // Process item...
//!         
//!         // Yield every 200 items
//!         if i % 200 == 0 {
//!             tokio::task::yield_now().await;
//!         }
//!     }
//!     
//!     cleanup_op(&request_id);
//!     Ok(results)
//! }
//! ```

use dashmap::DashMap;
use once_cell::sync::Lazy;
use std::sync::Arc;
use tokio::sync::Notify;

/// Handle for a cancellable operation
///
/// Internally uses a Notify to signal cancellation across async tasks.
#[derive(Clone)]
pub struct OpHandle(Arc<Notify>);

/// Global registry of in-flight operations
///
/// Maps request_id (String) → OpHandle
/// Thread-safe via DashMap (lock-free concurrent hash map)
static OPS: Lazy<DashMap<String, OpHandle>> = Lazy::new(DashMap::new);

/// Register a new operation with the given ID
///
/// Call this at the start of every cancellable operation.
/// Returns a handle that can be checked for cancellation.
///
/// # Arguments
/// * `id` - Unique request_id (usually UUID from frontend)
///
/// # Returns
/// OpHandle that can be passed to `canceled()` to check status
pub fn register_op(id: &str) -> OpHandle {
    let handle = OpHandle(Arc::new(Notify::new()));
    OPS.insert(id.to_string(), handle.clone());
    // eprintln!("[cancel] Registered operation: {}", id);
    handle
}

/// Cancel an operation by ID
///
/// Call this from the cancel_operation command when frontend requests cancellation.
/// Notifies all tasks waiting on this handle.
///
/// # Arguments
/// * `id` - Request ID to cancel
pub fn cancel_op(id: &str) {
    if let Some((_, handle)) = OPS.remove(id) {
        handle.0.notify_waiters();
        // eprintln!("[cancel] ✅ Cancelled operation: {}", id);
    } else {
        // eprintln!("[cancel] ⚠️  Operation not found (may be complete): {}", id);
    }
}

/// Check if operation was cancelled (non-blocking)
///
/// Use this in tight loops to check if frontend requested cancellation.
/// Performs zero-timeout check (instant return, no blocking).
///
/// # Arguments
/// * `handle` - OpHandle from `register_op()`
///
/// # Returns
/// true if cancelled, false if still active
///
/// # Example
/// ```rust
/// for (i, item) in items.iter().enumerate() {
///     if i % 200 == 0 && canceled(&handle).await {
///         return Err("E_CANCELED".to_string());
///     }
///     // process item...
/// }
/// ```
pub async fn canceled(handle: &OpHandle) -> bool {
    use tokio::time::{timeout, Duration};

    // Zero timeout = instant check, no blocking
    timeout(Duration::from_millis(0), handle.0.notified())
        .await
        .is_ok()
}

/// Cleanup operation from registry
///
/// Call this when operation completes (success or error).
/// Removes from registry to prevent memory leaks.
///
/// # Arguments
/// * `id` - Request ID to cleanup
pub fn cleanup_op(id: &str) {
    if OPS.remove(id).is_some() {
        // eprintln!("[cancel] Cleaned up operation: {}", id);
    }
}

/// Tauri command handler for cancellation requests
///
/// Invoked by frontend via `invoke('cancel_operation', { request_id })`
///
/// # Arguments
/// * `request_id` - ID of operation to cancel
///
/// # Returns
/// Ok(()) always (cancellation is best-effort)
#[tauri::command]
pub async fn cancel_operation(request_id: String) -> Result<(), String> {
    cancel_op(&request_id);
    Ok(())
}
