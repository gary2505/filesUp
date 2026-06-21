use std::path::Path;
use std::process::Command;
use tauri::command;

#[command]
pub async fn open_with_default(path: String) -> Result<(), String> {
    let path = Path::new(&path);
    if !path.exists() {
        return Err(format!("File does not exist: {}", path.display()));
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    Ok(())
}

#[command]
pub async fn open_with_program(
    program_path: String,
    file_path: String,
    args: Option<Vec<String>>,
) -> Result<(), String> {
    let file_path = Path::new(&file_path);
    let program_path = Path::new(&program_path);

    if !file_path.exists() {
        return Err(format!("File does not exist: {}", file_path.display()));
    }

    if !program_path.exists() {
        return Err(format!(
            "Program does not exist: {}",
            program_path.display()
        ));
    }

    let mut cmd = Command::new(&program_path);
    cmd.arg(&file_path);

    if let Some(additional_args) = args {
        cmd.args(additional_args);
    }

    cmd.spawn()
        .map_err(|e| format!("Failed to open file with program: {}", e))?;

    Ok(())
}
