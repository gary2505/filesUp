//! Common types for the transaction-durability crate

use serde::{Deserialize, Serialize};
use storage_engine::Key;
use storage_engine::Value;

/// Transaction ID
pub type TransactionId = uuid::Uuid;

/// Transaction isolation level
#[derive(Debug, Clone, Copy)]
pub enum IsolationLevel {
    ReadUncommitted,
    ReadCommitted,
    RepeatableRead,
    Serializable,
}

/// Transaction state
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum TransactionState {
    Active,
    Committed,
    Aborted,
    Preparing,
}

/// Transaction operation
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Operation {
    Put { key: Key, value: Value },
    Delete { key: Key },
}

/// Operation phase for progress tracking
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum OperationPhase {
    Queued,
    Preparing,
    Executing,
    Committing,
    Completed,
    Failed,
    Cancelled,
}

/// Operation progress information
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OperationProgress {
    pub phase: OperationPhase,
    pub progress_percent: u8, // 0-100
    pub message: String,
    pub start_time: chrono::DateTime<chrono::Utc>,
    pub last_update: chrono::DateTime<chrono::Utc>,
    pub estimated_completion: Option<chrono::DateTime<chrono::Utc>>,
}

/// Transaction record with operation tracking
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransactionRecord {
    pub id: TransactionId,
    pub operations: Vec<Operation>,
    pub state: TransactionState,
    pub start_time: chrono::DateTime<chrono::Utc>,
    pub commit_time: Option<chrono::DateTime<chrono::Utc>>,
    pub progress: OperationProgress,
    pub operation_id: String, // For deduplication and tracking
}

/// WAL entry
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalEntry {
    pub lsn: u64, // Log Sequence Number
    pub transaction_id: TransactionId,
    pub operation: Operation,
    pub timestamp: chrono::DateTime<chrono::Utc>,
}

/// Transaction manager errors
#[derive(Debug, thiserror::Error)]
pub enum TransactionError {
    #[error("Transaction not found: {0}")]
    NotFound(TransactionId),
    #[error("Transaction conflict")]
    Conflict,
    #[error("Transaction aborted")]
    Aborted,
    #[error("Transaction cancelled")]
    Cancelled,
    #[error("Serialization error: {0}")]
    Serialization(#[from] bincode::Error),
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Storage error: {0}")]
    Storage(String),
    #[error("WAL error: {0}")]
    Wal(String),
    #[error("Operation already in progress: {0}")]
    OperationInProgress(String),
}

/// Transaction result
pub type TxResult<T> = std::result::Result<T, TransactionError>;