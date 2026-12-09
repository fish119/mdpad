use std::path::PathBuf;
use tauri::{Manager, WebviewWindowBuilder};

mod external_file;
mod fs;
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
            fs::list_system_fonts,
            fs::get_editor_font_family,
            fs::set_editor_font_family,
            fs::get_editor_content_width_percent,
            fs::set_editor_content_width_percent,
            fs::get_last_open_file,
            fs::set_last_open_file,
        ])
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
