//! Memory eviction module

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use storage_engine::{Key, StorageEngine};

/// Eviction candidate
#[derive(Debug, Clone)]
pub struct EvictionCandidate {
    pub key: Key,
    pub access_count: u64,
    pub last_access: chrono::DateTime<chrono::Utc>,
    pub size_bytes: usize,
}

/// Memory eviction manager
#[async_trait]
pub trait EvictionManager: Send + Sync {
    /// Find candidates for eviction
    async fn find_candidates(&self, target_bytes: usize) -> crate::MemResult<Vec<EvictionCandidate>>;

    /// Execute eviction of candidates
    async fn evict(&self, candidates: Vec<EvictionCandidate>) -> crate::MemResult<usize>;

    /// Update access statistics for a key
    async fn update_access(&self, key: &Key) -> crate::MemResult<()>;
}

/// LRU eviction manager
pub struct LruEvictionManager<E: StorageEngine> {
    storage: Arc<E>,
    access_stats: Arc<RwLock<HashMap<Key, (u64, chrono::DateTime<chrono::Utc>, usize)>>>,
}

impl<E: StorageEngine> LruEvictionManager<E> {
    pub fn new(storage: Arc<E>) -> Self {
        Self {
            storage,
            access_stats: Arc::new(RwLock::new(HashMap::new())),
        }
    }
}

#[async_trait]
impl<E: StorageEngine + 'static> EvictionManager for LruEvictionManager<E> {
    async fn find_candidates(&self, target_bytes: usize) -> crate::MemResult<Vec<EvictionCandidate>> {
        let stats = self.access_stats.read().await;

        let mut candidates: Vec<_> = stats.iter()
            .map(|(key, (access_count, last_access, size_bytes))| EvictionCandidate {
                key: key.clone(),
                access_count: *access_count,
                last_access: *last_access,
                size_bytes: *size_bytes,
            })
            .collect();

        // Sort by last access time (LRU)
        candidates.sort_by(|a, b| a.last_access.cmp(&b.last_access));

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

    async fn evict(&self, candidates: Vec<EvictionCandidate>) -> crate::MemResult<usize> {
        let mut evicted_count = 0;

        for candidate in candidates {
            // Remove from storage
            if self.storage.delete(&candidate.key).await.is_ok() {
                evicted_count += 1;
            }

            // Remove from access stats
            let mut stats = self.access_stats.write().await;
            stats.remove(&candidate.key);
        }

        Ok(evicted_count)
    }

    async fn update_access(&self, key: &Key) -> crate::MemResult<()> {
        let mut stats = self.access_stats.write().await;

        let entry = stats.entry(key.clone()).or_insert((0, chrono::Utc::now(), 0));
        entry.0 += 1; // increment access count
        entry.1 = chrono::Utc::now(); // update last access

        // TODO: Estimate size - for now use a default
        entry.2 = 1024; // 1KB default

        Ok(())
    }
}