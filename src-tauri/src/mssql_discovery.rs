// 🔍 SEARCH: "mssql_discover_local_targets" | "local sql server detection"
// CRITICAL for next agent:
// 1) Windows: reads HKLM\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL for MSSQLSERVER / SQLEXPRESS
// 2) LocalDB: detected via `SqlLocalDB.exe info MSSQLLocalDB` exit code
// 3) Non-Windows: returns single stub entry with found=false
// 4) Sorted: found items first

use serde::Serialize;

// 🔍 SEARCH: "LocalMssqlTarget" — returned by mssql_discover_local_targets; drives card badges + auto-port
// CRITICAL for next agent:
// status_kind: "ok" | "stopped" | "wrong-port" | "not-found"
// detected_port: Some(p) when registry shows a port != 1433 — frontend uses this for Connect
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMssqlTarget {
    pub id: String,
    pub title: String,
    pub server_name: String,
    pub found: bool,
    pub recommended: bool,
    pub note: String,
    /// "ok" | "stopped" | "wrong-port" | "not-found"
    pub status_kind: String,
    /// Detected port from registry if different from 1433
    pub detected_port: Option<u16>,
}

#[tauri::command]
pub fn mssql_discover_local_targets() -> Vec<LocalMssqlTarget> {
    discover_local_mssql_targets()
}

// ── Windows implementation ────────────────────────────────────────────────

#[cfg(target_os = "windows")]
fn discover_local_mssql_targets() -> Vec<LocalMssqlTarget> {
    let instances = read_sql_server_instances_from_registry();

    let has_default    = instances.iter().any(|n| n.eq_ignore_ascii_case("MSSQLSERVER"));
    let has_sqlexpress = instances.iter().any(|n| n.eq_ignore_ascii_case("SQLEXPRESS"));
    let has_localdb    = check_localdb_instance("MSSQLLocalDB");

    // 🔍 SEARCH: "service status in discovery" — check running state + detected port per instance
    let (default_running, default_port)    = if has_default    { check_instance_status("MSSQLSERVER",     "default")    } else { (false, None) };
    let (express_running, express_port)    = if has_sqlexpress { check_instance_status("MSSQL$SQLEXPRESS", "sqlexpress") } else { (false, None) };

    let mk_status = |found: bool, running: bool, detected: Option<u16>| -> String {
        if !found { "not-found".into() }
        else if !running { "stopped".into() }
        else if detected.is_some() { "wrong-port".into() }
        else { "ok".into() }
    };

    let default_status    = mk_status(has_default,    default_running,  default_port);
    let sqlexpress_status = mk_status(has_sqlexpress, express_running,  express_port);
    let localdb_status    = if has_localdb { "ok".into() } else { "not-found".into() };

    let default_note = match default_status.as_str() {
        "stopped"    => "Service is stopped".into(),
        "wrong-port" => format!("Running on port {}", default_port.unwrap_or(1433)),
        "ok"         => "Running · Windows auth".into(),
        _            => "Not installed".into(),
    };
    let express_note = match sqlexpress_status.as_str() {
        "stopped"    => "Service is stopped".into(),
        "wrong-port" => format!("Running on port {}", express_port.unwrap_or(1433)),
        "ok"         => "Running · Windows auth".into(),
        _            => "Not installed".into(),
    };
    let localdb_note = if has_localdb { "Good for local development".into() } else { "Not installed".into() };

    let mut targets = vec![
        LocalMssqlTarget {
            id: "default".into(),
            title: "Default SQL Server".into(),
            server_name: "localhost".into(),
            found: has_default,
            recommended: has_default && default_running,
            note: default_note,
            status_kind: default_status,
            detected_port: default_port,
        },
        LocalMssqlTarget {
            id: "sqlexpress".into(),
            title: "SQL Express".into(),
            server_name: "localhost\\SQLEXPRESS".into(),
            found: has_sqlexpress,
            recommended: !has_default && has_sqlexpress && express_running,
            note: express_note,
            status_kind: sqlexpress_status,
            detected_port: express_port,
        },
        LocalMssqlTarget {
            id: "localdb".into(),
            title: "LocalDB".into(),
            server_name: "(localdb)\\MSSQLLocalDB".into(),
            found: has_localdb,
            recommended: !has_default && !has_sqlexpress && has_localdb,
            note: localdb_note,
            status_kind: localdb_status,
            detected_port: None,
        },
    ];

    targets.sort_by_key(|t| !t.found);
    targets
}

/// Returns (is_running, detected_port_if_nonstandard)
#[cfg(target_os = "windows")]
fn check_instance_status(service_name: &str, instance_type: &str) -> (bool, Option<u16>) {
    use winapi::um::winsvc::{OpenSCManagerW, OpenServiceW, QueryServiceStatus, CloseServiceHandle, SERVICE_QUERY_STATUS, SC_MANAGER_CONNECT};
    use winapi::um::winsvc::SERVICE_RUNNING;
    use std::os::windows::ffi::OsStrExt;

    let running = unsafe {
        let sc_manager_name: Vec<u16> = std::ffi::OsStr::new(".")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let sc = OpenSCManagerW(sc_manager_name.as_ptr(), std::ptr::null(), SC_MANAGER_CONNECT);
        if sc.is_null() { false } else {
            let svc_name: Vec<u16> = std::ffi::OsStr::new(service_name)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let svc = OpenServiceW(sc, svc_name.as_ptr(), SERVICE_QUERY_STATUS);
            let result = if svc.is_null() { false } else {
                let mut status = winapi::um::winsvc::SERVICE_STATUS {
                    dwServiceType: 0,
                    dwCurrentState: 0,
                    dwControlsAccepted: 0,
                    dwWin32ExitCode: 0,
                    dwServiceSpecificExitCode: 0,
                    dwCheckPoint: 0,
                    dwWaitHint: 0,
                };
                let ok = QueryServiceStatus(svc, &mut status) != 0;
                CloseServiceHandle(svc);
                ok && status.dwCurrentState == SERVICE_RUNNING
            };
            CloseServiceHandle(sc);
            result
        }
    };

    if !running {
        return (false, None);
    }

    // Read registry port — reuse the same logic as mssql_diagnose
    let detected_port = read_detected_port(instance_type);
    // 🔍 SEARCH: "mssql discovery port log" — confirms instance→instanceId→detectedPort for local cards
    crate::debug::debug_bundle::log_event(
        "MssqlDiscovery",
        "PORT_LOOKUP",
        &std::path::PathBuf::from(instance_type),
        &format!("service={service_name};detected_port={}", detected_port.map(|p| p.to_string()).unwrap_or_else(|| "-".into())),
    );
    (true, detected_port)
}

#[cfg(target_os = "windows")]
fn read_detected_port(instance_type: &str) -> Option<u16> {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
    use winreg::RegKey;

    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let base = r"SOFTWARE\Microsoft\Microsoft SQL Server";
    // 🔍 SEARCH: "mssql instance map" — use exact Instance Names\SQL mapping; suffix matches can pick MSAS*/MSSQLServer keys
    // CRITICAL for next agent:
    // 1) Do NOT enumerate base keys by suffix; MSSQLSERVER collides with Analysis Services keys
    // 2) Instance Names\SQL gives the real engine folder like MSSQL17.MSSQLSERVER
    // 3) detected_port only returns Some(p) when p != 1433 so UI can badge non-default ports
    let folder = read_instance_id_from_registry(&hklm, instance_type)?;

    let tcp_path = format!(r"{}\{}\MSSQLServer\SuperSocketNetLib\Tcp\IPAll", base, folder);
    let tcp_key = hklm.open_subkey_with_flags(&tcp_path, KEY_READ | KEY_WOW64_64KEY).ok()?;

    let static_port: String = tcp_key.get_value("TcpPort").unwrap_or_default();
    if !static_port.trim().is_empty() {
        let p = static_port.trim().parse::<u16>().ok()?;
        return if p != 1433 { Some(p) } else { None };
    }
    let dynamic_port: String = tcp_key.get_value("TcpDynamicPorts").unwrap_or_default();
    if !dynamic_port.trim().is_empty() {
        let p = dynamic_port.trim().parse::<u16>().ok()?;
        return if p != 1433 { Some(p) } else { None };
    }
    None
}

#[cfg(target_os = "windows")]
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

#[cfg(target_os = "windows")]
fn read_sql_server_instances_from_registry() -> Vec<String> {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
    use winreg::RegKey;

    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let path = r"SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL";

    let key = hklm
        .open_subkey_with_flags(path, KEY_READ | KEY_WOW64_64KEY)
        .or_else(|_| hklm.open_subkey_with_flags(path, KEY_READ));

    match key {
        Ok(k) => k.enum_values().filter_map(Result::ok).map(|(name, _)| name).collect(),
        Err(_) => vec![],
    }
}

#[cfg(target_os = "windows")]
fn check_localdb_instance(instance_name: &str) -> bool {
    use std::process::Command;
    Command::new("SqlLocalDB.exe")
        .args(["info", instance_name])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

// ── Non-Windows stub ──────────────────────────────────────────────────────

#[cfg(not(target_os = "windows"))]
fn discover_local_mssql_targets() -> Vec<LocalMssqlTarget> {
    vec![LocalMssqlTarget {
        id: "default".into(),
        title: "Local SQL Server".into(),
        server_name: "localhost".into(),
        found: false,
        recommended: false,
        note: "Automatic SQL Server detection is only available on Windows".into(),
        status_kind: "not-found".into(),
        detected_port: None,
    }]
}
