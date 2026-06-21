//! Alerting system for TauriDB monitoring
//!
//! Provides threshold-based alerting, alert management, and
//! notification capabilities for system health monitoring.

use crate::{AlertSeverity, MonitoringError, MonResult};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

/// Alert definition with threshold and condition
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertDefinition {
    pub id: String,
    pub name: String,
    pub description: String,
    pub severity: AlertSeverity,
    pub metric_name: String,
    pub condition: AlertCondition,
    pub threshold: f64,
    pub enabled: bool,
    pub cooldown_seconds: u64, // Minimum time between alerts
}

/// Alert condition types
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum AlertCondition {
    GreaterThan,
    LessThan,
    Equal,
    NotEqual,
    GreaterThanOrEqual,
    LessThanOrEqual,
}

/// Active alert instance
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Alert {
    pub id: String,
    pub definition_id: String,
    pub name: String,
    pub description: String,
    pub severity: AlertSeverity,
    pub metric_name: String,
    pub current_value: f64,
    pub threshold: f64,
    pub condition: AlertCondition,
    pub triggered_at: DateTime<Utc>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub acknowledged: bool,
    pub acknowledged_by: Option<String>,
    pub acknowledged_at: Option<DateTime<Utc>>,
}

/// Alert manager for handling alert definitions and active alerts
pub struct AlertManager {
    definitions: RwLock<HashMap<String, AlertDefinition>>,
    active_alerts: RwLock<HashMap<String, Alert>>,
    alert_history: RwLock<Vec<Alert>>,
    max_history: usize,
}

impl AlertManager {
    /// Create new alert manager
    pub fn new(max_history: usize) -> Self {
        Self {
            definitions: RwLock::new(HashMap::new()),
            active_alerts: RwLock::new(HashMap::new()),
            alert_history: RwLock::new(Vec::new()),
            max_history,
        }
    }

    /// Add alert definition
    pub async fn add_definition(&self, definition: AlertDefinition) -> MonResult<()> {
        let mut definitions = self.definitions.write().await;
        definitions.insert(definition.id.clone(), definition);
        Ok(())
    }

    /// Remove alert definition
    pub async fn remove_definition(&self, id: &str) -> MonResult<()> {
        let mut definitions = self.definitions.write().await;
        if definitions.remove(id).is_some() {
            Ok(())
        } else {
            Err(MonitoringError::Alert(
                format!("Alert definition '{}' not found", id)
            ))
        }
    }

    /// Get alert definition
    pub async fn get_definition(&self, id: &str) -> Option<AlertDefinition> {
        let definitions = self.definitions.read().await;
        definitions.get(id).cloned()
    }

    /// Get all alert definitions
    pub async fn get_all_definitions(&self) -> Vec<AlertDefinition> {
        let definitions = self.definitions.read().await;
        definitions.values().cloned().collect()
    }

    /// Enable/disable alert definition
    pub async fn set_definition_enabled(&self, id: &str, enabled: bool) -> MonResult<()> {
        let mut definitions = self.definitions.write().await;
        if let Some(definition) = definitions.get_mut(id) {
            definition.enabled = enabled;
            Ok(())
        } else {
            Err(MonitoringError::Alert(
                format!("Alert definition '{}' not found", id)
            ))
        }
    }

    /// Evaluate metric against alert definitions and trigger alerts
    pub async fn evaluate_metric(&self, metric_name: &str, value: f64) -> MonResult<Vec<Alert>> {
        let definitions = self.definitions.read().await;
        let mut active_alerts = self.active_alerts.write().await;
        let mut new_alerts = Vec::new();

        for definition in definitions.values() {
            if !definition.enabled || definition.metric_name != metric_name {
                continue;
            }

            let should_trigger = match definition.condition {
                AlertCondition::GreaterThan => value > definition.threshold,
                AlertCondition::LessThan => value < definition.threshold,
                AlertCondition::Equal => (value - definition.threshold).abs() < f64::EPSILON,
                AlertCondition::NotEqual => (value - definition.threshold).abs() >= f64::EPSILON,
                AlertCondition::GreaterThanOrEqual => value >= definition.threshold,
                AlertCondition::LessThanOrEqual => value <= definition.threshold,
            };

            if should_trigger {
                // Check if alert is already active and within cooldown
                if let Some(existing_alert) = active_alerts.get(&definition.id) {
                    let time_since_trigger = Utc::now() - existing_alert.triggered_at;
                    if time_since_trigger.num_seconds() < definition.cooldown_seconds as i64 {
                        continue; // Still in cooldown
                    }
                }

                // Create new alert
                let alert = Alert {
                    id: format!("{}_{}", definition.id, Utc::now().timestamp()),
                    definition_id: definition.id.clone(),
                    name: definition.name.clone(),
                    description: definition.description.clone(),
                    severity: definition.severity,
                    metric_name: metric_name.to_string(),
                    current_value: value,
                    threshold: definition.threshold,
                    condition: definition.condition.clone(),
                    triggered_at: Utc::now(),
                    resolved_at: None,
                    acknowledged: false,
                    acknowledged_by: None,
                    acknowledged_at: None,
                };

                active_alerts.insert(definition.id.clone(), alert.clone());
                new_alerts.push(alert);
            } else {
                // Check if we need to resolve an existing alert
                if let Some(existing_alert) = active_alerts.get_mut(&definition.id) {
                    if existing_alert.resolved_at.is_none() {
                        existing_alert.resolved_at = Some(Utc::now());
                    }
                }
            }
        }

        Ok(new_alerts)
    }

    /// Get active alerts
    pub async fn get_active_alerts(&self) -> Vec<Alert> {
        let active_alerts = self.active_alerts.read().await;
        active_alerts.values().cloned().collect()
    }

    /// Get active alerts by severity
    pub async fn get_active_alerts_by_severity(&self, severity: AlertSeverity) -> Vec<Alert> {
        let active_alerts = self.active_alerts.read().await;
        active_alerts
            .values()
            .filter(|alert| alert.severity == severity && alert.resolved_at.is_none())
            .cloned()
            .collect()
    }

    /// Acknowledge alert
    pub async fn acknowledge_alert(&self, alert_id: &str, acknowledged_by: &str) -> MonResult<()> {
        let mut active_alerts = self.active_alerts.write().await;
        if let Some(alert) = active_alerts.get_mut(alert_id) {
            alert.acknowledged = true;
            alert.acknowledged_by = Some(acknowledged_by.to_string());
            alert.acknowledged_at = Some(Utc::now());
            Ok(())
        } else {
            Err(MonitoringError::Alert(
                format!("Alert '{}' not found", alert_id)
            ))
        }
    }

    /// Resolve alert manually
    pub async fn resolve_alert(&self, alert_id: &str) -> MonResult<()> {
        let mut active_alerts = self.active_alerts.write().await;
        if let Some(alert) = active_alerts.get_mut(alert_id) {
            alert.resolved_at = Some(Utc::now());
            Ok(())
        } else {
            Err(MonitoringError::Alert(
                format!("Alert '{}' not found", alert_id)
            ))
        }
    }

    /// Archive resolved alerts to history
    pub async fn archive_resolved_alerts(&self) -> MonResult<usize> {
        let mut active_alerts = self.active_alerts.write().await;
        let mut alert_history = self.alert_history.write().await;

        let resolved_alerts: Vec<_> = active_alerts
            .values()
            .filter(|alert| alert.resolved_at.is_some())
            .cloned()
            .collect();

        let count = resolved_alerts.len();

        for alert in resolved_alerts {
            active_alerts.remove(&alert.definition_id);
            alert_history.push(alert);
        }

        // Maintain history size limit
        if alert_history.len() > self.max_history {
            let excess = alert_history.len() - self.max_history;
            alert_history.drain(0..excess);
        }

        Ok(count)
    }

    /// Get alert history
    pub async fn get_alert_history(&self, limit: Option<usize>) -> Vec<Alert> {
        let alert_history = self.alert_history.read().await;
        let mut history: Vec<_> = alert_history.iter().cloned().collect();
        history.sort_by(|a, b| b.triggered_at.cmp(&a.triggered_at));

        if let Some(limit) = limit {
            history.truncate(limit);
        }

        history
    }

    /// Clear alert history
    pub async fn clear_history(&self) {
        let mut alert_history = self.alert_history.write().await;
        alert_history.clear();
    }
}

/// Alert notifier trait for sending notifications
#[async_trait]
pub trait AlertNotifier: Send + Sync {
    /// Send alert notification
    async fn notify(&self, alert: &Alert) -> MonResult<()>;

    /// Send alert resolution notification
    async fn notify_resolution(&self, alert: &Alert) -> MonResult<()>;
}

/// Console alert notifier (for development/testing)
pub struct ConsoleAlertNotifier;

#[async_trait]
impl AlertNotifier for ConsoleAlertNotifier {
    async fn notify(&self, alert: &Alert) -> MonResult<()> {
        println!(
            "🚨 ALERT [{}] {}: {} (value: {:.2}, threshold: {:.2})",
            match alert.severity {
                AlertSeverity::Info => "INFO",
                AlertSeverity::Warning => "WARN",
                AlertSeverity::Critical => "CRIT",
            },
            alert.name,
            alert.description,
            alert.current_value,
            alert.threshold
        );
        Ok(())
    }

    async fn notify_resolution(&self, alert: &Alert) -> MonResult<()> {
        println!(
            "✅ ALERT RESOLVED [{}] {}: {}",
            match alert.severity {
                AlertSeverity::Info => "INFO",
                AlertSeverity::Warning => "WARN",
                AlertSeverity::Critical => "CRIT",
            },
            alert.name,
            alert.description
        );
        Ok(())
    }
}

/// Predefined alert definitions for common database metrics
pub fn create_default_alert_definitions() -> Vec<AlertDefinition> {
    vec![
        AlertDefinition {
            id: "high_cpu_usage".to_string(),
            name: "High CPU Usage".to_string(),
            description: "CPU usage is above 80%".to_string(),
            severity: AlertSeverity::Warning,
            metric_name: "cpu_usage_percent".to_string(),
            condition: AlertCondition::GreaterThan,
            threshold: 80.0,
            enabled: true,
            cooldown_seconds: 300, // 5 minutes
        },
        AlertDefinition {
            id: "high_memory_usage".to_string(),
            name: "High Memory Usage".to_string(),
            description: "Memory usage is above 90%".to_string(),
            severity: AlertSeverity::Critical,
            metric_name: "memory_usage_percent".to_string(),
            condition: AlertCondition::GreaterThan,
            threshold: 90.0,
            enabled: true,
            cooldown_seconds: 60, // 1 minute
        },
        AlertDefinition {
            id: "low_cache_hit_rate".to_string(),
            name: "Low Cache Hit Rate".to_string(),
            description: "Cache hit rate is below 50%".to_string(),
            severity: AlertSeverity::Warning,
            metric_name: "cache_hit_rate".to_string(),
            condition: AlertCondition::LessThan,
            threshold: 50.0,
            enabled: true,
            cooldown_seconds: 600, // 10 minutes
        },
        AlertDefinition {
            id: "high_transaction_latency".to_string(),
            name: "High Transaction Latency".to_string(),
            description: "Average transaction latency is above 100ms".to_string(),
            severity: AlertSeverity::Warning,
            metric_name: "average_transaction_time_ms".to_string(),
            condition: AlertCondition::GreaterThan,
            threshold: 100.0,
            enabled: true,
            cooldown_seconds: 300, // 5 minutes
        },
        AlertDefinition {
            id: "disk_space_low".to_string(),
            name: "Low Disk Space".to_string(),
            description: "Disk usage is above 90%".to_string(),
            severity: AlertSeverity::Critical,
            metric_name: "disk_usage_percent".to_string(),
            condition: AlertCondition::GreaterThan,
            threshold: 90.0,
            enabled: true,
            cooldown_seconds: 3600, // 1 hour
        },
    ]
}