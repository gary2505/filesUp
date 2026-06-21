//! TauriDB Configuration & Lifecycle Module
//!
//! Manages global configuration, lifecycle events,
//! auto-configuration for cluster setup.

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Global configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalConfig {
    pub data_dir: PathBuf,
    pub log_level: String,
    pub max_memory_mb: usize,
    pub enable_cluster: bool,
    pub cluster_port: u16,
    pub backup_schedule: Option<String>,
}

/// Lifecycle events
#[derive(Debug, Clone)]
pub enum LifecycleEvent {
    Starting,
    Started,
    Stopping,
    Stopped,
    ConfigReloaded,
    ClusterJoined,
    ClusterLeft,
}

/// Lifecycle manager trait
#[async_trait]
pub trait LifecycleManager: Send + Sync {
    /// Load configuration
    async fn load_config(&self) -> Result<GlobalConfig, ConfigError>;

    /// Save configuration
    async fn save_config(&self, config: GlobalConfig) -> Result<(), ConfigError>;

    /// Emit lifecycle event
    async fn emit_event(&self, event: LifecycleEvent);

    /// Subscribe to events
    async fn subscribe_events(&self) -> tokio::sync::broadcast::Receiver<LifecycleEvent>;
}

/// Configuration errors
#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("Config file not found")]
    NotFound,
    #[error("Parse error: {0}")]
    Parse(#[from] toml::de::Error),
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
}

/// Default lifecycle implementation
pub struct TauriDbLifecycleManager {
    config_path: PathBuf,
    event_sender: tokio::sync::broadcast::Sender<LifecycleEvent>,
}

impl TauriDbLifecycleManager {
    pub fn new(config_path: PathBuf) -> Self {
        let (tx, _) = tokio::sync::broadcast::channel(100);
        Self {
            config_path,
            event_sender: tx,
        }
    }
}

#[async_trait]
impl LifecycleManager for TauriDbLifecycleManager {
    async fn load_config(&self) -> Result<GlobalConfig, ConfigError> {
        // TODO: Load from file
        Ok(GlobalConfig {
            data_dir: PathBuf::from("./data"),
            log_level: "info".to_string(),
            max_memory_mb: 1024,
            enable_cluster: false,
            cluster_port: 8080,
            backup_schedule: None,
        })
    }

    async fn save_config(&self, _config: GlobalConfig) -> Result<(), ConfigError> {
        // TODO: Save to file
        Ok(())
    }

    async fn emit_event(&self, event: LifecycleEvent) {
        let _ = self.event_sender.send(event);
    }

    async fn subscribe_events(&self) -> tokio::sync::broadcast::Receiver<LifecycleEvent> {
        self.event_sender.subscribe()
    }
}