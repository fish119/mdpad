use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use notify::event::{Event, EventKind, ModifyKind};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::fs::Workspace;

/// 自身写盘后，Remove 事件（rename 替换目标）在该时间窗口内抑制；
/// 替换事件紧跟原子 rename 发生，窗口可远小于旧实现的 3 秒。
const SELF_WRITE_REMOVE_SUPPRESS_MS: u128 = 1500;

/// 自身写盘后，Modify 事件在该时间窗口内再结合「文件大小是否等于写入字节数」判断，
/// 避免旧实现 3 秒内盲吞所有外部修改。
const SELF_WRITE_MODIFY_SUPPRESS_MS: u128 = 2000;

/// 与前端 `isSupportedOpenPath` 保持一致的可打开文本扩展名白名单。
const OPEN_TEXT_EXTENSIONS: [&str; 7] = ["md", "markdown", "mdown", "mkd", "mkdn", "txt", "text"];

struct SelfWrite {
    at_ms: u128,
    len: u64,
}

/// 全局监听状态，由 Tauri 托管（managed state）。
pub struct WatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    /// 小写规范化路径 → 最近一次本应用写盘信息
    self_writes: Mutex<HashMap<String, SelfWrite>>,
    /// 当前已监听的工作区根目录（小写规范化），用于过滤不属于工作区的 path-removed 误报
    watch_roots: Mutex<Vec<String>>,
    /// 前端已打开、但不在任何工作区内的单个文件（小写规范化 → 原始路径），需单独监听
    watched_files: Mutex<HashMap<String, PathBuf>>,
}

impl WatcherState {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            self_writes: Mutex::new(HashMap::new()),
            watch_roots: Mutex::new(Vec::new()),
            watched_files: Mutex::new(HashMap::new()),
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

fn is_openable_text(path_str: &str) -> bool {
    let lower = path_str.to_lowercase();
    OPEN_TEXT_EXTENSIONS.iter().any(|ext| lower.ends_with(ext))
}

/// 路径是否位于某个已监听的工作区根目录内（或就是根目录本身）。
fn is_under_roots(roots: &[String], key: &str) -> bool {
    roots
        .iter()
        .any(|root| key == *root || key.starts_with(&format!("{root}\\")))
}

fn is_under_watch_roots(state: &WatcherState, path_str: &str) -> bool {
    let key = key_of(Path::new(path_str));
    let roots = state.watch_roots.lock().unwrap();
    is_under_roots(&roots, &key)
}

/// 路径是否是前端注册监听的工作区外单个文件。
fn is_watched_file(state: &WatcherState, path_str: &str) -> bool {
    state
        .watched_files
        .lock()
        .unwrap()
        .contains_key(&key_of(Path::new(path_str)))
}

/// 记录本应用发起的一次写盘，供 notify 回环抑制使用。
/// 必须在 `fs::write` 之前调用，确保事件即使立即触发也能被命中。
pub fn note_self_write(state: &WatcherState, path: &str, len: u64) {
    let mut writes = state.self_writes.lock().unwrap();
    writes.insert(
        key_of(Path::new(path)),
        SelfWrite { at_ms: now_ms(), len },
    );
    // 顺手清理过期记录，避免 map 随使用时长无限增长
    let cutoff = now_ms().saturating_sub(SELF_WRITE_MODIFY_SUPPRESS_MS.max(SELF_WRITE_REMOVE_SUPPRESS_MS) * 2);
    writes.retain(|_, w| w.at_ms >= cutoff);
}

/// 判断某路径的 Remove 事件是否由本应用「临时文件 + rename 替换」引起。
fn is_self_remove(state: &WatcherState, path: &str) -> bool {
    let writes = state.self_writes.lock().unwrap();
    if let Some(w) = writes.get(&key_of(Path::new(path))) {
        return now_ms() - w.at_ms <= SELF_WRITE_REMOVE_SUPPRESS_MS;
    }
    false
}

/// 判断某路径的 Modify 事件是否由本应用最近写盘引起：
/// 时间窗口内且当前文件大小等于写入字节数 → 是本应用的完整写入；
/// 大小不一致视为外部修改（外部改动正好同大小且发生在窗口内的概率极低，前端仍会按内容精确去重）。
fn is_self_modify(state: &WatcherState, path: &str) -> bool {
    let writes = state.self_writes.lock().unwrap();
    let Some(w) = writes.get(&key_of(Path::new(path))) else {
        return false;
    };
    if now_ms() - w.at_ms > SELF_WRITE_MODIFY_SUPPRESS_MS {
        return false;
    }
    match std::fs::metadata(path) {
        Ok(meta) => meta.len() == w.len,
        Err(_) => true,
    }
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

    let mut roots: Vec<String> = Vec::new();
    for w in workspaces {
        let p = PathBuf::from(&w.path);
        if p.is_dir() {
            roots.push(key_of(&p));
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

    // 工作区外打开的单文件：其所在目录不在监听范围内，需按文件单独监听，
    // 否则外部修改不会有任何提示（工作区内文件已被递归监听覆盖，跳过）。
    {
        let files = state.watched_files.lock().unwrap();
        for (key, path) in files.iter() {
            if !is_under_roots(&roots, key) {
                let _ = watcher.watch(path, RecursiveMode::NonRecursive);
            }
        }
    }

    *state.watch_roots.lock().unwrap() = roots;
    *guard = Some(watcher);
}

/// 前端同步「已打开文件」列表：工作区外打开的文件需单独监听外部变更。
/// 集合未变化时直接返回，避免频繁重建 watcher。
#[tauri::command]
pub fn set_watched_files(app: AppHandle, paths: Vec<String>) {
    let state: State<WatcherState> = app.state();

    let mut next: HashMap<String, PathBuf> = HashMap::new();
    for p in paths {
        if !is_openable_text(&p) {
            continue;
        }
        let path = PathBuf::from(&p);
        if path.is_file() {
            next.insert(key_of(&path), path);
        }
    }

    if *state.watched_files.lock().unwrap() == next {
        return;
    }
    *state.watched_files.lock().unwrap() = next;

    let workspaces = crate::fs::list_workspaces().unwrap_or_default();
    reconfigure_watcher(&app, &workspaces);
}

/// 处理单条 notify 事件，按需向前端发射：
/// - `fs://tree-changed`：工作区内有文件/文件夹被新增、删除或重命名 → 前端刷新目录树。
/// - `fs://path-removed`：某路径被删除（文件或目录，且非本应用写盘产生的替换事件）→ 前端关闭其下所有标签；若为工作区根目录则移除工作区。
/// - `fs://file-changed`：某个可打开文本文件内容被外部修改（且非自身写盘）→ 前端按需重载/提示。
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
    let mut modified: Vec<String> = Vec::new();

    for path in &event.paths {
        let path_str = path.to_string_lossy().into_owned();

        if is_tree_event && is_under_watch_roots(&state, &path_str) {
            tree_changed = true;
        }
        if is_remove_event
            && (is_under_watch_roots(&state, &path_str) || is_watched_file(&state, &path_str))
            && !is_self_remove(&state, &path_str)
        {
            let _ = app.emit("fs://path-removed", &path_str);
        }
        // 只关心可打开文本文件的内容修改；非白名单（临时文件等）忽略
        if is_modify_event
            && !path.is_dir()
            && is_openable_text(&path_str)
            && !is_self_modify(&state, &path_str)
        {
            let key = key_of(path);
            if !modified.iter().any(|p| key_of(Path::new(p)) == key) {
                modified.push(path_str);
            }
        }
    }

    if tree_changed {
        let _ = app.emit("fs://tree-changed", ());
    }
    // M-2：批量发送去重后的全部修改路径，避免一次事件里多个文件改动互相覆盖
    for p in modified {
        let _ = app.emit("fs://file-changed", p);
    }
}
