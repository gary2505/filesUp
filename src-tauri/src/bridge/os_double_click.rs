// Windows-only: expose OS double-click time to JS.
// On non-Windows, we just return 0, which means "unknown".
//
// Integration steps:
// 1) Add this file under src-tauri/src/bridge/os_double_click.rs
// 2) In your main lib.rs (or main.rs), `mod bridge;` and `mod os_double_click;` as appropriate
// 3) Register the command in tauri::Builder::invoke_handler(...)
// 4) From JS: `invoke<number>("get_os_double_click_time_ms")`
//
// Note: If you support only Windows, remove the non-windows stub.

#[tauri::command]
pub fn get_os_double_click_time_ms() -> u32 {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::WindowsAndMessaging::GetDoubleClickTime;
        unsafe { GetDoubleClickTime() }
    }
    #[cfg(not(target_os = "windows"))]
    {
        0
    }
}