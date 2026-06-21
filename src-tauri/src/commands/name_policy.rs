use std::borrow::Cow;

const MAX_SEGMENT_BYTES: usize = 255;

static RESERVED_DEVICE_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

#[derive(Debug)]
pub enum NameError {
    Empty,
    DotOnly,
    InvalidChars,
    TrailingSpaceDot,
    ReservedDevice,
    TooLongBytes,
}

impl NameError {
    pub fn message(&self) -> &'static str {
        match self {
            NameError::Empty => "Name cannot be empty.",
            NameError::DotOnly => "This name is reserved by the file system.",
            NameError::InvalidChars => "Name contains characters that are not allowed on some systems.",
            NameError::TrailingSpaceDot => "Name cannot end with a space or dot.",
            NameError::ReservedDevice => "This name is reserved on Windows.",
            NameError::TooLongBytes => "Name is too long for some file systems.",
        }
    }
}

pub fn normalize_name(raw: &str) -> Cow<'_, str> {
    let trimmed = raw.trim();
    if trimmed.as_ptr() == raw.as_ptr() && trimmed.len() == raw.len() {
        Cow::Borrowed(raw)
    } else {
        Cow::Owned(trimmed.to_string())
    }
}

pub fn ensure_portable_name(raw: &str) -> Result<String, NameError> {
    let normalized = normalize_name(raw).into_owned();

    if normalized.is_empty() {
        return Err(NameError::Empty);
    }

    if normalized == "." || normalized == ".." {
        return Err(NameError::DotOnly);
    }

    if normalized.chars().any(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) < 0x20) {
        return Err(NameError::InvalidChars);
    }

    if normalized.ends_with(' ') || normalized.ends_with('.') {
        return Err(NameError::TrailingSpaceDot);
    }

    let base = normalized.split('.').next().unwrap_or("").trim();
    let upper = base.to_ascii_uppercase();
    if RESERVED_DEVICE_NAMES.contains(&upper.as_str()) {
        return Err(NameError::ReservedDevice);
    }

    let char_count = normalized.chars().count();
    if char_count > MAX_SEGMENT_BYTES || normalized.as_bytes().len() > MAX_SEGMENT_BYTES {
        return Err(NameError::TooLongBytes);
    }

    Ok(normalized)
}
