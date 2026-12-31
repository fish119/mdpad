use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

/// 退出闸门：前端完成「未保存汇总确认」后置 true，此后关闭请求不再被拦截。
static EXIT_APPROVED: AtomicBool = AtomicBool::new(false);

/// 前端确认退出（已保存 / 已放弃）后调用：放行一次关闭请求。
#[tauri::command]
fn exit_app(window: WebviewWindow) -> Result<(), String> {
    EXIT_APPROVED.store(true, Ordering::SeqCst);
    if let Err(e) = window.close() {
        EXIT_APPROVED.store(false, Ordering::SeqCst);
        return Err(e.to_string());
    }
    Ok(())
}

mod external_file;
mod fs;
mod reveal;
mod search;
mod watcher;

pub(crate) fn portable_data_dir() -> Result<PathBuf, Box<dyn std::error::Error>> {
    let exe_path = std::env::current_exe()?;
    let exe_dir = exe_path
        .parent()
        .ok_or("failed to resolve the executable directory")?;

    if cfg!(debug_assertions) {
        let project_dir = exe_dir
            .ancestors()
            .nth(3)
            .ok_or("failed to resolve the development project directory")?;
        Ok(project_dir.join(".dev-data"))
    } else {
        Ok(exe_dir.join("data"))
    }
}

pub(crate) fn config_path() -> Result<PathBuf, Box<dyn std::error::Error>> {
    Ok(portable_data_dir()?.join("config.json"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 必须最先注册：第二次启动需在其它插件与 setup 执行前完成转发。
        .plugin(tauri_plugin_single_instance::init(
            |app, args, cwd| external_file::handle_second_instance(app, args, cwd),
        ))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            external_file::take_pending_open_file,
            fs::list_workspaces,
            fs::add_workspace,
            fs::remove_workspace,
            fs::scan_dir,
            fs::create_file,
            fs::create_folder,
            fs::rename_entry,
            fs::move_entry,
            fs::delete_to_trash,
            fs::read_file,
            fs::write_file,
            fs::path_exists,
            reveal::reveal_in_explorer,
            fs::list_system_fonts,
            fs::get_editor_font_family,
            fs::set_editor_font_family,
            fs::get_editor_content_width_percent,
            fs::set_editor_content_width_percent,
            fs::get_editor_font_size,
            fs::set_editor_font_size,
            fs::get_theme_mode,
            fs::set_theme_mode,
            fs::get_show_hidden,
            fs::set_show_hidden,
            fs::get_open_tabs,
            fs::set_open_tabs,
            search::search_workspace_text,
            watcher::set_watched_files,
            exit_app,
        ])
        // 关闭拦截：未保存确认统一交给前端汇总弹窗（app:exit-requested），前端裁决后调用 exit_app 放行。
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && !EXIT_APPROVED.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.emit("app:exit-requested", ());
                }
            }
        })
        .setup(|app| {
            external_file::queue_cold_start(app.handle());
            let webview_dir = portable_data_dir()?.join("webview2");
            std::fs::create_dir_all(&webview_dir)?;

            // 文件变更监听：托管状态；真正的 notify 注册放到后台线程，绝不阻塞首窗口显示
            app.manage(watcher::WatcherState::new());
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let initial_workspaces = fs::list_workspaces().unwrap_or_default();
                watcher::reconfigure_watcher(&handle, &initial_workspaces);
            });

            let window_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .cloned()
                .expect("main window configuration is missing");

            // 初始不可见 → 前端三栏首帧提交后调用 show()，避免抢先显示白纸。
            WebviewWindowBuilder::from_config(app, &window_config)?
                .data_directory(webview_dir)
                .visible(false)
                .build()?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

#[cfg(test)]
mod architecture_guards {
    use std::fs;
    use std::path::Path;

    /// 校验 tauri.conf.json 核心便携与快捷键安全契约：
    /// 1. 主窗口必须为 create: false（确保由 setup 手动注入便携 webview2 目录后再建窗）；
    /// 2. 禁止配置 browserAcceleratorKeys: false 一刀切屏蔽快捷键（防止误杀原生 Ctrl+F）。
    #[test]
    fn tauri_conf_enforces_portable_window_and_shortcuts() {
        let raw = include_str!("../tauri.conf.json");
        let conf: serde_json::Value =
            serde_json::from_str(raw).expect("tauri.conf.json 必须为合法 JSON");

        let windows = conf["app"]["windows"]
            .as_array()
            .expect("tauri.conf.json 缺少 app.windows 数组");
        let main_win = windows
            .iter()
            .find(|w| w["label"] == "main")
            .expect("tauri.conf.json 缺少 label 为 main 的主窗口配置");

        assert_eq!(
            main_win["create"].as_bool(),
            Some(false),
            "主窗口必须设置 create: false，以保证 setup 手动挂载便携 webview2 数据目录"
        );

        let serialized = raw.to_ascii_lowercase();
        assert!(
            !serialized.contains("\"browseracceleratorkeys\": false")
                && !serialized.contains("\"browseracceleratorkeys\":false"),
            "禁止在 tauri.conf.json 中设置 browserAcceleratorKeys: false（会误杀原生 Ctrl+F）"
        );
    }

    /// 校验 Rust 生产源码中不存在 C 盘用户目录环境变量或硬编码路径字面量。
    #[test]
    fn rust_sources_forbid_c_drive_user_paths() {
        let src_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let entries = fs::read_dir(&src_dir).expect("无法读取 src-tauri/src 目录");

        // 采用拼接方式构造检测词，避免扫描逻辑本身命中测试文本
        let env_appdata = ["%", "APPDATA", "%"].concat();
        let env_local = ["%", "LOCAL", "APPDATA", "%"].concat();
        let var_appdata = ["\"", "APPDATA", "\""].concat();
        let var_local = ["\"", "LOCAL", "APPDATA", "\""].concat();
        let c_users_win = ["C:\\", "Users"].concat();
        let c_users_slash = ["C:/", "Users"].concat();

        let forbidden = [
            env_appdata.as_str(),
            env_local.as_str(),
            var_appdata.as_str(),
            var_local.as_str(),
            c_users_win.as_str(),
            c_users_slash.as_str(),
        ];

        let mut hits = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("rs") {
                continue;
            }
            let content = fs::read_to_string(&path).expect("读取 Rust 源码失败");
            // 仅检查生产代码部分（#[cfg(test)] 之前）
            let prod_code = content.split("#[cfg(test)]").next().unwrap_or(&content);
            let prod_lower = prod_code.to_ascii_lowercase();
            for token in forbidden {
                let token_lower = token.to_ascii_lowercase();
                if prod_lower.contains(&token_lower) {
                    hits.push(format!("{} 包含禁止的 C 盘路径/环境变量: {}", path.display(), token));
                }
            }
        }

        assert!(hits.is_empty(), "发现 C 盘路径红线违规：\n{}", hits.join("\n"));
    }
}
