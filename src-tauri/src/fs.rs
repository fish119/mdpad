use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone)]
pub struct Workspace {
    pub path: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Default, Clone)]
struct AppConfig {
    #[serde(default)]
    workspaces: Vec<Workspace>,
    #[serde(default)]
    editor_font_family: Option<String>,
    #[serde(default)]
    editor_content_width_percent: Option<u8>,
    /// v1.0.12 正文字号（px，10～32）；缺省按 16 处理。
    #[serde(default)]
    editor_font_size: Option<u8>,
    /// 上次关闭前打开的标签列表（仅文件路径，草稿不持久化）；顺序即标签顺序。
    #[serde(default)]
    open_tabs: Vec<OpenTab>,
    /// 上次的当前标签路径；冷启动无传参时定位到该标签。
    #[serde(default)]
    active_tab_path: Option<String>,
    /// v1.0.8 主题偏好：system / light / dark；缺省或非法值按 system 处理。
    #[serde(default)]
    theme_mode: Option<String>,
    /// 是否显示以 . 开头的文件或文件夹；缺省视为 false。
    #[serde(default)]
    show_hidden: Option<bool>,
    /// v1.0.1 遗留字段：仅用于读取旧配置，启动时迁移为单个活动标签后不再写回。
    #[serde(default, skip_serializing)]
    last_open_file: Option<String>,
}

/// 重启恢复用的标签记录：只存路径与标题，不存内容。
#[derive(Serialize, Deserialize, Clone)]
pub struct OpenTab {
    pub path: String,
    /// 兼容缺少 title 的旧配置：为空时由 `get_open_tabs` 按文件名补齐。
    #[serde(default)]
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

/// 与笔记无关、可安全跳过的非隐藏目录名（以 . 开头的目录由 show_hidden 配置控制）。
pub(crate) const IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "__pycache__",
    "venv",
];

/// 配置访问串行化：所有「读取 → 修改 → 写回」都在同一把锁内完成，避免并发调用互相覆盖。
static CONFIG_LOCK: Mutex<()> = Mutex::new(());

/// config.json 与备份均无法解析时置位：此后拒绝一切配置写入，防止默认空配置覆盖原文件。
static CONFIG_WRITE_LOCKED: AtomicBool = AtomicBool::new(false);

fn config_paths() -> Result<(PathBuf, PathBuf), String> {
    let path = crate::config_path().map_err(|e| e.to_string())?;
    let backup = PathBuf::from(&path).with_extension("json.bak");
    Ok((path, backup))
}

/// 仅解析指定文件，不做任何恢复。文件不存在返回 `None`（视为全新配置）。
fn try_parse_config(path: &Path) -> Result<Option<AppConfig>, String> {
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(path).map_err(|e| format!("{}：{e}", path.display()))?;
    serde_json::from_str(&content)
        .map(Some)
        .map_err(|e| format!("{}：{e}", path.display()))
}

/// 读取配置。主文件损坏时优先用 `config.json.bak` 恢复；两者都不可用时返回可读错误并锁定写入，
/// 绝不退回默认配置后把原文件覆盖掉。
fn load_config() -> Result<AppConfig, String> {
    let (path, backup) = config_paths()?;
    match try_parse_config(&path) {
        Ok(Some(config)) => Ok(migrate_config(config)),
        Ok(None) => Ok(try_parse_config(&backup)
            .ok()
            .flatten()
            .map(migrate_config)
            .unwrap_or_default()),
        Err(primary_error) => match try_parse_config(&backup).ok().flatten() {
            Some(recovered) => {
                // 保留损坏现场，再用备份内容重建主文件；重建失败同样进入写保护。
                let corrupt = PathBuf::from(&path).with_extension("json.corrupt");
                let _ = fs::copy(&path, &corrupt);
                let content = serde_json::to_string_pretty(&recovered).map_err(|e| e.to_string())?;
                if let Err(e) = atomic_write(&path, &content) {
                    CONFIG_WRITE_LOCKED.store(true, Ordering::SeqCst);
                    return Err(format!(
                        "配置文件 {} 已损坏（{primary_error}），且备份恢复失败：{e}。为避免覆盖原有数据，本次运行已锁定配置写入，请修复后重新启动。",
                        path.display()
                    ));
                }
                Ok(migrate_config(recovered))
            }
            None => {
                CONFIG_WRITE_LOCKED.store(true, Ordering::SeqCst);
                Err(format!(
                    "配置文件 {} 已损坏且备份不可用：{primary_error}。为避免覆盖原有数据，本次运行已锁定配置写入，请修复或移走该文件后重新启动。",
                    path.display()
                ))
            }
        },
    }
}

/// 兼容 v1.0.1 配置：没有标签列表时，把旧的 `last_open_file` 迁移为单个活动标签。
fn migrate_config(mut config: AppConfig) -> AppConfig {
    if config.open_tabs.is_empty() {
        if let Some(path) = config
            .last_open_file
            .take()
            .filter(|path| !path.trim().is_empty())
        {
            if config.active_tab_path.is_none() {
                config.active_tab_path = Some(path.clone());
            }
            config.open_tabs.push(OpenTab {
                path,
                title: String::new(),
                active: true,
            });
        }
    }
    config
}

fn save_config(config: &AppConfig) -> Result<(), String> {
    if CONFIG_WRITE_LOCKED.load(Ordering::SeqCst) {
        return Err("配置文件已损坏，本次运行已锁定配置写入".into());
    }
    let (path, backup) = config_paths()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let content = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    // 备胎：写入前留存当前配置；首次生成（尚无备份）时用新内容补一份。
    if path.exists() {
        let _ = fs::copy(&path, &backup);
    }
    atomic_write(&path, &content)?;
    if !backup.exists() {
        let _ = fs::copy(&path, &backup);
    }
    Ok(())
}

/// 持锁读取配置。
fn with_config<T>(read: impl FnOnce(&AppConfig) -> T) -> Result<T, String> {
    let _guard = CONFIG_LOCK.lock().map_err(|_| "配置锁不可用")?;
    let config = load_config()?;
    Ok(read(&config))
}

/// 持锁完成「读取 → 修改 → 写回」，读与写之间不会被其它配置操作插入。
fn update_config<T>(mutate: impl FnOnce(&mut AppConfig) -> T) -> Result<T, String> {
    let _guard = CONFIG_LOCK.lock().map_err(|_| "配置锁不可用")?;
    let mut config = load_config()?;
    let output = mutate(&mut config);
    save_config(&config)?;
    Ok(output)
}

/// 原子写入：先写同目录临时文件并落盘，再 rename 替换目标，避免写一半崩溃留下残缺文件。
// 仅清理本函数自建的 .mdpad-*.tmp 临时文件，不涉及用户数据，故豁免删除禁令。
#[allow(clippy::disallowed_methods)]
fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let name = path.file_name().ok_or("无效路径")?.to_string_lossy();
    // 临时文件必须与目标同目录（同一卷 rename 才是原子替换）；以 . 开头，不会出现在目录树里。
    let temp = path.with_file_name(format!(
        ".mdpad-{}.{}.{}.tmp",
        name,
        std::process::id(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    ));

    let result = write_synced(&temp, content).and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        // 只清理本次自己创建的临时文件，不涉及任何用户数据。
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|e| e.to_string())
}

fn write_synced(path: &Path, content: &str) -> std::io::Result<()> {
    let mut file = fs::File::create(path)?;
    file.write_all(content.as_bytes())?;
    file.flush()?;
    file.sync_all()
}

/// 规范化路径：去除首尾空白与末尾多余分隔符；
/// Windows 盘符根目录（`D:`、`D:\`、`D:/`、`D:\\`）统一保留末尾单个 `\` 为 `D:\`，
/// 避免落成相对盘符路径 `D:` 或出现双斜杠。
fn normalize_path(path: &str) -> String {
    let trimmed = path.trim().trim_end_matches(['/', '\\']);
    let bytes = trimmed.as_bytes();
    if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return format!("{trimmed}\\");
    }
    trimmed.to_string()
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
    with_config(|config| config.workspaces.clone())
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

    let workspaces = update_config(|config| {
        let exists = config.workspaces.iter().any(|w| paths_equal(&w.path, &path));
        if !exists {
            let name = folder_name(&path);
            config.workspaces.push(Workspace { path, name });
        }
        config.workspaces.clone()
    })?;
    // 工作区列表变化 → 重建文件监听
    crate::watcher::reconfigure_watcher(&app, &workspaces);
    Ok(workspaces)
}

#[tauri::command]
pub fn remove_workspace(path: String, app: tauri::AppHandle) -> Result<Vec<Workspace>, String> {
    let workspaces = update_config(|config| {
        config.workspaces.retain(|w| !paths_equal(&w.path, &path));
        config.workspaces.clone()
    })?;
    // 工作区列表变化 → 重建文件监听
    crate::watcher::reconfigure_watcher(&app, &workspaces);
    Ok(workspaces)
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
    Ok(with_config(|config| config.editor_font_family.clone())?)
}

#[tauri::command]
pub fn set_editor_font_family(font_family: Option<String>) -> Result<Option<String>, String> {
    let font_family = font_family
        .map(|family| family.trim().to_string())
        .filter(|family| !family.is_empty());
    update_config(|config| {
        config.editor_font_family = font_family.clone();
    })?;
    Ok(font_family)
}

const CONTENT_WIDTH_MIN: u8 = 50;
const CONTENT_WIDTH_MAX: u8 = 100;

#[tauri::command]
pub fn get_editor_content_width_percent() -> Result<Option<u8>, String> {
    with_config(|config| config.editor_content_width_percent)
}

#[tauri::command]
pub fn set_editor_content_width_percent(percent: u8) -> Result<u8, String> {
    let percent = percent.clamp(CONTENT_WIDTH_MIN, CONTENT_WIDTH_MAX);
    update_config(|config| {
        config.editor_content_width_percent = Some(percent);
    })?;
    Ok(percent)
}

/// 正文字号（px）的可选范围与默认值
const EDITOR_FONT_SIZE_MIN: u8 = 10;
const EDITOR_FONT_SIZE_MAX: u8 = 32;
const EDITOR_FONT_SIZE_DEFAULT: u8 = 16;

/// 规范化正文字号：缺失取默认值，越界夹取到范围内（配置被手工改坏时读取也不会得到异常字号）。
fn normalize_editor_font_size(size: Option<u8>) -> u8 {
    size.unwrap_or(EDITOR_FONT_SIZE_DEFAULT)
        .clamp(EDITOR_FONT_SIZE_MIN, EDITOR_FONT_SIZE_MAX)
}

#[tauri::command]
pub fn get_editor_font_size() -> Result<u8, String> {
    with_config(|config| normalize_editor_font_size(config.editor_font_size))
}

#[tauri::command]
pub fn set_editor_font_size(size: u8) -> Result<u8, String> {
    let size = normalize_editor_font_size(Some(size));
    update_config(|config| {
        config.editor_font_size = Some(size);
    })?;
    Ok(size)
}

/// 规范化主题偏好：仅接受 system / light / dark，其余（缺失、空串、未知值）一律回退 system。
fn normalize_theme_mode(mode: Option<&str>) -> &'static str {
    match mode {
        Some("light") => "light",
        Some("dark") => "dark",
        _ => "system",
    }
}

#[tauri::command]
pub fn get_theme_mode() -> Result<String, String> {
    with_config(|config| normalize_theme_mode(config.theme_mode.as_deref()).to_string())
}

#[tauri::command]
pub fn set_theme_mode(mode: String) -> Result<String, String> {
    let mode = match mode.as_str() {
        "system" | "light" | "dark" => mode,
        _ => return Err(format!("无效的主题模式：{mode}")),
    };
    update_config(|config| {
        config.theme_mode = Some(mode.clone());
    })?;
    Ok(mode)
}

pub(crate) fn show_hidden_entries() -> Result<bool, String> {
    with_config(|config| config.show_hidden.unwrap_or(false))
}

#[tauri::command]
pub fn get_show_hidden() -> Result<bool, String> {
    show_hidden_entries()
}

#[tauri::command]
pub fn set_show_hidden(hidden: bool) -> Result<bool, String> {
    update_config(|config| {
        config.show_hidden = Some(hidden);
    })?;
    Ok(hidden)
}

// ---------------------------------------------------------------------------
// 打开的标签列表（重启恢复；只读写 data/config.json，内容始终从磁盘读回）
// ---------------------------------------------------------------------------

/// 读取标签列表：逐个做 `is_file` 校验，文件已被删除 / 移动的跳过并计数。
#[tauri::command]
pub fn get_open_tabs() -> Result<OpenTabsSnapshot, String> {
    let config = with_config(|config| config.clone())?;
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
    update_config(|config| {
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
    })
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
    let show_hidden = show_hidden_entries()?;
    Ok(read_dir_recursive(dir, show_hidden))
}

/// 递归扫描目录树。遇到无权限访问的子目录直接跳过，避免整棵树扫描失败。
fn read_dir_recursive(dir: &Path, show_hidden: bool) -> Vec<TreeNode> {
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
            if (!show_hidden && name.starts_with('.')) || IGNORED_DIRS.contains(&name.as_str()) {
                continue;
            }
            let children = read_dir_recursive(&path, show_hidden);
            nodes.push(TreeNode {
                name,
                path: path.to_string_lossy().to_string(),
                is_dir: true,
                children: Some(children),
            });
        } else if (show_hidden || !name.starts_with('.')) && name.to_lowercase().ends_with(".md") {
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
pub fn rename_entry(
    path: String,
    new_name: String,
    state: tauri::State<'_, crate::watcher::WatcherState>,
) -> Result<String, String> {
    rename_entry_impl(&path, &new_name, &state)
}

/// 解析重命名后的最终名称：文件未自带扩展名时沿用原文件扩展名；目录不追加 `.md`。
fn resolve_renamed_name(old_path: &Path, new_name: &str) -> String {
    if old_path.is_dir() {
        return new_name.to_string();
    }
    if Path::new(new_name).extension().is_some() {
        return new_name.to_string();
    }
    match old_path.extension() {
        Some(ext) if !ext.is_empty() => format!("{new_name}.{}", ext.to_string_lossy()),
        _ => new_name.to_string(),
    }
}

/// 仅大小写不同的重命名（如 `Note.md` → `note.md`）：Windows 忽略大小写，需走临时名中转。
fn is_case_only_rename(old_path: &Path, new_path: &Path) -> bool {
    if old_path == new_path {
        return false;
    }
    old_path.to_string_lossy().to_lowercase() == new_path.to_string_lossy().to_lowercase()
}

/// 同父目录下的唯一中转名；以 `.` 开头避免目录树暴露，且不以 `.md` 结尾以免被监听当作笔记文件。
fn unique_rename_temp_path(parent: &Path) -> PathBuf {
    static RENAME_TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
    loop {
        let seq = RENAME_TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(
            ".mdpad-rename-{}-{seq}.tmp",
            std::process::id()
        ));
        if !candidate.exists() {
            return candidate;
        }
    }
}

fn rename_entry_impl(
    path: &str,
    new_name: &str,
    state: &crate::watcher::WatcherState,
) -> Result<String, String> {
    let new_name = new_name.trim().to_string();
    validate_name(&new_name)?;
    let old_path = PathBuf::from(path);
    let parent = old_path.parent().ok_or("无效路径")?;
    let resolved_name = resolve_renamed_name(&old_path, &new_name);
    let new_path = parent.join(&resolved_name);

    if new_path == old_path {
        return Ok(new_path.to_string_lossy().to_string());
    }
    let case_only = is_case_only_rename(&old_path, &new_path);
    if !case_only && new_path.exists() {
        return Err("目标名称已存在".into());
    }

    let len = fs::metadata(&old_path).map(|m| m.len()).unwrap_or(0);
    let old_str = old_path.to_string_lossy().into_owned();
    let new_str = new_path.to_string_lossy().into_owned();
    crate::watcher::note_self_write(state, &old_str, len);
    crate::watcher::note_self_write(state, &new_str, len);

    if case_only {
        let temp_path = unique_rename_temp_path(parent);
        let temp_str = temp_path.to_string_lossy().into_owned();
        crate::watcher::note_self_write(state, &temp_str, len);
        fs::rename(&old_path, &temp_path).map_err(|e| e.to_string())?;
        if let Err(e) = fs::rename(&temp_path, &new_path) {
            // 第二段失败：尽力把临时项挪回旧路径，绝不使用物理删除。
            return Err(match fs::rename(&temp_path, &old_path) {
                Ok(_) => format!("重命名失败：{e}"),
                Err(rollback_error) => {
                    format!(
                        "重命名失败：{e}；回滚失败：{rollback_error}；文件暂存于：{}",
                        temp_path.display()
                    )
                }
            });
        }
    } else {
        fs::rename(&old_path, &new_path).map_err(|e| e.to_string())?;
    }
    Ok(new_str)
}

#[tauri::command]
pub fn move_entry(from: String, to_dir: String) -> Result<(), String> {
    let from_path = PathBuf::from(&from);
    let name = from_path.file_name().ok_or("无效源路径")?;
    let to_path = PathBuf::from(&to_dir).join(name);

    if path_compare_key(&from_path) == path_compare_key(&to_path) {
        return Ok(());
    }
    if to_path.exists() {
        return Err("目标位置已存在同名项".into());
    }
    // 目标可能经符号链接 / 目录联接指回源目录内部：按归一化后的物理路径比较，不能只看字面前缀。
    if path_compare_key(Path::new(&to_dir)).starts_with(&path_compare_key(&from_path)) {
        return Err("不能移动到自身或其子目录".into());
    }

    match fs::rename(&from_path, &to_path) {
        Ok(_) => Ok(()),
        // 仅跨卷（源与目标不在同一磁盘）才回退为「复制 + 源项进回收站」；其余错误原样返回。
        Err(e) if e.kind() == std::io::ErrorKind::CrossesDevices => {
            if let Err(copy_error) = copy_recursive(&from_path, &to_path) {
                // 清理本次复制产生的残缺副本，不留半成品。
                let _ = trash::delete(&to_path);
                return Err(copy_error);
            }
            // 源路径是用户数据：必须移入回收站，严禁物理删除。
            trash::delete(&from_path)
                .map_err(|e| format!("已复制到目标位置，但源项移入回收站失败：{e}"))
        }
        Err(e) => Err(e.to_string()),
    }
}

/// 路径比较键：优先取物理路径（解析符号链接并统一大小写），失败时退回字面路径；
/// 统一小写并以分隔符结尾，保证 `starts_with` 按路径段比较（`E:\A` 不会匹配 `E:\AB`）。
fn path_compare_key(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut key = resolved.to_string_lossy().replace('/', "\\").to_lowercase();
    if !key.ends_with('\\') {
        key.push('\\');
    }
    key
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

/// 单文件读取上限：5MB。恰好 5MB 允许读取，超出 1 字节即拦截。
pub(crate) const MAX_READ_FILE_SIZE: u64 = 5 * 1024 * 1024;

#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.is_file() {
        return Err("文件不存在或无法访问".into());
    }
    let metadata = fs::metadata(p).map_err(|e| format!("文件不存在或无法访问：{e}"))?;
    if metadata.len() > MAX_READ_FILE_SIZE {
        return Err("文件过大（>5MB）".into());
    }
    fs::read_to_string(p).map_err(|e| e.to_string())
}

/// 目标是否已存在（另存为补 `.md` 后缀后，保存对话框自带的覆盖确认覆盖不到这种情况）。
#[tauri::command]
pub fn path_exists(path: String) -> Result<bool, String> {
    match fs::metadata(&path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn write_file(
    path: String,
    content: String,
    state: tauri::State<'_, crate::watcher::WatcherState>,
) -> Result<(), String> {
    // S4：禁止无条件 create_dir_all —— 父目录必须已存在，杜绝在飞写盘把已删除目录复活。
    // 新建文件走 create_file（显式创建父目录），另存为 / 新建草稿在写入前显式创建。
    let p = Path::new(&path);
    let parent = p.parent().ok_or_else(|| format!("无效路径：{path}"))?;
    if !parent.is_dir() {
        return Err(format!("目录不存在：{}", parent.display()));
    }
    // 先记录本次写盘，notify 即便立即触发 Modify 也会被命中抑制，杜绝回环重载
    crate::watcher::note_self_write(&state, &path, content.len() as u64);
    atomic_write(p, &content)
}

#[cfg(test)]
mod tests {
    use super::{
        AppConfig, MAX_READ_FILE_SIZE, is_case_only_rename, normalize_editor_font_size, normalize_path,
        normalize_theme_mode, path_compare_key, paths_equal, read_dir_recursive, read_file, rename_entry_impl,
        resolve_renamed_name, unique_rename_temp_path,
    };
    use crate::watcher::WatcherState;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    #[test]
    fn compare_key_ignores_case_and_respects_path_segments() {
        let source = path_compare_key(Path::new(r"E:\Notes\A"));
        assert!(path_compare_key(Path::new(r"e:\notes\a\B")).starts_with(&source));
        assert!(!path_compare_key(Path::new(r"E:\Notes\AB")).starts_with(&source));
    }

    #[test]
    fn normalize_path_keeps_single_trailing_separator_for_drive_roots() {
        assert_eq!(normalize_path(r"D:\"), r"D:\");
        assert_eq!(normalize_path("D:/"), r"D:\");
        assert_eq!(normalize_path(r"D:\\"), r"D:\");
        assert_eq!(normalize_path("D:"), r"D:\");
        assert_eq!(normalize_path("  D:/  "), r"D:\");
        assert!(paths_equal(&normalize_path("d:"), r"D:\"));
    }

    #[test]
    fn normalize_path_trims_whitespace_and_trailing_separators() {
        assert_eq!(normalize_path(r"E:\Notes\"), r"E:\Notes");
        assert_eq!(normalize_path(r"D:\Notes\"), r"D:\Notes");
        assert_eq!(normalize_path("  E:\\Notes\\  "), r"E:\Notes");
        assert_eq!(normalize_path(""), "");
        assert_eq!(normalize_path("   "), "");
        assert!(paths_equal(r"E:\Notes", r"e:\notes"));
    }

    fn unique_temp_dir(tag: &str) -> PathBuf {
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "mdpad-fs-test-{}-{}-{tag}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).expect("创建测试临时目录失败");
        dir
    }

    // 仅清理本测试自建的临时夹具目录，不涉及任何用户数据。
    #[allow(clippy::disallowed_methods)]
    fn cleanup_temp_dir(dir: &Path) {
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn read_file_reads_small_file() {
        let dir = unique_temp_dir("small");
        let file = dir.join("note.md");
        fs::write(&file, "hello").expect("写入测试文件失败");
        let result = read_file(file.to_string_lossy().to_string());
        cleanup_temp_dir(&dir);
        assert_eq!(result.expect("读取小文件应成功"), "hello");
    }

    #[test]
    fn read_file_allows_exactly_five_megabytes() {
        let dir = unique_temp_dir("limit-ok");
        let file = dir.join("exact-5mb.md");
        let content = vec![b'a'; MAX_READ_FILE_SIZE as usize];
        fs::write(&file, &content).expect("写入测试文件失败");
        let result = read_file(file.to_string_lossy().to_string());
        cleanup_temp_dir(&dir);
        let text = result.expect("恰好 5MB 应允许读取");
        assert_eq!(text.len() as u64, MAX_READ_FILE_SIZE);
    }

    #[test]
    fn read_file_rejects_more_than_five_megabytes() {
        let dir = unique_temp_dir("limit-over");
        let file = dir.join("over-5mb.md");
        let content = vec![b'a'; MAX_READ_FILE_SIZE as usize + 1];
        fs::write(&file, &content).expect("写入测试文件失败");
        let result = read_file(file.to_string_lossy().to_string());
        cleanup_temp_dir(&dir);
        let err = result.expect_err("超出 5MB 1 字节应被拦截");
        assert!(err.contains("文件过大（>5MB）"), "错误消息应包含明确提示：{err}");
    }

    #[test]
    fn read_file_reports_missing_file() {
        let dir = unique_temp_dir("missing");
        let file = dir.join("missing.md");
        let result = read_file(file.to_string_lossy().to_string());
        cleanup_temp_dir(&dir);
        assert_eq!(
            result.expect_err("不存在的文件应返回错误"),
            "文件不存在或无法访问"
        );
    }

    #[test]
    fn resolve_renamed_name_keeps_original_extension_for_files() {
        let file = Path::new(r"E:\Notes\Note.md");
        assert_eq!(resolve_renamed_name(file, "note"), "note.md");
        assert_eq!(resolve_renamed_name(file, "note.txt"), "note.txt");
        assert_eq!(resolve_renamed_name(file, "note.md"), "note.md");
        assert_eq!(
            resolve_renamed_name(Path::new(r"E:\Notes\README"), "readme"),
            "readme"
        );
    }

    #[test]
    fn resolve_renamed_name_does_not_append_md_to_directory() {
        let dir = unique_temp_dir("resolve-dir");
        let folder = dir.join("Folder");
        fs::create_dir(&folder).expect("创建测试目录失败");
        let result = resolve_renamed_name(&folder, "folder");
        cleanup_temp_dir(&dir);
        assert_eq!(result, "folder");
    }

    #[test]
    fn case_only_rename_detection() {
        assert!(is_case_only_rename(
            Path::new(r"E:\Notes\Note.md"),
            Path::new(r"E:\Notes\note.md")
        ));
        assert!(!is_case_only_rename(
            Path::new(r"E:\Notes\Note.md"),
            Path::new(r"E:\Notes\Note.md")
        ));
        assert!(!is_case_only_rename(
            Path::new(r"E:\Notes\Note.md"),
            Path::new(r"E:\Notes\note.txt")
        ));
        assert!(!is_case_only_rename(
            Path::new(r"E:\Notes\Note.md"),
            Path::new(r"E:\Notes\Other.md")
        ));
    }

    #[test]
    fn rename_temp_path_is_hidden_unique_and_not_md() {
        let dir = unique_temp_dir("temp-name");
        let first = unique_rename_temp_path(&dir);
        let second = unique_rename_temp_path(&dir);
        let first_name = first.file_name().expect("临时名应有文件名").to_string_lossy().into_owned();
        cleanup_temp_dir(&dir);
        assert_ne!(first, second);
        assert!(first_name.starts_with(".mdpad-rename-"));
        assert!(first_name.ends_with(".tmp"));
        assert!(!first_name.to_lowercase().ends_with(".md"));
        assert_eq!(first.parent(), Some(dir.as_path()));
    }

    #[test]
    fn rename_file_case_only_preserves_content() {
        let dir = unique_temp_dir("rename-case");
        let old_path = dir.join("Note.md");
        fs::write(&old_path, "hello case").expect("写入测试文件失败");
        let state = WatcherState::new();
        let result = rename_entry_impl(
            &old_path.to_string_lossy(),
            "note.md",
            &state,
        );
        let new_path = result.expect("仅改大小写重命名应成功");
        assert_eq!(Path::new(&new_path), dir.join("note.md"));
        assert_eq!(fs::read_to_string(dir.join("note.md")).expect("读取重命名后文件失败"), "hello case");
        let names: Vec<String> = fs::read_dir(&dir)
            .expect("读取测试目录失败")
            .map(|e| e.expect("读取目录项失败").file_name().to_string_lossy().into_owned())
            .collect();
        cleanup_temp_dir(&dir);
        assert!(names.iter().any(|n| n == "note.md"), "目录项应使用新大小写：{names:?}");
        assert!(
            !names.iter().any(|n| n.starts_with(".mdpad-rename-")),
            "不应残留中转文件：{names:?}"
        );
    }

    #[test]
    fn rename_file_without_extension_inherits_original_extension() {
        let dir = unique_temp_dir("rename-ext");
        let old_path = dir.join("Note.md");
        fs::write(&old_path, "keep ext").expect("写入测试文件失败");
        let state = WatcherState::new();
        let result = rename_entry_impl(&old_path.to_string_lossy(), "note", &state);
        let new_path = result.expect("缺扩展名重命名应成功");
        assert_eq!(Path::new(&new_path), dir.join("note.md"));
        assert_eq!(fs::read_to_string(dir.join("note.md")).expect("读取重命名后文件失败"), "keep ext");
        cleanup_temp_dir(&dir);
    }

    #[test]
    fn rename_directory_case_only_does_not_append_md() {
        let dir = unique_temp_dir("rename-dir");
        let old_folder = dir.join("Folder");
        fs::create_dir(&old_folder).expect("创建测试目录失败");
        fs::write(old_folder.join("child.md"), "child").expect("写入子文件失败");
        let state = WatcherState::new();
        let result = rename_entry_impl(&old_folder.to_string_lossy(), "folder", &state);
        let new_folder = result.expect("目录仅改大小写重命名应成功");
        assert_eq!(Path::new(&new_folder), dir.join("folder"));
        assert!(dir.join("folder").is_dir());
        assert_eq!(fs::read_to_string(dir.join("folder").join("child.md")).expect("读取子文件失败"), "child");
        let names: Vec<String> = fs::read_dir(&dir)
            .expect("读取测试目录失败")
            .map(|e| e.expect("读取目录项失败").file_name().to_string_lossy().into_owned())
            .collect();
        cleanup_temp_dir(&dir);
        assert!(names.iter().any(|n| n == "folder"), "目录项应使用新大小写：{names:?}");
    }

    #[test]
    fn rename_rejects_existing_target_and_invalid_names() {
        let dir = unique_temp_dir("rename-exists");
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, "A").expect("写入测试文件失败");
        fs::write(&b, "B").expect("写入测试文件失败");
        let state = WatcherState::new();
        let result = rename_entry_impl(&a.to_string_lossy(), "b.md", &state);
        assert_eq!(result.expect_err("目标已存在应报错"), "目标名称已存在");
        assert_eq!(fs::read_to_string(&a).expect("读取源文件失败"), "A");
        assert_eq!(fs::read_to_string(&b).expect("读取目标文件失败"), "B");
        assert!(rename_entry_impl(&a.to_string_lossy(), "  ", &state).is_err());
        assert!(rename_entry_impl(&a.to_string_lossy(), "..", &state).is_err());
        assert!(rename_entry_impl(&a.to_string_lossy(), "a/b", &state).is_err());
        cleanup_temp_dir(&dir);
    }

    #[test]
    fn normalize_theme_mode_falls_back_to_system() {
        assert_eq!(normalize_theme_mode(Some("system")), "system");
        assert_eq!(normalize_theme_mode(Some("light")), "light");
        assert_eq!(normalize_theme_mode(Some("dark")), "dark");
        assert_eq!(normalize_theme_mode(Some("blue")), "system");
        assert_eq!(normalize_theme_mode(Some("")), "system");
        assert_eq!(normalize_theme_mode(None), "system");
    }

    #[test]
    fn old_config_without_theme_mode_reads_system() {
        let config: AppConfig =
            serde_json::from_str(r#"{"workspaces":[]}"#).expect("旧配置应可解析");
        assert_eq!(normalize_theme_mode(config.theme_mode.as_deref()), "system");
        assert_eq!(config.show_hidden, None);
        assert!(config.workspaces.is_empty());
    }

    #[test]
    fn editor_font_size_defaults_and_clamps() {
        assert_eq!(normalize_editor_font_size(None), 16);
        assert_eq!(normalize_editor_font_size(Some(10)), 10);
        assert_eq!(normalize_editor_font_size(Some(16)), 16);
        assert_eq!(normalize_editor_font_size(Some(32)), 32);
        assert_eq!(normalize_editor_font_size(Some(9)), 10);
        assert_eq!(normalize_editor_font_size(Some(33)), 32);
        assert_eq!(normalize_editor_font_size(Some(255)), 32);
    }

    #[test]
    fn editor_font_size_reads_default_from_old_config_and_round_trips_in_new_config() {
        let old: AppConfig = serde_json::from_str(r#"{"workspaces":[]}"#).expect("旧配置应可解析");
        assert_eq!(normalize_editor_font_size(old.editor_font_size), 16);

        // 写入后的配置序列化再读回，字号保持不变；其余字段不受影响
        let mut config = old;
        config.editor_font_size = Some(normalize_editor_font_size(Some(48)));
        let text = serde_json::to_string(&config).expect("配置应可序列化");
        let reloaded: AppConfig = serde_json::from_str(&text).expect("新配置应可解析");
        assert_eq!(normalize_editor_font_size(reloaded.editor_font_size), 32);
        assert!(reloaded.workspaces.is_empty());
    }

    #[test]
    fn read_dir_recursive_respects_show_hidden() {
        let dir = unique_temp_dir("show-hidden");
        for sub in [".git", ".idea", ".hidden", "node_modules"] {
            fs::create_dir_all(dir.join(sub)).expect("创建测试目录失败");
        }
        for name in [".secret.md", ".secret.txt", ".mdpad-x.tmp", "a.md"] {
            fs::write(dir.join(name), "x").expect("写入测试文件失败");
        }
        fs::write(dir.join(".hidden/a.md"), "x").expect("写入测试文件失败");
        fs::write(dir.join(".idea/i.md"), "x").expect("写入测试文件失败");
        fs::write(dir.join("node_modules/n.md"), "x").expect("写入测试文件失败");

        fn rel_paths(root: &Path, nodes: &[super::TreeNode]) -> Vec<String> {
            let mut out = Vec::new();
            for node in nodes {
                let rel = Path::new(&node.path).strip_prefix(root).unwrap().to_string_lossy().to_string();
                out.push(rel);
                if let Some(children) = &node.children {
                    out.extend(rel_paths(root, children));
                }
            }
            out
        }

        let hidden_off = rel_paths(&dir, &read_dir_recursive(&dir, false));
        let hidden_on = rel_paths(&dir, &read_dir_recursive(&dir, true));
        cleanup_temp_dir(&dir);

        for absent in [".git", ".idea", ".hidden", ".secret.md"] {
            assert!(!hidden_off.iter().any(|p| p == absent), "关闭时不应含 {absent}：{hidden_off:?}");
        }
        assert!(hidden_off.iter().any(|p| p == "a.md"));
        for present in [".git", ".idea", ".hidden", ".secret.md"] {
            assert!(hidden_on.iter().any(|p| p == present), "开启时应含 {present}：{hidden_on:?}");
        }
        let hidden_child = Path::new(".hidden").join("a.md").to_string_lossy().to_string();
        assert!(hidden_on.contains(&hidden_child), "应含 .hidden/a.md：{hidden_on:?}");
        for forbidden in ["node_modules", ".secret.txt", ".mdpad-x.tmp"] {
            assert!(!hidden_on.iter().any(|p| p == forbidden), "开启时仍不应含 {forbidden}：{hidden_on:?}");
        }
    }
}
