# Santa Capture

Utilitário local de digitalização (primeira etapa). Usa o NAPS2 Console instalado separadamente, sem copiar ou distribuir seus binários. A integração é por execução direta de processo, sem shell e sem servidor HTTP local.

## Requisitos

- Rust 1.85+ para compilar.
- NAPS2 instalado e drivers do scanner disponíveis no computador.
- Windows (plataforma prioritária): WIA/TWAIN/eSCL.
- Linux (plataforma secundária): SANE/eSCL.
- macOS: fora do escopo de CI, releases e homologação atual; o mecanismo pode oferecer suporte Apple/eSCL, sem garantia pelo Santa Capture.
- Configure a variável de ambiente `SANTA_CAPTURE_ENGINE` com o caminho completo do NAPS2 Console se não estiver no PATH.

## Uso

```sh
cargo build --release --manifest-path capture/Cargo.toml
cargo run --manifest-path capture/Cargo.toml -- list twain
cargo run --manifest-path capture/Cargo.toml -- scan twain "Nome do scanner" duplex 300 gray documento.pdf
```

No Linux, substitua o driver por `sane` se aplicável. Use `glass` para mesa ou `feeder` para ADF simples. O papel é A4 nesta versão. O utilitário não sobrescreve intencionalmente arquivos existentes e verifica se a saída tem cabeçalho PDF. O nome do equipamento deve ser inequívoco.

Importe o PDF gerado pela tela Captura OCR do Santa Scan. Nenhum documento ou token é enviado pelo utilitário.

## Limitações e homologação

Esta etapa inclui uma interface Tauri local; integração direta com o navegador, envio automático, instalador, fila offline e homologação por modelo ainda estão pendentes. O mecanismo externo pode produzir arquivo parcial em caso de falha; inspecione-o antes de importar. Use uma pasta privada para documentos confidenciais.

Validar com hardware real: lista de dispositivos; mesa; ADF; duplex; scanner desconectado; atolamento; qualidade do PDF; importação no GED; autorização no workspace.

Documentação do mecanismo: https://www.naps2.com/doc/command-line

## Interface desktop

Execute `cargo run --manifest-path capture/desktop/src-tauri/Cargo.toml`. No Linux instale as dependências WebKitGTK 4.1 e GTK 3 conforme https://v2.tauri.app/start/prerequisites/. A interface oferece busca de scanners, configuração de captura e diálogo nativo para salvar o PDF. A aplicação não expõe servidor HTTP nem transmite documentos. O CI gera executáveis para Windows e Linux; não são instaladores.
