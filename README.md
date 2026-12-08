# Santa Scan

Aplicação GED construída com React, Firebase/Firestore, OCR Gemini e um servidor Express.

## Desenvolvimento local

Requisitos: Node.js 22 ou superior.

1. Instale as dependências da aplicação: `npm install --legacy-peer-deps`
2. Instale as dependências das Cloud Functions: `npm --prefix functions install`
3. Copie `.env.example` para `.env` e preencha as configurações locais.
4. Configure Application Default Credentials para o projeto Firebase; não coloque chaves de serviço no repositório.
5. Execute `npm run dev`.

O servidor de desenvolvimento executa a API e o Vite. O upload central usa o Firebase Admin SDK no servidor; OCR, upload e busca são APIs autenticadas por Firebase ID token.

## Arquivos centrais

- Os binários são enviados pelo servidor Express para o Firebase Storage, não para o IndexedDB.
- O Firestore guarda metadados e o caminho do objeto; os downloads usam URLs temporárias com validade de cinco minutos.
- Arquivos existentes sem `storagePath` continuam usando o IndexedDB como fallback. Novos uploads e novas versões usam armazenamento central.
- O limite do servidor para cada arquivo é 100 MB. O bucket deve estar configurado em `FIREBASE_STORAGE_BUCKET`.
- O bucket nega acesso direto ao cliente em `storage.rules`; não publique URLs permanentes dos objetos.

## Busca Typesense

Configure `TYPESENSE_HOST` e `TYPESENSE_API_KEY` no servidor Express. O host deve ser HTTPS e acessível pelo servidor e pelas Cloud Functions; a chave de administração fica somente no servidor.

Os triggers criam a coleção `santa_scan_documents` na primeira indexação e atualizam o índice a cada alteração de documento. Depois do deploy, um administrador pode usar **Governança → Reindexar busca** para indexar os documentos já existentes. O GED consulta o índice com filtros e paginação de 20 resultados. Sem Typesense, a interface informa o erro e exibe apenas a lista local carregada.

## Cloud Functions e deploy

As Functions usam Node.js 22 e o banco Firestore nomeado `ai-studio-f1fb0f12-d9dc-4404-b301-c064093c50ee`. Se o ID do banco mudar, atualize também `functions/src/index.ts` e `firebase.json`.

Antes do deploy:

1. Selecione o projeto correto no Firebase CLI.
2. Configure os parâmetros `TYPESENSE_HOST` e `FIREBASE_STORAGE_BUCKET` quando solicitado.
3. Cadastre o segredo `TYPESENSE_API_KEY` com `firebase functions:secrets:set TYPESENSE_API_KEY`.
4. Garanta que o serviço Express tenha as variáveis de `.env.example` e Application Default Credentials.
5. Execute `firebase deploy --only functions,firestore,storage`.

As Functions atribuem tarefas e criam notificações no app, verificam SLAs a cada 15 minutos, processam a temporalidade diariamente e oferecem a callable `approveRetentionExpunge`. A aprovação administrativa remove os binários, versões, comentários e metadados. Não há envio de e-mail configurado.

## Limitações declaradas

- O módulo Santa Sign registra participantes, eventos e hashes de integridade apenas. Não produz assinatura criptográfica válida, não usa certificados A1/A3 e não tem validade jurídica.
- O login continua sendo Google; SSO corporativo e integrações corporativas adicionais ainda precisam ser definidos.
- O OCR envia o conteúdo do documento ao provedor Gemini configurado.
