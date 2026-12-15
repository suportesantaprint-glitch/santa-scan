# Publicação com PostgreSQL local no Windows

## Arquitetura preparada

```mermaid
flowchart LR
    PC[Estações Windows] --> V[Vercel: santa-scan.vercel.app]
    V -->|proxy autenticado| G[Gateway Cloudflare workers.dev]
    PC -->|upload com autorização temporária| G
    G -->|Workers VPC HTTP| T[Túnel nomeado]
    T --> A[API local: 127.0.0.1:3000]
    A --> P[PostgreSQL: localhost:5432]
    A --> D[Pasta privada de documentos]
```

O endereço usado pelas pessoas continua `https://santa-scan.vercel.app`. O gateway usa endereço fixo `workers.dev`; o IP público do servidor local pode mudar. Não é usado um Quick Tunnel temporário. A API e o banco não precisam de portas abertas no roteador.

O domínio `vercel.app` pertence à Vercel e não pode ser configurado como zona DNS na conta Cloudflare do cliente. O proxy na Vercel resolve essa ligação. A opção Workers VPC HTTP permite alcançar a API pelo túnel sem exigir um domínio próprio, mas **Workers VPC está em beta**: avalie sua disponibilidade e condições antes de produção crítica. A Cloudflare recomenda domínio próprio para aplicações críticas em `workers.dev`.

## 1. Preparar o servidor

Instale Node.js 22.12+ e PostgreSQL no Windows. Execute `deploy/windows/create-database.sql` como administrador do banco e defina uma senha forte para a conta da aplicação. Não publique a porta 5432.

Extraia `SantaScan-1.0.0-Servidor-Windows.zip` em uma pasta definitiva, por exemplo `C:\SantaScan`. O pacote inclui `build/` e `dist/`; a instalação de dependências não exige recompilar:

```powershell
npm ci --omit=dev
powershell -ExecutionPolicy Bypass -File deploy/windows/ConfigurarServidor.ps1 -InstallTask
npm run db:check
npm run provision:company -- --cnpj 18798287000102 --company "Santa Print Comércio e Serviços Ltda" --username admin --name "Administrador"
```

Use terminal como administrador para `-InstallTask`. As senhas são solicitadas com entrada oculta, sem argumentos de linha de comando. A tarefa `SantaScanServidor` inicia a API como SYSTEM e reinicia após falhas. O programa `node.exe` precisa continuar no mesmo caminho. Sem a opção, inicie por `deploy/windows/IniciarServidor.cmd` ou `npm start`.

O assistente grava `.env`, migra o banco e limita ACLs à conta atual, SYSTEM e Administradores. Não sobrescreve `.env` existente. Valores principais:

| Variável local | Conteúdo |
| --- | --- |
| DATABASE_URL | Conexão PostgreSQL da aplicação; usuário com acesso apenas ao banco da aplicação. |
| SANTA_SCAN_DATA_DIR | Pasta privada local, padrão de instalação `C:/ProgramData/SantaScan`. |
| SANTA_SCAN_SIGNING_KEY | Chave aleatória persistente para links temporários. Preserve nas atualizações. |
| WEB_ORIGIN | `https://santa-scan.vercel.app` |
| PUBLIC_API_URL | URL HTTPS pública do gateway Cloudflare, usada em upload/download temporário. |
| HOST / PORT | `127.0.0.1` / `3000` |
| GEMINI_API_KEY | Opcional: habilita o OCR remoto. Não é enviada ao navegador. |

O banco guarda metadados e contas. Os arquivos ficam na pasta privada, e devem entrar no backup junto com o banco. Uma restauração exige banco, pasta e chave de assinatura da mesma implantação. Teste a restauração antes de depender do ambiente.

## 2. Cloudflare Tunnel e Workers VPC HTTP

O exemplo está em `deploy/cloudflare/cloudflare.config.ts.example`; não contém tokens ou IDs reais.

Com o CLI oficial `cf` autenticado na conta correta, crie um túnel gerenciado remotamente:

```text
cf tunnels create --name santa-scan-windows --config-source cloudflare
```

Obtenha o token do túnel pelo painel/CLI e instale `cloudflared` oficial como serviço no Windows. O token é segredo: não coloque em repositório, captura de tela, chamado ou pacote para as estações. No serviço, habilite reconexão automática e confira que o conector está saudável.

Crie o serviço VPC HTTP ligado ao túnel:

```text
cf workers-vpc services create --name santa-scan-http --type http --host-hostname localhost --host-resolver-network-tunnel-id ID_DO_TUNEL --http-port 3000
```

Na raiz do projeto, execute `npm run build` antes de publicar. O arquivo `build/gateway.js` inclui o CSS e o JavaScript da Ricoh usados pelo servidor. No ZIP de servidor, esse arquivo já está compilado. Copie o exemplo para `deploy/cloudflare/cloudflare.config.ts` e substitua `REPLACE_WITH_VPC_SERVICE_ID` pelo ID real. Cadastre o segredo Worker `GATEWAY_TOKEN` pelo mecanismo protegido do painel/CLI e publique o gateway com o CLI `cf`. O Worker deve ter o binding `PRIVATE_API` para o serviço VPC HTTP. Guarde a URL fixa atribuída ao Worker em `PUBLIC_API_URL` no servidor.

O Worker aceita APIs gerais apenas com o segredo do proxy. Upload/download públicos exigem autorizações curtas, verificadas pela API; não liberam listagem de arquivos. As páginas e formulários específicos do painel Konica também são públicos, com login, cookie HttpOnly e CSRF próprios verificados na API. O código ignora destinos arbitrários e envia somente ao serviço local configurado.

Referências oficiais consultadas em 14/12/2026: [início Workers VPC](https://developers.cloudflare.com/workers-vpc/get-started/), [serviços VPC](https://developers.cloudflare.com/workers-vpc/configuration/vpc-services/), [túnel](https://developers.cloudflare.com/workers-vpc/configuration/tunnel/), [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/), [CLI cf](https://developers.cloudflare.com/cf/agents/).

## 3. Vercel

Publique a branch revisada no projeto que já possui o endereço `santa-scan.vercel.app`. O projeto não estava acessível na conta Vercel conectada durante esta entrega; a produção não foi alterada.

Configuração do projeto: Vite, `npm run build:web`, diretório `dist`. O arquivo `vercel.json` preserva `/api/*` antes do fallback da aplicação. O handler `api/index.ts` executa o proxy, sem abrir uma conexão direta ao PostgreSQL.

Cadastre apenas no ambiente de servidor da Vercel:

```text
SANTA_SCAN_BACKEND_URL=https://URL_FIXA_DO_WORKER.workers.dev
SANTA_SCAN_GATEWAY_TOKEN=mesmo segredo de GATEWAY_TOKEN no Worker
```

Não use prefixo `VITE_` em segredos. Não copie `DATABASE_URL` ou a senha PostgreSQL para o frontend. Faça novo deploy após configurar as variáveis. Confira o [encaminhamento de rotas da Vercel](https://vercel.com/docs/routing/rewrites).

### Painel Konica bizhub

No servidor Windows, configure `SANTA_SCAN_PANEL_ORIGIN` com a mesma origem HTTPS de `PUBLIC_API_URL`. Os atalhos `https://santa-scan.vercel.app/konica` e `https://santa-scan.vercel.app/ricoh` devem encaminhar o navegador ao gateway. Confira se o formulário, os estilos e a sessão ficam no mesmo domínio. Publique primeiro o servidor, depois o gateway e por fim os atalhos da Vercel. O Worker libera somente as rotas HTML/recursos/formulários do painel e as autorizações de envio, preservando o bloqueio das APIs gerais. Não abra `/home` como página inicial: use a entrada para sempre exigir login. Consulte `embedded/konica/README.md` e sua lista de homologação.

## 4. Homologação antes da distribuição

1. `GET /api/health` deve responder 200, e `/api/ready` deve confirmar banco e armazenamento.
2. Entre com CNPJ, usuário e senha reais. Confira que outra empresa não vê os documentos.
3. Adicione um PDF, salve, encontre pelo texto, baixe e confira a integridade.
4. Crie um operador, uma aprovação e um aviso de prazo; suspenda o acesso de teste e confirme a revogação.
5. No scanner real, faça uma digitalização com o driver/NAPS2 e o Santa Capture. Teste PDF de até 3 MiB.
6. Reinicie o Windows e confira API, PostgreSQL e cloudflared. Desconecte e reconecte a internet para testar o túnel.
7. Teste backup/restauração e registre os resultados. Remova dados fictícios antes de começar a operação real por um procedimento controlado.

Não há migração automática de dados antigos Firestore/Neon. Caso existam dados em produção, planeje exportação, validação e importação com preservação de arquivos, vínculos e histórico antes de mudar o backend.

## Limites de transporte

Uploads comuns vão diretamente ao Worker com autorização temporária, evitando o limite do corpo da função Vercel. A API local aceita 100 MiB e o OCR 18 MiB; o limite do plano Cloudflare e o overhead multipart também se aplicam. PDFs grandes devem ser divididos quando necessário. O envio pareado do Santa Capture passa pelo proxy e fica limitado a 3 MiB. Não foi ativado o limite ampliado beta de corpo da Vercel.
