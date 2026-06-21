//! PURPOSE: Two-way compare producing nodes + folder aggregation.
//! EVENTS: designed for batching via caller (engine).

use std::{collections::{HashMap, HashSet}, path::Path, sync::atomic::{AtomicBool, Ordering}};

use blake3::Hasher;

use super::{types::{CompareNode, CompareOptions, CompareStats, Criteria, NodeMeta, NodeStatus, ScanMode}, walk::Entry};

pub struct TwoWayResult {
  pub nodes: Vec<CompareNode>,
  pub stats: CompareStats,
}

pub fn compare_two_way(
  left_root: &Path,
  right_root: &Path,
  left: &HashMap<String, Entry>,
  right: &HashMap<String, Entry>,
  opts: &CompareOptions,
  cancel: &AtomicBool,
) -> Result<TwoWayResult, String> {
  let mut keys: HashSet<&String> = HashSet::new();
  keys.extend(left.keys());
  keys.extend(right.keys());

  let mut nodes: Vec<CompareNode> = Vec::with_capacity(keys.len());
  let mut stats = CompareStats {
    total: 0, same: 0, diff: 0, left_only: 0, right_only: 0, conflict: 0, type_mismatch: 0,
  };

  // First pass: files/dirs as-is
  for key in keys {
    if cancel.load(Ordering::Relaxed) {
      return Err("canceled".to_string());
    }

    let l = left.get(key);
    let r = right.get(key);

    let rel_path = l.map(|e| e.rel.clone()).or_else(|| r.map(|e| e.rel.clone())).unwrap();
    let rel_slash = rel_path
      .components()
      .map(|c| c.as_os_str().to_string_lossy())
      .collect::<Vec<_>>()
      .join("/");

    let name = l.map(|e| e.name.clone()).or_else(|| r.map(|e| e.name.clone())).unwrap();

    let (is_dir, status, left_meta, right_meta, left_exists, right_exists) =
      classify_node(left_root, right_root, l, r, opts, cancel)?;

    let node = CompareNode {
      rel_path: rel_slash,
      name,
      is_dir,
      status,
      left_exists,
      right_exists,
      left: left_meta,
      right: right_meta,
      in_recycle_bin: false,
    };

    stats.total += 1;
    bump_stats(&mut stats, node.status);

    nodes.push(node);
  }

  // Second pass: aggregate folder status from children
  aggregate_folder_status(&mut nodes);

  // Recompute stats after folder aggregation (folder statuses may change)
  stats = recompute_stats(&nodes);

  Ok(TwoWayResult { nodes, stats })
}

fn classify_node(
  _left_root: &Path,
  _right_root: &Path,
  l: Option<&Entry>,
  r: Option<&Entry>,
  opts: &CompareOptions,
  cancel: &AtomicBool,
) -> Result<(bool, NodeStatus, Option<NodeMeta>, Option<NodeMeta>, bool, bool), String> {
  match (l, r) {
    (None, None) => Err("Both entries are None".to_string()),
    (Some(le), None) => Ok((
      le.is_dir,
      NodeStatus::LeftOnly,
      Some(meta_from_entry(le, None)),
      None,
      true,
      false,
    )),
    (None, Some(re)) => Ok((
      re.is_dir,
      NodeStatus::RightOnly,
      None,
      Some(meta_from_entry(re, None)),
      false,
      true,
    )),
    (Some(le), Some(re)) => {
      if le.is_dir != re.is_dir {
        return Ok((
          le.is_dir,
          NodeStatus::TypeMismatch,
          Some(meta_from_entry(le, None)),
          Some(meta_from_entry(re, None)),
          true,
          true,
        ));
      }

      if le.is_dir {
        // Dir equality decided later by aggregation.
        return Ok((
          true,
          NodeStatus::Same,
          Some(meta_from_entry(le, None)),
          Some(meta_from_entry(re, None)),
          true,
          true,
        ));
      }

      // File comparison
      let mut same = compare_meta(le, re, opts);

      let needs_hash = matches!(opts.scan_mode, ScanMode::Deep) || matches!(opts.criteria, Criteria::NameHash);

      let mut l_hash = None;
      let mut r_hash = None;

      if needs_hash {
        // Safety: skip hashing extremely large files unless explicitly allowed
        if let Some(max) = opts.max_hash_bytes {
          if le.size.unwrap_or(0) > max || re.size.unwrap_or(0) > max {
            // If sizes are equal and criteria includes size, we can still consider "same" under quick rules.
            // Otherwise mark diff.
            same = same && le.size == re.size;
          } else if le.size == re.size {
            l_hash = Some(hash_blake3(&le.abs, cancel)?);
            r_hash = Some(hash_blake3(&re.abs, cancel)?);
            same = l_hash == r_hash;
          } else {
            same = false;
          }
        } else if le.size == re.size {
          l_hash = Some(hash_blake3(&le.abs, cancel)?);
          r_hash = Some(hash_blake3(&re.abs, cancel)?);
          same = l_hash == r_hash;
        } else {
          same = false;
        }
      }

      Ok((
        false,
        if same { NodeStatus::Same } else { NodeStatus::Diff },
        Some(meta_from_entry(le, l_hash)),
        Some(meta_from_entry(re, r_hash)),
        true,
        true,
      ))
    }
  }
}

fn meta_from_entry(e: &Entry, hash: Option<String>) -> NodeMeta {
  NodeMeta {
    size: e.size,
    mtime_secs: e.mtime_secs,
    hash_blake3: hash,
  }
}

fn compare_meta(l: &Entry, r: &Entry, opts: &CompareOptions) -> bool {
  match opts.criteria {
    Criteria::Name => true,
    Criteria::NameSize => l.size == r.size,
    Criteria::NameDate => mtime_close(l.mtime_secs, r.mtime_secs, opts.mtime_tolerance_secs),
    Criteria::NameSizeDate => l.size == r.size && mtime_close(l.mtime_secs, r.mtime_secs, opts.mtime_tolerance_secs),
    Criteria::NameHash => l.size == r.size, // hash will decide
  }
}

fn mtime_close(a: Option<i64>, b: Option<i64>, tol: u64) -> bool {
  match (a, b) {
    (Some(x), Some(y)) => (x - y).abs() as u64 <= tol,
    _ => false,
  }
}

fn hash_blake3(path: &std::path::Path, cancel: &AtomicBool) -> Result<String, String> {
  use std::{fs::File, io::{Read, BufReader}};

  let f = File::open(path).map_err(|e| format!("open {path:?}: {e}"))?;
  let mut r = BufReader::new(f);
  let mut hasher = Hasher::new();
  let mut buf = [0u8; 1024 * 64];

  loop {
    if cancel.load(Ordering::Relaxed) {
      return Err("canceled".to_string());
    }
    let n = r.read(&mut buf).map_err(|e| format!("read {path:?}: {e}"))?;
    if n == 0 { break; }
    hasher.update(&buf[..n]);
  }

  Ok(hasher.finalize().to_hex().to_string())
}

fn bump_stats(stats: &mut CompareStats, s: NodeStatus) {
  match s {
    NodeStatus::Same => stats.same += 1,
    NodeStatus::Diff => stats.diff += 1,
    NodeStatus::LeftOnly => stats.left_only += 1,
    NodeStatus::RightOnly => stats.right_only += 1,
    NodeStatus::Conflict => stats.conflict += 1,
    NodeStatus::TypeMismatch => stats.type_mismatch += 1,
  }
}

fn recompute_stats(nodes: &[CompareNode]) -> CompareStats {
  let mut s = CompareStats { total: 0, same: 0, diff: 0, left_only: 0, right_only: 0, conflict: 0, type_mismatch: 0 };
  for n in nodes {
    s.total += 1;
    bump_stats(&mut s, n.status);
  }
  s
}

fn aggregate_folder_status(nodes: &mut [CompareNode]) {
  // Count "bad descendants" per directory
  let mut bad: HashMap<String, u64> = HashMap::new();

  for n in nodes.iter() {
    if n.is_dir { continue; }
    if matches!(n.status, NodeStatus::Same) { continue; }
    // Walk up parents
    let mut p = parent_path(&n.rel_path);
    while let Some(pp) = p {
      *bad.entry(pp.to_string()).or_insert(0) += 1;
      p = parent_path(pp);
    }
  }

  // Apply: only upgrade 'Same' dirs to 'Diff' — preserve LeftOnly/RightOnly/TypeMismatch
  for n in nodes.iter_mut() {
    if !n.is_dir { continue; }
    if !matches!(n.status, NodeStatus::Same) { continue; }
    if let Some(c) = bad.get(&n.rel_path) {
      if *c > 0 {
        n.status = NodeStatus::Diff;
      }
    }
  }
}

fn parent_path(p: &str) -> Option<&str> {
  let i = p.rfind('/')?;
  if i == 0 { None } else { Some(&p[..i]) }
}
