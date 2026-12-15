# Santa Scan para painéis Konica Minolta bizhub

Aplicativo web para o navegador da própria multifuncional, com o logo fornecido pelo proprietário. Ao abrir a entrada, pede **CNPJ, usuário e senha**. O funcionário escolhe pasta/tipo, digitaliza pelo controle nativo de envio do navegador e recebe confirmação com protocolo. A sessão é encerrada após o salvamento.

## Compatibilidade por recursos

É um único aplicativo para bizhub **com navegador, envio de arquivos digitalizados e HTTPS compatível habilitados**. A função nativa `Browse → Scan → Start → OK` é documentada pela Konica Minolta em várias famílias. O aplicativo usa HTML, formulários padrão e JavaScript ES5 opcional; login e envio funcionam sem depender de React, WebCrypto, `fetch`, armazenamento local ou JavaScript moderno no painel.

Não há confirmação de compatibilidade com todos os modelos e firmwares. Equipamentos sem navegador/envio, com funções bloqueadas, licenças ausentes, TLS incompatível ou certificados não confiáveis exigem intervenção específica. O arquivo ZIP não é um instalador de firmware, pacote IWS assinado ou homologação oficial da Konica Minolta. Esta modalidade utiliza o navegador e a tela nativa de digitalização, sem fingir chamadas de SDK.

| Recurso | Situação |
| --- | --- |
| Login, classificação, PDF, protocolo e encerramento de sessão | Implementados e testados no servidor/navegador. |
| Telas 800×480 e 1024×600 | Conferidas em viewport de navegador, com botões de toque. |
| ADF, vidro, duplex, cor e resolução | Escolhidos na tela nativa de digitalização da máquina. |
| PDF e PDF Compacto | Aceitos, com limite de 50 MiB por arquivo. |
| Imagem/TIFF/XPS/Word | Selecione PDF na máquina para este fluxo. |
| OCR automático do PDF enviado pelo painel | Não executado neste fluxo. O PDF, seus campos e seu histórico são salvos; a busca encontra título e dados cadastrados. |
| Homologação física em cada modelo/firmware | Pendente. Não foi feita uma digitalização física nesta entrega. |
| Identidade criptográfica da multifuncional | Não atestada nesta modalidade de navegador. O autor autenticado é registrado. |

## Endereço de abertura

Depois da publicação/configuração:

```text
https://santa-scan.vercel.app/konica
```

No modo recomendado, esse endereço encaminha ao gateway HTTPS fixo, que atende interface e upload no mesmo domínio. Isso evita CORS e o limite de upload da função Vercel. No servidor Windows, configure:

```text
WEB_ORIGIN=https://santa-scan.vercel.app
PUBLIC_API_URL=https://SEU_GATEWAY_FIXO.workers.dev
SANTA_SCAN_PANEL_ORIGIN=https://SEU_GATEWAY_FIXO.workers.dev
```

O Worker usa o serviço VPC HTTP/túnel preparado em `deploy/cloudflare/`. O gateway libera apenas as rotas específicas do painel; sessão, CSRF, papéis e autorizações de envio são verificados pela API. As APIs gerais continuam protegidas pelo segredo do proxy.

## Preparar o outro servidor Windows

1. Instale Node.js 22.12+ e PostgreSQL. Crie o banco e a conta pelo SQL incluído; defina a senha pelo pgAdmin/psql.
2. Baixe a versão **0.1.1** e use **Extrair tudo** para uma pasta definitiva, por exemplo `C:\SantaScan`. Não execute o lançador de dentro do ZIP. Mantenha `InstalarServidor.cmd`, `InstalarServidor.ps1` e todas as subpastas juntos.
3. Execute `InstalarServidor.cmd` como administrador. Ele instala dependências de produção, executa o assistente protegido, migra o banco, instala a tarefa e pede a senha do primeiro administrador.
4. Se já existe `.env`, preserve-o, execute `npm ci --omit=dev` e `npm run db:migrate`, e acrescente a configuração do painel. Não execute o cadastro inicial novamente sobre uma empresa existente.
5. Configure o túnel no servidor de destino e publique o gateway e o proxy Vercel. O PostgreSQL fica privado; não abra sua porta no roteador.
6. Confira `GET /api/health` e `GET /api/ready`. A prontidão verifica também a migração das tabelas do painel.

O primeiro CNPJ é **18.798.287/0001-02 — Santa Print Comércio e Serviços Ltda**. Não existe senha padrão no pacote. Os demais usuários/setores são cadastrados em Administração no sistema principal.

Para conferir o pacote sem instalar dependências, alterar banco, senhas ou tarefas, execute `InstalarServidor.cmd -CheckOnly`. O assistente localiza a pasta pelos próprios arquivos e funciona mesmo quando iniciado de `C:\Windows\System32`. A versão 0.1.1 corrige o formato de linha do CMD e inclui essa conferência na geração Windows do pacote.

## Configurar a bizhub

O nome exato dos menus depende do modelo. Consulte o manual aplicável.

1. Em Web Connection/Administrador, confira a função **Web Browser** e as licenças necessárias. Habilitar/desabilitar pode reiniciar a máquina; faça isso em horário apropriado.
2. Permita upload digitalizado para o endereço HTTPS do painel. No modo de origem única, o destino é o gateway configurado acima. Respeite a política de URLs permitidas do equipamento.
3. Confira data/hora, DNS, acesso HTTPS e a cadeia de certificados. Atualize firmware/certificados quando necessário, sem desativar a verificação TLS.
4. Abra o navegador do painel no endereço de abertura e salve-o como página inicial/favorito ou atalho suportado pelo modelo. O atalho deve abrir a entrada, não `/home` ou uma URL de upload.
5. Não permita salvar senhas no navegador do equipamento. O aplicativo não grava senhas ou tokens em LocalStorage/SessionStorage.
6. Use a lista de homologação incluída antes da distribuição em lote.

## Uso pelo funcionário

1. Abra Santa Scan e informe CNPJ, usuário e senha.
2. Escolha a pasta, o tipo e, se desejar, o nome do documento.
3. Preencha os dados adicionais do tipo de documento.
4. Toque em **Digitalizar / escolher PDF**; na tela da Konica escolha **Scan / Digitalizar**, ajuste ADF/vidro, frente e verso, cor e resolução, e pressione Iniciar.
5. Confirme o arquivo nativo e toque em **Salvar documento na empresa**.
6. Aguarde **Documento salvo** e o protocolo. O acesso já estará encerrado. Em caso de dúvida de rede, use **Verificar resultado do envio** antes de repetir.

Uma entrada sem destino definido usa a pasta real **Entrada de digitalizações**, criada na primeira publicação. A sessão dura no máximo 15 minutos e o envio preparado vale 10 minutos. Cancelar uma seleção, reiniciar o navegador, atualizar a página ou usar Reset pode descartar a digitalização nativa; isso é comportamento documentado do equipamento.

## Evidência e limites da validação

O servidor foi exercitado com PostgreSQL PGlite e PDFs de teste: autenticação, CSRF, sessão curta, empresas separadas, autorização, expiração/suspensão, formato/tamanho do PDF, metadados obrigatórios, integridade, auditoria, concorrência, repetição e limpeza de arquivos parciais. Isso comprova o comportamento testado do software, não uma certificação de hardware.

O teste visual verificou login e preparação da digitalização no navegador. O envio por interface automatizada foi limitado pela permissão de arquivos locais da extensão; o upload real multipart e o salvamento foram verificados pela suíte HTTP. A captura física, ADF/duplex e a tela nativa da Konica continuam pendentes.

## Referências oficiais

- [Envio digitalizado pelo navegador — bizhub 751i](https://manuals.konicaminolta.eu/bizhub-751i/EN/contents/AF_02_03_06.html).
- [Envio de arquivo — bizhub 758/PRO 958](https://manuals.konicaminolta.eu/bizhub-758-PRO-958/EN/contents/id09-_102787784.html).
- [Envio digitalizado — bizhub C3320i](https://manuals.konicaminolta.eu/bizhub-C3320i/EN/bizhub-c3320i/contents/id09-_104641839.html).
- [Permissão de envio — bizhub C368/C308/C258](https://manuals.konicaminolta.eu/bizhub-C368-C308-C258/EN/contents/id09-_101675062.html).
- [Navegador/licença — bizhub C287/C227](https://manuals.konicaminolta.eu/bizhub-C287-C227-UD/EN/contents/id08-_102039987.html).

Documentação consultada na preparação desta entrega. A lista identifica famílias documentadas, não modelos fisicamente homologados pelo Santa Scan.
