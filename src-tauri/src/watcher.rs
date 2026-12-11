use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use notify::event::{Event, EventKind, ModifyKind};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::fs::Workspace;

/// 自身写盘后，在该时间窗口内忽略同一路径的 notify Modify 事件，
/// 防止自动保存触发“外部变更 → 重载编辑器 → 光标跳回开头”的回环。
const SELF_WRITE_SUPPRESS_MS: u128 = 3000;

/// 全局监听状态，由 Tauri 托管（managed state）。
pub struct WatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    /// 小写规范化路径 → 最近一次本应用写盘的时间戳（ms since UNIX_EPOCH）
    self_writes: Mutex<HashMap<String, u128>>,
}

impl WatcherState {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            self_writes: Mutex::new(HashMap::new()),
        }
    }
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// 规范化路径作为比对 key：去尾部分隔符 + 小写（Windows 路径不区分大小写）。
fn key_of(path: &Path) -> String {
    path.to_string_lossy()
        .trim_end_matches(['/', '\\'])
        .to_lowercase()
}

/// 记录本应用发起的一次写盘，供 notify 回环抑制使用。
/// 必须在 `fs::write` 之前调用，确保事件即使立即触发也能被命中。
pub fn note_self_write(state: &WatcherState, path: &str) {
    let mut writes = state.self_writes.lock().unwrap();
    writes.insert(key_of(Path::new(path)), now_ms());
    // 顺手清理过期记录，避免 map 随使用时长无限增长
    let cutoff = now_ms().saturating_sub(SELF_WRITE_SUPPRESS_MS * 2);
    writes.retain(|_, t| *t >= cutoff);
}

/// 判断某路径的 Modify 事件是否由本应用最近的写盘引起。
fn is_recent_self_write(state: &WatcherState, path: &str) -> bool {
    let writes = state.self_writes.lock().unwrap();
    if let Some(t) = writes.get(&key_of(Path::new(path))) {
        return now_ms() - *t <= SELF_WRITE_SUPPRESS_MS;
    }
    false
}

/// 重新配置监听：丢弃旧 watcher，按当前工作区列表重建递归监听。
/// 在启动、添加/移除工作区后调用。
pub fn reconfigure_watcher(app: &AppHandle, workspaces: &[Workspace]) {
    let state: State<WatcherState> = app.state();
    let mut guard = state.watcher.lock().unwrap();
    // 先 drop 旧 watcher（停止后台线程与所有监听）
    *guard = None;

    let app_handle = app.clone();
    let Ok(mut watcher) = RecommendedWatcher::new(
        move |res| handle_event(&app_handle, res),
        notify::Config::default(),
    ) else {
        return;
    };

    for w in workspaces {
        let p = PathBuf::from(&w.path);
        if p.is_dir() {
            let _ = watcher.watch(&p, RecursiveMode::Recursive);
            // Windows 上被监听的目录本身被删除时，递归监听收不到事件。
            // 额外非递归监听父目录，才能捕获「工作区根目录被删除/重命名」。
            if let Some(parent) = p.parent() {
                if parent != p {
                    let _ = watcher.watch(parent, RecursiveMode::NonRecursive);
                }
            }
        }
    }
    *guard = Some(watcher);
}

/// 处理单条 notify 事件，按需向前端发射：
/// - `fs://tree-changed`：工作区内有文件/文件夹被新增、删除或重命名 → 前端刷新目录树。
/// - `fs://path-removed`：某路径被删除（文件或目录，且非本应用写盘产生的替换事件）→ 前端关闭其下所有标签；若为工作区根目录则移除工作区。
/// - `fs://file-changed`：某个 `.md` 文件内容被外部修改（且非自身写盘）→ 前端按需重载/提示。
fn handle_event(app: &AppHandle, res: Result<Event, notify::Error>) {
    let Ok(event) = res else {
        return;
    };
    let state: State<WatcherState> = app.state();

    // Create / Remove / Modify(Name=重命名) 一律触发目录树刷新，
    // 不按扩展名过滤 —— 被删除的路径已不存在，无法判断其原来是否为目录/文件。
    let is_tree_event = matches!(
        event.kind,
        EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_))
    );
    let is_remove_event = matches!(event.kind, EventKind::Remove(_));
    let is_modify_event = matches!(event.kind, EventKind::Modify(_));

    let mut tree_changed = false;
    let mut modified_md: Option<String> = None;

    for path in &event.paths {
        let path_str = path.to_string_lossy().into_owned();
        let lower = path_str.to_lowercase();
        let is_md = !path.is_dir() && lower.ends_with(".md");

        if is_tree_event {
            tree_changed = true;
        }
        // 写盘采用「临时文件 + rename 替换」，rename 会让 notify 对目标文件发出 Remove 事件。
        // 它来自本应用自身写盘而非用户删除，必须与 Modify 一样抑制，否则刚保存的标签会被立即关闭
        if is_remove_event && !is_recent_self_write(&state, &path_str) {
            let _ = app.emit("fs://path-removed", &path_str);
        }
        // 仅关心 .md 文件的内容修改；非 .md（临时文件等）忽略
        if is_modify_event && is_md && modified_md.is_none() {
            if !is_recent_self_write(&state, &path_str) {
                modified_md = Some(path_str);
            }
        }
    }

    if tree_changed {
        let _ = app.emit("fs://tree-changed", ());
    }
    if let Some(p) = modified_md {
        let _ = app.emit("fs://file-changed", p);
    }
}
