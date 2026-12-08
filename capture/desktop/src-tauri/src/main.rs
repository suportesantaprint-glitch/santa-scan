#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::{Arc, Mutex};
use tauri::State;
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct ScannerLock(Arc<Mutex<()>>);

#[derive(Default)]
struct LastScan(Arc<Mutex<Option<std::path::PathBuf>>>);

#[tauri::command]
async fn list_devices(driver: String, state: State<'_, ScannerLock>) -> Result<Vec<String>, String> {
    let lock = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.try_lock().map_err(|_| "Uma operação já está em andamento.")?;
        santa_capture::list_devices(&driver)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn scan_pdf(app: tauri::AppHandle, state: State<'_, ScannerLock>, last: State<'_, LastScan>, driver: String, device: String, source: String, dpi: String, color: String) -> Result<Option<String>, String> {
    let lock = state.0.clone();
    let last = last.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.try_lock().map_err(|_| "Uma operação já está em andamento.")?;
        // A cancelled or failed scan must never leave an earlier document eligible for upload.
        *last.lock().map_err(|_| "Estado da captura indisponível.")? = None;
        let Some(file) = app.dialog().file().add_filter("PDF", &["pdf"])
            .set_file_name("documento.pdf").blocking_save_file() else { return Ok(None); };
        let path = file.into_path().map_err(|e| e.to_string())?;
        santa_capture::scan_pdf(&driver, &device, &source, &dpi, &color, &path)?;
        *last.lock().map_err(|_| "Estado da captura indisponível.")? = Some(path.clone());
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn send_pdf(code: String, state: State<'_, ScannerLock>, last: State<'_, LastScan>) -> Result<(), String> {
    let lock = state.0.clone();
    let last = last.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.try_lock().map_err(|_| "Uma operação já está em andamento.")?;
        let parts: Vec<&str> = code.trim().split('|').collect();
        if parts.len() != 3 || parts[1].len() != 32 || parts[2].len() != 64 ||
            !parts[1].bytes().all(|b| b.is_ascii_hexdigit()) || !parts[2].bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Código de pareamento inválido.".into());
        }
        let mut url = reqwest::Url::parse(parts[0]).map_err(|_| "Endereço inválido.")?;
        if url.scheme() != "https" || url.host_str().is_none() || !url.username().is_empty() ||
            url.password().is_some() || url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
            return Err("O endereço deve ser uma origem HTTPS confiável.".into());
        }
        url.set_path(&format!("/api/capture/inbox/{}", parts[1]));
        let path = last.lock().map_err(|_| "Estado indisponível.")?.clone().ok_or("Digitalize um PDF primeiro.")?;
        let file = std::fs::File::open(path).map_err(|_| "PDF local indisponível.")?;
        use std::io::Read;
        let mut data = Vec::new();
        file.take(3 * 1024 * 1024 + 1).read_to_end(&mut data).map_err(|_| "Falha ao ler PDF.")?;
        if data.len() > 3 * 1024 * 1024 || !data.starts_with(b"%PDF-") {
            return Err("Envio limitado a PDFs de até 3 MiB. Reduza o DPI ou divida o lote.".into());
        }
        let client = reqwest::blocking::Client::builder().redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(120)).build().map_err(|_| "Falha de conexão.")?;
        let result = client.put(url).header("X-Capture-Secret", parts[2]).header("Content-Type", "application/pdf")
            .body(data).send().map_err(|_| "Falha ao enviar o PDF.")?;
        if result.status() != reqwest::StatusCode::CREATED {
            return Err(format!("Envio recusado (HTTP {}). Gere um novo código se necessário.", result.status().as_u16()));
        }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .manage(ScannerLock::default())
        .manage(LastScan::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![list_devices, scan_pdf, send_pdf])
        .run(tauri::generate_context!())
        .expect("Falha ao iniciar Santa Capture");
}
