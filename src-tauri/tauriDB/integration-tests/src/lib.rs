//! Basic integration test for TauriDB components

use std::sync::Arc;
use storage_engine::{HybridStorageEngine, StorageEngine, StorageConfig, Value};
use transaction_durability::{AcidTransactionManager, FileWalManager, TransactionManager, IsolationLevel};

#[tokio::test]
async fn test_basic_storage_operations() {
    // Create storage engine
    let config = StorageConfig {
        max_memory_mb: 10,
        spill_threshold_mb: 5,
        persistent_path: None, // In-memory only
        enable_compression: false,
    };

    let storage = Arc::new(HybridStorageEngine::init(config).await.unwrap());

    // Test basic operations
    let key = b"test_key".to_vec();
    let value = Value::Document(serde_json::json!({"name": "test", "value": 42}));

    // Put
    storage.put(key.clone(), value.clone()).await.unwrap();

    // Get
    let retrieved = storage.get(&key).await.unwrap().unwrap();
    // Compare JSON strings to avoid floating point precision issues
    assert_eq!(serde_json::to_string(&retrieved).unwrap(), serde_json::to_string(&value).unwrap());

    // Exists
    assert!(storage.exists(&key).await.unwrap());

    // Delete
    assert!(storage.delete(&key).await.unwrap());

    // Should not exist anymore
    assert!(!storage.exists(&key).await.unwrap());
}

#[tokio::test]
async fn test_transaction_operations() {
    // Create storage engine
    let config = StorageConfig {
        max_memory_mb: 10,
        spill_threshold_mb: 5,
        persistent_path: None,
        enable_compression: false,
    };

    let storage = Arc::new(HybridStorageEngine::init(config).await.unwrap());

    // Create WAL manager
    let wal = Arc::new(FileWalManager::new("test_wal.log").unwrap());

    // Create transaction manager
    let tx_manager = AcidTransactionManager::new(storage, wal);

    // Begin transaction
    let mut tx = tx_manager.begin(IsolationLevel::ReadCommitted).await.unwrap();

    // Put some data
    let key = b"tx_key".to_vec();
    let value = Value::Document(serde_json::json!({"tx": "test"}));
    tx.put(key.clone(), value.clone()).await.unwrap();

    // Get the data
    let retrieved = tx.get(&key).await.unwrap().unwrap();
    // Compare JSON strings to avoid floating point precision issues
    assert_eq!(serde_json::to_string(&retrieved).unwrap(), serde_json::to_string(&value).unwrap());

    // Commit
    tx.commit().await.unwrap();

    println!("Transaction test passed!");
}