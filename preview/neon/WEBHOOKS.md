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
