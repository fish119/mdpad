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
