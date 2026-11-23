#![cfg_attr(debug_assertions, allow(dead_code))]

use serde::Deserialize;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;

const PORT: u16 = 43117;
const ORIGIN: &str = "http://localhost:43117";

/// The Next.js standalone server is the app. Rust only supervises it: agent
/// tools, Mastra, SQLite and auth all live in the Node process, where Mastra can
/// actually reach them.
#[derive(Default)]
struct ServerProcess(Mutex<Option<Child>>);

#[derive(Default)]
struct AppState {
    quitting: AtomicBool,
    hidden_notice: AtomicBool,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct BackgroundRun {
    run_id: String,
    bot_name: String,
    activity: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct BackgroundNotice {
    id: i64,
    kind: String,
    title: String,
    body: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct BackgroundFile {
    running: Vec<BackgroundRun>,
    approvals: usize,
    queued: usize,
    notifications: Vec<BackgroundNotice>,
}

fn port_open() -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], PORT));
    TcpStream::connect_timeout(&address, Duration::from_millis(180)).is_ok()
}

fn find_server_dir(resource_dir: &Path) -> Option<PathBuf> {
    // Tauri preserves the configured source path, so a `resources/server` entry
    // lands at `<resource_dir>/resources/server` on macOS. Accept the flattened
    // layout too, so a future resources map does not break release builds.
    [
        resource_dir.join("server"),
        resource_dir.join("resources").join("server"),
        resource_dir.join("_up_").join("resources").join("server"),
    ]
    .into_iter()
    .find(|candidate| candidate.join("server.js").exists() && candidate.join("node").exists())
}

fn spawn_server(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if port_open() {
        return Ok(());
    }

    let resource_dir = app.path().resource_dir()?;
    let server_dir = find_server_dir(&resource_dir).ok_or_else(|| {
        std::io::Error::other(format!(
            "bundled server missing under {} — run `pnpm package:server` before `pnpm tauri:build`",
            resource_dir.display()
        ))
    })?;
    let node = server_dir.join("node");
    let script = server_dir.join("server.js");
    eprintln!(
        "[keizbot] resource_dir={} server_dir={}",
        resource_dir.display(),
        server_dir.display()
    );

    let data_dir: PathBuf = app.path().app_data_dir()?;
    std::fs::create_dir_all(&data_dir)?;
    eprintln!("[keizbot] data_dir={}", data_dir.display());
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(data_dir.join("server.log"))?;
    let log_err = log.try_clone()?;

    let mut child = Command::new(&node)
        .arg(&script)
        .current_dir(&server_dir)
        .env("NODE_ENV", "production")
        .env("PORT", PORT.to_string())
        .env("HOSTNAME", "127.0.0.1")
        .env("KEIZBOT_PORT", PORT.to_string())
        .env("KEIZBOT_DATA_DIR", &data_dir)
        .env("WEBAUTHN_RP_ID", "localhost")
        .env("WEBAUTHN_ORIGINS", ORIGIN)
        .env("NEXT_PUBLIC_NEAR_NETWORK", "testnet")
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .spawn()?;

    // Catch the common release failure (bad Node binary, missing traced module)
    // instead of waiting the full 18 seconds and showing a port timeout.
    std::thread::sleep(Duration::from_millis(900));
    if let Some(status) = child.try_wait()? {
        let log_text = std::fs::read_to_string(data_dir.join("server.log")).unwrap_or_default();
        return Err(std::io::Error::other(format!(
            "bundled server exited early ({status}):\n{log_text}"
        ))
        .into());
    }

    app.state::<ServerProcess>()
        .0
        .lock()
        .expect("server process lock")
        .replace(child);

    for _ in 0..120 {
        if port_open() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(150));
    }

    Err(std::io::Error::other(
        "the local Next.js server did not become ready in 18s",
    )
    .into())
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open keizbot", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit keizbot", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &separator, &quit])?;
    let click_handle = app.clone();

    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("keizbot")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => {
                app.state::<AppState>()
                    .quitting
                    .store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(move |_tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(&click_handle);
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn poll_background(app: tauri::AppHandle) {
    let mut last_notification = 0i64;
    let mut first_read = true;

    loop {
        std::thread::sleep(Duration::from_secs(2));
        let Ok(dir) = app.path().app_data_dir() else {
            continue;
        };
        let Ok(raw) = std::fs::read_to_string(dir.join("background.json")) else {
            continue;
        };
        let Ok(data) = serde_json::from_str::<BackgroundFile>(&raw) else {
            continue;
        };

        let max_id = data
            .notifications
            .iter()
            .map(|notice| notice.id)
            .max()
            .unwrap_or(0);
        if first_read {
            // Do not replay notifications from a previous app session.
            last_notification = max_id;
            first_read = false;
        }

        if let Some(tray) = app.tray_by_id("main") {
            let tooltip = if data.running.is_empty() {
                "keizbot · idle".to_string()
            } else {
                format!(
                    "keizbot · {} running · {} approvals · {} queued",
                    data.running.len(),
                    data.approvals,
                    data.queued
                )
            };
            let _ = tray.set_tooltip(Some(&tooltip));
            let title = if data.running.is_empty() {
                None
            } else {
                Some(data.running.len().to_string())
            };
            let _ = tray.set_title(title.as_deref());
        }

        let focused = app
            .get_webview_window("main")
            .map(|window| {
                window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false)
            })
            .unwrap_or(false);

        for notice in &data.notifications {
            if notice.id <= last_notification {
                continue;
            }
            if !focused {
                let _ = app
                    .notification()
                    .builder()
                    .title(&notice.title)
                    .body(&notice.body)
                    .show();
            }
            last_notification = last_notification.max(notice.id);
            let _ = &notice.kind;
        }
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .manage(ServerProcess::default())
        .manage(AppState::default())
        .plugin(tauri_plugin_notification::init())
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if !app.state::<AppState>().quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                    if !app.state::<AppState>().hidden_notice.swap(true, Ordering::SeqCst) {
                        let _ = app
                            .notification()
                            .builder()
                            .title("keizbot keeps running")
                            .body("Active bots continue in the background. Use the tray to reopen or quit.")
                            .show();
                    }
                }
            }
        })
        .setup(|app| {
            #[cfg(not(debug_assertions))]
            spawn_server(app.handle())?;

            let target = WebviewUrl::External(ORIGIN.parse().expect("valid app origin"));
            WebviewWindowBuilder::new(app, "main", target)
                .title("keizbot")
                .inner_size(1440.0, 900.0)
                .min_inner_size(1024.0, 680.0)
                .build()?;

            build_tray(app.handle())?;

            let handle = app.handle().clone();
            std::thread::spawn(move || poll_background(handle));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build keizbot");

    app.run(|app_handle, event| {
        if let RunEvent::Reopen { .. } = event {
            show_main(app_handle);
        }
        if let RunEvent::Exit = event {
            app_handle
                .state::<AppState>()
                .quitting
                .store(true, Ordering::SeqCst);
            if let Some(mut child) = app_handle
                .state::<ServerProcess>()
                .0
                .lock()
                .expect("server process lock")
                .take()
            {
                let _ = child.kill();
            }
        }
    });
}
