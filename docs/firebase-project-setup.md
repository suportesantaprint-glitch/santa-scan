# Firebase: configuração do projeto existente gen-lang-client-0988107998

O projeto anterior gen-lang-client-0604248561 permanece como configuração padrão até a migração coordenada. Não misture tokens, Storage, Firestore ou usuários entre projetos. O novo login aceita Google, e-mail/senha, cadastro e recuperação de senha. E-mail verificado é obrigatório antes de inicializar o workspace.

## Provisionamento (credencial autorizada necessária)

Siga as habilidades oficiais https://github.com/firebase/agent-skills (firebase-basics, firebase-auth-basics, firebase-firestore). Em um terminal autenticado no projeto, confira antes de criar:

```sh
npx -y firebase-tools@latest login
npx -y firebase-tools@latest projects:list
npx -y firebase-tools@latest apps:list WEB --project gen-lang-client-0988107998
# Se não existir um app web Santa Scan, registrar apenas uma vez:
npx -y firebase-tools@latest apps:create WEB santa-scan-web --project gen-lang-client-0988107998
npx -y firebase-tools@latest apps:sdkconfig WEB APP_ID --project gen-lang-client-0988107998
npx -y firebase-tools@latest firestore:databases:list --project gen-lang-client-0988107998
```

Em Authentication > Sign-in method, habilitar Email/Password e Google. Configurar e-mail de suporte, domínios autorizados e política de senha (mínimo 8 caracteres recomendado). Desabilitar login anônimo se não utilizado. Confirmar proteção contra enumeração de e-mails.

O banco nomeado usado pelas Functions e regras é ai-studio-f1fb0f12-d9dc-4404-b301-c064093c50ee. Confirmar se existe no destino e a região antes de criar. Não trocar para (default) sem revisar as Functions, firebase.json, regras e índices. Não criar ou sobrescrever recursos sem inventário.

## Configuração da aplicação

Preencher VITE_FIREBASE_WEB_CONFIG com o objeto JSON real obtido em apps:sdkconfig, sem segredos. O código valida projectId, authDomain e campos obrigatórios, e impede uso de configuração parcial. Configurar no backend FIREBASE_PROJECT_ID=gen-lang-client-0988107998, FIRESTORE_DATABASE_ID com o banco nomeado, FIREBASE_STORAGE_BUCKET com o bucket real do destino e credenciais de serviço via ambiente protegido/ADC. Configurar Functions e Typesense isolados para o destino. Nunca copiar chaves privadas para VITE_* ou commits.

## Migração / implantação

Projetos Firebase distintos não compartilham UIDs, autenticação, dados ou Storage. Inventariar e fazer backup de contas, dados, arquivos e regras antes de migrar; preservar UIDs e associações de workspace se houver migração de usuários. Confirmar se o destino será ambiente novo ou receberá dados existentes. Revisar e homologar o PR #5 de permissões antes de liberar acesso a dados corporativos. Implantar regras Firestore e Storage com projeto explicitamente indicado, somente depois da revisão, e Functions e aplicação da mesma revisão. Testar criação de conta, e-mail não verificado, confirmação, recuperação, Google, isolamento de workspaces e autorização da API. A criação do app, habilitação dos providers, migração e implantação não foram realizadas nesta etapa por falta de acesso autorizado ao projeto.

## Conciliação com permissões GED
O PR de autenticação depende da branch feat/ged-folder-access (#5). Preserva os controles de sessão, descarte de respostas antigas, leitura autorizada e papel administrativo ativo. O formulário de e-mail é habilitado apenas quando a configuração validada do novo projeto é utilizada; sem VITE_FIREBASE_WEB_CONFIG, o projeto legado mantém login Google. A interface serializa operações de login Google/e-mail. Não habilitar a configuração de destino antes de provisionar Auth, banco, regras, Storage e backend da mesma revisão. A proteção por projeto na interface não substitui habilitação/desabilitação dos providers no Firebase. O deploy real e a validação de entrega de e-mail continuam bloqueados pela falta de credenciais. O teste integrado no navegador segue pendente.

### Teste integrado da autenticação
O teste de integração utiliza exclusivamente o Auth/Firestore Emulator já protegido por IDs e hosts de teste. Cobre registro via REST, bloqueio da API para e-mail não verificado mesmo com membership ativo, emissão e aplicação do código de verificação, login, recuperação de senha, rejeição da senha antiga e suspensão de membro. Não envia e-mails reais e não testa Google OAuth nem o formulário no navegador. Não constitui provisionamento do projeto de destino.
