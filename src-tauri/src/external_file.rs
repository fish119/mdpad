use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};

const OPEN_EVENT: &str = "open-external-file";
const OPEN_EXTENSIONS: &[&str] = &["md", "markdown", "mdown", "mkd", "mkdn", "txt", "text"];

#[derive(Default)]
struct PendingOpen {
    path: Option<String>,
    revision: u64,
    consumed_revision: u64,
}

/// 冷启动文件及热启动事件共用的托管队列，编辑器就绪后按修订号消费，避免重复打开。
#[derive(Default)]
pub struct PendingOpenFileState {
    inner: Mutex<PendingOpen>,
}

impl PendingOpenFileState {
    fn set(&self, path: String) {
        let mut inner = self.inner.lock().unwrap();
        inner.revision += 1;
        inner.path = Some(path);
    }

    fn take(&self) -> Option<String> {
        let mut inner = self.inner.lock().unwrap();
        if inner.revision == inner.consumed_revision {
            return None;
        }
        inner.consumed_revision = inner.revision;
        inner.path.take()
    }

    fn set_if_empty(&self, path: String) {
        let mut inner = self.inner.lock().unwrap();
        if inner.revision == 0 {
            inner.revision = 1;
            inner.path = Some(path);
        }
    }
}

fn ensure_state(app: &AppHandle) {
    if app.try_state::<PendingOpenFileState>().is_none() {
        app.manage(PendingOpenFileState::default());
    }
}

/// 解析首条有效文件参数；相对路径以发起启动的进程工作目录为基准。
fn resolve_open_file(args: &[String], cwd: &str) -> Option<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .map(|arg| arg.trim().trim_matches(['"', '\'']))
        .filter(|arg| !arg.is_empty())
        .map(|arg| {
            let path = PathBuf::from(arg);
            if path.is_absolute() {
                path
            } else {
                Path::new(cwd).join(path)
            }
        })
        .find_map(|path| {
            let path = path.canonicalize().ok()?;
            if !path.is_file() {
                return None;
            }
            let extension = path.extension()?.to_str()?.to_lowercase();
            OPEN_EXTENSIONS.contains(&extension.as_str()).then_some(path)
        })
}

/// 由单实例插件调用：恢复主窗口，并把新文件排入队列后通知前端。
pub fn handle_second_instance(app: &AppHandle, args: Vec<String>, cwd: String) {
    let _ = focus_main_window(app);
    let Some(path) = resolve_open_file(&args, &cwd) else {
        return;
    };
    ensure_state(app);
    let path = path_to_string(&path);
    app.state::<PendingOpenFileState>().set(path.clone());
    // 即使前端尚未订阅成功，待取队列仍会保留该文件，编辑器就绪后可主动拉取。
    let _ = app.emit(OPEN_EVENT, path);
}

pub fn focus_main_window(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("主窗口尚未创建")?;
    let _ = window.unminimize();
    let _ = window.show();
    window.set_focus().map_err(|e| e.to_string())
}

/// Windows canonicalize 会附加 \\?\ 前缀；转回普通路径以便工作区比较与状态栏展示。
fn path_to_string(path: &Path) -> String {
    let value = path.to_string_lossy();
    if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}");
    }
    value.strip_prefix(r"\\?\").unwrap_or(&value).to_string()
}

#[tauri::command]
pub fn take_pending_open_file(state: State<'_, PendingOpenFileState>) -> Option<String> {
    state.take()
}

/// setup 中托管冷启动路径；若单实例回调已抢先写入，则不覆盖热启动文件。
pub fn queue_cold_start(app: &AppHandle) {
    ensure_state(app);
    let args = std::env::args().collect::<Vec<_>>();
    let cwd = std::env::current_dir()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    if let Some(path) = resolve_open_file(&args, &cwd) {
        app.state::<PendingOpenFileState>()
            .set_if_empty(path_to_string(&path));
    }
}

#[cfg(test)]
// 测试夹具均为单测自建的临时文件，不涉及任何用户数据，故豁免删除禁令。
#[allow(clippy::disallowed_methods)]
mod tests {
    use std::fs;

    use super::*;

    fn fixture(name: &str) -> String {
        let path = std::env::temp_dir().join(format!(
            "mdpad-open-test-{}-{name}",
            std::process::id()
        ));
        fs::write(&path, "# test").unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn resolves_relative_and_absolute_paths_and_skips_switches() {
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let file = fixture("relative.md");        let name = Path::new(&file).file_name().unwrap().to_string_lossy();
        let args = vec!["mdpad.exe".into(), "--flag".into(), name.to_string()];
        assert_eq!(
            resolve_open_file(&args, &cwd).unwrap(),
            fs::canonicalize(&file).unwrap()
        );

        let args = vec!["mdpad.exe".into(), "-x".into(), file.clone()];
        assert_eq!(
            resolve_open_file(&args, &cwd).unwrap(),
            fs::canonicalize(&file).unwrap()
        );
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn rejects_missing_files_and_non_text_extensions() {
        let cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let file = fixture("wrong.exe");
        assert!(resolve_open_file(
            &["mdpad.exe".into(), file.clone()],
            &cwd
        )
        .is_none());
        assert!(resolve_open_file(
            &["mdpad.exe".into(), "missing-file.md".into()],
            &cwd
        )
        .is_none());
        fs::remove_file(file).unwrap();
    }
}
