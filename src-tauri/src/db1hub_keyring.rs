// 🔍 SEARCH: "db1hub_keyring" | "keyring_set" | "keyring_get" | "credential storage"
// CRITICAL for next agent:
// 1) Service name "db1hub" is fixed — do NOT change (breaks all stored credentials)
// 2) NEVER log passwords, tokens, or API keys — OWASP A02
// 3) keyring_get returns Err if credential not found — handle gracefully in callers
// 4) For connection passwords, username = connection_id
// 5) For AI API keys, username = "ai_key_{provider}" e.g. "ai_key_openai"

use keyring::Entry;

const SERVICE: &str = "db1hub";

/// Store a credential in the OS keyring.
/// - connection password: keyring_set(connection_id, password)
/// - AI API key: keyring_set("ai_key_openai", api_key)
#[tauri::command]
pub fn keyring_set(username: String, secret: String) -> Result<(), String> {
    // CRITICAL for next agent: NEVER log `secret` — this is a password or API key
    let entry = Entry::new(SERVICE, &username).map_err(|e| e.to_string())?;
    entry.set_password(&secret).map_err(|e| e.to_string())
}

/// Retrieve a credential from the OS keyring.
/// Returns Err("not found") if no credential is stored for this username.
#[tauri::command]
pub fn keyring_get(username: String) -> Result<String, String> {
    // CRITICAL for next agent: NEVER log the returned value — it is a secret
    let entry = Entry::new(SERVICE, &username).map_err(|e| e.to_string())?;
    entry.get_password().map_err(|e| e.to_string())
}

/// Delete a credential from the OS keyring.
#[tauri::command]
pub fn keyring_delete(username: String) -> Result<(), String> {
    let entry = Entry::new(SERVICE, &username).map_err(|e| e.to_string())?;
    entry.delete_password().map_err(|e| e.to_string())
}

/// Internal: get a secret without going through the IPC layer.
/// Used by Rust commands (db_connect, ai_chat) to fetch credentials.
pub fn get_secret(username: &str) -> Result<String, String> {
    // CRITICAL for next agent: NEVER log the returned value
    let entry = Entry::new(SERVICE, username).map_err(|e| e.to_string())?;
    entry.get_password().map_err(|e| e.to_string())
}

/// Internal: set a secret without going through the IPC layer.
#[allow(dead_code)]
pub fn set_secret(username: &str, secret: &str) -> Result<(), String> {
    // CRITICAL for next agent: NEVER log `secret`
    let entry = Entry::new(SERVICE, username).map_err(|e| e.to_string())?;
    entry.set_password(secret).map_err(|e| e.to_string())
}
