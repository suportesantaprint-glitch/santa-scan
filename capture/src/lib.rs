use std::{
    env, ffi::OsString, fs,
    path::{Path, PathBuf},
    process::{Command, ExitCode},
};

const HELP: &str = "Santa Capture — digitalização local\n\n\
Uso:\n  santa-capture list <driver>\n  santa-capture scan <driver> <dispositivo> <glass|feeder|duplex> <dpi> <color|gray|bw> <arquivo.pdf>\n\n\
Drivers: wia, twain, sane, escl, apple (conforme o sistema).\n\
Configure SANTA_CAPTURE_ENGINE com o caminho do executável NAPS2 Console.\n\
O PDF permanece local até ser importado no Santa Scan.";

#[derive(Debug, PartialEq, Eq)]
enum Operation {
    List { driver: String },
    Scan { driver: String, device: String, source: String, dpi: String, color: String, output: PathBuf },
}

fn validate_driver(driver: &str) -> Result<(), String> {
    if matches!(driver, "wia" | "twain" | "sane" | "escl" | "apple") {
        Ok(())
    } else {
        Err("Driver inválido.".into())
    }
}

fn parse(args: &[String]) -> Result<Operation, String> {
    match args {
        [action, driver] if action == "list" => {
            validate_driver(driver)?;
            Ok(Operation::List { driver: driver.clone() })
        }
        [action, driver, device, source, dpi, color, output] if action == "scan" => {
            validate_driver(driver)?;
            if device.trim().is_empty() || device.starts_with('-') || device.chars().any(char::is_control) {
                return Err("Dispositivo inválido.".into());
            }
            if !matches!(source.as_str(), "glass" | "feeder" | "duplex") {
                return Err("Origem de papel inválida.".into());
            }
            if !matches!(dpi.as_str(), "100" | "150" | "200" | "300" | "400" | "600") {
                return Err("DPI inválido: use 100, 150, 200, 300, 400 ou 600.".into());
            }
            if !matches!(color.as_str(), "color" | "gray" | "bw") {
                return Err("Modo de cor inválido.".into());
            }
            let output = PathBuf::from(output);
            if !output.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("pdf")) {
                return Err("O arquivo de saída deve ter extensão .pdf.".into());
            }
            Ok(Operation::Scan {
                driver: driver.clone(), device: device.clone(), source: source.clone(),
                dpi: dpi.clone(), color: color.clone(), output,
            })
        }
        _ => Err("Argumentos inválidos. Use --help.".into()),
    }
}

fn engine_args(operation: &Operation) -> Vec<OsString> {
    match operation {
        Operation::List { driver } => ["--listdevices", "--driver", driver].into_iter().map(OsString::from).collect(),
        Operation::Scan { driver, device, source, dpi, color, output } => {
            let mut args: Vec<OsString> = [
                "--noprofile", "--driver", driver, "--device", device, "--source", source,
                "--dpi", dpi, "--bitdepth", color, "--pagesize", "a4", "-o",
            ].into_iter().map(OsString::from).collect();
            args.push(output.as_os_str().to_owned());
            args
        }
    }
}

fn ensure_new_output(output: &Path) -> Result<(), String> {
    match fs::symlink_metadata(output) {
        Ok(_) => return Err("O arquivo de saída já existe; escolha outro nome.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
        Err(e) => return Err(format!("Não foi possível verificar o destino: {e}")),
    }
    let parent = output.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    if !parent.is_dir() {
        return Err("A pasta de destino não existe.".into());
    }
    Ok(())
}

fn engine() -> OsString {
    if let Some(path) = env::var_os("SANTA_CAPTURE_ENGINE") { return path; }
    if cfg!(windows) {
        for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(root) = env::var_os(variable) {
                let path = PathBuf::from(root).join("NAPS2").join("NAPS2.Console.exe");
                if path.is_file() { return path.into_os_string(); }
            }
        }
        "NAPS2.Console.exe".into()
    } else { "naps2.console".into() }
}

pub fn list_devices(driver: &str) -> Result<Vec<String>, String> {
    let operation = parse(&["list".into(), driver.into()])?;
    let output = Command::new(engine()).args(engine_args(&operation)).output()
        .map_err(|e| format!("Não foi possível iniciar o NAPS2: {e}"))?;
    if !output.status.success() { return Err("Não foi possível listar os scanners. Confira o driver.".into()); }
    let mut devices: Vec<String> = String::from_utf8_lossy(&output.stdout).lines()
        .map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned).collect();
    devices.sort();
    devices.dedup();
    Ok(devices)
}

pub fn scan_pdf(driver: &str, device: &str, source: &str, dpi: &str, color: &str, output: &Path) -> Result<(), String> {
    let path = output.to_str().ok_or("Caminho de destino inválido.")?;
    let args = ["scan", driver, device, source, dpi, color, path].map(str::to_owned);
    execute(parse(&args)?)
}

fn execute(operation: Operation) -> Result<(), String> {
    let engine = engine();
    if let Operation::Scan { output, .. } = &operation {
        ensure_new_output(output)?;
    }
    // Direct process arguments, never an interpolated shell command.
    let status = Command::new(engine).args(engine_args(&operation)).status()
        .map_err(|e| format!("Não foi possível iniciar o mecanismo de digitalização: {e}"))?;
    if !status.success() {
        return Err(format!("A digitalização/listagem falhou ({status}). Confira o driver e o equipamento."));
    }
    if let Operation::Scan { output, .. } = &operation {
        let meta = fs::metadata(output).map_err(|e| format!("PDF não encontrado: {e}"))?;
        if !meta.is_file() || meta.len() == 0 {
            return Err("O scanner não gerou um PDF válido para importação.".into());
        }
        use std::io::Read;
        let mut magic = [0; 5];
        fs::File::open(output).and_then(|mut f| f.read_exact(&mut magic))
            .map_err(|e| format!("PDF incompleto: {e}"))?;
        if &magic != b"%PDF-" {
            return Err("A saída não possui cabeçalho PDF.".into());
        }
        println!("PDF gerado: {}. Importe-o na Captura OCR do Santa Scan.", output.display());
    }
    Ok(())
}

pub fn cli_main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || args == ["--help"] || args == ["-h"] {
        println!("{HELP}");
        return ExitCode::SUCCESS;
    }
    match parse(&args).and_then(execute) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => { eprintln!("Santa Capture: {e}"); ExitCode::FAILURE }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn strings(args: &[&str]) -> Vec<String> { args.iter().map(|s| s.to_string()).collect() }

    #[test]
    fn lists_supported_driver() {
        let op = parse(&strings(&["list", "wia"])).unwrap();
        assert_eq!(engine_args(&op), vec![OsString::from("--listdevices"), OsString::from("--driver"), OsString::from("wia")]);
    }

    #[test]
    fn passes_device_and_file_as_single_arguments() {
        let op = parse(&strings(&["scan", "twain", "Canon DR C225", "duplex", "300", "gray", "my scans/file.pdf"])).unwrap();
        let args = engine_args(&op);
        assert!(args.contains(&OsString::from("Canon DR C225")));
        assert!(args.contains(&OsString::from("my scans/file.pdf")));
        assert!(args.contains(&OsString::from("duplex")));
    }

    #[test]
    fn rejects_invalid_parameters() {
        for args in [
            ["scan", "other", "scanner", "glass", "300", "gray", "x.pdf"],
            ["scan", "wia", "--output", "glass", "300", "gray", "x.pdf"],
            ["scan", "wia", "scanner", "bad", "300", "gray", "x.pdf"],
            ["scan", "wia", "scanner", "glass", "0", "gray", "x.pdf"],
            ["scan", "wia", "scanner", "glass", "300", "bad", "x.pdf"],
            ["scan", "wia", "scanner", "glass", "300", "gray", "x.exe"],
        ] {
            assert!(parse(&strings(&args)).is_err());
        }
    }

    #[test]
    fn rejects_existing_output() {
        assert!(ensure_new_output(Path::new("Cargo.toml")).is_err());
    }
}
