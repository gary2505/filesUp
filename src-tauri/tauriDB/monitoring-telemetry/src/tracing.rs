//! Distributed tracing for TauriDB operations
//!
//! Provides request tracing, span management, and correlation IDs
//! for tracking operations across the database system.

use crate::{MonitoringError, MonResult};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;
use uuid::Uuid;

/// Trace ID for correlating related operations
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TraceId(pub String);

impl TraceId {
    /// Generate a new trace ID
    pub fn new() -> Self {
        Self(Uuid::new_v4().to_string())
    }

    /// Create from string
    pub fn from_string(s: String) -> Self {
        Self(s)
    }
}

impl Default for TraceId {
    fn default() -> Self {
        Self::new()
    }
}

/// Span ID for identifying individual operations within a trace
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct SpanId(pub String);

impl SpanId {
    /// Generate a new span ID
    pub fn new() -> Self {
        Self(Uuid::new_v4().to_string())
    }
}

impl Default for SpanId {
    fn default() -> Self {
        Self::new()
    }
}

/// Span represents a single operation within a trace
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Span {
    pub trace_id: TraceId,
    pub span_id: SpanId,
    pub parent_span_id: Option<SpanId>,
    pub name: String,
    pub start_time: DateTime<Utc>,
    pub end_time: Option<DateTime<Utc>>,
    pub duration_ms: Option<f64>,
    pub tags: HashMap<String, String>,
    pub events: Vec<SpanEvent>,
    pub status: SpanStatus,
}

/// Span event for logging within a span
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpanEvent {
    pub timestamp: DateTime<Utc>,
    pub name: String,
    pub attributes: HashMap<String, String>,
}

/// Span status
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum SpanStatus {
    Ok,
    Error,
    Unset,
}

/// Active span context
#[derive(Debug, Clone)]
pub struct SpanContext {
    pub trace_id: TraceId,
    pub span_id: SpanId,
    pub parent_span_id: Option<SpanId>,
}

/// Tracer for creating and managing spans
pub struct Tracer {
    spans: RwLock<HashMap<SpanId, Span>>,
    max_spans: usize,
}

impl Tracer {
    /// Create new tracer
    pub fn new(max_spans: usize) -> Self {
        Self {
            spans: RwLock::new(HashMap::new()),
            max_spans,
        }
    }

    /// Start a new root span
    pub async fn start_span(&self, name: &str) -> MonResult<SpanContext> {
        self.start_child_span(name, None).await
    }

    /// Start a child span
    pub async fn start_child_span(&self, name: &str, parent_context: Option<&SpanContext>) -> MonResult<SpanContext> {
        let mut spans = self.spans.write().await;

        if spans.len() >= self.max_spans {
            // Remove oldest completed spans
            let completed_spans: Vec<_> = spans
                .iter()
                .filter(|(_, span)| span.end_time.is_some())
                .map(|(id, _)| *id)
                .collect();

            for span_id in completed_spans.into_iter().take(10) {
                spans.remove(&span_id);
            }

            if spans.len() >= self.max_spans {
                return Err(MonitoringError::Tracing(
                    "Maximum spans limit reached".to_string()
                ));
            }
        }

        let trace_id = parent_context
            .map(|ctx| ctx.trace_id.clone())
            .unwrap_or_else(|| TraceId::new());

        let span_id = SpanId::new();
        let parent_span_id = parent_context.map(|ctx| ctx.span_id.clone());

        let span = Span {
            trace_id: trace_id.clone(),
            span_id: span_id.clone(),
            parent_span_id: parent_span_id.clone(),
            name: name.to_string(),
            start_time: Utc::now(),
            end_time: None,
            duration_ms: None,
            tags: HashMap::new(),
            events: Vec::new(),
            status: SpanStatus::Unset,
        };

        spans.insert(span_id.clone(), span);

        Ok(SpanContext {
            trace_id,
            span_id,
            parent_span_id,
        })
    }

    /// End a span
    pub async fn end_span(&self, context: &SpanContext) -> MonResult<()> {
        let mut spans = self.spans.write().await;

        if let Some(span) = spans.get_mut(&context.span_id) {
            let end_time = Utc::now();
            let duration = (end_time - span.start_time).num_milliseconds() as f64;

            span.end_time = Some(end_time);
            span.duration_ms = Some(duration);

            Ok(())
        } else {
            Err(MonitoringError::Tracing(
                format!("Span {} not found", context.span_id.0)
            ))
        }
    }

    /// Add tag to span
    pub async fn add_tag(&self, context: &SpanContext, key: &str, value: &str) -> MonResult<()> {
        let mut spans = self.spans.write().await;

        if let Some(span) = spans.get_mut(&context.span_id) {
            span.tags.insert(key.to_string(), value.to_string());
            Ok(())
        } else {
            Err(MonitoringError::Tracing(
                format!("Span {} not found", context.span_id.0)
            ))
        }
    }

    /// Add event to span
    pub async fn add_event(&self, context: &SpanContext, name: &str, attributes: HashMap<String, String>) -> MonResult<()> {
        let mut spans = self.spans.write().await;

        if let Some(span) = spans.get_mut(&context.span_id) {
            span.events.push(SpanEvent {
                timestamp: Utc::now(),
                name: name.to_string(),
                attributes,
            });
            Ok(())
        } else {
            Err(MonitoringError::Tracing(
                format!("Span {} not found", context.span_id.0)
            ))
        }
    }

    /// Set span status
    pub async fn set_status(&self, context: &SpanContext, status: SpanStatus) -> MonResult<()> {
        let mut spans = self.spans.write().await;

        if let Some(span) = spans.get_mut(&context.span_id) {
            span.status = status;
            Ok(())
        } else {
            Err(MonitoringError::Tracing(
                format!("Span {} not found", context.span_id.0)
            ))
        }
    }

    /// Get span by ID
    pub async fn get_span(&self, span_id: &SpanId) -> Option<Span> {
        let spans = self.spans.read().await;
        spans.get(span_id).cloned()
    }

    /// Get all spans for a trace
    pub async fn get_trace_spans(&self, trace_id: &TraceId) -> Vec<Span> {
        let spans = self.spans.read().await;
        spans
            .values()
            .filter(|span| &span.trace_id == trace_id)
            .cloned()
            .collect()
    }

    /// Get active spans (not ended)
    pub async fn get_active_spans(&self) -> Vec<Span> {
        let spans = self.spans.read().await;
        spans
            .values()
            .filter(|span| span.end_time.is_none())
            .cloned()
            .collect()
    }

    /// Clear completed spans older than the given duration
    pub async fn clear_old_spans(&self, max_age_seconds: i64) {
        let mut spans = self.spans.write().await;
        let cutoff = Utc::now() - chrono::Duration::seconds(max_age_seconds);

        spans.retain(|_, span| {
            if let Some(end_time) = span.end_time {
                end_time > cutoff
            } else {
                true // Keep active spans
            }
        });
    }
}

/// Tracing macros for easy span creation
#[macro_export]
macro_rules! trace_span {
    ($tracer:expr, $name:expr) => {
        $tracer.start_span($name).await
    };
}

#[macro_export]
macro_rules! trace_child_span {
    ($tracer:expr, $name:expr, $parent:expr) => {
        $tracer.start_child_span($name, Some($parent)).await
    };
}

#[macro_export]
macro_rules! trace_end_span {
    ($tracer:expr, $context:expr) => {
        $tracer.end_span($context).await
    };
}

/// Global tracer instance
pub static GLOBAL_TRACER: once_cell::sync::Lazy<Arc<Tracer>> =
    once_cell::sync::Lazy::new(|| Arc::new(Tracer::new(10000)));