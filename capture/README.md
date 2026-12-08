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

Esta etapa inclui uma interface Tauri local; o envio pareado está disponível para validação; instalador Windows está em validação; fila offline e homologação por modelo ainda estão pendentes. O mecanismo externo pode produzir arquivo parcial em caso de falha; inspecione-o antes de importar. Use uma pasta privada para documentos confidenciais.

Validar com hardware real: lista de dispositivos; mesa; ADF; duplex; scanner desconectado; atolamento; qualidade do PDF; importação no GED; autorização no workspace.

Documentação do mecanismo: https://www.naps2.com/doc/command-line

## Interface desktop

Execute `cargo run --manifest-path capture/desktop/src-tauri/Cargo.toml`. No Linux instale as dependências WebKitGTK 4.1 e GTK 3 conforme https://v2.tauri.app/start/prerequisites/. A interface oferece busca de scanners, configuração de captura e diálogo nativo para salvar o PDF. A aplicação não expõe servidor HTTP local. O envio é iniciado explicitamente pelo operador, por HTTPS e código temporário. O CI gera executáveis para Windows e Linux e um instalador NSIS por usuário para Windows. Os binários de CI são artefatos de homologação, não releases públicas assinadas.

## Envio pareado ao GED

Na tela Captura OCR do Santa Scan (HTTPS), gere um código válido por 15 minutos. Digitalize no aplicativo, cole o código, confira e confirme que o endereço de destino pertence à sua empresa e clique em Enviar último PDF. No navegador, clique em Receber PDF e revise OCR, pasta e tipo antes de publicar. Limite inicial: 3 MiB por PDF no envio pareado. O limite mantém margem para a codificação base64 do OCR diante do limite padrão de 4,5 MB da Vercel. Para lotes maiores, será necessário implementar transferência direta ao Storage e OCR por referência, em vez de aumentar apenas o limite Express. O PDF local continua salvo. O código é de uso único para upload e não contém credenciais Firebase. Faça deploy também da função cleanupCaptureInbox para eliminar arquivos temporários expirados. A publicação não é automática.

## Instalador Windows

O instalador `*-setup.exe` é gerado no job Windows do CI (artefato `santa-capture-windows-setup`), acompanhado de SHA-256 para conferência de integridade. A instalação é por usuário, sem exigir elevação para instalar o Santa Capture; drivers e NAPS2 podem exigir permissões próprias. O WebView2 usa a instalação padrão do Tauri. O NAPS2 e os drivers não são distribuídos junto com o instalador. Obtenha o NAPS2 em https://www.naps2.com/download. O CI executa um teste silencioso de instalação e desinstalação. A assinatura de código e a homologação interativa em máquina de cliente permanecem pendentes.

Para gerar localmente no Windows: a partir de `capture/desktop`, execute `npx --yes --package @tauri-apps/cli@2.12.5 tauri build --bundles nsis`.

## Testes integrados

O job `capture-integration` utiliza os emuladores de Auth, Firestore e Storage com o projeto fictício `demo-santa-capture`. Os testes verificam autenticação, isolamento do operador, validade do código, tentativas concorrentes, expiração e suspensão do membro. Não substituem a homologação em ambiente real, e nenhum dado de produção é usado.
