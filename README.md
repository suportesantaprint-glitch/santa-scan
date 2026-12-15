# Santa Scan

O Santa Scan organiza documentos da empresa: envie arquivos ou digitalize, confira os dados, encontre pelo conteúdo e acompanhe aprovações. A interface separa **Início**, **Meus documentos**, **Adicionar documento**, **Pendências**, **Assinaturas** e **Administração**.

O acesso usa **CNPJ da empresa + usuário e senha do funcionário ou setor**. Não há login Google, cadastro público ou senha padrão. O CNPJ identifica a empresa; cada usuário tem suas próprias permissões.

## Pacotes Windows 10/11 x64

Os arquivos gerados ficam em `release/`:

| Pacote | Uso |
| --- | --- |
| SantaScan-1.0.0-Windows-x64-Setup.exe | Abre o sistema em janela própria; instalação por usuário. |
| SantaScan-1.0.0-Windows-x64-Empresa-Setup.exe | Instala o acesso para todas as contas da estação; aceita `/S`. |
| SantaCapture-0.1.0-Windows-x64-Setup.exe | Digitaliza pelo scanner local e envia PDF por código temporário. |
| SantaScan-1.0.0-Servidor-Windows.zip | API compilada, interface, migrações e configuração do servidor. |
| SantaScan-1.0.0-Projeto-e-Servidor.zip | Código e arquivos de desenvolvimento. |
| SantaEmbedded-core-0.1.0.jar | Biblioteca de integração; exige adaptador e SDK do fabricante da multifuncional. |
| SantaScan-Konica-bizhub-0.1.1.zip | App de painel pelo navegador da bizhub, servidor compilado e assistente de implantação. |
| SantaScan-Ricoh-MP501-0.1.0.zip | Servidor compilado, assistente Windows e guia para a MP 501. O APK é distribuído separadamente. |

O inicializador requer .NET Framework 4.8 e Edge/Chrome ou navegador padrão. O Santa Capture requer WebView2, NAPS2 Console e o driver do scanner. Não distribui drivers ou o SDK de multifuncionais.

O app **Konica bizhub** abre com CNPJ/usuário/senha e usa a digitalização nativa do navegador, com protocolo e encerramento da sessão após salvar. Compatibilidade exige navegador, upload e HTTPS habilitados; não há garantia física para todos os modelos. Veja [o guia Konica](embedded/konica/README.md). O logo e os ícones usam a imagem fornecida pelo proprietário.

Após publicar a API Windows, o gateway e o site, abra [o painel da Ricoh MP 501](https://santa-scan.vercel.app/ricoh) no navegador da multifuncional ou de um computador. O [guia Ricoh](embedded/ricoh/LEIA-ME.txt) explica como atualizar um servidor existente, habilitar a captura direta por TWAIN ou receber um PDF pela pasta de rede. No navegador também é possível escolher um PDF pronto. Cada envio aceita um PDF de até 50 MiB.

**Enviar também para** avisa outra conta ativa da mesma empresa em **Início → Digitalizações recebidas**. A pasta mantém suas permissões. Todos com acesso à pasta podem consultar o documento. O aplicativo Android usa o gateway HTTPS fixo em `/api/ricoh` e depende de assinatura, homologação da Ricoh e testes no equipamento antes da instalação no painel.

**Endereço dos usuários:** https://santa-scan.vercel.app/. Os instaladores não ativam o servidor ou a publicação. Consulte [a instalação Windows](docs/INSTALACAO-WINDOWS.txt), [a publicação](docs/PUBLICACAO.md), [o guia de uso](docs/GUIA-DE-USO.md) e [o estado da entrega](docs/AUDITORIA-E-ENTREGA.md).

## Servidor PostgreSQL no Windows

A API Node.js roda no servidor local. PostgreSQL guarda contas, registros, busca textual, sessões, processos e auditoria. Os arquivos ficam em uma pasta privada local. A aplicação ativa não depende de Firestore, Typesense ou Cloud Functions.

```text
npm ci
npm run build
powershell -ExecutionPolicy Bypass -File deploy/windows/ConfigurarServidor.ps1
npm run db:check
npm run provision:company -- --cnpj 18798287000102 --company "Santa Print Comércio e Serviços Ltda" --username admin --name "Administrador"
npm start
```

Instale antes Node.js 22.12+ e PostgreSQL, crie o banco e o usuário com `deploy/windows/create-database.sql`. O assistente solicita a senha do banco com entrada oculta. O comando de cadastro também solicita a senha do primeiro administrador em campo protegido. Nenhuma conta de produção foi criada nesta entrega.

O assistente cria `.env`, restringe suas permissões e executa as migrações. Com `-InstallTask`, instala uma tarefa de inicialização no Windows, executada como SYSTEM; rode essa opção como administrador. Não sobrescreve configurações existentes. Preserve a chave de assinatura nas atualizações.

Em **Administração → Usuários e setores**, o administrador cria os demais acessos. A troca da própria senha fica em **Minha conta**. Recuperação pelo servidor:

```text
npm run reset:password -- --cnpj 18798287000102 --username admin
```

## Endereço fixo e túnel

O frontend e o proxy `/api/*` permanecem na Vercel. O proxy aponta para um gateway Cloudflare em endereço fixo `workers.dev`, que usa Workers VPC HTTP e um túnel nomeado para a API local em `127.0.0.1:3000`. A porta PostgreSQL fica privada.

Workers VPC é um serviço beta. O modelo, as variáveis e o passo a passo estão em [PUBLICACAO.md](docs/PUBLICACAO.md). Não foi criado túnel real nem alterada a produção. A conta Vercel conectada não disponibilizou o projeto que atende `santa-scan.vercel.app`.

## Desenvolvimento e validação

```text
npm ci
npm run dev
npm run lint
npm test
npm run build
npm run build:windows
npm run release
```

Os testes de integração usam PGlite, um motor PostgreSQL em WebAssembly. Não substituem a homologação na instalação PostgreSQL do cliente. Rust/Tauri e Java têm builds e testes próprios em `capture/` e `embedded/java/`.

Para gerar os ZIPs de implantação após `npm run build` em uma máquina sem `SantaScan.exe`, execute `npm run release -- --server-only`. Essa opção permite omitir o ZIP portátil quando falta o executável. Os instaladores do servidor e os guias dos painéis continuam nos respectivos pacotes.

O servidor inicia em `127.0.0.1:3000`; `/api/health` verifica o processo e `/api/ready` verifica o banco e a configuração de armazenamento. `npm run check:deployment -- https://santa-scan.vercel.app` consulta a publicação.

## Limites atuais

- Assinaturas e aceites são demonstrativos, sem assinatura criptográfica certificada. A tela informa esse limite.
- OCR depende da chave Gemini do servidor e envia o conteúdo ao provedor. Pode ser desativado ao adicionar um arquivo. Limite de 18 MiB por arquivo para OCR.
- Arquivos: até 100 MiB na API; limites do gateway/plano também se aplicam. Upload direto usa autorização temporária. Captura pareada usa PDFs de até 3 MiB para respeitar o proxy Vercel.
- Busca e isolamento por empresa são verificados no servidor. Os painéis usam os lotes carregados, não representam totalizações globais ilimitadas.
- O agendador local gera avisos no aplicativo e marca documentos vencidos para revisão. A exclusão exige aprovação administrativa. Não há envio de e-mail configurado.
- É necessária conectividade com o servidor. Não há sincronização offline.
- Executáveis não possuem assinatura Authenticode comercial. Confira os hashes do pacote.
- A migração de dados legados Firebase/Neon não é automática. Esses diretórios foram preservados como histórico e integrações separadas; não ative os serviços antigos sobre a base nova.

Identificação da primeira empresa: [Santa Print Comércio e Serviços Ltda](https://santaprint.com.br/termos-de-uso/), CNPJ 18.798.287/0001-02. A identidade é cadastrada no banco, não fixada no código de todas as empresas.
