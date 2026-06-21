use std::time::{SystemTime, UNIX_EPOCH};

pub fn to_millis(st: SystemTime) -> Option<i64> {
    st.duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as i64)
}
