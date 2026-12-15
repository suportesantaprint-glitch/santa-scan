# GED: permissões por pasta (em desenvolvimento)

A política reutiliza accessRoles: admin tem acesso administrativo, demais papéis precisam constar na pasta. A autorização é aplicada na biblioteca, na leitura de arquivos, na confirmação de leitura e na busca. O acesso a documentos e subcoleções é protegido nas regras Firestore; a listagem de pastas/documentos migra para a API. Não há herança de permissões entre pastas nesta etapa.

## Bloqueios de merge
- Validar regras com clientes autenticados no emulador, inclusive criação em lote e atualização de pasta.
- Revisar exposição indireta de dados via BPM, assinaturas, notificações e auditoria; adaptar consultas e autorizações antes de declarar a ACL completa.
- Revisar uploads de novas versões, dados antigos sem pasta válida, limites/paginação e contagem de resultados do índice assíncrono.
- Interface administrativa de alteração das permissões e migração/implantação coordenada das regras e backend.

A segunda etapa centraliza BPM, assinaturas e notificações na API filtrada, restringe a auditoria integral a administradores e verifica o destino do upload antes do multipart. Teste REST autenticado do Firestore verifica acesso direto negado. Permanecem bloqueios: UI de permissões, escrita autenticada completa, busca com contagem potencialmente defasada e migração coordenada.

A edição de permissões está disponível para administradores no GED. Usa PATCH autenticado, transação com verificação de membro ativo, controle de concorrência pelas permissões anteriores e auditoria atômica. O acesso administrativo não pode ser removido. A alteração direta de accessRoles pelo SDK cliente é proibida. Não existe herança automática nesta etapa. A contagem da busca, validação de escritas no Firestore e implantação coordenada seguem pendentes.

A busca agora verifica até 250 candidatos do Typesense, retorna apenas registros atuais e autorizados e calcula o total a partir desse conjunto. O timestamp indexado deve corresponder ao registro atual; documentos com índice atrasado são omitidos. O total não é a contagem global, e a interface informa esse limite. Não são expostos totais brutos do índice. Movimentações entre pastas ficam restritas a administradores para evitar reclassificação indevida. Foram adicionados testes de busca com índice simulado e escrita real via Firestore REST no emulador.

O teste de movimentação administrativa detectou o limite de 1.000 expressões nas regras Firestore. A regra de atualização foi refatorada para resolver o membro uma única vez e reutilizar os dados do documento e a diferença entre campos, mantendo a autorização e as validações do esquema. O teste original permanece obrigatório.

## Herança inicial

A política suporta uma pasta principal e um nível de subpastas. O acesso não administrativo exige autorização em ambas; a alteração na pasta principal é aplicada às consultas subsequentes sem copiar ACLs. Ciclos, pais ausentes e profundidades maiores são negados aos não administradores. Administradores preservam acesso para recuperação de dados legados. A criação de subpastas exige um pai raiz acessível e não é permitido alterar o pai nem excluir pastas diretamente pelo cliente, evitando ciclos e órfãos. A biblioteca consulta até 200 pastas por workspace; acima disso falha de forma segura até que haja paginação. Antes da implantação é necessário inventariar hierarquias legadas e coordenar o deploy das regras e API.

## Pré-implantação e consistência de identidade

A API e as funções administrativas agora exigem membro ativo com papel válido, inclusive para o proprietário. A interface não concede privilégios usando o perfil global. O teste integrado cobre suspensão e rebaixamento do proprietário.

Executar com credenciais de leitura e IDs explicitamente informados: `npx tsx scripts/ged-acl-preflight.ts PROJECT_ID DATABASE_ID WORKSPACE_ID`. A ferramenta é somente leitura, não lista títulos, não modifica ACLs e retorna código não zero se detectar dados incompatíveis ou atingir limites de inspeção. Executar em cada workspace, resolver ocorrências, repetir e confirmar backup antes da implantação. O script verifica até 201 pastas e 5.000 documentos; acima desse volume é necessário inventário paginado separado. Não interpreta ausência de arquivo central como autorização para apagar dados.

Implantar em ambiente de homologação primeiro, com regras, API, frontend e Functions da mesma revisão. Validar login, captura, GED, pesquisa, BPM, Sign, notificações, expurgo e revogação em contas de teste. Em produção, usar janela controlada de manutenção e bloquear tráfego/escritas durante a troca coordenada de regras e aplicação; regras antigas permitem listagem ampla e frontend antigo não funciona com as novas. Não reverter apenas regras ou apenas frontend. URLs de arquivo já emitidas expiram em até cinco minutos; cópias já baixadas não podem ser revogadas. A implantação e o inventário real ainda não foram executados.

O mesmo inventário está acessível no GED por `Verificar compatibilidade`, somente para administradores ativos do workspace. A API retorna apenas números e indicadores, sem nomes, identificadores ou conteúdo dos documentos. O CLI continua disponível para inventário com credencial de leitura. O teste de integração comprova a restrição administrativa, a ausência de conteúdo privado na resposta e a ausência de alterações aos registros inspecionados.

### Conciliação com main
A resolução de arquivos históricos do PR #6 foi incorporada sem remover a autorização por pasta. Registros legados com parentId explicitamente nulo são negados para não administradores, alinhando API e Firestore; preflight sinaliza a hierarquia inválida. A troca de sessão invalida cargas anteriores, limpa estado local em memória e descarta resultados de busca antigos quando o acesso é atualizado. A revogação de ACL ainda exige atualização/consulta para refletir na interface; não há revogação retroativa de URLs assinadas já emitidas. O cache IndexedDB legado continua requerendo migração segura e não foi apagado. Dados reais não devem ser migrados sem homologação e preflight.

### Proteção de conteúdo local e busca
O visualizador não carrega mais arquivos do IndexedDB v1 por SHA-256: esse cache não tem vínculo confiável com conta e workspace. Registros sem armazenamento central mostram um aviso, mantendo o índice documental acessível somente de acordo com ACL. Os bytes legados foram preservados; a recuperação deve ocorrer com autorização administrativa a partir do dispositivo original, verificando hash e titularidade antes de publicar no Storage. A biblioteca de dados auxiliares e o histórico/anotações agora exigem leitura do servidor Firestore. Resultados de busca são vinculados à identidade, workspace, snapshot da biblioteca e filtros; ao atualizar a biblioteca, os resultados antigos deixam de ser exibidos imediatamente e uma nova consulta é executada. Não se promete revogação instantânea sem consulta ou exclusão de cópias já baixadas. A implantação coordenada e o preflight em todos os workspaces reais continuam pendentes.

### Backend PostgreSQL local (PR #20)

As etapas históricas acima descrevem a implementação Firebase anterior. Neste PR, a API Express e o PostgreSQL local são responsáveis pela autorização e pelos registros; os arquivos privados são servidos pelo backend local ou seu gateway. A interface lê a API autenticada `/api/data` e não utiliza Firebase nem o cache IndexedDB legado para prévias. A política de pasta, interseção com pai raiz, edição ACL administrativa e pré-verificação agregada devem permanecer equivalentes à versão anterior. Uma busca com falha não reutiliza conteúdo já carregado para apresentar resultados.

Após `npm run build`, execute `npm run ged:preflight -- WORKSPACE_ID` com `DATABASE_URL` apontando para o banco local. O inventário limita-se a 201 pastas e 5.000 documentos, informa incompatibilidades e não altera os registros. A execução inspeciona permissões, vínculos, caminhos de arquivo e proprietário; não verifica o conteúdo físico de cada binário. Em ambiente real, confirme backup, migração explícita de dados legados, permissões de disco, conectividade e homologação de ponta a ponta antes da troca. O inventário e a implantação em produção não foram executados.
