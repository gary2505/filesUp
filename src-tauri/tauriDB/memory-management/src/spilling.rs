//! Data spilling to disk

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use storage_engine::{Key, Value, StorageEngine};

/// Spill candidate
#[derive(Debug, Clone)]
pub struct SpillCandidate {
    pub key: Key,
    pub value: Value,
    pub access_frequency: f64,
    pub size_bytes: usize,
}

/// Disk spilling manager
#[async_trait]
pub trait SpillManager: Send + Sync {
    /// Find candidates for spilling to disk
    async fn find_spill_candidates(&self, target_bytes: usize) -> crate::MemResult<Vec<SpillCandidate>>;

    /// Spill data to disk storage
    async fn spill_to_disk(&self, candidates: Vec<SpillCandidate>) -> crate::MemResult<usize>;

    /// Load spilled data back to memory
    async fn load_from_disk(&self, keys: Vec<Key>) -> crate::MemResult<usize>;
}

/// Default spill manager
pub struct DefaultSpillManager<E: StorageEngine> {
    memory_storage: Arc<E>,
    disk_storage: Arc<E>, // Could be a different storage engine for disk
    spill_stats: Arc<RwLock<HashMap<Key, (f64, usize)>>>, // key -> (access_freq, size)
}

impl<E: StorageEngine> DefaultSpillManager<E> {
    pub fn new(memory_storage: Arc<E>, disk_storage: Arc<E>) -> Self {
        Self {
            memory_storage,
            disk_storage,
            spill_stats: Arc::new(RwLock::new(HashMap::new())),
        }
    }
}

#[async_trait]
impl<E: StorageEngine + 'static> SpillManager for DefaultSpillManager<E> {
    async fn find_spill_candidates(&self, target_bytes: usize) -> crate::MemResult<Vec<SpillCandidate>> {
        let stats = self.spill_stats.read().await;

        let mut candidates = Vec::new();
        
        // Check each key asynchronously
        for (key, (access_freq, size_bytes)) in stats.iter() {
            if let Ok(Some(value)) = self.memory_storage.get(key).await {
                candidates.push(SpillCandidate {
                    key: key.clone(),
                    value,
                    access_frequency: *access_freq,
                    size_bytes: *size_bytes,
                });
            }
        }

        // Sort by access frequency (spill least frequently accessed first)
        candidates.sort_by(|a, b| a.access_frequency.partial_cmp(&b.access_frequency).unwrap());

        let mut selected = Vec::new();
        let mut total_bytes = 0;

        for candidate in candidates {
            if total_bytes >= target_bytes {
                break;
            }
            total_bytes += candidate.size_bytes;
            selected.push(candidate);
        }

        Ok(selected)
    }

    async fn spill_to_disk(&self, candidates: Vec<SpillCandidate>) -> crate::MemResult<usize> {
        let mut spilled_count = 0;

        for candidate in candidates {
            // Store in disk storage
            if self.disk_storage.put(candidate.key.clone(), candidate.value).await.is_ok() {
                // Remove from memory storage
                let _ = self.memory_storage.delete(&candidate.key).await;
                spilled_count += 1;
            }
        }

        Ok(spilled_count)
    }

    async fn load_from_disk(&self, keys: Vec<Key>) -> crate::MemResult<usize> {
        let mut loaded_count = 0;

        for key in keys {
            // Try to load from disk
            if let Ok(Some(value)) = self.disk_storage.get(&key).await {
                // Store back in memory
                if self.memory_storage.put(key, value).await.is_ok() {
                    loaded_count += 1;
                }
            }
        }

        Ok(loaded_count)
    }
}