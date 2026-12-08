#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::{Arc, Mutex};
use tauri::State;
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct ScannerLock(Arc<Mutex<()>>);

#[tauri::command]
async fn list_devices(driver: String, state: State<'_, ScannerLock>) -> Result<Vec<String>, String> {
    let lock = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.try_lock().map_err(|_| "Uma operação já está em andamento.")?;
        santa_capture::list_devices(&driver)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn scan_pdf(app: tauri::AppHandle, state: State<'_, ScannerLock>, driver: String, device: String, source: String, dpi: String, color: String) -> Result<Option<String>, String> {
    let lock = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.try_lock().map_err(|_| "Uma operação já está em andamento.")?;
        let Some(file) = app.dialog().file().add_filter("PDF", &["pdf"])
            .set_file_name("documento.pdf").blocking_save_file() else { return Ok(None); };
        let path = file.into_path().map_err(|e| e.to_string())?;
        santa_capture::scan_pdf(&driver, &device, &source, &dpi, &color, &path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .manage(ScannerLock::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![list_devices, scan_pdf])
        .run(tauri::generate_context!())
        .expect("Falha ao iniciar Santa Capture");
}
