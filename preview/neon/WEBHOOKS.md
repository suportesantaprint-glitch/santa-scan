# Protocolo de assinatura de webhooks ERP (v1)

Este contrato é preparatório. O feed autenticado de eventos continua disponível no ambiente de homologação Neon; este módulo não registra destinos, não inicia entregas HTTP e não altera o Firebase corporativo.

## Contrato

- Transporte futuro: HTTPS, POST, Content-Type: application/json.
- Santa-Webhook-Id: UUID v4 minúsculo, estável por entrega lógica e repetido nas tentativas.
- Santa-Webhook-Timestamp: segundos Unix inteiros decimais, renovado em cada tentativa.
- Santa-Webhook-Signature: v1= seguido de 64 caracteres hexadecimais minúsculos.
- Segredo exclusivo por destino, 32 bytes aleatórios; não reutilizar a chave Bearer da API.
- Corpo bruto UTF-8, sem reserialização, com limite de 64 KiB.

A mensagem autenticada é a concatenação dos bytes UTF-8 de "v1.", timestamp, ".", ID, "." e dos bytes originais do corpo. A assinatura é HMAC-SHA256 usando os 32 bytes do segredo. O destinatário valida formato, janela de 300 segundos em ambos os sentidos e assinatura em tempo constante antes de interpretar JSON.

O destinatário deve rejeitar IDs já processados com armazenamento persistente e registrar a deduplicação na mesma transação da operação de negócio. A janela temporal sozinha não impede replay dentro dos cinco minutos. A resposta de sucesso deve ser emitida somente após persistência durável. Não registrar segredos, corpo ou assinaturas em logs.

## Requisitos antes de habilitar entrega

1. Cadastro e revogação de destinos com autorização por proprietário; verificação de controle do endpoint.
2. Segredo por destino criptografado em repouso, chave de criptografia fora do banco, rotação e revogação.
3. Worker isolado com limite de concorrência, timeout, limite de resposta e proteção SSRF: somente HTTPS, rejeição de endereços internos, reservados, loopback e link-local IPv4/IPv6; resolução validada e conexão fixada ao IP permitido com TLS/SNI correto; sem redirecionamentos.
4. Fila persistente por destino e sequência, claim atômico, leases, idempotência, retries limitados com backoff e estado de falha final; não avançar cursor antes da entrega confirmada.
5. Testes de concorrência, tentativa duplicada, DNS rebinding, redirect, revogação, isolamento de proprietários e falhas de rede usando destinos de teste controlados.

Nenhum envio externo, alteração de banco ou segredo real foi criado nesta etapa.

## Cadastro preparatório (migração 010)

A tela Integrações ERP inclui cadastro, listagem e revogação de destinos. Somente contas verificadas; a identidade do proprietário é obtida da sessão e não do JSON. Cada conta possui até dez registros históricos, sem reutilização de slot e sem duplicidade de URL canônica. Revogação é idempotente e permanente. A validação aceita apenas HTTPS com domínio e porta padrão, sem credenciais, query ou fragmento. Ela é exclusivamente sintática e não comprova DNS público ou controle do endereço. Não colocar segredos no caminho.

A API não faz DNS, chamadas HTTP, verificação de posse, emissão de segredos ou ativação. Nenhum destino pode se tornar ativo nesta migração. Não aplicar em produção. Na homologação isolada, aplicar a migração 010 com papel de migração e conceder ao papel runtime somente SELECT e INSERT nas duas tabelas; não conceder UPDATE, DELETE ou TRUNCATE. O papel SQL é compartilhado, não RLS; o isolamento de leitura é da API. Validar a autorização de duas contas no navegador e os privilégios reais antes de disponibilizar a interface.

Rotas internas: GET /api/webhook-destinations (lista da conta) e POST /api/webhook-destinations (create com label/url/confirmed, revoke com id). Mutações exigem Origin da aplicação. Sem chaves ou dados reais.

## Cofre criptográfico preparatório (migração 011)

Cada geração de segredo utiliza 32 bytes aleatórios. O envelope v1 usa AES-256-GCM com nonce de 12 bytes e tag de 16 bytes. AAD autentica versão, identificador da chave de criptografia, proprietário, destino e UUID da geração. Os campos binários são base64url canônico sem padding. A chave de criptografia de 32 bytes deve ficar fora do banco e do repositório, em um gerenciador de segredos dedicado; nunca usar chaves Bearer ou segredos de sessão.

A tabela mantém gerações versionadas e impede duplicidade de geração e nonce por identificador da chave. O papel do portal não tem nenhum privilégio sobre o cofre; não conceder acesso ao runtime para habilitar emissão. A futura operação de emissão/rotação deve usar papel isolado, autorização reforçada, verificação de propriedade do endpoint, bloqueio transacional e checagem de revogação. A unicidade de nonce pressupõe identificador único por chave real. A política de retenção e descarte de gerações antigas também precisa ser definida antes da ativação.

Nesta etapa não existe API de emissão/rotação, nenhum segredo real é gerado ou armazenado, nenhuma chave é provisionada e nenhum envio é habilitado. Os testes usam material sintético. A migração 011 deve ser validada em branch Neon isolada com o papel runtime sem privilégios antes da aplicação à homologação.
