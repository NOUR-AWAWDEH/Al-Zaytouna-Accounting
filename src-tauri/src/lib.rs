//! Tauri v2 desktop shell for Al-Zaytouna Accounting System.
//!
//! The frontend (Vue 3) never talks to SQLite directly. Every accounting call is
//! forwarded to `src-core/cli.mjs`, a dependency-free Node ESM script that owns
//! the SQLite connection, accounting engine, and services. Rust's only job is to
//! manage that local sidecar process, the database path, and native file dialogs.
//!
//! Security / offline notes:
//! - No shell is involved; `std::process::Command` launches an explicit executable
//!   with an explicit argument list.
//! - No network access, no cloud services, no automatic backups.
//! - All user-facing error messages are in Arabic.

use std::fs;
use std::io::{Error as IoError, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const APP_DATA_FOLDER: &str = "AlZaytouna";
const DB_FILE: &str = "al-zaytouna.sqlite";
/// Windows Task Scheduler job name for the daily 13:00 automatic backup.
const SCHEDULED_TASK_NAME: &str = "AlZaytouna Daily Backup";
/// Expected filename of the bundled Node sidecar for Windows x64.
/// Place `node.exe` (Node 26+, which provides built-in `node:sqlite`) here:
/// `src-tauri/binaries/node-x86_64-pc-windows-msvc.exe`.
const NODE_SIDECAR: &str = "node-x86_64-pc-windows-msvc.exe";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Single JSON-in / JSON-out bridge to the accounting core.
///
/// `#[tauri::command(async)]` runs the blocking sidecar call on the async runtime
/// instead of the main UI thread, keeping the Arabic WebView responsive.
#[tauri::command(async)]
fn db_call(payload: String) -> Result<String, String> {
    invoke_core(&payload)
}

/// Open a native "Save As" dialog for manual SQLite backup.
#[tauri::command]
fn pick_save_path(default_name: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = rfd::FileDialog::new()
        .set_title("حفظ نسخة احتياطية")
        .add_filter("قاعدة بيانات SQLite", &["sqlite", "db", "bak"]);
    if let Some(name) = default_name {
        if !name.trim().is_empty() {
            dialog = dialog.set_file_name(name);
        }
    }
    Ok(dialog
        .save_file()
        .map(|path| path.to_string_lossy().into_owned()))
}

/// Open a native file picker for manual restore from a backup file.
#[tauri::command]
fn pick_open_path() -> Result<Option<String>, String> {
    Ok(rfd::FileDialog::new()
        .set_title("اختيار نسخة احتياطية لاستعادتها")
        .add_filter("SQLite", &["sqlite", "db", "bak"])
        .pick_file()
        .map(|path| path.to_string_lossy().into_owned()))
}

/// Runs a command without flashing a console window (Windows).
fn hidden_output(mut cmd: Command) -> Result<std::process::Output, IoError> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.output()
}

/// Locates `src-core/auto-backup.mjs` next to the accounting core entry point.
fn find_auto_backup_script() -> Result<PathBuf, String> {
    let cli = find_core_cli()?;
    let dir = cli.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let script = dir.join("auto-backup.mjs");
    if script.is_file() {
        Ok(script)
    } else {
        Err(format!(
            "لم يتم العثور على ملف النسخ الاحتياطي المجدول (auto-backup.mjs) بجوار محرك الحسابات: {}",
            script.display()
        ))
    }
}

/// Scheduled tasks need an absolute node path: the dev fallback `"node"` on
/// PATH is not reliable inside Task Scheduler, so resolve it with where.exe.
fn absolute_node_path() -> Result<PathBuf, String> {
    let node = find_node_runtime()?;
    if node.is_absolute() {
        return Ok(node);
    }
    let mut where_cmd = Command::new("where.exe");
    where_cmd.arg("node");
    let output = hidden_output(where_cmd)
        .map_err(|e| format!("تعذّر البحث عن مسار Node المطلق: {e}"))?;
    if output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            let candidate = PathBuf::from(line.trim());
            if candidate.is_absolute() && candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    Err("لم يتم العثور على مسار مطلق لبرنامج Node لاستخدامه في النسخ الاحتياطي المجدول".to_string())
}

/// Builds the Task Scheduler action: `"node.exe" "auto-backup.mjs" --db "al-zaytouna.sqlite"`.
fn scheduled_task_action() -> Result<String, String> {
    Ok(format!(
        "\"{}\" \"{}\" --db \"{}\"",
        absolute_node_path()?.display(),
        find_auto_backup_script()?.display(),
        default_db_path()?.display()
    ))
}

/// Registers (enabled) or removes (disabled) the daily 13:00 backup job in
/// the Windows Task Scheduler. Fixed arguments only; no shell is involved.
#[tauri::command]
fn set_auto_backup_schedule(enabled: bool) -> Result<bool, String> {
    if enabled {
        let action = scheduled_task_action()?;
        let mut create_cmd = Command::new("schtasks.exe");
        create_cmd
            .arg("/create")
            .arg("/tn")
            .arg(SCHEDULED_TASK_NAME)
            .arg("/tr")
            .arg(&action)
            .arg("/sc")
            .arg("DAILY")
            .arg("/st")
            .arg("13:00")
            .arg("/f");
        let output = hidden_output(create_cmd)
        .map_err(|e| format!("تعذّر تشغيل أمر جدولة ويندوز: {e}"))?;
        if !output.status.success() {
            return Err(format!(
                "تعذّر إنشاء مهمة النسخ الاحتياطي المجدولة في ويندوز: {} {}",
                String::from_utf8_lossy(&output.stdout).trim(),
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
    } else {
        let mut delete_cmd = Command::new("schtasks.exe");
        delete_cmd
            .arg("/delete")
            .arg("/tn")
            .arg(SCHEDULED_TASK_NAME)
            .arg("/f");
        let output = hidden_output(delete_cmd)
        .map_err(|e| format!("تعذّر تشغيل أمر جدولة ويندوز: {e}"))?;
        if !output.status.success() {
            let combined = format!(
                "{} {}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            // An already-absent task is the desired end state when disabling.
            let already_absent = combined.contains("cannot find")
                || combined.contains("does not exist")
                || combined.contains("No such file");
            if !already_absent {
                return Err(format!(
                    "تعذّر حذف مهمة النسخ الاحتياطي المجدولة من ويندوز: {}",
                    combined.trim()
                ));
            }
        }
    }
    Ok(true)
}

/// Run `node.exe <path-to-cli.mjs>` with one JSON request on stdin and read one
/// JSON response line from stdout.
fn invoke_core(payload: &str) -> Result<String, String> {
    // Validate before spawning so malformed calls fail immediately in Arabic.
    match serde_json::from_str::<serde_json::Value>(payload) {
        Ok(value) if value.is_object() => {}
        _ => {
            return Err(
                "طلب غير صالح: يجب إرسال كائن JSON يحتوي على الأمر والبيانات".to_string(),
            )
        }
    }

    let node = find_node_runtime()?;
    let cli = find_core_cli()?;
    let db_path = default_db_path()?;

    let mut cmd = Command::new(&node);
    cmd.arg(&cli)
        .env("AZ_DB_PATH", &db_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Prevent a black console window from flashing over the app on Windows.
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().map_err(|e| {
        format!(
            "تعذّر تشغيل محرك الحسابات ({}): {}",
            node.display(),
            e
        )
    })?;

    // Write the single request line and close stdin so cli.mjs reads to EOF and
    // exits cleanly. On any write failure, kill and reap the child first.
    let write_result = match child.stdin.take() {
        Some(mut stdin) => stdin
            .write_all(payload.as_bytes())
            .and_then(|()| stdin.write_all(b"\n"))
            .and_then(|()| stdin.flush()),
        None => Err(IoError::new(
            ErrorKind::BrokenPipe,
            "لا يمكن فتح قناة إدخال البيانات",
        )),
    };
    if let Err(e) = write_result {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!("تعذّر إرسال الطلب إلى محرك الحسابات: {e}"));
    }
    // `stdin` is dropped here (= EOF for the Node process).

    // wait_with_output drains stdout and stderr concurrently (no pipe deadlock)
    // and waits for the child to exit.
    let output = child
        .wait_with_output()
        .map_err(|e| format!("تعذّر قراءة نتيجة محرك الحسابات: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout.trim();
    if line.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "لم يُرجع محرك الحسابات نتيجة (رمز الخروج {:?}): {}",
            output.status.code(),
            stderr.trim()
        ));
    }
    // Guard the IPC contract: the frontend expects exactly one JSON object.
    if serde_json::from_str::<serde_json::Value>(line).is_err() {
        return Err("النتيجة المُرجعة من محرك الحسابات ليست بصيغة JSON صالحة".to_string());
    }
    // Domain errors arrive as {"ok":false,"error":{"code":...,"message_ar":...}}
    // and are passed through verbatim so the UI displays the Arabic message.
    Ok(line.to_string())
}

/// Locate the bundled Node sidecar. In development (`cargo build` / `tauri dev`),
/// fall back to `node` on PATH (Node 26 recommended for built-in `node:sqlite`).
fn find_node_runtime() -> Result<PathBuf, String> {
    let mut candidates = Vec::new();

    if let Some(exe_dir) = current_exe_dir() {
        // Tauri copies externalBin sidecars next to the main executable (or into
        // binaries/ / resources/ depending on the bundle layout).
        candidates.push(exe_dir.join(NODE_SIDECAR));
        candidates.push(exe_dir.join("node.exe"));
        candidates.push(exe_dir.join("binaries").join("node.exe"));
        candidates.push(exe_dir.join("binaries").join(NODE_SIDECAR));
        if let Some(parent) = exe_dir.parent() {
            candidates.push(parent.join("binaries").join("node.exe"));
            candidates.push(parent.join("resources").join("node.exe"));
        }
    }

    // Development checkout: src-tauri/binaries/node-x86_64-pc-windows-msvc.exe
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(NODE_SIDECAR),
    );

    for candidate in &candidates {
        if candidate.is_file() {
            return Ok(candidate.clone());
        }
    }

    #[cfg(debug_assertions)]
    {
        if Command::new("node")
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
        {
            return Ok(PathBuf::from("node"));
        }
    }

    Err(format!(
        "لم يتم العثور على محرك Node المرفق مع التطبيق. ضع الملف {} في مجلد binaries داخل مجلد التثبيت، أو ثبّت Node 26 للتطوير.",
        NODE_SIDECAR
    ))
}

/// Locate `src-core/cli.mjs` across development, bundled resources, and optional
/// app-data installs. `AZ_CORE_PATH` can point to a custom core directory.
fn find_core_cli() -> Result<PathBuf, String> {
    let mut candidates = Vec::new();

    if let Some(override_path) = std::env::var_os("AZ_CORE_PATH") {
        let path = PathBuf::from(override_path);
        if path.is_dir() {
            candidates.push(path.join("cli.mjs"));
            candidates.push(path.join("src-core").join("cli.mjs"));
        } else {
            candidates.push(path);
        }
    }

    // Development checkout: src-tauri/../src-core/cli.mjs
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("src-core")
            .join("cli.mjs"),
    );

    if let Some(exe_dir) = current_exe_dir() {
        // `bundle.resources = ["../src-core"]` places the folder beside the exe.
        candidates.push(exe_dir.join("src-core").join("cli.mjs"));
        candidates.push(exe_dir.join("resources").join("src-core").join("cli.mjs"));
        candidates.push(exe_dir.join("cli.mjs"));
        if let Some(parent) = exe_dir.parent() {
            candidates.push(parent.join("src-core").join("cli.mjs"));
        }
    }

    if let Some(local) = local_app_data_base() {
        let app_dir = local.join(APP_DATA_FOLDER);
        candidates.push(app_dir.join("src-core").join("cli.mjs"));
        candidates.push(app_dir.join("core").join("cli.mjs"));
    }

    for candidate in &candidates {
        if candidate.is_file() {
            return Ok(candidate.to_path_buf());
        }
    }

    Err(
        "لم يتم العثور على ملف محرك الحسابات cli.mjs. تأكد من تضمين مجلد src-core مع التطبيق أو ضبط متغير AZ_CORE_PATH."
            .to_string(),
    )
}

/// `%LOCALAPPDATA%`, with a Windows fallback to `%USERPROFILE%\AppData\Local`.
fn local_app_data_base() -> Option<PathBuf> {
    if let Some(value) = std::env::var_os("LOCALAPPDATA") {
        if !value.is_empty() {
            return Some(PathBuf::from(value));
        }
    }
    std::env::var_os("USERPROFILE")
        .filter(|value| !value.is_empty())
        .map(|value| PathBuf::from(value).join("AppData").join("Local"))
}

/// Default database path, matching `src-core/db/paths.js`:
/// `%LOCALAPPDATA%\AlZaytouna\al-zaytouna.sqlite`.
fn default_db_path() -> Result<PathBuf, String> {
    let dir = local_app_data_base()
        .ok_or_else(|| "تعذّر تحديد مجلد البيانات المحلي (%LOCALAPPDATA%)".to_string())?
        .join(APP_DATA_FOLDER);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("تعذّر إنشاء مجلد قاعدة البيانات ({}): {e}", dir.display()))?;
    Ok(dir.join(DB_FILE))
}

fn current_exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            db_call,
            pick_save_path,
            pick_open_path,
            set_auto_backup_schedule
        ])
        .run(tauri::generate_context!())
        .expect("تعذّر تشغيل تطبيق نظام الزيتونة المحاسبي");
}
