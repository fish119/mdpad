use std::path::PathBuf;
use tauri::WebviewWindowBuilder;

fn portable_data_dir() -> Result<PathBuf, Box<dyn std::error::Error>> {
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let webview_dir = portable_data_dir()?.join("webview2");
            std::fs::create_dir_all(&webview_dir)?;

            let window_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|window| window.label == "main")
                .cloned()
                .expect("main window configuration is missing");

            WebviewWindowBuilder::from_config(app, &window_config)?
                .data_directory(webview_dir)
                .build()?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
