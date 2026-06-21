//! Dashboard and visualization for TauriDB monitoring
//!
//! Provides dashboard configuration, metric visualization,
//! and real-time monitoring interfaces.

use crate::{DatabaseMetrics, TransactionMetrics, StorageMetrics, SystemMetrics, Alert, AlertSeverity};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Dashboard configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardConfig {
    pub id: String,
    pub name: String,
    pub description: String,
    pub refresh_interval_seconds: u64,
    pub panels: Vec<PanelConfig>,
    pub alerts_enabled: bool,
    pub auto_refresh: bool,
}

/// Panel configuration for dashboard
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PanelConfig {
    pub id: String,
    pub title: String,
    pub panel_type: PanelType,
    pub metrics: Vec<String>, // Metric names to display
    pub width: u32,
    pub height: u32,
    pub position: PanelPosition,
    pub config: HashMap<String, String>, // Panel-specific configuration
}

/// Panel position on dashboard
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PanelPosition {
    pub x: u32,
    pub y: u32,
}

/// Panel types
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum PanelType {
    LineChart,
    BarChart,
    Gauge,
    Table,
    StatusIndicator,
    AlertList,
}

/// Dashboard data for rendering
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardData {
    pub config: DashboardConfig,
    pub database_metrics: DatabaseMetrics,
    pub transaction_metrics: TransactionMetrics,
    pub storage_metrics: StorageMetrics,
    pub system_metrics: SystemMetrics,
    pub active_alerts: Vec<Alert>,
    pub last_updated: chrono::DateTime<chrono::Utc>,
}

/// Dashboard manager
pub struct DashboardManager {
    dashboards: HashMap<String, DashboardConfig>,
}

impl DashboardManager {
    /// Create new dashboard manager
    pub fn new() -> Self {
        Self {
            dashboards: HashMap::new(),
        }
    }

    /// Add dashboard configuration
    pub fn add_dashboard(&mut self, config: DashboardConfig) {
        self.dashboards.insert(config.id.clone(), config);
    }

    /// Get dashboard configuration
    pub fn get_dashboard(&self, id: &str) -> Option<&DashboardConfig> {
        self.dashboards.get(id)
    }

    /// Get all dashboard configurations
    pub fn get_all_dashboards(&self) -> Vec<&DashboardConfig> {
        self.dashboards.values().collect()
    }

    /// Remove dashboard
    pub fn remove_dashboard(&mut self, id: &str) -> bool {
        self.dashboards.remove(id).is_some()
    }

    /// Create default database overview dashboard
    pub fn create_default_dashboard() -> DashboardConfig {
        DashboardConfig {
            id: "default".to_string(),
            name: "Database Overview".to_string(),
            description: "Default dashboard showing key database metrics".to_string(),
            refresh_interval_seconds: 30,
            alerts_enabled: true,
            auto_refresh: true,
            panels: vec![
                PanelConfig {
                    id: "operations_chart".to_string(),
                    title: "Operations per Second".to_string(),
                    panel_type: PanelType::LineChart,
                    metrics: vec![
                        "operations_per_second".to_string(),
                        "read_operations".to_string(),
                        "write_operations".to_string(),
                    ],
                    width: 6,
                    height: 4,
                    position: PanelPosition { x: 0, y: 0 },
                    config: HashMap::new(),
                },
                PanelConfig {
                    id: "latency_gauge".to_string(),
                    title: "Average Latency".to_string(),
                    panel_type: PanelType::Gauge,
                    metrics: vec!["average_latency_ms".to_string()],
                    width: 3,
                    height: 3,
                    position: PanelPosition { x: 6, y: 0 },
                    config: HashMap::from([
                        ("max_value".to_string(), "1000".to_string()),
                        ("unit".to_string(), "ms".to_string()),
                    ]),
                },
                PanelConfig {
                    id: "cache_hit_rate".to_string(),
                    title: "Cache Hit Rate".to_string(),
                    panel_type: PanelType::Gauge,
                    metrics: vec!["cache_hit_rate".to_string()],
                    width: 3,
                    height: 3,
                    position: PanelPosition { x: 9, y: 0 },
                    config: HashMap::from([
                        ("max_value".to_string(), "100".to_string()),
                        ("unit".to_string(), "%".to_string()),
                    ]),
                },
                PanelConfig {
                    id: "system_resources".to_string(),
                    title: "System Resources".to_string(),
                    panel_type: PanelType::Table,
                    metrics: vec![
                        "cpu_usage_percent".to_string(),
                        "memory_used_bytes".to_string(),
                        "disk_used_bytes".to_string(),
                    ],
                    width: 6,
                    height: 4,
                    position: PanelPosition { x: 0, y: 4 },
                    config: HashMap::new(),
                },
                PanelConfig {
                    id: "transaction_status".to_string(),
                    title: "Transaction Status".to_string(),
                    panel_type: PanelType::StatusIndicator,
                    metrics: vec![
                        "active_transactions".to_string(),
                        "transactions_committed".to_string(),
                        "transactions_aborted".to_string(),
                    ],
                    width: 6,
                    height: 2,
                    position: PanelPosition { x: 6, y: 4 },
                    config: HashMap::new(),
                },
                PanelConfig {
                    id: "active_alerts".to_string(),
                    title: "Active Alerts".to_string(),
                    panel_type: PanelType::AlertList,
                    metrics: vec![],
                    width: 12,
                    height: 3,
                    position: PanelPosition { x: 0, y: 6 },
                    config: HashMap::new(),
                },
            ],
        }
    }

    /// Create performance monitoring dashboard
    pub fn create_performance_dashboard() -> DashboardConfig {
        DashboardConfig {
            id: "performance".to_string(),
            name: "Performance Monitoring".to_string(),
            description: "Detailed performance metrics and bottlenecks".to_string(),
            refresh_interval_seconds: 10,
            alerts_enabled: true,
            auto_refresh: true,
            panels: vec![
                PanelConfig {
                    id: "latency_percentiles".to_string(),
                    title: "Latency Percentiles".to_string(),
                    panel_type: PanelType::LineChart,
                    metrics: vec![
                        "p95_latency_ms".to_string(),
                        "p99_latency_ms".to_string(),
                        "average_latency_ms".to_string(),
                    ],
                    width: 8,
                    height: 4,
                    position: PanelPosition { x: 0, y: 0 },
                    config: HashMap::from([
                        ("time_range".to_string(), "1h".to_string()),
                    ]),
                },
                PanelConfig {
                    id: "throughput".to_string(),
                    title: "Throughput".to_string(),
                    panel_type: PanelType::BarChart,
                    metrics: vec![
                        "operations_per_second".to_string(),
                        "transactions_per_second".to_string(),
                    ],
                    width: 4,
                    height: 4,
                    position: PanelPosition { x: 8, y: 0 },
                    config: HashMap::new(),
                },
                PanelConfig {
                    id: "storage_performance".to_string(),
                    title: "Storage I/O".to_string(),
                    panel_type: PanelType::LineChart,
                    metrics: vec![
                        "bytes_written".to_string(),
                        "bytes_read".to_string(),
                        "cache_hits".to_string(),
                        "cache_misses".to_string(),
                    ],
                    width: 6,
                    height: 4,
                    position: PanelPosition { x: 0, y: 4 },
                    config: HashMap::new(),
                },
                PanelConfig {
                    id: "lock_contention".to_string(),
                    title: "Lock Contention".to_string(),
                    panel_type: PanelType::Gauge,
                    metrics: vec!["lock_wait_time_ms".to_string()],
                    width: 3,
                    height: 3,
                    position: PanelPosition { x: 6, y: 4 },
                    config: HashMap::from([
                        ("max_value".to_string(), "1000".to_string()),
                        ("unit".to_string(), "ms".to_string()),
                    ]),
                },
                PanelConfig {
                    id: "deadlocks".to_string(),
                    title: "Deadlock Count".to_string(),
                    panel_type: PanelType::StatusIndicator,
                    metrics: vec!["deadlock_count".to_string()],
                    width: 3,
                    height: 3,
                    position: PanelPosition { x: 9, y: 4 },
                    config: HashMap::new(),
                },
            ],
        }
    }
}

/// Dashboard renderer trait
#[async_trait]
pub trait DashboardRenderer {
    /// Render dashboard to HTML
    async fn render_html(&self, data: &DashboardData) -> String;

    /// Render dashboard to JSON
    async fn render_json(&self, data: &DashboardData) -> String;

    /// Get dashboard configuration
    fn get_config(&self) -> &DashboardConfig;
}

/// HTML dashboard renderer
pub struct HtmlDashboardRenderer {
    config: DashboardConfig,
}

impl HtmlDashboardRenderer {
    pub fn new(config: DashboardConfig) -> Self {
        Self { config }
    }

    /// Generate HTML for a panel
    fn render_panel(&self, panel: &PanelConfig, data: &DashboardData) -> String {
        let mut html = format!(
            r#"<div class="panel" style="grid-column: {} / span {}; grid-row: {} / span {};">
                <h3>{}</h3>
                <div class="panel-content">
            "#,
            panel.position.x + 1,
            panel.width,
            panel.position.y + 1,
            panel.height,
            panel.title
        );

        match panel.panel_type {
            PanelType::Gauge => {
                for metric in &panel.metrics {
                    let value = self.get_metric_value(data, metric);
                    let max_value = panel.config.get("max_value").unwrap_or(&"100".to_string()).parse::<f64>().unwrap_or(100.0);
                    let unit = panel.config.get("unit").unwrap_or(&"".to_string());
                    let percentage = (value / max_value * 100.0).min(100.0);

                    html.push_str(&format!(
                        r#"<div class="gauge">
                            <div class="gauge-value">{:.1}{}</div>
                            <div class="gauge-bar">
                                <div class="gauge-fill" style="width: {:.1}%"></div>
                            </div>
                        </div>"#,
                        value, unit, percentage
                    ));
                }
            }
            PanelType::StatusIndicator => {
                for metric in &panel.metrics {
                    let value = self.get_metric_value(data, metric);
                    let status_class = if value > 0.0 { "status-active" } else { "status-inactive" };

                    html.push_str(&format!(
                        r#"<div class="status-indicator {}">
                            <span class="status-label">{}</span>
                            <span class="status-value">{:.0}</span>
                        </div>"#,
                        status_class, metric, value
                    ));
                }
            }
            PanelType::AlertList => {
                html.push_str(r#"<div class="alert-list">"#);
                for alert in &data.active_alerts {
                    let severity_class = match alert.severity {
                        AlertSeverity::Info => "alert-info",
                        AlertSeverity::Warning => "alert-warning",
                        AlertSeverity::Critical => "alert-critical",
                    };

                    html.push_str(&format!(
                        r#"<div class="alert {}">
                            <span class="alert-severity">{:?}</span>
                            <span class="alert-message">{}</span>
                        </div>"#,
                        severity_class, alert.severity, alert.description
                    ));
                }
                html.push_str("</div>");
            }
            _ => {
                html.push_str(&format!("<div class='placeholder'>{} visualization</div>", panel.panel_type.as_str()));
            }
        }

        html.push_str("</div></div>");
        html
    }

    /// Get metric value from dashboard data
    fn get_metric_value(&self, data: &DashboardData, metric: &str) -> f64 {
        match metric {
            "operations_per_second" => data.database_metrics.operations_per_second,
            "read_operations" => data.database_metrics.read_operations as f64,
            "write_operations" => data.database_metrics.write_operations as f64,
            "average_latency_ms" => data.database_metrics.average_latency_ms,
            "p95_latency_ms" => data.database_metrics.p95_latency_ms,
            "p99_latency_ms" => data.database_metrics.p99_latency_ms,
            "cache_hit_rate" => data.database_metrics.cache_hit_rate,
            "cpu_usage_percent" => data.system_metrics.cpu_usage_percent,
            "memory_used_bytes" => data.system_metrics.memory_used_bytes as f64,
            "disk_used_bytes" => data.system_metrics.disk_used_bytes as f64,
            "active_transactions" => data.transaction_metrics.active_transactions as f64,
            "transactions_committed" => data.transaction_metrics.transactions_committed as f64,
            "transactions_aborted" => data.transaction_metrics.transactions_aborted as f64,
            "deadlock_count" => data.transaction_metrics.deadlock_count as f64,
            "lock_wait_time_ms" => data.transaction_metrics.lock_wait_time_ms,
            "bytes_written" => data.storage_metrics.bytes_written as f64,
            "bytes_read" => data.storage_metrics.bytes_read as f64,
            "cache_hits" => data.storage_metrics.cache_hits as f64,
            "cache_misses" => data.storage_metrics.cache_misses as f64,
            _ => 0.0,
        }
    }
}

impl PanelType {
    pub fn as_str(&self) -> &'static str {
        match self {
            PanelType::LineChart => "Line Chart",
            PanelType::BarChart => "Bar Chart",
            PanelType::Gauge => "Gauge",
            PanelType::Table => "Table",
            PanelType::StatusIndicator => "Status",
            PanelType::AlertList => "Alerts",
        }
    }
}

#[async_trait]
impl DashboardRenderer for HtmlDashboardRenderer {
    async fn render_html(&self, data: &DashboardData) -> String {
        let mut html = format!(
            r#"<!DOCTYPE html>
<html>
<head>
    <title>{} - TauriDB Dashboard</title>
    <style>
        body {{ font-family: Arial, sans-serif; margin: 20px; background: #f5f5f5; }}
        .dashboard {{ display: grid; grid-template-columns: repeat(12, 1fr); gap: 20px; }}
        .panel {{ background: white; border-radius: 8px; padding: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }}
        .panel h3 {{ margin-top: 0; color: #333; }}
        .gauge {{ text-align: center; }}
        .gauge-value {{ font-size: 2em; font-weight: bold; color: #007bff; }}
        .gauge-bar {{ width: 100%; height: 20px; background: #e9ecef; border-radius: 10px; margin: 10px 0; }}
        .gauge-fill {{ height: 100%; background: linear-gradient(90deg, #28a745, #ffc107, #dc3545); border-radius: 10px; }}
        .status-indicator {{ display: flex; justify-content: space-between; align-items: center; padding: 10px; margin: 5px 0; border-radius: 4px; }}
        .status-active {{ background: #d4edda; border: 1px solid #c3e6cb; }}
        .status-inactive {{ background: #f8d7da; border: 1px solid #f5c6cb; }}
        .alert-list {{ max-height: 200px; overflow-y: auto; }}
        .alert {{ padding: 8px; margin: 4px 0; border-radius: 4px; }}
        .alert-info {{ background: #d1ecf1; border: 1px solid #bee5eb; }}
        .alert-warning {{ background: #fff3cd; border: 1px solid #ffeaa7; }}
        .alert-critical {{ background: #f8d7da; border: 1px solid #f5c6cb; }}
        .placeholder {{ text-align: center; color: #666; padding: 40px; }}
    </style>
</head>
<body>
    <h1>{}</h1>
    <p>Last updated: {}</p>
    <div class="dashboard">
    "#,
            self.config.name,
            self.config.name,
            data.last_updated.format("%Y-%m-%d %H:%M:%S UTC")
        );

        for panel in &self.config.panels {
            html.push_str(&self.render_panel(panel, data));
        }

        html.push_str("</div></body></html>");
        html
    }

    async fn render_json(&self, data: &DashboardData) -> String {
        serde_json::to_string_pretty(data).unwrap_or_else(|_| "{}".to_string())
    }

    fn get_config(&self) -> &DashboardConfig {
        &self.config
    }
}