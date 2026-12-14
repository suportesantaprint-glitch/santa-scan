# Estado da entrega — Santa Scan — 14/12/2026

## Implementado e validado localmente

- Login CNPJ + usuário + senha, com empresa e funcionário/setor separados. A primeira empresa é **Santa Print Comércio e Serviços Ltda**, CNPJ **18.798.287/0001-02**. O cadastro de produção e sua senha ainda precisam ser feitos no servidor.
- Interface reorganizada por tarefas: Início, Meus documentos, Adicionar documento, Pendências e Assinaturas. Administração tem páginas separadas para usuários, empresa, tipos, prazos e histórico. Há rótulos nos campos de acesso e descrição das permissões.
- Busca da página inicial abre os resultados em Meus documentos. A tela de inclusão explica escolher, conferir e salvar, e separa arquivo do computador, scanner local e multifuncional. OCR pode ser desativado.
- Backend PostgreSQL com migrações, sessões revogáveis, rate limit persistente, busca textual, dados e transações por empresa, auditoria imutável, versões e reserva de edição.
- Arquivos privados no disco local, hash real, autorizações temporárias de upload/download, limpeza de temporários e fila persistente de exclusões aprovadas.
- Fluxos e notificações com atribuição/prazo verificados no servidor; agendador local de prazos e retenção. Recibos de leitura explícitos, vinculados à versão e hash.
- API de captura pareada e revogação de multifuncionais migradas para SQL, compatíveis com o app Rust/Tauri e o cliente Java preservados do GitHub.
- Proxy Vercel e código de gateway Cloudflare Workers VPC preparados. O endereço dos usuários permanece `https://santa-scan.vercel.app`.
- Instaladores do inicializador Santa Scan (por usuário e por máquina), Santa Capture, pacote portátil, pacote de servidor compilado e biblioteca Java.

## Evidência de validação

| Verificação | Resultado |
| --- | --- |
| `npm run lint` | Passou. |
| `npm test` | 32 testes passaram, sem falhas ou testes ignorados. |
| `npm run build` | Interface e servidor compilados. |
| `npm audit --omit=dev` | Zero vulnerabilidades reportadas nas dependências de produção na consulta. |
| Rust core | Quatro testes passaram; build release passou. |
| Rust/Tauri desktop Windows | Executável e instalador NSIS gerados. |
| Java | Compilação Java 8 via JDK 17, lint com warnings como erros; testes de transporte/fluxo passaram; JAR gerado. |
| Santa Scan nativo | Self-test passou; instalação e desinstalação silenciosas por usuário verificadas. Edição empresarial compilada, sem teste de instalação para todas as contas. |
| Santa Capture nativo | Instalação silenciosa retornou 0, executável instalado; desinstalação retornou 0 e executável removido. |
| Navegador local | Login, modelo fictício, busca por contrato, nova navegação, página de usuários e formulário rotulado conferidos; busca sem erro no console. Nome/CNPJ corretos conferidos depois em uma base de demonstração vazia. |
| Produção Vercel | Página responde; `/api/health` e `/api/ready` ainda retornam 404. Diagnóstico gravado em `DIAGNOSTICO-SERVIDOR.txt`. |

Os testes SQL usam **PGlite, motor PostgreSQL em WebAssembly**, com dados de teste. Não demonstram conexão com a instalação Windows PostgreSQL do cliente. Os dados e a senha de demonstração local não estão nos pacotes nem no repositório.

## O que falta para operar nas máquinas

1. Instalar/preparar o PostgreSQL no servidor Windows, executar migrações e cadastrar a empresa/administrador com senha protegida.
2. Configurar backup do banco e da pasta privada, testar restauração e inicialização automática.
3. Criar o túnel nomeado, o serviço VPC e o gateway Cloudflare reais. O conector continuou indisponível após a reconexão; nenhum recurso foi criado.
4. Acessar o projeto Vercel que possui o endereço `santa-scan.vercel.app`, configurar as duas variáveis do proxy e publicar o código revisado. A conexão disponível só expôs outro projeto de homologação.
5. Homologar scanner/driver/NAPS2 e captura em equipamento real. Para multifuncional embarcada, obter SDK, adaptador, assinatura e homologação do fabricante: o JAR entregue é um núcleo de integração, não um aplicativo OEM instalável.
6. Configurar a chave Gemini se quiser OCR; testar o provedor com documentos autorizados. Sem ela, o cadastro manual continua disponível.
7. Se existirem documentos em Firebase/Neon, realizar migração controlada antes de trocar o backend. Os dados legados não foram modificados ou importados automaticamente.

## Limites conhecidos

- Workers VPC está em beta; a arquitetura não foi validada no túnel real. Sem domínio próprio, `workers.dev` oferece o endereço fixo do gateway. O endereço Vercel permanece para as pessoas.
- Santa Sign continua demonstrativo, sem assinatura digital certificada. O módulo mostra esse aviso.
- Captura pareada limitada a PDF de 3 MiB; API de arquivos 100 MiB; OCR 18 MiB. O gateway/plano pode impor limites adicionais.
- Painéis e listas iniciais usam lotes limitados; a busca é paginada. Totalizações globais para acervos maiores exigem agregações próprias.
- Não há sincronização offline, e-mail transacional ou monitoramento operacional configurado.
- Instaladores sem assinatura Authenticode comercial. Os hashes SHA-256 acompanham os arquivos.

**Conclusão de implantação:** os pacotes foram gerados para instalação e homologação. O sistema completo ainda depende da ativação do servidor, túnel e publicação, e não deve ser apresentado como produção já funcionando.
