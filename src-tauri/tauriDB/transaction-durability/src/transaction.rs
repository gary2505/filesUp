//! Transaction module for TauriDB
//!
//! This module contains transaction-specific logic and utilities.

use crate::types::{TransactionId, IsolationLevel, TransactionState, Operation, TransactionRecord, OperationProgress, OperationPhase};

/// Transaction utilities
pub struct TransactionUtils;

impl TransactionUtils {
    /// Generate a new transaction ID
    pub fn new_id() -> TransactionId {
        TransactionId::new_v4()
    }

    /// Create a new transaction record
    pub fn create_record(id: TransactionId, isolation_level: IsolationLevel, operation_id: String) -> TransactionRecord {
        let now = chrono::Utc::now();
        TransactionRecord {
            id,
            operations: vec![],
            state: TransactionState::Active,
            start_time: now,
            commit_time: None,
            progress: OperationProgress {
                phase: OperationPhase::Preparing,
                progress_percent: 0,
                message: "Transaction initialized".to_string(),
                start_time: now,
                last_update: now,
                estimated_completion: None,
            },
            operation_id,
        }
    }
}