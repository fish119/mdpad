use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct Workspace {
    pub path: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Default)]
struct AppConfig {
    #[serde(default)]
    workspaces: Vec<Workspace>,
    #[serde(default)]
    editor_font_family: Option<String>,
    #[serde(default)]
    editor_content_width_percent: Option<u8>,
    /// 上次关闭前打开的标签列表（仅文件路径，草稿不持久化）；顺序即标签顺序。
    #[serde(default)]
    open_tabs: Vec<OpenTab>,
    /// 上次的当前标签路径；冷启动无传参时定位到该标签。
    #[serde(default)]
    active_tab_path: Option<String>,
}

/// 重启恢复用的标签记录：只存路径与标题，不存内容。
#[derive(Serialize, Deserialize, Clone)]
pub struct OpenTab {
    pub path: String,
    pub title: String,
    #[serde(default)]
    pub active: bool,
}

/// `get_open_tabs` 的返回值：仍存在的标签 + 因文件缺失被跳过的数量。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTabsSnapshot {
    pub tabs: Vec<OpenTab>,
    pub skipped: usize,
    pub active_tab_path: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<TreeNode>>,
}

/// 与笔记无关、可安全跳过的目录名（.git 等隐藏目录已由「以 . 开头」规则覆盖）。
const IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "__pycache__",
    ".idea",
    ".vscode",
    ".venv",
    "venv",
];

fn load_config() -> Result<AppConfig, String> {
    let path = crate::config_path().map_err(|e| e.to_string())?;
    if !path.exists() {
        return Ok(AppConfig::default());
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&content).map_err(|e| e.to_string())
}

fn save_config(config: &AppConfig) -> Result<(), String> {
    let path = crate::config_path().map_err(|e| e.to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let content = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    fs::write(&path, content).map_err(|e| e.to_string())
}

fn normalize_path(path: &str) -> String {
    path.trim().trim_end_matches(['/', '\\']).to_string()
}

fn paths_equal(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.to_lowercase() == b.to_lowercase()
    } else {
        a == b
    }
}

fn folder_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string())
}

// ---------------------------------------------------------------------------
// 工作区配置（仅操作 config.json，绝不触碰磁盘文件）
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_workspaces() -> Result<Vec<Workspace>, String> {
    Ok(load_config()?.workspaces)
}

#[tauri::command]
pub fn add_workspace(path: String, app: tauri::AppHandle) -> Result<Vec<Workspace>, String> {
    let path = normalize_path(&path);
    if path.is_empty() {
        return Err("未选择文件夹".into());
    }
    let meta = fs::metadata(&path).map_err(|e| format!("无法访问该文件夹：{e}"))?;
    if !meta.is_dir() {
        return Err("所选路径不是文件夹".into());
    }

    let mut config = load_config()?;
    let exists = config.workspaces.iter().any(|w| paths_equal(&w.path, &path));
    if !exists {
        let name = folder_name(&path);
        config.workspaces.push(Workspace { path, name });
        save_config(&config)?;
    }
    // 工作区列表变化 → 重建文件监听
    crate::watcher::reconfigure_watcher(&app, &config.workspaces);
    Ok(config.workspaces)
}

#[tauri::command]
pub fn remove_workspace(path: String, app: tauri::AppHandle) -> Result<Vec<Workspace>, String> {
    let mut config = load_config()?;
    config.workspaces.retain(|w| !paths_equal(&w.path, &path));
    save_config(&config)?;
    // 工作区列表变化 → 重建文件监听
    crate::watcher::reconfigure_watcher(&app, &config.workspaces);
    Ok(config.workspaces)
}

// ---------------------------------------------------------------------------
// 编辑器字体设置
// ---------------------------------------------------------------------------

/// 枚举本机系统目录与当前用户目录中的字体族，去重后按名称排序。
/// 结果用 OnceLock 缓存 —— 字体不会在运行时增减，首次枚举后后续调用零开销。
static FONT_FAMILY_CACHE: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();

#[tauri::command]
pub fn list_system_fonts() -> Result<Vec<String>, String> {
    Ok(FONT_FAMILY_CACHE
        .get_or_init(|| {
            let mut database = fontdb::Database::new();
            database.load_system_fonts();

            let mut families = database
                .faces()
                .filter_map(|face| face.families.first())
                .map(|(family, _)| family.trim())
                .filter(|family| !family.is_empty())
                .map(str::to_owned)
                .collect::<Vec<_>>();

            families.sort_by(|a, b| {
                a.to_lowercase()
                    .cmp(&b.to_lowercase())
                    .then_with(|| a.cmp(b))
            });
            families.dedup_by(|a, b| a.to_lowercase() == b.to_lowercase());
            families
        })
        .clone())
}

#[tauri::command]
pub fn get_editor_font_family() -> Result<Option<String>, String> {
    Ok(load_config()?.editor_font_family)
}

#[tauri::command]
pub fn set_editor_font_family(font_family: Option<String>) -> Result<Option<String>, String> {
    let font_family = font_family
        .map(|family| family.trim().to_string())
        .filter(|family| !family.is_empty());
    let mut config = load_config()?;
    config.editor_font_family = font_family.clone();
    save_config(&config)?;
    Ok(font_family)
}

const CONTENT_WIDTH_MIN: u8 = 50;
const CONTENT_WIDTH_MAX: u8 = 100;

#[tauri::command]
pub fn get_editor_content_width_percent() -> Result<Option<u8>, String> {
    Ok(load_config()?.editor_content_width_percent)
}

#[tauri::command]
pub fn set_editor_content_width_percent(percent: u8) -> Result<u8, String> {
    let percent = percent.clamp(CONTENT_WIDTH_MIN, CONTENT_WIDTH_MAX);
    let mut config = load_config()?;
    config.editor_content_width_percent = Some(percent);
    save_config(&config)?;
    Ok(percent)
}

// ---------------------------------------------------------------------------
// 打开的标签列表（重启恢复；只读写 data/config.json，内容始终从磁盘读回）
// ---------------------------------------------------------------------------

/// 读取标签列表：逐个做 `is_file` 校验，文件已被删除 / 移动的跳过并计数。
#[tauri::command]
pub fn get_open_tabs() -> Result<OpenTabsSnapshot, String> {
    let config = load_config()?;
    let mut tabs = Vec::new();
    let mut skipped = 0usize;
    for tab in config.open_tabs {
        let path = tab.path.trim();
        if path.is_empty() || !Path::new(path).is_file() {
            skipped += 1;
            continue;
        }
        tabs.push(OpenTab {
            path: path.to_string(),
            title: if tab.title.trim().is_empty() {
                folder_name(path)
            } else {
                tab.title
            },
            active: tab.active,
        });
    }
    let active_tab_path = config
        .active_tab_path
        .filter(|p| !p.trim().is_empty());
    Ok(OpenTabsSnapshot {
        tabs,
        skipped,
        active_tab_path,
    })
}

/// 写入标签列表：丢弃空路径，并按路径去重（Windows 不区分大小写）。
#[tauri::command]
pub fn set_open_tabs(
    tabs: Vec<OpenTab>,
    active_tab_path: Option<String>,
) -> Result<(), String> {
    let mut config = load_config()?;
    let mut seen: Vec<String> = Vec::new();
    config.open_tabs = tabs
        .into_iter()
        .filter(|tab| !tab.path.trim().is_empty())
        .filter(|tab| {
            if seen.iter().any(|p| paths_equal(p, &tab.path)) {
                false
            } else {
                seen.push(tab.path.clone());
                true
            }
        })
        .collect();
    config.active_tab_path = active_tab_path.filter(|p| !p.trim().is_empty());
    save_config(&config)
}

// ---------------------------------------------------------------------------
// 目录树扫描
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn scan_dir(path: String) -> Result<Vec<TreeNode>, String> {
    let dir = Path::new(&path);
    if !dir.is_dir() {
        return Err("文件夹不存在或无法访问".into());
    }
    Ok(read_dir_recursive(dir))
}

/// 递归扫描目录树。遇到无权限访问的子目录直接跳过，避免整棵树扫描失败。
fn read_dir_recursive(dir: &Path) -> Vec<TreeNode> {
    let mut nodes = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };

    for entry in entries {
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let is_dir = file_type.is_dir();

        if is_dir {
            if name.starts_with('.') || IGNORED_DIRS.contains(&name.as_str()) {
                continue;
            }
            let children = read_dir_recursive(&path);
            nodes.push(TreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: true,
                children: Some(children),
            });
        } else if !name.starts_with('.') && name.to_lowercase().ends_with(".md") {
            nodes.push(TreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: false,
                children: None,
            });
        }
    }

    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    nodes
}

// ---------------------------------------------------------------------------
// 新建 / 重命名 / 移动 / 回收站删除
// ---------------------------------------------------------------------------

fn validate_name(name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("名称不能为空".into());
    }
    if name == "." || name == ".." {
        return Err("非法名称".into());
    }
    if name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("名称包含非法字符".into());
    }
    Ok(())
}

fn ensure_md_extension(name: &str) -> String {
    let name = name.trim().to_string();
    if name.to_lowercase().ends_with(".md") {
        name
    } else {
        format!("{name}.md")
    }
}

#[tauri::command]
pub fn create_file(parent: String, name: String) -> Result<(), String> {
    let name = ensure_md_extension(&name);
    validate_name(&name)?;
    let path = PathBuf::from(&parent).join(&name);
    if path.exists() {
        return Err("同名文件已存在".into());
    }
    fs::File::create(&path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn create_folder(parent: String, name: String) -> Result<(), String> {
    validate_name(&name)?;
    let path = PathBuf::from(&parent).join(&name);
    if path.exists() {
        return Err("同名文件夹已存在".into());
    }
    fs::create_dir(&path).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn rename_entry(path: String, new_name: String) -> Result<String, String> {
    let new_name = new_name.trim().to_string();
    validate_name(&new_name)?;
    let old_path = PathBuf::from(&path);
    let parent = old_path.parent().ok_or("无效路径")?;
    let new_path = parent.join(&new_name);

    if new_path == old_path {
        return Ok(new_path.to_string_lossy().to_string());
    }
    if new_path.exists() {
        return Err("目标名称已存在".into());
    }
    fs::rename(&old_path, &new_path).map_err(|e| e.to_string())?;
    Ok(new_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn move_entry(from: String, to_dir: String) -> Result<(), String> {
    let from_path = PathBuf::from(&from);
    let name = from_path.file_name().ok_or("无效源路径")?;
    let to_path = PathBuf::from(&to_dir).join(name);

    if from_path == to_path {
        return Ok(());
    }
    if to_path.exists() {
        return Err("目标位置已存在同名项".into());
    }
    if Path::new(&to_dir).starts_with(&from_path) {
        return Err("不能移动到自身或其子目录".into());
    }

    match fs::rename(&from_path, &to_path) {
        Ok(_) => Ok(()),
        Err(_) => {
            // 跨盘符移动：先复制再清理源。
            copy_recursive(&from_path, &to_path)?;
            if from_path.is_dir() {
                fs::remove_dir_all(&from_path).map_err(|e| e.to_string())?;
            } else {
                fs::remove_file(&from_path).map_err(|e| e.to_string())?;
            }
            Ok(())
        }
    }
}

fn copy_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if src.is_dir() {
        fs::create_dir_all(dst).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let src_child = entry.path();
            let dst_child = dst.join(entry.file_name());
            copy_recursive(&src_child, &dst_child)?;
        }
    } else {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(src, dst).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn delete_to_trash(path: String) -> Result<(), String> {
    trash::delete(&path).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// 文件读取 / 保存
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.is_file() {
        return Err("文件不存在或无法访问".into());
    }
    fs::read_to_string(p).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_file(
    path: String,
    content: String,
    state: tauri::State<'_, crate::watcher::WatcherState>,
) -> Result<(), String> {
    // 先记录本次写盘，notify 即便立即触发 Modify 也会被命中抑制，杜绝回环重载
    crate::watcher::note_self_write(&state, &path);
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, content).map_err(|e| e.to_string())
}
