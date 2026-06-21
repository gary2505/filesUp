//! Memory management policies

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

/// Memory limit configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryLimits {
    pub max_memory_mb: u64,
    pub spill_threshold_mb: u64,
    pub emergency_threshold_mb: u64,
}

/// Memory management policy
#[async_trait]
pub trait MemoryPolicy: Send + Sync {
    /// Check if memory usage exceeds limits
    async fn check_limits(&self, current_usage_mb: u64) -> PolicyAction;

    /// Get memory limits
    fn limits(&self) -> &MemoryLimits;
}

/// Policy action result
#[derive(Debug, Clone)]
pub enum PolicyAction {
    /// No action needed
    None,
    /// Start spilling to disk
    Spill { target_mb: u64 },
    /// Aggressive eviction needed
    Evict { target_mb: u64 },
    /// Emergency: reject new operations
    Reject,
}

/// Adaptive memory policy
pub struct AdaptiveMemoryPolicy {
    limits: MemoryLimits,
    adaptive_factor: f64,
}

impl AdaptiveMemoryPolicy {
    pub fn new(limits: MemoryLimits) -> Self {
        Self {
            limits,
            adaptive_factor: 1.0,
        }
    }

    /// Adjust policy based on system load
    pub fn adjust_for_load(&mut self, system_load: f64) {
        // Increase thresholds under high load to be more conservative
        self.adaptive_factor = 1.0 + (system_load - 0.5).max(0.0);
    }
}

#[async_trait]
impl MemoryPolicy for AdaptiveMemoryPolicy {
    async fn check_limits(&self, current_usage_mb: u64) -> PolicyAction {
        let spill_threshold = (self.limits.spill_threshold_mb as f64 * self.adaptive_factor) as u64;
        let emergency_threshold = (self.limits.emergency_threshold_mb as f64 * self.adaptive_factor) as u64;

        if current_usage_mb >= emergency_threshold {
            PolicyAction::Reject
        } else if current_usage_mb >= spill_threshold {
            let target_mb = current_usage_mb - spill_threshold;
            PolicyAction::Spill { target_mb }
        } else if current_usage_mb >= self.limits.max_memory_mb {
            let target_mb = current_usage_mb - self.limits.max_memory_mb;
            PolicyAction::Evict { target_mb }
        } else {
            PolicyAction::None
        }
    }

    fn limits(&self) -> &MemoryLimits {
        &self.limits
    }
}