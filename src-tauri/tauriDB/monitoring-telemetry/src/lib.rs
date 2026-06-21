//! TauriDB Monitoring & Telemetry Module
//!
//! Provides real-time metrics collection, distributed tracing,
//! alerts and recommendations for each node in the cluster.

pub mod metrics;
pub mod tracing;
pub mod alerts;
pub mod dashboard;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use storage_engine::StorageStats;

/// Node metrics combining all monitoring data
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeMetrics {
    pub node_id: String,
    pub system: SystemMetrics,
    pub storage: StorageStats,
    pub transactions_per_sec: f64,
    pub queries_per_sec: f64,
    pub replication_lag_ms: u64,
    pub cache_hit_rate: f64,
    pub uptime_seconds: u64,
}

/// Re-export key types for external use
pub use metrics::{MetricsRegistry, DatabaseMetrics, TransactionMetrics, StorageMetrics, SystemMetrics, MetricsCollector, DefaultMetricsCollector};
pub use tracing::{Tracer, TraceId, SpanId, Span, SpanContext, GLOBAL_TRACER};
pub use alerts::{AlertManager, AlertDefinition, Alert, AlertCondition, AlertNotifier, ConsoleAlertNotifier, create_default_alert_definitions};
pub use dashboard::{DashboardManager, DashboardConfig, DashboardData, DashboardRenderer, HtmlDashboardRenderer};

/// Metric types
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum MetricType {
    Counter,
    Gauge,
    Histogram,
}

/// Metric value
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetricValue {
    pub name: String,
    pub value: f64,
    pub labels: HashMap<String, String>,
    pub timestamp: chrono::DateTime<chrono::Utc>,
}

/// Alert severity
#[derive(Debug, Clone, Copy)]
pub enum AlertSeverity {
    Info,
    Warning,
    Critical,
}

/// Monitoring errors
#[derive(Debug, thiserror::Error)]
pub enum MonitoringError {
    #[error("Metrics collection failed: {0}")]
    CollectionFailed(String),
    #[error("Tracing error: {0}")]
    Tracing(String),
    #[error("Alert error: {0}")]
    Alert(String),
}

/// Monitoring result
pub type MonResult<T> = std::result::Result<T, MonitoringError>;

/// Unified monitoring service that combines all monitoring capabilities
pub struct MonitoringService {
    metrics_registry: Arc<metrics::MetricsRegistry>,
    tracer: Arc<tracing::Tracer>,
    alert_manager: alerts::AlertManager,
    dashboard_manager: dashboard::DashboardManager,
}

impl MonitoringService {
    /// Create new monitoring service
    pub fn new() -> Self {
        let metrics_registry = Arc::new(metrics::MetricsRegistry::new(10000));
        let tracer = Arc::new(tracing::Tracer::new(10000));
        let alert_manager = alerts::AlertManager::new(1000);
        let mut dashboard_manager = dashboard::DashboardManager::new();

        // Add default dashboards
        dashboard_manager.add_dashboard(dashboard::DashboardManager::create_default_dashboard());
        dashboard_manager.add_dashboard(dashboard::DashboardManager::create_performance_dashboard());

        Self {
            metrics_registry,
            tracer,
            alert_manager,
            dashboard_manager,
        }
    }

    /// Get metrics registry
    pub fn metrics(&self) -> Arc<metrics::MetricsRegistry> {
        Arc::clone(&self.metrics_registry)
    }

    /// Get tracer
    pub fn tracer(&self) -> Arc<tracing::Tracer> {
        Arc::clone(&self.tracer)
    }

    /// Get alert manager
    pub fn alerts(&self) -> &alerts::AlertManager {
        &self.alert_manager
    }

    /// Get dashboard manager
    pub fn dashboards(&self) -> &dashboard::DashboardManager {
        &self.dashboard_manager
    }

    /// Initialize default alert definitions
    pub async fn init_default_alerts(&self) -> MonResult<()> {
        let definitions = alerts::create_default_alert_definitions();
        for definition in definitions {
            self.alert_manager.add_definition(definition).await?;
        }
        Ok(())
    }

    /// Collect all metrics and evaluate alerts
    pub async fn collect_and_evaluate(&self, collector: &impl metrics::MetricsCollector) -> MonResult<Vec<alerts::Alert>> {
        // Collect metrics
        let db_metrics = collector.collect_database_metrics().await?;
        let tx_metrics = collector.collect_transaction_metrics().await?;
        let storage_metrics = collector.collect_storage_metrics().await?;
        let sys_metrics = collector.collect_system_metrics().await?;

        // Register metrics
        self.register_database_metrics(&db_metrics).await?;
        self.register_transaction_metrics(&tx_metrics).await?;
        self.register_storage_metrics(&storage_metrics).await?;
        self.register_system_metrics(&sys_metrics).await?;

        // Evaluate alerts
        let mut all_alerts = Vec::new();

        // Evaluate key metrics for alerts
        let alerts = self.alert_manager.evaluate_metric("cpu_usage_percent", sys_metrics.cpu_usage_percent).await?;
        all_alerts.extend(alerts);

        let memory_usage_percent = (sys_metrics.memory_used_bytes as f64 / sys_metrics.memory_total_bytes as f64) * 100.0;
        let alerts = self.alert_manager.evaluate_metric("memory_usage_percent", memory_usage_percent).await?;
        all_alerts.extend(alerts);

        let alerts = self.alert_manager.evaluate_metric("cache_hit_rate", db_metrics.cache_hit_rate).await?;
        all_alerts.extend(alerts);

        let alerts = self.alert_manager.evaluate_metric("average_transaction_time_ms", tx_metrics.average_transaction_time_ms).await?;
        all_alerts.extend(alerts);

        let disk_usage_percent = (sys_metrics.disk_used_bytes as f64 / sys_metrics.disk_total_bytes as f64) * 100.0;
        let alerts = self.alert_manager.evaluate_metric("disk_usage_percent", disk_usage_percent).await?;
        all_alerts.extend(alerts);

        Ok(all_alerts)
    }

    /// Register database metrics
    async fn register_database_metrics(&self, metrics: &metrics::DatabaseMetrics) -> MonResult<()> {
        self.metrics_registry.register(
            "operations_total".to_string(),
            MetricType::Counter,
            metrics.operations_total as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        self.metrics_registry.register(
            "operations_per_second".to_string(),
            MetricType::Gauge,
            metrics.operations_per_second,
            HashMap::new()
        ).await?;

        self.metrics_registry.register(
            "read_operations".to_string(),
            MetricType::Counter,
            metrics.read_operations as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        self.metrics_registry.register(
            "write_operations".to_string(),
            MetricType::Counter,
            metrics.write_operations as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        self.metrics_registry.register(
            "average_latency_ms".to_string(),
            MetricType::Gauge,
            metrics.average_latency_ms,
            HashMap::new()
        ).await?;

        self.metrics_registry.register(
            "cache_hit_rate".to_string(),
            MetricType::Gauge,
            metrics.cache_hit_rate,
            HashMap::new()
        ).await?;

        Ok(())
    }

    /// Register transaction metrics
    async fn register_transaction_metrics(&self, metrics: &metrics::TransactionMetrics) -> MonResult<()> {
        self.metrics_registry.register(
            "active_transactions".to_string(),
            MetricType::Gauge,
            metrics.active_transactions as f64,
            HashMap::new()
        ).await?;

        self.metrics_registry.register(
            "average_transaction_time_ms".to_string(),
            MetricType::Gauge,
            metrics.average_transaction_time_ms,
            HashMap::new()
        ).await?;

        self.metrics_registry.register(
            "lock_wait_time_ms".to_string(),
            MetricType::Gauge,
            metrics.lock_wait_time_ms,
            HashMap::new()
        ).await?;

        self.metrics_registry.register(
            "deadlock_count".to_string(),
            MetricType::Counter,
            metrics.deadlock_count as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        Ok(())
    }

    /// Register storage metrics
    async fn register_storage_metrics(&self, metrics: &metrics::StorageMetrics) -> MonResult<()> {
        self.metrics_registry.register(
            "bytes_written".to_string(),
            MetricType::Counter,
            metrics.bytes_written as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        self.metrics_registry.register(
            "bytes_read".to_string(),
            MetricType::Counter,
            metrics.bytes_read as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        self.metrics_registry.register(
            "cache_hits".to_string(),
            MetricType::Counter,
            metrics.cache_hits as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        self.metrics_registry.register(
            "cache_misses".to_string(),
            MetricType::Counter,
            metrics.cache_misses as f64,
            HashMap::from([("type".to_string(), "counter".to_string())])
        ).await?;

        Ok(())
    }

    /// Register system metrics
    async fn register_system_metrics(&self, metrics: &metrics::SystemMetrics) -> MonResult<()> {
        self.metrics_registry.register(
            "cpu_usage_percent".to_string(),
            MetricType::Gauge,
            metrics.cpu_usage_percent,
            HashMap::new()
        ).await?;

        self.metrics_registry.register(
            "memory_used_bytes".to_string(),
            MetricType::Gauge,
            metrics.memory_used_bytes as f64,
            HashMap::new()
        ).await?;

        self.metrics_registry.register(
            "disk_used_bytes".to_string(),
            MetricType::Gauge,
            metrics.disk_used_bytes as f64,
            HashMap::new()
        ).await?;

        Ok(())
    }

    /// Generate dashboard data
    pub async fn generate_dashboard_data(&self, collector: &impl metrics::MetricsCollector) -> MonResult<dashboard::DashboardData> {
        let db_metrics = collector.collect_database_metrics().await?;
        let tx_metrics = collector.collect_transaction_metrics().await?;
        let storage_metrics = collector.collect_storage_metrics().await?;
        let sys_metrics = collector.collect_system_metrics().await?;
        let active_alerts = self.alert_manager.get_active_alerts().await;

        // Use default dashboard for now
        let config = self.dashboard_manager.get_dashboard("default")
            .cloned()
            .unwrap_or_else(|| dashboard::DashboardManager::create_default_dashboard());

        Ok(dashboard::DashboardData {
            config,
            database_metrics: db_metrics,
            transaction_metrics: tx_metrics,
            storage_metrics,
            system_metrics: sys_metrics,
            active_alerts,
            last_updated: chrono::Utc::now(),
        })
    }
}

/// Global monitoring service instance
pub static GLOBAL_MONITORING: once_cell::sync::Lazy<Arc<MonitoringService>> =
    once_cell::sync::Lazy::new(|| Arc::new(MonitoringService::new()));

/// Convenience functions for global monitoring service
pub mod global {
    use super::*;

    pub async fn init_default_alerts() -> MonResult<()> {
        GLOBAL_MONITORING.init_default_alerts().await
    }

    pub fn metrics() -> Arc<metrics::MetricsRegistry> {
        GLOBAL_MONITORING.metrics()
    }

    pub fn tracer() -> Arc<tracing::Tracer> {
        GLOBAL_MONITORING.tracer()
    }

    pub fn alerts() -> &'static alerts::AlertManager {
        GLOBAL_MONITORING.alerts()
    }

    pub fn dashboards() -> &'static dashboard::DashboardManager {
        GLOBAL_MONITORING.dashboards()
    }
}

/// Tracer trait for distributed tracing
#[async_trait]
pub trait DistributedTracer: Send + Sync {
    /// Start a new trace span
    async fn start_span(&self, name: &str, parent: Option<&str>) -> MonResult<String>;

    /// End a span
    async fn end_span(&self, span_id: &str) -> MonResult<()>;

    /// Add event to span
    async fn add_event(&self, span_id: &str, event: &str) -> MonResult<()>;

    /// Get trace data
    async fn get_trace(&self, trace_id: &str) -> MonResult<TraceData>;
}

/// Alert manager trait
#[async_trait]
pub trait AlertManager: Send + Sync {
    /// Check for alerts
    async fn check_alerts(&self, metrics: &NodeMetrics) -> MonResult<Vec<Alert>>;

    /// Acknowledge alert
    async fn acknowledge_alert(&self, alert_id: &str) -> MonResult<()>;

    /// Get active alerts
    async fn active_alerts(&self) -> MonResult<Vec<Alert>>;
}

/// Trace data
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TraceData {
    pub trace_id: String,
    pub spans: Vec<SpanData>,
}

/// Span data
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpanData {
    pub span_id: String,
    pub name: String,
    pub start_time: chrono::DateTime<chrono::Utc>,
    pub end_time: Option<chrono::DateTime<chrono::Utc>>,
    pub events: Vec<String>,
}

/// Default monitoring implementation
pub struct TauriDbMonitor {
    node_id: String,
    // Implementation details
}

#[async_trait]
impl MetricsCollector for TauriDbMonitor {
    async fn collect(&self) -> MonResult<NodeMetrics> {
        // TODO: Implement metrics collection
        Ok(NodeMetrics {
            node_id: self.node_id.clone(),
            system: SystemMetrics {
                timestamp: chrono::Utc::now(),
                ram_used_mb: 0,
                ram_total_mb: 0,
                cpu_usage_percent: 0.0,
                disk_io_read_mb: 0,
                disk_io_write_mb: 0,
            },
            storage: StorageStats {
                total_keys: 0,
                memory_usage_mb: 0,
                persistent_size_mb: 0,
                cache_hit_rate: 0.0,
            },
            transactions_per_sec: 0.0,
            queries_per_sec: 0.0,
            replication_lag_ms: 0,
            cache_hit_rate: 0.0,
            uptime_seconds: 0,
        })
    }

    async fn get_metric(&self, _name: &str) -> MonResult<Option<MetricValue>> {
        // TODO: Implement get metric
        Ok(None)
    }

    async fn record(&self, _metric: MetricValue) -> MonResult<()> {
        // TODO: Implement record
        Ok(())
    }
}