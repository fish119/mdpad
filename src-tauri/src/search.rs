use std::fs;
use std::path::{Path, PathBuf};

use crate::fs::{IGNORED_DIRS, MAX_READ_FILE_SIZE};

const MAX_HITS_PER_FILE: usize = 50;
const MAX_TOTAL_HITS: usize = 200;
const PREVIEW_MAX_CHARS: usize = 120;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub line: usize,
    pub preview: String,
}

/// 在内容中查找含 needle（调用方保证已 trim + 小写）的行，最多 limit 条。
fn collect_line_hits(path: &str, content: &str, needle: &str, limit: usize) -> Vec<SearchHit> {
    content
        .lines()
        .enumerate()
        .filter(|(_, line)| line.to_lowercase().contains(needle))
        .take(limit)
        .map(|(i, line)| SearchHit {
            path: path.to_string(),
            line: i + 1,
            preview: line.trim().chars().take(PREVIEW_MAX_CHARS).collect(),
        })
        .collect()
}

#[tauri::command]
pub async fn search_workspace_text(query: String, roots: Vec<String>) -> Result<Vec<SearchHit>, String> {
    let needle = query.trim().to_lowercase();
    if needle.is_empty() {
        return Err("搜索词不能为空".into());
    }
    let show_hidden = crate::fs::show_hidden_entries()?;
    tauri::async_runtime::spawn_blocking(move || search_roots(&needle, &roots, show_hidden))
        .await
        .map_err(|e| e.to_string())
}

fn search_roots(needle: &str, roots: &[String], show_hidden: bool) -> Vec<SearchHit> {
    let mut hits = Vec::new();
    for root in roots {
        if hits.len() >= MAX_TOTAL_HITS {
            break;
        }
        let root = Path::new(root);
        if root.is_dir() {
            collect_dir(root, needle, &mut hits, show_hidden);
        }
    }
    hits
}

fn collect_dir(dir: &Path, needle: &str, hits: &mut Vec<SearchHit>, show_hidden: bool) {
    if hits.len() >= MAX_TOTAL_HITS {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<(String, PathBuf, bool)> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let is_dir = entry.file_type().ok()?.is_dir();
            Some((entry.file_name().to_string_lossy().to_string(), entry.path(), is_dir))
        })
        .collect();
    items.sort_by(|a, b| {
        a.0.to_lowercase().cmp(&b.0.to_lowercase()).then_with(|| a.0.cmp(&b.0))
    });
    for (name, path, is_dir) in items {
        if hits.len() >= MAX_TOTAL_HITS {
            break;
        }
        if is_dir {
            if (!show_hidden && name.starts_with('.')) || IGNORED_DIRS.contains(&name.as_str()) {
                continue;
            }
            collect_dir(&path, needle, hits, show_hidden);
        } else if (show_hidden || !name.starts_with('.')) && name.to_lowercase().ends_with(".md") {
            search_file(&path, needle, hits);
        }
    }
}

fn search_file(path: &Path, needle: &str, hits: &mut Vec<SearchHit>) {
    let Ok(metadata) = fs::metadata(path) else {
        return;
    };
    if metadata.len() > MAX_READ_FILE_SIZE {
        return;
    }
    let Ok(content) = fs::read_to_string(path) else {
        return;
    };
    let limit = MAX_HITS_PER_FILE.min(MAX_TOTAL_HITS - hits.len());
    let path = path.to_string_lossy().to_string();
    hits.extend(collect_line_hits(&path, &content, needle, limit));
}

#[cfg(test)]
mod tests {
    use super::{collect_line_hits, search_roots};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    #[test]
    fn collect_line_hits_is_case_insensitive_with_chinese() {
        let hits = collect_line_hits("p", "Rust 笔记\n中文 RUST\n", "rust", 10);
        assert_eq!(hits.len(), 2);
        assert_eq!((hits[0].line, hits[1].line), (1, 2));
        let zh = collect_line_hits("p", "第一行\n中文笔记\n", "中文", 10);
        assert_eq!((zh.len(), zh[0].line), (1, 2));
    }

    #[test]
    fn collect_line_hits_counts_each_matching_line_once() {
        let hits = collect_line_hits("p", "abc abc ABC\nother\n", "abc", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!((hits[0].line, hits[0].preview.as_str()), (1, "abc abc ABC"));
    }

    #[test]
    fn collect_line_hits_handles_crlf_and_truncates_preview() {
        let hits = collect_line_hits("p", "one\r\n  ABC  \r\nthree", "abc", 10);
        assert_eq!((hits.len(), hits[0].line, hits[0].preview.as_str()), (1, 2, "ABC"));
        let long = format!("   {}needle   ", "x".repeat(200));
        let hit = collect_line_hits("p", &long, "needle", 10).remove(0);
        assert_eq!(hit.preview, "x".repeat(120));
    }

    fn unique_temp_dir(tag: &str) -> PathBuf {
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let name = format!(
            "mdpad-search-test-{}-{}-{tag}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        );
        let dir = std::env::temp_dir().join(name);
        fs::create_dir_all(&dir).expect("创建测试临时目录失败");
        dir
    }

    // 仅清理本测试自建的临时夹具目录，不涉及任何用户数据。
    #[allow(clippy::disallowed_methods)]
    fn cleanup_temp_dir(dir: &Path) {
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn search_roots_filters_md_and_skips_hidden_dirs() {
        let dir = unique_temp_dir("traverse");
        for sub in ["sub", ".hidden", "node_modules"] {
            fs::create_dir_all(dir.join(sub)).expect("创建子目录失败");
        }
        for (name, body) in [
            ("a.md", "needle\n"),
            ("B.MD", "NEEDLE\n"),
            ("note.txt", "needle\n"),
            (".secret.md", "needle\n"),
            ("sub/c.md", "needle\n"),
            (".hidden/h.md", "needle\n"),
            ("node_modules/n.md", "needle\n"),
        ] {
            fs::write(dir.join(name), body).expect("写入测试文件失败");
        }
        let missing = dir.join("missing").to_string_lossy().to_string();
        let hits = search_roots("needle", &[missing, dir.to_string_lossy().to_string()], false);
        cleanup_temp_dir(&dir);

        let names: Vec<String> = hits
            .iter()
            .map(|h| Path::new(&h.path).file_name().expect("应有文件名").to_string_lossy().to_string())
            .collect();
        assert_eq!(names, vec!["a.md", "B.MD", "c.md"]);
        assert_eq!(hits[1].preview, "NEEDLE");
    }

    #[test]
    fn search_roots_truncates_per_file_and_total() {
        let dir = unique_temp_dir("limits");
        let many = "needle\n".repeat(60);
        for i in 0..5 {
            fs::write(dir.join(format!("f{i}.md")), &many).expect("写入测试文件失败");
        }
        let hits = search_roots("needle", &[dir.to_string_lossy().to_string()], false);
        cleanup_temp_dir(&dir);

        assert_eq!(hits.len(), 200);
        assert_eq!(hits.iter().filter(|h| h.path.ends_with("f0.md")).count(), 50);
    }

    #[test]
    fn search_roots_respects_show_hidden() {
        let dir = unique_temp_dir("search-hidden");
        for sub in [".git", ".idea", ".hidden", "node_modules"] {
            fs::create_dir_all(dir.join(sub)).expect("创建子目录失败");
        }
        for (name, body) in [
            ("top.md", "needle\n"),
            (".secret.md", "needle\n"),
            (".secret.txt", "needle\n"),
            (".hidden/a.md", "needle\n"),
            (".git/g.md", "needle\n"),
            (".idea/i.md", "needle\n"),
            ("node_modules/n.md", "needle\n"),
        ] {
            fs::write(dir.join(name), body).expect("写入测试文件失败");
        }
        let roots = [dir.to_string_lossy().to_string()];
        let off_paths: Vec<String> = search_roots("needle", &roots, false)
            .into_iter()
            .map(|h| h.path)
            .collect();
        let on_hits = search_roots("needle", &roots, true);
        cleanup_temp_dir(&dir);

        assert_eq!(off_paths.len(), 1, "关闭时仅搜到顶层普通文件：{off_paths:?}");
        assert!(off_paths[0].ends_with("top.md"));

        let on_paths: Vec<String> = on_hits.into_iter().map(|h| h.path).collect();
        assert_eq!(on_paths.len(), 5, "开启时应含隐藏目录与隐藏 md，且排除 node_modules / 非 md：{on_paths:?}");
        for rel in [".secret.md", ".hidden", ".git", ".idea"] {
            assert!(on_paths.iter().any(|p| p.contains(rel)), "缺少 {rel}：{on_paths:?}");
        }
        assert!(!on_paths.iter().any(|p| p.contains("node_modules") || p.ends_with(".secret.txt")));
    }
}
