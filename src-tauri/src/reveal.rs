use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// 校验通过后的目标类型：决定资源管理器的打开方式。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RevealKind {
    File,
    Directory,
}

/// 判断 `target` 是否位于 `workspace` 之下（含 workspace 根目录本身）。
/// 按路径分段比较并忽略大小写，避免 `E:\Notes2` 被 `E:\Notes` 误判为子路径。
fn is_within(target: &Path, workspace: &Path) -> bool {
    let target_parts: Vec<String> = target
        .components()
        .map(|part| part.as_os_str().to_string_lossy().to_lowercase())
        .collect();
    let workspace_parts: Vec<String> = workspace
        .components()
        .map(|part| part.as_os_str().to_string_lossy().to_lowercase())
        .collect();
    workspace_parts.len() <= target_parts.len()
        && workspace_parts
            .iter()
            .zip(target_parts.iter())
            .all(|(a, b)| a == b)
}

/// 纯路径校验：canonicalize 目标后要求其存在，且位于任一已配置 workspace 之下。
/// 返回规范化后的绝对路径与目标类型（文件 / 目录）。
fn resolve_reveal_target(
    path: &str,
    workspaces: &[String],
) -> Result<(PathBuf, RevealKind), String> {
    if path.trim().is_empty() {
        return Err("路径为空".into());
    }
    let canonical =
        fs::canonicalize(path.trim()).map_err(|_| format!("路径不存在或无法访问：{}", path.trim()))?;
    let allowed = workspaces.iter().any(|workspace| {
        fs::canonicalize(workspace)
            .map(|root| is_within(&canonical, &root))
            .unwrap_or(false)
    });
    if !allowed {
        return Err(format!(
            "路径不在已配置的工作区内：{}",
            canonical.display()
        ));
    }
    let metadata = fs::metadata(&canonical)
        .map_err(|e| format!("无法读取路径信息：{}（{e}）", canonical.display()))?;
    let kind = if metadata.is_dir() {
        RevealKind::Directory
    } else {
        RevealKind::File
    };
    Ok((canonical, kind))
}

/// Windows canonicalize 会附加 `\\?\` 前缀；explorer.exe 不识别 verbatim 路径，转回普通路径。
fn plain_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}");
    }
    value.strip_prefix(r"\\?\").unwrap_or(&value).to_string()
}

/// 生成 explorer.exe 的原始参数：文件用 `/select,"<绝对路径>"`，目录直接打开。
fn explorer_argument(target: &Path, kind: RevealKind) -> String {
    let quoted = format!("\"{}\"", plain_path(target));
    match kind {
        RevealKind::File => format!("/select,{quoted}"),
        RevealKind::Directory => quoted,
    }
}

fn build_explorer_command(target: &Path, kind: RevealKind) -> Command {
    let arg = explorer_argument(target, kind);
    let mut command = Command::new("explorer.exe");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.raw_arg(arg);
    }
    #[cfg(not(windows))]
    {
        command.arg(arg);
    }
    command
}

/// 在资源管理器中打开工作区内的路径；文件定位选中，目录直接打开。
/// 仅允许已配置 workspace 之下的路径，越界或不存在均返回 Err。
#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    let workspaces: Vec<String> = crate::fs::list_workspaces()?
        .into_iter()
        .map(|workspace| workspace.path)
        .collect();
    let (target, kind) = resolve_reveal_target(&path, &workspaces)?;
    build_explorer_command(&target, kind)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("无法打开资源管理器：{e}"))
}

#[cfg(test)]
mod tests {
    use super::{
        RevealKind, explorer_argument, is_within, plain_path, resolve_reveal_target,
    };
    use std::path::Path;

    fn manifest_dir() -> String {
        env!("CARGO_MANIFEST_DIR").to_string()
    }

    fn manifest_path(relative: &str) -> String {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(relative)
            .to_string_lossy()
            .to_string()
    }

    #[test]
    fn is_within_respects_segment_boundaries_and_case() {
        assert!(is_within(
            Path::new(r"E:\Notes\sub\a.md"),
            Path::new(r"e:\notes")
        ));
        assert!(is_within(Path::new(r"E:\Notes"), Path::new(r"E:\Notes")));
        assert!(!is_within(Path::new(r"E:\Notes2\a.md"), Path::new(r"E:\Notes")));
        assert!(!is_within(Path::new(r"E:\Notes"), Path::new(r"E:\Notes\sub")));
    }

    #[test]
    fn rejects_path_outside_workspaces() {
        // src 是 workspace，Cargo.toml 在 src 之外但真实存在 → 越界拒绝
        let result = resolve_reveal_target(&manifest_path("Cargo.toml"), &[manifest_path("src")]);
        assert!(result.is_err(), "工作区外路径必须被拒绝");
        assert!(result.unwrap_err().contains("不在已配置的工作区"));
    }

    #[test]
    fn rejects_missing_path() {
        let result = resolve_reveal_target(
            &manifest_path("src/__mdpad_missing_target__"),
            &[manifest_dir()],
        );
        assert!(result.is_err(), "不存在的路径必须被拒绝");
        assert!(result.unwrap_err().contains("不存在"));
    }

    #[test]
    fn rejects_when_no_workspace_configured() {
        let result = resolve_reveal_target(&manifest_path("Cargo.toml"), &[]);
        assert!(result.is_err(), "无工作区配置时必须被拒绝");
    }

    #[test]
    fn detects_file_and_directory_inside_workspace() {
        let workspaces = [manifest_dir()];
        let (file, file_kind) = resolve_reveal_target(&manifest_path("Cargo.toml"), &workspaces)
            .expect("工作区内文件应通过");
        assert_eq!(file_kind, RevealKind::File);
        assert!(file.is_absolute());

        let (_dir, dir_kind) =
            resolve_reveal_target(&manifest_path("src"), &workspaces).expect("工作区内目录应通过");
        assert_eq!(dir_kind, RevealKind::Directory);

        // workspace 根目录自身也允许直接打开
        let (root, root_kind) =
            resolve_reveal_target(&manifest_dir(), &workspaces).expect("工作区根目录应通过");
        assert_eq!(root_kind, RevealKind::Directory);
        assert!(root.is_absolute());
    }

    #[test]
    fn explorer_argument_selects_files_and_opens_directories() {
        let file = Path::new(r"E:\docs\note.md");
        let dir = Path::new(r"E:\docs");
        assert_eq!(
            explorer_argument(file, RevealKind::File),
            r#"/select,"E:\docs\note.md""#
        );
        assert_eq!(explorer_argument(dir, RevealKind::Directory), r#""E:\docs""#);
    }

    #[test]
    fn plain_path_strips_windows_verbatim_prefix() {
        assert_eq!(
            plain_path(Path::new(r"\\?\C:\docs\note.md")),
            r"C:\docs\note.md"
        );
        assert_eq!(
            plain_path(Path::new(r"\\?\UNC\server\share\docs\note.md")),
            r"\\server\share\docs\note.md"
        );
        // 非 verbatim 路径保持原样
        assert_eq!(plain_path(Path::new(r"E:\docs\note.md")), r"E:\docs\note.md");
    }

    #[test]
    fn explorer_argument_converts_verbatim_file_and_directory_paths() {
        // 本地盘 verbatim：文件 /select, 与目录直接打开
        assert_eq!(
            explorer_argument(Path::new(r"\\?\C:\docs\note.md"), RevealKind::File),
            r#"/select,"C:\docs\note.md""#
        );
        assert_eq!(
            explorer_argument(Path::new(r"\\?\C:\docs"), RevealKind::Directory),
            r#""C:\docs""#
        );
        // UNC verbatim：\\?\UNC\server\share → \\server\share
        assert_eq!(
            explorer_argument(
                Path::new(r"\\?\UNC\server\share\docs\note.md"),
                RevealKind::File
            ),
            r#"/select,"\\server\share\docs\note.md""#
        );
        assert_eq!(
            explorer_argument(
                Path::new(r"\\?\UNC\server\share\docs"),
                RevealKind::Directory
            ),
            r#""\\server\share\docs""#
        );
    }
}
