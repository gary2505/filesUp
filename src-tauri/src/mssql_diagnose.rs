// 🔍 SEARCH: "mssql_diagnose_connection" | "mssql diagnostics" | "service status" | "port discovery"
// CRITICAL for next agent:
// 1) All checks are read-only — no service starts, no registry writes
// 2) Windows-only checks (service, registry port) compile-guarded with #[cfg(windows)]
// 3) TCP reachability uses tokio — 1s for local hosts, 3s for remote
// 4) Results are per-check structs; frontend decides how to display each
// 5) `instance` param: "default" | "sqlexpress" | "localdb" or arbitrary host string
//
// Check pipeline for TCP targets (default/sqlexpress/remote):
//   service_status → registry_port → tcp_reachable
// Check pipeline for LocalDB:
//   localdb_pipe → tcp_reachable skipped (named pipe only)

use serde::Serialize;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::time::timeout;

// ── Public types ──────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum CheckStatus {
    Ok,
    Warning,
    Fail,
    Skip,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagCheck {
    pub name: String,
    pub status: CheckStatus,
    /// Short human-readable result (1 line)
    pub summary: String,
    /// Optional detail / technical info
    pub detail: Option<String>,
    /// Suggested fix for the user
    pub fix: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagResult {
    pub checks: Vec<DiagCheck>,
    /// Detected or confirmed port to use (may differ from requested)
    pub detected_port: Option<u16>,
    /// True if at least one check is Fail
    pub has_failure: bool,
}

// ── Tauri command ─────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn mssql_diagnose_connection(
    host: String,
    port: u16,
    instance_type: String, // "default" | "sqlexpress" | "localdb" | "remote"
) -> DiagResult {
    let mut checks: Vec<DiagCheck> = Vec::new();

    // LocalDB path: only check named pipe availability
    if instance_type == "localdb" || host.to_lowercase().starts_with("(localdb)") {
        let instance_name = if host.to_lowercase().starts_with("(localdb)\\") || host.to_lowercase().starts_with("(localdb)/") {
            host[10..].trim().to_string()
        } else {
            "MSSQLLocalDB".to_string()
        };
        checks.push(check_localdb_pipe(&instance_name).await);
        let has_failure = checks.iter().any(|c| c.status == CheckStatus::Fail);
        return DiagResult { checks, detected_port: None, has_failure };
    }

    // TCP path: service → registry port → tcp probe
    let service_name = match instance_type.as_str() {
        "sqlexpress" => Some("MSSQL$SQLEXPRESS"),
        "default"    => Some("MSSQLSERVER"),
        _            => None, // remote — skip service check
    };

    // 1) Windows service status — if stopped, skip all further checks (no point probing port)
    #[cfg(windows)]
    if let Some(svc) = service_name {
        let svc_check = check_service_status(svc);
        let service_stopped = svc_check.status == CheckStatus::Warning
            && svc_check.summary.contains("stopped");
        checks.push(svc_check);
        if service_stopped {
            // 🔍 SEARCH: "service stopped early exit" — skip port+TCP when service is off
            return DiagResult { checks, detected_port: None, has_failure: false };
        }
    }

    // 2) Registry port discovery (Windows only, local instances)
    let mut effective_port = port;
    #[cfg(windows)]
    {
        let (port_check, detected) = check_registry_port(&instance_type, port);
        if let Some(p) = detected {
            effective_port = p;
        }
        checks.push(port_check);
    }

    // 3) TCP reachability
    checks.push(check_tcp_reachable(&host, effective_port).await);

    let has_failure = checks.iter().any(|c| c.status == CheckStatus::Fail);
    let detected_port = if effective_port != port { Some(effective_port) } else { None };

    DiagResult { checks, detected_port, has_failure }
}

// ── LocalDB pipe check ────────────────────────────────────────────────────────

async fn check_localdb_pipe(instance: &str) -> DiagCheck {
    use tokio::process::Command;

    let name = "LocalDB instance".to_string();

    // Try sqllocaldb info
    let out = match Command::new("sqllocaldb").args(["info", instance]).output().await {
        Ok(o) => o,
        Err(e) => {
            return DiagCheck {
                name,
                status: CheckStatus::Fail,
                summary: "sqllocaldb.exe not found".into(),
                detail: Some(e.to_string()),
                fix: Some("Install SQL Server Express LocalDB (Visual Studio component or standalone installer).".into()),
            };
        }
    };

    if !out.status.success() {
        return DiagCheck {
            name,
            status: CheckStatus::Fail,
            summary: format!("LocalDB instance '{}' does not exist", instance),
            detail: Some(String::from_utf8_lossy(&out.stderr).trim().to_string()),
            fix: Some(format!("Run: sqllocaldb create {}", instance)),
        };
    }

    let stdout = String::from_utf8_lossy(&out.stdout).to_lowercase();
    // Check state line
    if stdout.contains("stopped") {
        return DiagCheck {
            name,
            status: CheckStatus::Warning,
            summary: format!("LocalDB instance '{}' is stopped — DB1Hub will start it automatically", instance),
            detail: None,
            fix: None,
        };
    }

    // Check pipe name presence
    if stdout.contains("pipe name") {
        DiagCheck {
            name,
            status: CheckStatus::Ok,
            summary: format!("LocalDB instance '{}' is running", instance),
            detail: None,
            fix: None,
        }
    } else {
        DiagCheck {
            name,
            status: CheckStatus::Warning,
            summary: format!("LocalDB instance '{}' found but pipe path missing", instance),
            detail: Some(String::from_utf8_lossy(&out.stdout).trim().to_string()),
            fix: Some(format!("Run: sqllocaldb start {}", instance)),
        }
    }
}

// ── Windows service status ────────────────────────────────────────────────────

#[cfg(windows)]
fn check_service_status(service_name: &str) -> DiagCheck {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use winapi::um::winsvc::{
        OpenSCManagerW, OpenServiceW, QueryServiceStatus,
        SC_MANAGER_CONNECT, SERVICE_QUERY_STATUS, SERVICE_RUNNING,
    };
    use winapi::shared::winerror::ERROR_SERVICE_DOES_NOT_EXIST;

    let name = format!("Service ({})", service_name);

    unsafe {
        let scm_handle = OpenSCManagerW(
            std::ptr::null(),
            std::ptr::null(),
            SC_MANAGER_CONNECT,
        );
        if scm_handle.is_null() {
            return DiagCheck {
                name,
                status: CheckStatus::Warning,
                summary: "Could not open Service Control Manager".into(),
                detail: None,
                fix: Some("Run DB1Hub as Administrator to check service status.".into()),
            };
        }

        let wide_name: Vec<u16> = OsStr::new(service_name)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let svc_handle = OpenServiceW(scm_handle, wide_name.as_ptr(), SERVICE_QUERY_STATUS);
        if svc_handle.is_null() {
            let err = winapi::um::errhandlingapi::GetLastError();
            winapi::um::winsvc::CloseServiceHandle(scm_handle);
            if err == ERROR_SERVICE_DOES_NOT_EXIST {
                return DiagCheck {
                    name,
                    status: CheckStatus::Fail,
                    summary: format!("Service '{}' is not installed", service_name),
                    detail: None,
                    fix: Some("SQL Server is not installed for this instance type. Install SQL Server or choose a different target.".into()),
                };
            }
            return DiagCheck {
                name,
                status: CheckStatus::Warning,
                summary: format!("Could not query service '{}' (error {})", service_name, err),
                detail: None,
                fix: Some("Run DB1Hub as Administrator to check service status.".into()),
            };
        }

        let mut status = winapi::um::winsvc::SERVICE_STATUS {
            dwServiceType: 0,
            dwCurrentState: 0,
            dwControlsAccepted: 0,
            dwWin32ExitCode: 0,
            dwServiceSpecificExitCode: 0,
            dwCheckPoint: 0,
            dwWaitHint: 0,
        };
        let ok = QueryServiceStatus(svc_handle, &mut status);
        winapi::um::winsvc::CloseServiceHandle(svc_handle);
        winapi::um::winsvc::CloseServiceHandle(scm_handle);

        if ok == 0 {
            return DiagCheck {
                name,
                status: CheckStatus::Warning,
                summary: "Could not read service state".into(),
                detail: None,
                fix: None,
            };
        }

        if status.dwCurrentState == SERVICE_RUNNING {
            DiagCheck {
                name,
                status: CheckStatus::Ok,
                summary: format!("Service '{}' is running", service_name),
                detail: None,
                fix: None,
            }
        } else {
            let state_label = match status.dwCurrentState {
                1 => "stopped",
                2 => "start pending",
                3 => "stop pending",
                4 => "running",
                5 => "continue pending",
                6 => "pause pending",
                7 => "paused",
                _ => "unknown",
            };
            DiagCheck {
                name,
                status: CheckStatus::Warning,
                summary: format!("Service '{}' is {}", service_name, state_label),
                detail: None,
                fix: Some(format!(
                    "Start the SQL Server service: open Services (services.msc) → find '{}' → Start.",
                    service_name
                )),
            }
        }
    }
}

// ── Registry port discovery ───────────────────────────────────────────────────

#[cfg(windows)]
fn check_registry_port(instance_type: &str, requested_port: u16) -> (DiagCheck, Option<u16>) {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    let name = "TCP port (registry)".to_string();
    if !matches!(instance_type, "default" | "sqlexpress") {
        return (DiagCheck {
            name,
            status: CheckStatus::Skip,
            summary: "Registry port check skipped for remote hosts".into(),
            detail: None,
            fix: None,
        }, None);
    }

    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let base = r"SOFTWARE\Microsoft\Microsoft SQL Server";

    // 🔍 SEARCH: "mssql diagnose port log" — logs requested vs detected port from the real SQL instance map
    let detected = try_read_port_from_registry(&hklm, base, instance_type);
    crate::debug::debug_bundle::log_event(
        "MssqlDiagnose",
        "PORT_LOOKUP",
        &std::path::PathBuf::from(instance_type),
        &format!("requested={requested_port};detected={}", detected.map(|p| p.to_string()).unwrap_or_else(|| "-".into())),
    );

    match detected {
        Some(p) if p > 0 && p != requested_port => {
            (DiagCheck {
                name,
                status: CheckStatus::Warning,
                summary: format!(
                    "SQL Server is configured for port {}, but you requested port {}",
                    p, requested_port
                ),
                detail: Some(format!("DB1Hub will retry on port {} automatically.", p)),
                fix: Some(format!("Update the port to {} in Advanced options.", p)),
            }, Some(p))
        }
        Some(p) if p > 0 => {
            (DiagCheck {
                name,
                status: CheckStatus::Ok,
                summary: format!("SQL Server TCP port confirmed: {}", p),
                detail: None,
                fix: None,
            }, None)
        }
        _ => {
            // Dynamic port or not readable — skip gracefully
            (DiagCheck {
                name,
                status: CheckStatus::Skip,
                summary: "Could not read TCP port from registry (dynamic port or access denied)".into(),
                detail: None,
                fix: None,
            }, None)
        }
    }
}

#[cfg(windows)]
fn try_read_port_from_registry(hklm: &winreg::RegKey, base: &str, instance_type: &str) -> Option<u16> {
    use winreg::enums::{KEY_READ, KEY_WOW64_64KEY};
    // 🔍 SEARCH: "mssql diagnose instance map" — exact engine instance id from Instance Names\SQL
    // CRITICAL for next agent:
    // 1) Suffix matching can land on MSAS*.MSSQLSERVER instead of the DB engine key
    // 2) Use the instance-name map so the port read matches the real SQL Server service
    let instance_folder = read_instance_id_from_registry(hklm, instance_type)?;

    let tcp_path = format!(
        r"{}\{}\MSSQLServer\SuperSocketNetLib\Tcp\IPAll",
        base, instance_folder
    );

    let tcp_key = hklm
        .open_subkey_with_flags(&tcp_path, KEY_READ | KEY_WOW64_64KEY)
        .ok()?;

    // TcpPort is a static port; TcpDynamicPorts is used when static is blank
    let static_port: String = tcp_key.get_value("TcpPort").unwrap_or_default();
    if !static_port.trim().is_empty() {
        return static_port.trim().parse::<u16>().ok();
    }

    let dynamic_port: String = tcp_key.get_value("TcpDynamicPorts").unwrap_or_default();
    if !dynamic_port.trim().is_empty() {
        return dynamic_port.trim().parse::<u16>().ok();
    }

    None
}

#[cfg(windows)]
fn read_instance_id_from_registry(hklm: &winreg::RegKey, instance_type: &str) -> Option<String> {
    use winreg::enums::{KEY_READ, KEY_WOW64_64KEY};

    let instance_name = match instance_type {
        "sqlexpress" => "SQLEXPRESS",
        _ => "MSSQLSERVER",
    };
    let key = hklm
        .open_subkey_with_flags(r"SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL", KEY_READ | KEY_WOW64_64KEY)
        .ok()?;
    key.get_value::<String, _>(instance_name).ok()
}

// ── TCP reachability ──────────────────────────────────────────────────────────

async fn check_tcp_reachable(host: &str, port: u16) -> DiagCheck {
    let name = format!("TCP {}:{}", host, port);
    let addr = format!("{}:{}", host, port);

    // 🔍 SEARCH: "tcp probe timeout" — local hosts must respond in 1s; remote gets 3s
    let is_local = host.eq_ignore_ascii_case("localhost")
        || host == "127.0.0.1"
        || host == "::1"
        || host.eq_ignore_ascii_case("(local)")
        || host.starts_with("localhost\\");
    let tcp_timeout = if is_local { Duration::from_secs(1) } else { Duration::from_secs(3) };

    match timeout(tcp_timeout, TcpStream::connect(&addr)).await {
        Ok(Ok(_)) => DiagCheck {
            name,
            status: CheckStatus::Ok,
            summary: format!("Port {} is reachable", port),
            detail: None,
            fix: None,
        },
        Ok(Err(e)) => {
            let msg = e.to_string();
            // 10061 = WSAECONNREFUSED
            let (summary, fix) = if msg.contains("10061") || msg.contains("refused") {
                (
                    format!("Port {} is reachable but connection was refused", port),
                    Some("SQL Server TCP/IP listener may be disabled. Enable it in SQL Server Configuration Manager → Protocols → TCP/IP.".into()),
                )
            } else {
                (
                    format!("TCP connect failed: {}", msg),
                    Some("Check host name, port, and firewall rules.".into()),
                )
            };
            DiagCheck {
                name,
                status: CheckStatus::Fail,
                summary,
                detail: Some(msg),
                fix,
            }
        }
        Err(_timeout) => DiagCheck {
            name,
            status: CheckStatus::Fail,
            summary: format!("Port {} did not respond within {}s", port, if is_local { 1 } else { 3 }),
            detail: None,
            fix: Some("Firewall may be blocking the port, or the host is unreachable.".into()),
        },
    }
}
