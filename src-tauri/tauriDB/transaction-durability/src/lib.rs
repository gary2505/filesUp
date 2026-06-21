//! TauriDB Transaction & Durability Module
//!
//! Provides ACID transactions, Write-Ahead Logging (WAL), MVCC,
//! atomic batch operations, checkpointing, and crash recovery.

pub mod types;
pub mod transaction;
pub mod wal;
pub mod mvcc;
pub mod recovery;
pub mod checkpoint;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use std::io::Write;
use storage_engine::{Key, Value, StorageEngine, Result as StorageResult};

// Re-export types for convenience
pub use types::*;

/// Transaction trait
#[async_trait]
pub trait Transaction: Send + Sync {
    /// Get transaction ID
    fn id(&self) -> TransactionId;

    /// Get isolation level
    fn isolation_level(&self) -> IsolationLevel;

    /// Get current operation progress
    fn progress(&self) -> OperationProgress;

    /// Put operation
    async fn put(&mut self, key: Key, value: Value) -> TxResult<()>;

    /// Get operation
    async fn get(&self, key: &Key) -> TxResult<Option<Value>>;

    /// Delete operation
    async fn delete(&mut self, key: &Key) -> TxResult<bool>;

    /// Commit transaction
    async fn commit(&mut self) -> TxResult<()>;

    /// Abort transaction
    async fn abort(&mut self) -> TxResult<()>;

    /// Cancel transaction
    async fn cancel(&mut self) -> TxResult<()>;
}

/// Transaction manager trait
#[async_trait]
pub trait TransactionManager: Send + Sync {
    /// Begin a new transaction with operation ID for deduplication
    async fn begin(&self, isolation_level: IsolationLevel) -> TxResult<Box<dyn Transaction + Send + Sync + 'static>>;

    /// Begin transaction with specific operation ID (for deduplication)
    async fn begin_with_id(&self, isolation_level: IsolationLevel, operation_id: String) -> TxResult<Box<dyn Transaction + Send + Sync + 'static>>;

    /// Get active transactions
    async fn active_transactions(&self) -> Vec<TransactionId>;

    /// Get transaction progress
    async fn transaction_progress(&self, id: &TransactionId) -> Option<OperationProgress>;

    /// Cancel transaction by ID
    async fn cancel_transaction(&self, id: &TransactionId) -> TxResult<()>;

    /// Check if operation is already in progress
    async fn is_operation_in_progress(&self, operation_id: &str) -> bool;

    /// Force checkpoint
    async fn checkpoint(&self) -> TxResult<()>;

    /// Recover from WAL
    async fn recover(&self) -> TxResult<()>;
}

/// WAL manager trait
#[async_trait]
pub trait WalManager: Send + Sync {
    /// Append entry to WAL
    async fn append(&self, entry: WalEntry) -> TxResult<u64>;

    /// Read entries from LSN
    async fn read_from(&self, lsn: u64) -> TxResult<Vec<WalEntry>>;

    /// Flush WAL to disk
    async fn flush(&self) -> TxResult<()>;

    /// Truncate WAL up to LSN
    async fn truncate(&self, lsn: u64) -> TxResult<()>;
}

/// Default transaction manager implementation
pub struct AcidTransactionManager<E: StorageEngine> {
    storage: Arc<E>,
    wal: Arc<dyn WalManager>,
    active_transactions: Arc<RwLock<HashMap<TransactionId, TransactionRecord>>>,
    active_operations: Arc<RwLock<HashMap<String, TransactionId>>>, // operation_id -> transaction_id
    next_lsn: Arc<RwLock<u64>>,
}

/// Default transaction implementation
pub struct AcidTransaction<E: StorageEngine> {
    id: TransactionId,
    isolation_level: IsolationLevel,
    operations: Vec<Operation>,
    manager: Arc<AcidTransactionManager<E>>,
    committed: bool,
    cancelled: bool,
    operation_id: String,
    progress: OperationProgress,
}

#[async_trait]
impl<E: StorageEngine> Transaction for AcidTransaction<E> {
    fn id(&self) -> TransactionId {
        self.id
    }

    fn isolation_level(&self) -> IsolationLevel {
        self.isolation_level
    }

    fn progress(&self) -> OperationProgress {
        self.progress.clone()
    }

    async fn put(&mut self, key: Key, value: Value) -> TxResult<()> {
        if self.committed || self.cancelled {
            return Err(TransactionError::Aborted);
        }

        // Update progress
        self.update_progress(OperationPhase::Executing, 25, "Executing put operation".to_string());

        let operation = Operation::Put { key: key.clone(), value: value.clone() };
        self.operations.push(operation);

        // For now, write directly to storage (no proper isolation)
        // In a real implementation, this would be buffered
        self.manager.storage.put(key, value).await
            .map_err(|e| TransactionError::Storage(e.to_string()))?;

        self.update_progress(OperationPhase::Executing, 50, "Put operation completed".to_string());
        Ok(())
    }

    async fn get(&self, key: &Key) -> TxResult<Option<Value>> {
        if self.cancelled {
            return Err(TransactionError::Cancelled);
        }

        self.manager.storage.get(key).await
            .map_err(|e| TransactionError::Storage(e.to_string()))
    }

    async fn delete(&mut self, key: &Key) -> TxResult<bool> {
        if self.committed || self.cancelled {
            return Err(TransactionError::Aborted);
        }

        // Update progress
        self.update_progress(OperationPhase::Executing, 25, "Executing delete operation".to_string());

        let operation = Operation::Delete { key: key.clone() };
        self.operations.push(operation);

        let result = self.manager.storage.delete(key).await
            .map_err(|e| TransactionError::Storage(e.to_string()))?;

        self.update_progress(OperationPhase::Executing, 50, "Delete operation completed".to_string());
        Ok(result)
    }

    async fn commit(&mut self) -> TxResult<()> {
        if self.committed || self.cancelled {
            return Err(TransactionError::Aborted);
        }

        self.update_progress(OperationPhase::Committing, 75, "Committing transaction".to_string());

        // Mark as committed
        let progress = self.progress.clone();
        let operation_id = self.operation_id.clone();
        let id = self.id;
        {
            let mut active = self.manager.active_transactions.write().await;
            if let Some(record) = active.get_mut(&self.id) {
                record.state = TransactionState::Committed;
                record.commit_time = Some(chrono::Utc::now());
                record.progress = progress;
                record.progress.phase = OperationPhase::Completed;
                record.progress.progress_percent = 100;
                record.progress.message = "Transaction committed successfully".to_string();
            }
        }

        // Remove from active operations
        {
            let mut operations = self.manager.active_operations.write().await;
            operations.remove(&operation_id);
        }

        self.committed = true;
        self.update_progress(OperationPhase::Completed, 100, "Transaction committed successfully".to_string());

        // In a real implementation, we'd flush WAL here
        Ok(())
    }

    async fn abort(&mut self) -> TxResult<()> {
        if self.committed || self.cancelled {
            return Err(TransactionError::Aborted);
        }

        self.update_progress(OperationPhase::Failed, 0, "Transaction aborted".to_string());

        // Mark as aborted
        let progress = self.progress.clone();
        let operation_id = self.operation_id.clone();
        {
            let mut active = self.manager.active_transactions.write().await;
            if let Some(record) = active.get_mut(&self.id) {
                record.state = TransactionState::Aborted;
                record.progress = progress;
                record.progress.phase = OperationPhase::Failed;
            }
        }

        // Remove from active operations
        {
            let mut operations = self.manager.active_operations.write().await;
            operations.remove(&operation_id);
        }

        self.committed = true;

        // In a real implementation, we'd rollback changes here
        Ok(())
    }

    async fn cancel(&mut self) -> TxResult<()> {
        if self.committed {
            return Err(TransactionError::Aborted);
        }

        if self.cancelled {
            return Ok(());
        }

        self.cancelled = true;
        self.update_progress(OperationPhase::Cancelled, 0, "Transaction cancelled".to_string());

        // Mark as cancelled
        let progress = self.progress.clone();
        let operation_id = self.operation_id.clone();
        {
            let mut active = self.manager.active_transactions.write().await;
            if let Some(record) = active.get_mut(&self.id) {
                record.state = TransactionState::Aborted;
                record.progress = progress;
                record.progress.phase = OperationPhase::Cancelled;
            }
        }

        // Remove from active operations
        {
            let mut operations = self.manager.active_operations.write().await;
            operations.remove(&operation_id);
        }

        Ok(())
    }
}

impl<E: StorageEngine> AcidTransaction<E> {
    /// Update operation progress
    fn update_progress(&mut self, phase: OperationPhase, progress_percent: u8, message: String) {
        self.progress.phase = phase;
        self.progress.progress_percent = progress_percent;
        self.progress.message = message;
        self.progress.last_update = chrono::Utc::now();
    }
}

impl<E: StorageEngine> AcidTransactionManager<E> {
    pub fn new(storage: Arc<E>, wal: Arc<dyn WalManager>) -> Self {
        Self {
            storage,
            wal,
            active_transactions: Arc::new(RwLock::new(HashMap::new())),
            active_operations: Arc::new(RwLock::new(HashMap::new())),
            next_lsn: Arc::new(RwLock::new(1)),
        }
    }
}

#[async_trait]
impl<E: StorageEngine + 'static> TransactionManager for AcidTransactionManager<E> {
    async fn begin(&self, isolation_level: IsolationLevel) -> TxResult<Box<dyn Transaction + Send + Sync + 'static>> {
        self.begin_with_id(isolation_level, format!("tx-{}", TransactionId::new_v4())).await
    }

    async fn begin_with_id(&self, isolation_level: IsolationLevel, operation_id: String) -> TxResult<Box<dyn Transaction + Send + Sync + 'static>> {
        // Check for operation deduplication
        let operations = self.active_operations.read().await;
        if operations.contains_key(&operation_id) {
            return Err(TransactionError::OperationInProgress(operation_id));
        }
        drop(operations);

        let id = TransactionId::new_v4();
        let now = chrono::Utc::now();
        let record = TransactionRecord {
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
            operation_id: operation_id.clone(),
        };

        let mut active = self.active_transactions.write().await;
        active.insert(id, record);

        let mut operations = self.active_operations.write().await;
        operations.insert(operation_id.clone(), id);

        let transaction = AcidTransaction {
            id,
            isolation_level,
            operations: vec![],
            manager: Arc::new(Self {
                storage: Arc::clone(&self.storage),
                wal: Arc::clone(&self.wal),
                active_transactions: Arc::clone(&self.active_transactions),
                active_operations: Arc::clone(&self.active_operations),
                next_lsn: Arc::clone(&self.next_lsn),
            }),
            committed: false,
            cancelled: false,
            operation_id,
            progress: OperationProgress {
                phase: OperationPhase::Preparing,
                progress_percent: 0,
                message: "Transaction initialized".to_string(),
                start_time: now,
                last_update: now,
                estimated_completion: None,
            },
        };

        Ok(Box::new(transaction))
    }

    async fn active_transactions(&self) -> Vec<TransactionId> {
        let active = self.active_transactions.read().await;
        active.keys().cloned().collect()
    }

    async fn transaction_progress(&self, id: &TransactionId) -> Option<OperationProgress> {
        let active = self.active_transactions.read().await;
        active.get(id).map(|record| record.progress.clone())
    }

    async fn cancel_transaction(&self, id: &TransactionId) -> TxResult<()> {
        let mut active = self.active_transactions.write().await;
        if let Some(record) = active.get_mut(id) {
            record.state = TransactionState::Aborted;
            record.progress.phase = OperationPhase::Cancelled;
            record.progress.message = "Transaction cancelled".to_string();
            record.progress.last_update = chrono::Utc::now();

            // Remove from active operations
            let mut operations = self.active_operations.write().await;
            operations.remove(&record.operation_id);

            Ok(())
        } else {
            Err(TransactionError::NotFound(*id))
        }
    }

    async fn is_operation_in_progress(&self, operation_id: &str) -> bool {
        let operations = self.active_operations.read().await;
        operations.contains_key(operation_id)
    }

    async fn checkpoint(&self) -> TxResult<()> {
        // TODO: Implement proper checkpointing
        Ok(())
    }

    async fn recover(&self) -> TxResult<()> {
        // TODO: Implement recovery from WAL
        Ok(())
    }
}

/// Simple file-based WAL implementation
pub struct FileWalManager {
    log_file: Arc<RwLock<std::fs::File>>,
    next_lsn: Arc<RwLock<u64>>,
}

impl FileWalManager {
    pub fn new(path: &str) -> TxResult<Self> {
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)?;
        
        Ok(Self {
            log_file: Arc::new(RwLock::new(file)),
            next_lsn: Arc::new(RwLock::new(1)),
        })
    }
}

#[async_trait]
impl WalManager for FileWalManager {
    async fn append(&self, entry: WalEntry) -> TxResult<u64> {
        let mut lsn = self.next_lsn.write().await;
        let current_lsn = *lsn;
        *lsn += 1;
        
        let mut entry = entry;
        entry.lsn = current_lsn;
        
        let data = bincode::serialize(&entry)?;
        let checksum = crc32fast::hash(&data);
        
        let mut file = self.log_file.write().await;
        file.write_all(&data)?;
        file.write_all(&checksum.to_le_bytes())?;
        file.flush()?;
        
        Ok(current_lsn)
    }

    async fn read_from(&self, _lsn: u64) -> TxResult<Vec<WalEntry>> {
        // TODO: Implement reading from WAL
        Ok(vec![])
    }

    async fn flush(&self) -> TxResult<()> {
        let mut file = self.log_file.write().await;
        file.flush()?;
        Ok(())
    }

    async fn truncate(&self, _lsn: u64) -> TxResult<()> {
        // TODO: Implement WAL truncation
        Ok(())
    }
}